//! The lobby over real WebSockets, and tokens that only people with an account can get.
use super::routes;
use crate::config::{Config, LobbyConfig, Profile};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::net::TcpStream;
use tokio_tungstenite::{
    MaybeTlsStream, WebSocketStream, connect_async,
    tungstenite::{Error, Message, client::IntoClientRequest},
};
use tower::ServiceExt;
use uuid::Uuid;

pub(super) const KEY: &str = "test-lobby-key-123";

pub(super) type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// A server with its own folder, removed after the test.
pub(super) struct Server {
    pub router: Router,
    pub dir: PathBuf,
    address: String,
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

pub(super) const API_KEY: &str = "dadis-test";
pub(super) const API_SECRET: &str = "synthetic-only-livekit-signing-secret";
pub(super) const LIVEKIT_URL: &str = "wss://voice.example.test";

/// Another start of a server with the same folder.
pub(super) fn router(dir: &Path, profile: Profile, api_secret: &str) -> Router {
    routes(Arc::new(Config {
        profile,
        api_key: API_KEY.into(),
        api_secret: api_secret.into(),
        livekit_url: LIVEKIT_URL.into(),
        server_addr: String::new(),
        web_dir: None,
        lobby: LobbyConfig {
            key: KEY.into(),
            data_dir: dir.to_path_buf(),
        },
    }))
    .unwrap()
}

pub(super) async fn server() -> Server {
    let dir = std::env::temp_dir().join(format!("dadis-lobby-{}", Uuid::new_v4()));
    let router = router(&dir, Profile::Production, API_SECRET);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap().to_string();
    let app = router.clone();
    tokio::spawn(async move { axum::serve(listener, app).await });
    Server {
        router,
        address,
        dir,
    }
}

pub(super) async fn connect(server: &Server, codes: &str) -> Result<Socket, StatusCode> {
    let mut request = format!("ws://{}/v1/lobby?name=Alex", server.address)
        .into_client_request()
        .unwrap();
    request
        .headers_mut()
        .insert(header::SEC_WEBSOCKET_PROTOCOL, codes.parse().unwrap());
    match connect_async(request).await {
        Ok((socket, response)) => {
            assert_eq!(
                response.headers()[header::SEC_WEBSOCKET_PROTOCOL],
                "dadis.lobby.v1"
            );
            Ok(socket)
        }
        Err(Error::Http(response)) => Err(response.status()),
        Err(error) => panic!("{error}"),
    }
}

/// Send one request to the account API. `code` is the part after `Bearer `.
pub(super) async fn call(
    router: &Router,
    route: &str,
    code: &str,
    body: Value,
) -> (StatusCode, Value) {
    let (method, path) = route.split_once(' ').unwrap();
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header(header::AUTHORIZATION, format!("Bearer {code}"))
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    let response = router.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let body = to_bytes(response.into_body(), 8192).await.unwrap();
    (status, serde_json::from_slice(&body).unwrap_or_default())
}

pub(super) async fn register(router: &Router, name: &str) -> Value {
    let code = format!("l1.{KEY}");
    let (status, account) = call(router, "POST /v1/account", &code, json!({"name": name})).await;
    assert_eq!(status, StatusCode::OK);
    account
}

/// The code of a computer that is signed in to a new account.
pub(super) fn device(account: &Value) -> String {
    format!("u1.{}", account["device"].as_str().unwrap())
}

async fn join(server: &Server, name: &str) -> (Socket, String) {
    let code = device(&register(&server.router, name).await);
    let codes = format!("dadis.lobby.v1, {code}");
    (connect(server, &codes).await.unwrap(), code)
}

pub(super) async fn next(socket: &mut Socket) -> Value {
    match socket.next().await.unwrap().unwrap() {
        Message::Text(text) => serde_json::from_str(&text).unwrap(),
        other => panic!("unexpected {other:?}"),
    }
}

pub(super) async fn send(socket: &mut Socket, message: Value) {
    let text = message.to_string();
    socket.send(Message::text(text)).await.unwrap();
}

/// A person who has created a group: the ID of the group and the code of the computer.
pub(super) async fn with_group(server: &Server, name: &str) -> (String, String) {
    let (mut socket, code) = join(server, name).await;
    next(&mut socket).await;
    send(&mut socket, json!({"type": "create", "name": "da"})).await;
    let list = next(&mut socket).await;
    let id = list["groups"][0]["id"].as_str().unwrap();
    (id.to_owned(), code)
}

async fn token_status(router: &Router, room: &str, code: Option<&str>) -> StatusCode {
    let mut request = Request::get(format!("/api/token?room={room}"));
    if let Some(code) = code {
        request = request.header(header::AUTHORIZATION, format!("Bearer {code}"));
    }
    let request = request.body(Body::empty()).unwrap();
    router.clone().oneshot(request).await.unwrap().status()
}

#[tokio::test]
async fn only_a_device_with_an_account_opens_the_lobby() {
    let server = server().await;
    let code = device(&register(&server.router, "Alex").await);
    for codes in [
        "dadis.lobby.v1".to_owned(),
        // The shared code only allows to create an account.
        format!("dadis.lobby.v1, l1.{KEY}"),
        "dadis.lobby.v1, u1.wrong".to_owned(),
        format!("dadis.v1, {code}"),
    ] {
        assert_eq!(
            connect(&server, &codes).await.err(),
            Some(StatusCode::FORBIDDEN)
        );
    }
    let codes = format!("dadis.lobby.v1, {code}");
    assert!(connect(&server, &codes).await.is_ok());
}

#[tokio::test]
async fn everyone_sees_changes_and_groups_and_accounts_survive_a_restart() {
    let server = server().await;
    let (mut a, code) = join(&server, "Alice").await;
    let (mut b, _) = join(&server, "Bob").await;
    let empty = json!({"type": "groups", "groups": []});
    assert_eq!(next(&mut a).await, empty);
    assert_eq!(next(&mut b).await, empty);

    send(&mut a, json!({"type": "create", "name": " Друзья "})).await;
    let list = next(&mut a).await;
    assert_eq!(next(&mut b).await, list);
    assert_eq!(list["groups"][0]["name"], "Друзья");
    let id = list["groups"][0]["id"].as_str().unwrap();

    send(&mut b, json!({"type": "create", "name": "ДРУЗЬЯ"})).await;
    let duplicate = json!({"type": "error", "code": "duplicate"});
    assert_eq!(next(&mut b).await, duplicate);
    send(&mut b, json!({"type": "rename"})).await;
    assert_eq!(next(&mut b).await["code"], "invalid_message");
    b.send(Message::text("ping")).await.unwrap();
    assert_eq!(b.next().await.unwrap().unwrap(), Message::text("pong"));

    let restarted = router(&server.dir, Profile::Production, API_SECRET);
    assert_eq!(
        token_status(&restarted, id, Some(&code)).await,
        StatusCode::OK
    );

    send(&mut b, json!({"type": "delete", "id": id})).await;
    assert_eq!(next(&mut a).await, empty);
}

#[tokio::test]
async fn a_token_needs_an_account_and_an_existing_group() {
    let server = server().await;
    let (id, code) = with_group(&server, "Alex").await;
    let id = &id;
    let lobby_code = format!("l1.{KEY}");
    let status = |room, code| token_status(&server.router, room, code);
    assert_eq!(status(id, Some(&code)).await, StatusCode::OK);
    assert_eq!(status(id, None).await, StatusCode::FORBIDDEN);
    assert_eq!(status(id, Some(&lobby_code)).await, StatusCode::FORBIDDEN);
    assert_eq!(status("da", Some(&code)).await, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_client_that_sends_too_much_is_disconnected() {
    let server = server().await;
    let (mut socket, _) = join(&server, "Alex").await;
    next(&mut socket).await;
    for _ in 0..61 {
        socket.send(Message::text("ping")).await.unwrap();
    }
    for _ in 0..60 {
        assert_eq!(socket.next().await.unwrap().unwrap(), Message::text("pong"));
    }
    assert_eq!(next(&mut socket).await["code"], "rate_limited");
    assert!(matches!(
        socket.next().await.unwrap().unwrap(),
        Message::Close(Some(frame)) if u16::from(frame.code) == 1008
    ));
}

#[test]
fn a_damaged_list_stops_the_start_instead_of_losing_groups() {
    let dir = std::env::temp_dir().join(format!("dadis-lobby-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("groups.json"), "[{").unwrap();
    let config = LobbyConfig {
        key: KEY.into(),
        data_dir: dir.clone(),
    };
    assert!(crate::lobby::Lobby::open(&config).is_err());
    std::fs::remove_dir_all(dir).unwrap();
}
