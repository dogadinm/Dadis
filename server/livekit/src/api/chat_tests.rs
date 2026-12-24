//! The chat over HTTP, and its news over the connection of the lobby.
use axum::http::StatusCode;
use serde_json::{Value, json};
use uuid::Uuid;

use super::lobby_tests::{
    API_SECRET, call, connect_with, device, next, register, router, send, server, with_group,
};
use crate::config::Profile;

#[tokio::test]
async fn everyone_reads_a_message_and_only_new_clients_hear_about_it() {
    let server = server().await;
    let (group, alex) = with_group(&server, "Alex").await;
    let account = register(&server.router, "Боб").await;
    let bob = device(&account);
    let codes = format!("dadis.lobby.v1, {bob}");
    let mut old = connect_with(&server, &codes, "name=Bob").await.unwrap();
    let mut new = connect_with(&server, &codes, "name=Bob&chat=1")
        .await
        .unwrap();
    next(&mut old).await;
    next(&mut new).await;

    let messages = format!("/v1/groups/{group}/messages");
    let id = Uuid::new_v4().to_string();
    let body = json!({"id": id, "text": "Привет\nвсем"});
    let (status, written) = call(&server.router, &format!("POST {messages}"), &alex, body).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(written["author"]["name"], "Alex");
    let event = json!({"type": "message", "group": group, "message": written});
    assert_eq!(next(&mut new).await, event);

    let (status, page) = call(
        &server.router,
        &format!("GET {messages}"),
        &bob,
        Value::Null,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let me = &account["profile"]["id"];
    assert_eq!(
        page,
        json!({"me": me, "messages": [written], "more": false})
    );
    let earlier = format!("GET {messages}?before={}", written["number"]);
    let (_, page) = call(&server.router, &earlier, &bob, Value::Null).await;
    assert_eq!(page["messages"], json!([]));

    let one = format!("DELETE {messages}/{id}");
    let (status, answer) = call(&server.router, &one, &bob, Value::Null).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(answer, json!({"code": "not_yours"}));
    let (status, _) = call(&server.router, &one, &alex, Value::Null).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let event = json!({"type": "removed", "group": group, "id": id});
    assert_eq!(next(&mut new).await, event);

    // The next thing that an older client hears is the change of the list.
    send(&mut old, json!({"type": "create", "name": "Ещё"})).await;
    assert_eq!(next(&mut old).await["type"], "groups");
}

#[tokio::test]
async fn refusals_have_a_status_and_a_code() {
    let server = server().await;
    let (group, alex) = with_group(&server, "Alex").await;
    let long = "a".repeat(2001);
    let id = Uuid::new_v4().to_string();
    for (group, code, body, status, error) in [
        (
            &*group,
            "u1.unknown",
            json!({"id": id, "text": "a"}),
            401,
            "signed_out",
        ),
        (
            "unknown",
            &alex,
            json!({"id": id, "text": "a"}),
            404,
            "missing",
        ),
        (
            &group,
            &alex,
            json!({"id": id, "text": " "}),
            400,
            "invalid_message",
        ),
        (
            &group,
            &alex,
            json!({"id": id, "text": long}),
            400,
            "invalid_message",
        ),
        (
            &group,
            &alex,
            json!({"id": "1", "text": "a"}),
            400,
            "invalid_message",
        ),
    ] {
        let route = format!("POST /v1/groups/{group}/messages");
        let (answered, answer) = call(&server.router, &route, code, body).await;
        assert_eq!(answered.as_u16(), status, "{error}");
        assert_eq!(answer, json!({"code": error}));
    }
    // The longest allowed text fits into the limit of a request.
    let route = format!("POST /v1/groups/{group}/messages");
    let body = json!({"id": id, "text": "🎧".repeat(2000)});
    let (status, _) = call(&server.router, &route, &alex, body).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn a_deleted_group_closes_its_chat_and_keeps_the_messages_for_the_owner() {
    let server = server().await;
    let (group, alex) = with_group(&server, "Alex").await;
    let route = format!("POST /v1/groups/{group}/messages");
    let body = json!({"id": Uuid::new_v4().to_string(), "text": "важное"});
    assert_eq!(
        call(&server.router, &route, &alex, body).await.0,
        StatusCode::OK
    );
    let codes = format!("dadis.lobby.v1, {alex}");
    let mut socket = connect_with(&server, &codes, "chat=1").await.unwrap();
    next(&mut socket).await;
    send(&mut socket, json!({"type": "delete", "id": group})).await;
    assert_eq!(next(&mut socket).await["groups"], json!([]));
    let read = format!("GET /v1/groups/{group}/messages");
    let (status, answer) = call(&server.router, &read, &alex, Value::Null).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(answer, json!({"code": "missing"}));

    // What the command restore-group does. A server that starts later sees the group again.
    let db = crate::database::Database::open_existing(&server.dir).unwrap();
    crate::groups::show(&db.lock(), &group, "da").unwrap();
    let restarted = router(&server.dir, Profile::Production, API_SECRET);
    let (status, page) = call(&restarted, &read, &alex, Value::Null).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(page["messages"][0]["text"], "важное");
}
