//! Only friends may download the app, because their lobby code is inside.
use axum::http::StatusCode;
use serde_json::{Value, json};

use super::lobby_tests::{KEY, call, device, register, server};

const LATEST: &str = "GET /v1/updates/latest.json";
const INSTALLER: &str = "GET /v1/updates/files/Dadis.exe";

#[tokio::test]
async fn friends_get_the_latest_version() {
    let server = server().await;
    let router = &server.router;
    let lobby_code = format!("l1.{KEY}");
    let computer = device(&register(router, "Вася").await);
    let (status, _) = call(router, LATEST, &lobby_code, Value::Null).await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let updates = server.dir.join("updates");
    std::fs::create_dir(&updates).unwrap();
    std::fs::write(updates.join("latest.json"), r#"{"version":"1.2.3"}"#).unwrap();
    std::fs::write(updates.join("Dadis.exe"), "7").unwrap();
    for code in [&lobby_code, &computer] {
        let (status, latest) = call(router, LATEST, code, Value::Null).await;
        assert_eq!(
            (status, latest),
            (StatusCode::OK, json!({"version": "1.2.3"}))
        );
        let (status, installer) = call(router, INSTALLER, code, Value::Null).await;
        assert_eq!((status, installer), (StatusCode::OK, json!(7)));
        // The folder with accounts is next to this one.
        for path in ["../dadis.db", "%2e%2e/dadis.db", "..%5Cdadis.db", ""] {
            let route = format!("GET /v1/updates/files/{path}");
            let (status, _) = call(router, &route, code, Value::Null).await;
            assert_ne!(status, StatusCode::OK, "{path}");
        }
    }

    let gone = call(router, "DELETE /v1/session", &computer, Value::Null).await;
    assert_eq!(gone.0, StatusCode::NO_CONTENT);
    for code in ["", "l1.wrong-lobby-key-1", "u1.unknown", &computer] {
        for route in [LATEST, INSTALLER] {
            let (status, _) = call(router, route, code, Value::Null).await;
            assert_eq!(status, StatusCode::FORBIDDEN, "{route}");
        }
    }
}
