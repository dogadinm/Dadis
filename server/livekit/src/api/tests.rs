use super::{Config, Profile, routes};
use std::sync::Arc;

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

const KEY: &str = "dadis-test";
const SECRET: &str = "synthetic-only-livekit-signing-secret";
const URL: &str = "wss://livekit.example.test";

fn app(secret: &str) -> Router {
    app_with_profile(secret, Profile::Development)
}

fn app_with_profile(secret: &str, profile: Profile) -> Router {
    routes(Arc::new(Config {
        profile,
        api_key: KEY.into(),
        api_secret: secret.into(),
        livekit_url: URL.into(),
        server_addr: "127.0.0.1:0".into(),
        web_dir: None,
        lobby: None,
    }))
    .unwrap()
}

async fn get_from(router: &Router, path: &str, origin: &str) -> Response {
    router
        .clone()
        .oneshot(
            Request::get(path)
                .header(header::ORIGIN, origin)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap()
}

#[tokio::test]
async fn token_cors_allows_desktop_origins_and_limits_vite_to_development() {
    let path = token_path("room", "guest");
    for profile in [Profile::Development, Profile::Production] {
        let router = app_with_profile(SECRET, profile);
        for origin in [
            "http://tauri.localhost",
            "https://tauri.localhost",
            "tauri://localhost",
        ] {
            let response = get_from(&router, &path, origin).await;
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(
                response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
                origin
            );
            assert!(
                !response
                    .headers()
                    .contains_key(header::ACCESS_CONTROL_ALLOW_CREDENTIALS)
            );
        }
        for origin in ["http://127.0.0.1:1420", "http://localhost:1420"] {
            let response = get_from(&router, &path, origin).await;
            let allowed = response.headers().get(header::ACCESS_CONTROL_ALLOW_ORIGIN);
            if profile == Profile::Development {
                assert_eq!(allowed.unwrap(), origin);
            } else {
                assert!(allowed.is_none());
            }
        }
    }
}

#[tokio::test]
async fn cors_does_not_grant_untrusted_origins_or_other_routes() {
    let router = app(SECRET);
    let path = token_path("room", "guest");
    for origin in [
        "null",
        "https://example.test",
        "http://tauri.localhost.example.test",
        "http://localhost:5173",
    ] {
        let response = get_from(&router, &path, origin).await;
        assert!(
            !response
                .headers()
                .contains_key(header::ACCESS_CONTROL_ALLOW_ORIGIN)
        );
    }
    let response = get_from(&router, "/api/unknown", "http://tauri.localhost").await;
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    assert!(
        !response
            .headers()
            .contains_key(header::ACCESS_CONTROL_ALLOW_ORIGIN)
    );
}

#[tokio::test]
async fn token_preflight_advertises_get_only() {
    let origin = "http://tauri.localhost";
    let request = Request::builder()
        .method("OPTIONS")
        .uri("/api/token")
        .header(header::ORIGIN, origin)
        .header(header::ACCESS_CONTROL_REQUEST_METHOD, "GET")
        .body(Body::empty())
        .unwrap();
    let response = app(SECRET).oneshot(request).await.unwrap();
    assert!(response.status().is_success());
    assert_eq!(
        response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
        origin
    );
    assert_eq!(
        response.headers()[header::ACCESS_CONTROL_ALLOW_METHODS],
        "GET"
    );
}

async fn get(router: &Router, path: &str) -> Response {
    router
        .clone()
        .oneshot(Request::get(path).body(Body::empty()).unwrap())
        .await
        .unwrap()
}

fn token_path(room: &str, name: &str) -> String {
    let query = serde_urlencoded::to_string([("room", room), ("name", name)]).unwrap();
    format!("/api/token?{query}")
}

async fn issue_token(router: &Router, room: &str, name: &str) -> String {
    let response = get(router, &token_path(room, name)).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CONTENT_TYPE], "application/json");
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let body = to_bytes(response.into_body(), 8192).await.unwrap();
    let data: Value = serde_json::from_slice(&body).unwrap();
    let token = data["token"].as_str().unwrap();
    assert_eq!(data, json!({"token": token, "url": URL}));
    token.to_owned()
}

fn claims(token: &str) -> Value {
    let key = DecodingKey::from_secret(SECRET.as_bytes()).unwrap();
    let mut validation = Validation::new(Algorithm::HS256);
    validation.validate_nbf = true;
    validation.leeway = 0;
    decode::<Value>(token, &key, &validation).unwrap().claims
}

#[tokio::test]
async fn token_allows_only_the_requested_room_and_expires_in_six_hours() {
    let before = get_current_timestamp();
    let token = issue_token(&app(SECRET), "  Team & Friends + 1  ", "  Игрок  ").await;
    let after = get_current_timestamp();
    let jwt = claims(&token);
    let issued = jwt["nbf"].as_u64().unwrap();

    assert!((before..=after).contains(&issued));
    assert_eq!(jwt["exp"], issued + 6 * 60 * 60);
    assert_eq!(jwt["iss"], KEY);
    assert_eq!(jwt["name"], "Игрок");
    assert!(!jwt["sub"].as_str().unwrap().is_empty());
    assert_eq!(
        jwt["video"],
        json!({
            "room": "Team & Friends + 1",
            "roomJoin": true,
            "canPublish": true,
            "canSubscribe": true,
        })
    );
}

#[tokio::test]
async fn repeated_display_names_have_distinct_participant_identities() {
    let router = app(SECRET);
    let first = claims(&issue_token(&router, "club", "Alex").await);
    let second = claims(&issue_token(&router, "club", "Alex").await);
    assert_ne!(first["sub"], second["sub"]);
}

#[tokio::test]
async fn token_signature_rejects_a_different_secret() {
    let token = issue_token(&app(SECRET), "club", "Alex").await;
    let other_key = DecodingKey::from_secret(b"unrelated-test-key").unwrap();
    let validation = Validation::new(Algorithm::HS256);
    let err = decode::<Value>(&token, &other_key, &validation).unwrap_err();
    assert_eq!(err.into_kind(), ErrorKind::InvalidSignature);
}

#[tokio::test]
async fn accepts_unicode_limits_after_trimming() {
    let room = "Ж".repeat(64);
    let name = "🎧".repeat(32);
    let token = issue_token(&app(SECRET), &format!(" {room} "), &format!(" {name} ")).await;
    let jwt = claims(&token);
    assert_eq!(jwt["video"]["room"], room);
    assert_eq!(jwt["name"], name);
}

#[tokio::test]
async fn rejects_values_one_character_over_either_limit() {
    let router = app(SECRET);
    for path in [
        token_path(&"Ж".repeat(65), "Alex"),
        token_path("club", &"🎧".repeat(33)),
    ] {
        assert_eq!(get(&router, &path).await.status(), StatusCode::BAD_REQUEST);
    }
}

#[tokio::test]
async fn rejects_missing_blank_or_duplicate_parameters() {
    let router = app(SECRET);
    for query in [
        "",
        "room=club",
        "name=Alex",
        "room=&name=Alex",
        "room=club&name=",
        "room=%09+&name=Alex",
        "room=club&name=%20+",
        "room=a&room=b&name=Alex",
        "room=club&name=Alex&name=Max",
    ] {
        let response = get(&router, &format!("/api/token?{query}")).await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{query}");
    }
}

#[tokio::test]
async fn api_rejects_unknown_paths_and_post_requests() {
    let router = app(SECRET);
    assert_eq!(
        get(&router, "/api/unknown").await.status(),
        StatusCode::NOT_FOUND
    );
    let post = Request::post(token_path("club", "Alex"))
        .body(Body::empty())
        .unwrap();
    let response = router.oneshot(post).await.unwrap();
    assert_eq!(response.status(), StatusCode::METHOD_NOT_ALLOWED);
}

#[tokio::test]
async fn invalid_signing_key_returns_a_generic_error() {
    // Bypass startup checks to exercise the handler's signing error path.
    let response = get(&app(""), &token_path("club", "Alex")).await;
    assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
    let body = to_bytes(response.into_body(), 1024).await.unwrap();
    assert_eq!(std::str::from_utf8(&body).unwrap(), "внутренняя ошибка");
}
