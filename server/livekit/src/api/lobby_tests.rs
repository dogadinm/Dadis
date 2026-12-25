//! The lobby over real WebSockets, and tokens that only people with an account can get.
use super::routes;
use crate::config::{Config, LobbyConfig, Profile};
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    Json, Router,
    body::{Body, to_bytes},
    extract::Path as UrlPath,
    http::{HeaderMap, Request, StatusCode, header},
    routing::post,
};
use dadis_core::access::account_key::fingerprint;
use futures_util::{SinkExt, StreamExt};
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode};
use serde_json::{Value, json};
use tokio::{io::AsyncWriteExt, net::TcpStream};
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
    // Nothing answers here, so these tests never talk to a LiveKit that happens to run.
    router_with(dir, profile, api_secret, "http://127.0.0.1:1")
}

fn router_with(dir: &Path, profile: Profile, api_secret: &str, livekit_api: &str) -> Router {
    routes(Arc::new(Config {
        profile,
        api_key: API_KEY.into(),
        api_secret: api_secret.into(),
        livekit_url: LIVEKIT_URL.into(),
        livekit_api: livekit_api.into(),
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
    server_with("http://127.0.0.1:1").await
}

async fn server_with(livekit_api: &str) -> Server {
    let dir = std::env::temp_dir().join(format!("dadis-lobby-{}", Uuid::new_v4()));
    let router = router_with(&dir, Profile::Production, API_SECRET, livekit_api);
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
    connect_with(server, codes, "name=Alex").await
}

pub(super) async fn connect_with(
    server: &Server,
    codes: &str,
    query: &str,
) -> Result<Socket, StatusCode> {
    let mut request = format!("ws://{}/v1/lobby?{query}", server.address)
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

/// A LiveKit with these rooms. It answers only to a correctly signed question.
async fn livekit(rooms: Arc<Mutex<Value>>) -> String {
    let answer = async move |method: UrlPath<String>, headers: HeaderMap, body: Json<Value>| {
        let token = headers[header::AUTHORIZATION].to_str().unwrap();
        let mut rules = Validation::new(Algorithm::HS256);
        rules.set_issuer(&[API_KEY]);
        let key = DecodingKey::from_secret(API_SECRET.as_bytes()).unwrap();
        let token = decode::<Value>(&token["Bearer ".len()..], &key, &rules).unwrap();
        let grant = &token.claims["video"];
        let mut rooms = rooms.lock().unwrap();
        if method.as_str() == "ListRooms" {
            assert_eq!(grant["roomList"], true);
            let names = rooms.as_object().unwrap().keys();
            let names: Vec<_> = names.map(|name| json!({"name": name})).collect();
            return Json(json!({"rooms": names}));
        }
        assert_eq!(grant["roomAdmin"], true);
        assert_eq!(grant["room"], body["room"]);
        let people = &mut rooms[body["room"].as_str().unwrap()];
        Json(match method.as_str() {
            "ListParticipants" => json!({"participants": people}),
            "RemoveParticipant" => {
                // Older tokens are refused, also one from this second.
                assert!(body["revoke_token_ts"].as_i64().unwrap() > crate::now());
                let people = people.as_array_mut().unwrap();
                people.retain(|person| person["identity"] != body["identity"]);
                json!({})
            }
            other => panic!("unexpected {other}"),
        })
    };
    let router = Router::new().route("/twirp/livekit.RoomService/{method}", post(answer));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, router).await });
    format!("http://{address}")
}

/// How LiveKit lists a computer that has joined with a token of this server.
fn participant(account: &Value, joined_at_ms: &str) -> Value {
    let profile = &account["profile"];
    let computer = fingerprint(account["device"].as_str().unwrap());
    json!({
        "identity": format!("{}#{computer}", profile["id"].as_str().unwrap()),
        "name": profile["name"],
        "joined_at_ms": joined_at_ms,
    })
}

async fn until_calls(socket: &mut Socket, expected: Value) {
    while next(socket).await != json!({"type": "calls", "calls": expected}) {}
}

#[tokio::test]
async fn the_lobby_shows_who_is_in_a_call_to_clients_that_ask() {
    let rooms = Arc::new(Mutex::new(json!({})));
    let server = server_with(&livekit(rooms.clone()).await).await;
    let (group, code) = with_group(&server, "Alex").await;
    let codes = format!("dadis.lobby.v1, {code}");
    let mut old = connect(&server, &codes).await.unwrap();
    let mut new = connect_with(&server, &codes, "calls=1").await.unwrap();

    let vasya = register(&server.router, "Вася").await;
    *rooms.lock().unwrap() = json!({&group: [participant(&vasya, "1")]});
    let people = json!([vasya["profile"]]);
    until_calls(&mut new, json!([{"group": group, "people": people}])).await;
    *rooms.lock().unwrap() = json!({&group: []});
    until_calls(&mut new, json!([])).await;

    // A client that has not asked gets only the groups.
    assert_eq!(next(&mut old).await["type"], "groups");
    old.send(Message::text("ping")).await.unwrap();
    assert_eq!(old.next().await.unwrap().unwrap(), Message::text("pong"));
}

async fn until_online(socket: &mut Socket, people: &[&Value]) {
    let expected = json!({"type": "online", "people": people});
    while next(socket).await != expected {}
}

#[tokio::test]
async fn the_lobby_shows_who_has_dadis_open_to_clients_that_ask() {
    let server = server().await;
    let alex = register(&server.router, "Alex").await;
    let mut vasya = register(&server.router, "Вася").await;
    let codes = |account: &Value| format!("dadis.lobby.v1, {}", device(account));
    let mut new = connect_with(&server, &codes(&alex), "online=1")
        .await
        .unwrap();
    until_online(&mut new, &[&alex["profile"]]).await;

    // An old Dadis does not get the list, but the others see the person.
    let mut old = connect(&server, &codes(&vasya)).await.unwrap();
    until_online(&mut new, &[&alex["profile"], &vasya["profile"]]).await;
    let name = json!({"name": "Василий"});
    let route = "PATCH /v1/account";
    let (_, renamed) = call(&server.router, route, &device(&vasya), name).await;
    vasya["profile"] = renamed;
    until_online(&mut new, &[&alex["profile"], &vasya["profile"]]).await;

    assert_eq!(next(&mut old).await["type"], "groups");
    old.send(Message::text("ping")).await.unwrap();
    assert_eq!(old.next().await.unwrap().unwrap(), Message::text("pong"));
    // Windows closes the connection of a program that was closed.
    drop(old);
    until_online(&mut new, &[&alex["profile"]]).await;
}

#[tokio::test]
async fn whoever_has_lost_access_is_removed_from_the_call() {
    let rooms = Arc::new(Mutex::new(json!({})));
    let server = server_with(&livekit(rooms.clone()).await).await;
    let (group, code) = with_group(&server, "Alex").await;
    let vasya = register(&server.router, "Вася").await;
    let key = json!({"key": vasya["key"]});
    let lobby_code = format!("l1.{KEY}");
    let (_, leaked) = call(&server.router, "POST /v1/session", &lobby_code, key).await;
    let (own, guest) = (participant(&vasya, "1"), participant(&leaked, "2"));
    let stranger = json!({"identity": "someone", "name": "Вася", "joined_at_ms": "3"});
    *rooms.lock().unwrap() = json!({&group: [own, guest, stranger]});

    async fn until_left(rooms: &Mutex<Value>, group: &str, expected: Value) {
        for _ in 0..100 {
            if rooms.lock().unwrap()[group] == expected {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("{} instead of {expected}", rooms.lock().unwrap()[group]);
    }
    until_left(&rooms, &group, json!([own, guest])).await;
    let route = "POST /v1/account/key";
    call(&server.router, route, &device(&vasya), Value::Null).await;
    until_left(&rooms, &group, json!([own])).await;

    let codes = format!("dadis.lobby.v1, {code}");
    let mut socket = connect(&server, &codes).await.unwrap();
    send(&mut socket, json!({"type": "delete", "id": group})).await;
    until_left(&rooms, &group, json!([])).await;
}

#[tokio::test]
async fn a_signed_out_computer_hears_nothing_more_even_if_it_is_silent() {
    let server = server().await;
    let (mut talking, _) = join(&server, "Alex").await;
    let (mut silent, code) = join(&server, "Вася").await;
    next(&mut talking).await;
    next(&mut silent).await;
    call(&server.router, "DELETE /v1/session", &code, Value::Null).await;
    send(&mut talking, json!({"type": "create", "name": "Тайна"})).await;
    assert!(matches!(
        silent.next().await.unwrap().unwrap(),
        Message::Close(Some(frame)) if frame.reason == "signed_out"
    ));
}

#[tokio::test]
async fn many_connections_do_not_allow_more_commands() {
    let server = server().await;
    let missing = json!({"type": "delete", "id": "missing"});
    let mut codes = Vec::new();
    for name in ["Alex", "Вася"] {
        let (mut socket, _) = join(&server, name).await;
        next(&mut socket).await;
        for _ in 0..40 {
            send(&mut socket, missing.clone()).await;
            codes.push(next(&mut socket).await["code"].clone());
        }
    }
    assert!(codes[..60].iter().all(|code| code == "missing"));
    assert!(codes[60..].iter().all(|code| code == "rate_limited"));
}

#[tokio::test]
async fn an_unfinished_frame_cannot_take_much_memory() {
    let server = server().await;
    let (mut socket, _) = join(&server, "Alex").await;
    next(&mut socket).await;
    // Only the header of a frame that promises 1 MiB.
    let MaybeTlsStream::Plain(stream) = socket.get_mut() else {
        unreachable!()
    };
    let header = [0x82, 0xff, 0, 0, 0, 0, 0, 0x10, 0, 0, 1, 2, 3, 4];
    stream.write_all(&header).await.unwrap();
    let end = tokio::time::timeout(Duration::from_secs(5), socket.next()).await;
    let end = end.expect("the frame was not refused");
    assert!(!matches!(end, Some(Ok(Message::Text(_)))));
}

/// The body never ends. The clock of the test jumps ahead, so nobody really waits.
#[tokio::test(start_paused = true)]
async fn an_unfinished_request_is_refused_and_does_not_stay_open() {
    let server = server().await;
    let (group, code) = with_group(&server, "Alex").await;
    let send = async |route: &str, code: &str| {
        let (method, path) = route.split_once(' ').unwrap();
        let request = Request::builder()
            .method(method)
            .uri(path)
            .header(header::AUTHORIZATION, format!("Bearer {code}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from_stream(futures_util::stream::pending::<
                Result<&str, std::io::Error>,
            >()))
            .unwrap();
        let start = tokio::time::Instant::now();
        let response = server.router.clone().oneshot(request).await.unwrap();
        (response.status().as_u16(), start.elapsed().as_secs())
    };
    let messages = format!("POST /v1/groups/{group}/messages");
    let lobby_code = format!("l1.{KEY}");
    for (route, known, refused) in [
        ("POST /v1/account", &lobby_code, 403),
        ("POST /v1/session", &lobby_code, 403),
        ("PATCH /v1/account", &code, 401),
        (&messages, &code, 401),
    ] {
        assert_eq!(send(route, "l1.unknown").await, (refused, 0), "{route}");
        assert_eq!(send(route, known).await, (408, 10), "{route}");
    }
}
