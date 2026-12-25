//! Room tokens: what is inside, and which pages may ask for them.
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
    response::Response,
};
use jsonwebtoken::{
    Algorithm, DecodingKey, Validation, decode, errors::ErrorKind, get_current_timestamp,
};
use serde_json::{Value, json};
use tower::ServiceExt;

use super::lobby_tests::{
    API_KEY, API_SECRET, KEY, LIVEKIT_URL, Server, call, device, register, router, server,
    with_group,
};
use crate::config::Profile;

const ALLOWED: header::HeaderName = header::ACCESS_CONTROL_ALLOW_ORIGIN;

/// A request of a page. Without an account the answer is a refusal, but it has the same headers.
async fn from_page(router: &Router, path: &str, origin: &str) -> Response {
    let request = Request::get(path)
        .header(header::ORIGIN, origin)
        .body(Body::empty())
        .unwrap();
    router.clone().oneshot(request).await.unwrap()
}

#[tokio::test]
async fn only_dadis_may_read_tokens_and_vite_only_in_development() {
    let server = server().await;
    for profile in [Profile::Development, Profile::Production] {
        let router = router(&server.dir, profile, API_SECRET);
        for origin in [
            "http://tauri.localhost",
            "https://tauri.localhost",
            "tauri://localhost",
        ] {
            let response = from_page(&router, "/api/token?room=da", origin).await;
            assert_eq!(response.headers()[ALLOWED], origin);
            assert!(
                !response
                    .headers()
                    .contains_key(header::ACCESS_CONTROL_ALLOW_CREDENTIALS)
            );
        }
        for origin in ["http://127.0.0.1:1420", "http://localhost:1420"] {
            let response = from_page(&router, "/api/token?room=da", origin).await;
            let allowed = response.headers().get(ALLOWED);
            if profile == Profile::Development {
                assert_eq!(allowed.unwrap(), origin);
            } else {
                assert!(allowed.is_none());
            }
        }
        for origin in [
            "null",
            "https://example.test",
            "http://tauri.localhost.example.test",
            "http://localhost:5173",
        ] {
            let response = from_page(&router, "/api/token?room=da", origin).await;
            assert!(!response.headers().contains_key(ALLOWED));
        }
        let response = from_page(&router, "/api/unknown", "http://tauri.localhost").await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        assert!(!response.headers().contains_key(ALLOWED));
    }
}

#[tokio::test]
async fn token_preflight_allows_only_get_with_a_key() {
    let origin = "http://tauri.localhost";
    let request = Request::builder()
        .method("OPTIONS")
        .uri("/api/token")
        .header(header::ORIGIN, origin)
        .header(header::ACCESS_CONTROL_REQUEST_METHOD, "GET")
        .header(header::ACCESS_CONTROL_REQUEST_HEADERS, "authorization")
        .body(Body::empty())
        .unwrap();
    let response = server()
        .await
        .router
        .clone()
        .oneshot(request)
        .await
        .unwrap();
    assert!(response.status().is_success());
    let headers = response.headers();
    assert_eq!(headers[ALLOWED], origin);
    assert_eq!(headers[header::ACCESS_CONTROL_ALLOW_METHODS], "GET");
    assert_eq!(
        headers[header::ACCESS_CONTROL_ALLOW_HEADERS],
        "authorization"
    );
}

async fn issue_token(server: &Server, group: &str, code: &str) -> String {
    let request = Request::get(format!("/api/token?room={group}"))
        .header(header::AUTHORIZATION, format!("Bearer {code}"))
        .body(Body::empty())
        .unwrap();
    let response = server.router.clone().oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CONTENT_TYPE], "application/json");
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let body = to_bytes(response.into_body(), 8192).await.unwrap();
    let data: Value = serde_json::from_slice(&body).unwrap();
    let token = data["token"].as_str().unwrap();
    assert_eq!(data, json!({"token": token, "url": LIVEKIT_URL}));
    token.to_owned()
}

fn claims(token: &str) -> Value {
    let key = DecodingKey::from_secret(API_SECRET.as_bytes()).unwrap();
    let mut validation = Validation::new(Algorithm::HS256);
    validation.validate_nbf = true;
    validation.leeway = 0;
    decode::<Value>(token, &key, &validation).unwrap().claims
}

#[tokio::test]
async fn token_allows_only_the_voice_in_one_group_for_a_short_time() {
    let server = server().await;
    let (group, code) = with_group(&server, "Игрок").await;
    let before = get_current_timestamp();
    let token = issue_token(&server, &group, &code).await;
    let after = get_current_timestamp();
    let jwt = claims(&token);
    let issued = jwt["nbf"].as_u64().unwrap();

    assert!((before..=after).contains(&issued));
    assert_eq!(jwt["exp"], issued + 10 * 60);
    assert_eq!(jwt["iss"], API_KEY);
    assert_eq!(jwt["name"], "Игрок");
    assert_eq!(
        jwt["video"],
        json!({
            "room": group,
            "roomJoin": true,
            "canPublish": true,
            "canSubscribe": true,
            "canPublishSources": ["microphone"],
            "canPublishData": false,
        })
    );

    let other_key = DecodingKey::from_secret(b"unrelated-test-key").unwrap();
    let err = decode::<Value>(&token, &other_key, &Validation::new(Algorithm::HS256)).unwrap_err();
    assert_eq!(err.into_kind(), ErrorKind::InvalidSignature);
}

#[tokio::test]
async fn one_person_can_join_from_two_computers_but_once_from_each() {
    let server = server().await;
    let (group, _) = with_group(&server, "Alex").await;
    let account = register(&server.router, "Bob").await;
    let key = json!({"key": account["key"]});
    let lobby_code = format!("l1.{KEY}");
    let (_, second) = call(&server.router, "POST /v1/session", &lobby_code, key).await;
    let (first, second) = (device(&account), device(&second));
    let mut identities = Vec::new();
    for code in [&first, &first, &second] {
        identities.push(claims(&issue_token(&server, &group, code).await)["sub"].clone());
    }
    assert_eq!(identities[0], identities[1]);
    assert_ne!(identities[0], identities[2]);
}

#[tokio::test]
async fn unclear_requests_are_refused() {
    let server = server().await;
    let (group, code) = with_group(&server, "Alex").await;
    for (route, status) in [
        ("GET /api/token", StatusCode::BAD_REQUEST),
        ("GET /api/token?name=Alex", StatusCode::BAD_REQUEST),
        ("GET /api/token?room=a&room=b", StatusCode::BAD_REQUEST),
        ("GET /api/token?room=", StatusCode::NOT_FOUND),
        ("GET /api/unknown", StatusCode::NOT_FOUND),
        (
            &format!("POST /api/token?room={group}"),
            StatusCode::METHOD_NOT_ALLOWED,
        ),
    ] {
        let answer = call(&server.router, route, &code, Value::Null).await;
        assert_eq!(answer.0, status, "{route}");
    }
}

#[tokio::test]
async fn invalid_signing_key_returns_a_generic_error() {
    let server = server().await;
    let (group, code) = with_group(&server, "Alex").await;
    // Bypass startup checks to exercise the handler's signing error path.
    let router = router(&server.dir, Profile::Production, "");
    let request = Request::get(format!("/api/token?room={group}"))
        .header(header::AUTHORIZATION, format!("Bearer {code}"))
        .body(Body::empty())
        .unwrap();
    let response = router.oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
    let body = to_bytes(response.into_body(), 1024).await.unwrap();
    assert_eq!(std::str::from_utf8(&body).unwrap(), "внутренняя ошибка");
}
