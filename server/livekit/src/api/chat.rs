//! Reading and writing the chat of a group. Everyone with an account may do both, also without
//! being in the call.
use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{delete, get},
};
use dadis_protocol::{
    account,
    account::Profile,
    chat::{ChatFailure, ChatMessage, ErrorCode, MessagePage, NewMessage},
};
use serde::Deserialize;

use super::{App, Private, person};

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

/// Who asks, if the group exists.
async fn admit(app: &App, headers: &HeaderMap, group: &str) -> Result<Profile, ErrorCode> {
    let person = person(app, headers).map_err(|code| match code {
        account::ErrorCode::SignedOut => ErrorCode::SignedOut,
        _ => ErrorCode::Server,
    })?;
    match app.lobby.contains(group).await {
        true => Ok(person),
        false => Err(ErrorCode::Missing),
    }
}

#[derive(Deserialize)]
struct PageQuery {
    before: Option<u32>,
}

async fn read(
    State(app): Friends,
    Path(group): Path<String>,
    Query(PageQuery { before }): Query<PageQuery>,
    headers: HeaderMap,
) -> Answer<MessagePage> {
    let person = admit(&app, &headers, &group).await?;
    Ok(Private(app.chat.read(&person, &group, before)?))
}

async fn write(
    State(app): Friends,
    Path(group): Path<String>,
    headers: HeaderMap,
    Json(message): Json<NewMessage>,
) -> Answer<ChatMessage> {
    let person = admit(&app, &headers, &group).await?;
    Ok(Private(app.chat.write(&person, &group, message)?))
}

async fn remove(
    State(app): Friends,
    Path((group, id)): Path<(String, String)>,
    headers: HeaderMap,
) -> Result<StatusCode, Failure> {
    let person = admit(&app, &headers, &group).await?;
    app.chat.delete(&person, &group, &id)?;
    Ok(StatusCode::NO_CONTENT)
}
