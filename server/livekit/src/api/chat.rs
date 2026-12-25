//! Reading and writing the chat of a group. Everyone with an account may do both, also without
//! being in the call.
use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{delete, get},
};
use dadis_protocol::chat::{ChatFailure, ChatMessage, ErrorCode, MessagePage, NewMessage};
use serde::Deserialize;

use super::{App, Friend, Private};

type Friends = State<Arc<App>>;
type Answer<T> = Result<Private<T>, Failure>;

/// Enough for the longest text in JSON, where one character can take up to 12 bytes.
const BODY_LIMIT: usize = 32 * 1024;

pub(super) fn routes(app: Arc<App>) -> Router {
    Router::new()
        .route("/v1/groups/{group}/messages", get(read).post(write))
        .route("/v1/groups/{group}/messages/{id}", delete(remove))
        .layer(DefaultBodyLimit::max(BODY_LIMIT))
        .with_state(app)
}

struct Failure(ErrorCode);

impl From<ErrorCode> for Failure {
    fn from(code: ErrorCode) -> Self {
        Self(code)
    }
}

impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        let status = match self.0 {
            ErrorCode::InvalidMessage => StatusCode::BAD_REQUEST,
            ErrorCode::SignedOut => StatusCode::UNAUTHORIZED,
            ErrorCode::NotYours => StatusCode::FORBIDDEN,
            ErrorCode::Missing => StatusCode::NOT_FOUND,
            ErrorCode::RateLimited => StatusCode::TOO_MANY_REQUESTS,
            ErrorCode::Server => StatusCode::INTERNAL_SERVER_ERROR,
        };
        (status, Private(ChatFailure { code: self.0 })).into_response()
    }
}

async fn check(app: &App, group: &str) -> Result<(), ErrorCode> {
    match app.lobby.contains(group).await {
        true => Ok(()),
        false => Err(ErrorCode::Missing),
    }
}

#[derive(Deserialize)]
struct PageQuery {
    before: Option<u32>,
}

async fn read(
    State(app): Friends,
    Friend(person): Friend,
    Path(group): Path<String>,
    Query(PageQuery { before }): Query<PageQuery>,
) -> Answer<MessagePage> {
    check(&app, &group).await?;
    Ok(Private(app.chat.read(&person, &group, before)?))
}

async fn write(
    State(app): Friends,
    Friend(person): Friend,
    Path(group): Path<String>,
    Json(message): Json<NewMessage>,
) -> Answer<ChatMessage> {
    check(&app, &group).await?;
    Ok(Private(app.chat.write(&person, &group, message)?))
}

async fn remove(
    State(app): Friends,
    Friend(person): Friend,
    Path((group, id)): Path<(String, String)>,
) -> Result<StatusCode, Failure> {
    check(&app, &group).await?;
    app.chat.delete(&person, &group, &id)?;
    Ok(StatusCode::NO_CONTENT)
}
