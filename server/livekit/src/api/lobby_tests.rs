//! The lobby over real WebSockets, and tokens that only its members can get.
use super::routes;
use crate::config::{Config, LobbyConfig, Profile};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};

use axum::{
    Router,
    body::Body,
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

const KEY: &str = "test-lobby-key-123";

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// A server with its own folder, removed after the test.
struct Server {
    router: Router,
    address: String,
    dir: PathBuf,
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn router(dir: &Path) -> Router {
    routes(Arc::new(Config {
        profile: Profile::Production,
        api_key: "dadis-test".into(),
        api_secret: "synthetic-only-livekit-signing-secret".into(),
        livekit_url: "wss://voice.example.test".into(),
        server_addr: String::new(),
        web_dir: None,
        lobby: Some(LobbyConfig {
            key: KEY.into(),
            data_dir: dir.to_path_buf(),
        }),
    }))
    .unwrap()
}

async fn server() -> Server {
    let dir = std::env::temp_dir().join(format!("dadis-lobby-{}", Uuid::new_v4()));
    let router = router(&dir);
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

async fn connect(server: &Server, name: &str, codes: &str) -> Result<Socket, StatusCode> {
    let mut request = format!("ws://{}/v1/lobby?name={name}", server.address)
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

async fn join(server: &Server) -> Socket {
    let codes = format!("dadis.lobby.v1, l1.{KEY}");
    connect(server, "Alex", &codes).await.unwrap()
}

async fn next(socket: &mut Socket) -> Value {
    match socket.next().await.unwrap().unwrap() {
        Message::Text(text) => serde_json::from_str(&text).unwrap(),
        other => panic!("unexpected {other:?}"),
    }
}

async fn send(socket: &mut Socket, message: Value) {
    let text = message.to_string();
    socket.send(Message::text(text)).await.unwrap();
}

async fn token_status(router: &Router, room: &str, code: Option<&str>) -> StatusCode {
    let mut request = Request::get(format!("/api/token?room={room}&name=Alex"));
    if let Some(code) = code {
        request = request.header(header::AUTHORIZATION, format!("Bearer {code}"));
    }
    let request = request.body(Body::empty()).unwrap();
    router.clone().oneshot(request).await.unwrap().status()
}

#[tokio::test]
async fn only_the_exact_code_and_a_valid_name_open_the_lobby() {
    let server = server().await;
    for codes in [
        "dadis.lobby.v1",
        "dadis.lobby.v1, l1.wrong-lobby-key-1",
        "dadis.v1, l1.test-lobby-key-123",
    ] {
        assert_eq!(
            connect(&server, "Alex", codes).await.err(),
            Some(StatusCode::FORBIDDEN)
        );
    }
    let codes = format!("dadis.lobby.v1, l1.{KEY}");
    assert_eq!(
        connect(&server, "%20", &codes).await.err(),
        Some(StatusCode::BAD_REQUEST)
    );
}

#[tokio::test]
async fn everyone_sees_changes_and_groups_survive_a_restart() {
    let server = server().await;
    let (mut a, mut b) = (join(&server).await, join(&server).await);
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

    let restarted = router(&server.dir);
    let code = format!("l1.{KEY}");
    assert_eq!(
        token_status(&restarted, id, Some(&code)).await,
        StatusCode::OK
    );

    send(&mut b, json!({"type": "delete", "id": id})).await;
    assert_eq!(next(&mut a).await, empty);
}

#[tokio::test]
async fn a_token_needs_the_code_and_an_existing_group() {
    let server = server().await;
    let mut socket = join(&server).await;
    next(&mut socket).await;
    send(&mut socket, json!({"type": "create", "name": "da"})).await;
    let list = next(&mut socket).await;
    let id = list["groups"][0]["id"].as_str().unwrap();
    let code = format!("l1.{KEY}");
    let status = |room, code| token_status(&server.router, room, code);
    assert_eq!(status(id, Some(&code)).await, StatusCode::OK);
    assert_eq!(status(id, None).await, StatusCode::FORBIDDEN);
    assert_eq!(
        status(id, Some("l1.wrong-lobby-key-1")).await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(status("da", Some(&code)).await, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_client_that_sends_too_much_is_disconnected() {
    let server = server().await;
    let mut socket = join(&server).await;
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
