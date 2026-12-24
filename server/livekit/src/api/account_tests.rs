//! Accounts over HTTP, and what a signed-in computer may do elsewhere.
use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio_tungstenite::tungstenite::Message;
use tower::ServiceExt;

use super::lobby_tests::{KEY, call, connect, device, next, register, send, server};

fn failure(code: &str) -> Value {
    json!({ "code": code })
}

#[tokio::test]
async fn a_second_computer_opens_the_same_account_with_its_key() {
    let server = server().await;
    let router = &server.router;
    let first = register(router, " Вася ").await;
    assert_eq!(first["profile"]["name"], "Вася");

    let lobby_code = format!("l1.{KEY}");
    let key = json!({"key": first["key"]});
    let (status, second) = call(router, "POST /v1/session", &lobby_code, key).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(second["profile"], first["profile"]);

    let name = json!({"name": "Василий"});
    let (status, renamed) = call(router, "PATCH /v1/account", &device(&second), name).await;
    assert_eq!(status, StatusCode::OK);
    let (_, shown) = call(router, "GET /v1/account", &device(&first), Value::Null).await;
    assert_eq!(shown, renamed);
    assert_eq!(
        shown,
        json!({"id": first["profile"]["id"], "name": "Василий"})
    );
}

#[tokio::test]
async fn refusals_have_a_status_and_a_code() {
    let server = server().await;
    let lobby_code = format!("l1.{KEY}");
    let person = register(&server.router, "Вася").await;
    let own = device(&person);
    let wrong = "l1.wrong-lobby-key-1";
    let new = json!({"name": "Петя"});
    for (route, code, body, status, error) in [
        ("POST /v1/account", wrong, new.clone(), 403, "invalid_code"),
        // A person may not create accounts for others with their own key.
        ("POST /v1/account", &own, new, 403, "invalid_code"),
        (
            "POST /v1/account",
            &lobby_code,
            json!({"name": "ВАСЯ"}),
            409,
            "name_taken",
        ),
        (
            "PATCH /v1/account",
            &own,
            json!({"name": " "}),
            400,
            "invalid_name",
        ),
        (
            "POST /v1/session",
            &lobby_code,
            json!({"key": "DADIS"}),
            401,
            "invalid_key",
        ),
        (
            "GET /v1/account",
            "u1.unknown",
            Value::Null,
            401,
            "signed_out",
        ),
        (
            "GET /v1/account",
            &lobby_code,
            Value::Null,
            401,
            "signed_out",
        ),
        (
            "POST /v1/account/key",
            "u1.unknown",
            Value::Null,
            401,
            "signed_out",
        ),
    ] {
        let answer = call(&server.router, route, code, body).await;
        assert_eq!(answer.0, status, "{route}");
        assert_eq!(answer.1, failure(error), "{route}");
    }
}

#[tokio::test]
async fn a_replaced_key_ends_the_lobby_on_other_computers() {
    let server = server().await;
    let router = &server.router;
    let first = register(router, "Вася").await;
    let lobby_code = format!("l1.{KEY}");
    let key = json!({"key": first["key"]});
    let (_, second) = call(router, "POST /v1/session", &lobby_code, key.clone()).await;

    let codes = |account| format!("dadis.lobby.v1, {}", device(account));
    let mut other = connect(&server, &codes(&first)).await.unwrap();
    let mut own = connect(&server, &codes(&second)).await.unwrap();
    next(&mut other).await;
    next(&mut own).await;

    let (_, fresh) = call(
        router,
        "POST /v1/account/key",
        &device(&second),
        Value::Null,
    )
    .await;
    assert_ne!(fresh["key"], first["key"]);
    let (status, _) = call(router, "POST /v1/session", &lobby_code, key).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    own.send(Message::text("ping")).await.unwrap();
    assert_eq!(own.next().await.unwrap().unwrap(), Message::text("pong"));
    other.send(Message::text("ping")).await.unwrap();
    assert!(matches!(
        other.next().await.unwrap().unwrap(),
        Message::Close(Some(frame)) if frame.reason == "signed_out"
    ));
}

#[tokio::test]
async fn a_signed_out_computer_loses_access_at_once() {
    let server = server().await;
    let code = device(&register(&server.router, "Вася").await);
    let (status, _) = call(&server.router, "DELETE /v1/session", &code, Value::Null).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let codes = format!("dadis.lobby.v1, {code}");
    let refused = connect(&server, &codes).await.err();
    assert_eq!(refused, Some(StatusCode::FORBIDDEN));
}

#[tokio::test]
async fn friends_see_the_name_of_the_account_in_a_call() {
    let server = server().await;
    let person = register(&server.router, "Вася").await;
    let codes = format!("dadis.lobby.v1, {}", device(&person));
    let mut socket = connect(&server, &codes).await.unwrap();
    next(&mut socket).await;
    send(&mut socket, json!({"type": "create", "name": "da"})).await;
    let list = next(&mut socket).await;
    let group = list["groups"][0]["id"].as_str().unwrap();

    // Whatever name the request contains, it cannot pretend to be someone else.
    let path = format!("GET /api/token?room={group}&name=Admin");
    let (_, access) = call(&server.router, &path, &device(&person), Value::Null).await;
    let payload = access["token"].as_str().unwrap().split('.').nth(1).unwrap();
    let claims: Value = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(payload).unwrap()).unwrap();
    assert_eq!(claims["name"], "Вася");
    let id = person["profile"]["id"].as_str().unwrap();
    assert!(
        claims["sub"]
            .as_str()
            .unwrap()
            .starts_with(&format!("{id}#"))
    );
}

#[tokio::test]
async fn the_desktop_app_may_send_account_requests() {
    let server = server().await;
    let preflight = |origin: &str| {
        Request::builder()
            .method("OPTIONS")
            .uri("/v1/account")
            .header(header::ORIGIN, origin)
            .header(header::ACCESS_CONTROL_REQUEST_METHOD, "PATCH")
            .header(
                header::ACCESS_CONTROL_REQUEST_HEADERS,
                "authorization,content-type",
            )
            .body(Body::empty())
            .unwrap()
    };
    let send = async |origin| {
        server
            .router
            .clone()
            .oneshot(preflight(origin))
            .await
            .unwrap()
    };
    let allowed = send("http://tauri.localhost").await;
    let headers = allowed.headers();
    assert_eq!(
        headers[header::ACCESS_CONTROL_ALLOW_ORIGIN],
        "http://tauri.localhost"
    );
    let methods = headers[header::ACCESS_CONTROL_ALLOW_METHODS]
        .to_str()
        .unwrap();
    assert!(methods.contains("PATCH") && methods.contains("DELETE"));
    let refused = send("https://example.test").await;
    assert!(
        !refused
            .headers()
            .contains_key(header::ACCESS_CONTROL_ALLOW_ORIGIN)
    );

    let request = Request::post("/v1/account")
        .header(header::AUTHORIZATION, format!("Bearer l1.{KEY}"))
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(json!({"name": "Вася"}).to_string()))
        .unwrap();
    let response = server.router.clone().oneshot(request).await.unwrap();
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    assert!(to_bytes(response.into_body(), 1024).await.is_ok());
}
