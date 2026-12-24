//! Creating accounts, signing in and out. A new computer proves with the lobby code that it may
//! come in at all. After that its device key is enough, here and everywhere else.
use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use dadis_core::access::{account_key, lobby_key};
use dadis_protocol::account::{
    AccountFailure, AccountKey, AccountName, ErrorCode, Profile, SignedIn,
};
use serde::Serialize;

use super::{Members, text};

type Friends = State<Arc<Members>>;
type Answer<T> = Result<Private<T>, Failure>;

pub(super) fn routes(members: Arc<Members>) -> Router {
    Router::new()
        .route("/v1/account", get(show).post(create).patch(rename))
        .route("/v1/account/key", post(replace_key))
        .route("/v1/session", post(sign_in).delete(sign_out))
        .layer(DefaultBodyLimit::max(1024))
        .with_state(members)
}

/// Answers may contain keys.
struct Private<T>(T);

impl<T: Serialize> IntoResponse for Private<T> {
    fn into_response(self) -> Response {
        ([(header::CACHE_CONTROL, "no-store")], Json(self.0)).into_response()
    }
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
            ErrorCode::InvalidName => StatusCode::BAD_REQUEST,
            ErrorCode::NameTaken | ErrorCode::Limit => StatusCode::CONFLICT,
            ErrorCode::InvalidKey | ErrorCode::SignedOut => StatusCode::UNAUTHORIZED,
            ErrorCode::InvalidCode => StatusCode::FORBIDDEN,
            ErrorCode::RateLimited => StatusCode::TOO_MANY_REQUESTS,
            ErrorCode::Server => StatusCode::INTERNAL_SERVER_ERROR,
        };
        (status, Private(AccountFailure { code: self.0 })).into_response()
    }
}

/// Let in a computer without an account yet, if it knows the lobby code.
fn admit(members: &Members, headers: &HeaderMap) -> Result<(), ErrorCode> {
    let code = text(headers, header::AUTHORIZATION);
    if !lobby_key::allowed_bearer(code, members.lobby.key()) {
        tracing::warn!("отказано во входе: неверный код лобби");
        return Err(ErrorCode::InvalidCode);
    }
    members.accounts.allow_attempt()
}

fn device(headers: &HeaderMap) -> Result<&str, ErrorCode> {
    account_key::bearer(text(headers, header::AUTHORIZATION)).ok_or(ErrorCode::SignedOut)
}

async fn create(
    State(members): Friends,
    headers: HeaderMap,
    Json(AccountName { name }): Json<AccountName>,
) -> Answer<SignedIn> {
    admit(&members, &headers)?;
    Ok(Private(members.accounts.create(&name)?))
}

async fn sign_in(
    State(members): Friends,
    headers: HeaderMap,
    Json(AccountKey { key }): Json<AccountKey>,
) -> Answer<SignedIn> {
    admit(&members, &headers)?;
    Ok(Private(members.accounts.sign_in(&key)?))
}

async fn show(State(members): Friends, headers: HeaderMap) -> Answer<Profile> {
    Ok(Private(members.accounts.find(device(&headers)?)?))
}

async fn rename(
    State(members): Friends,
    headers: HeaderMap,
    Json(AccountName { name }): Json<AccountName>,
) -> Answer<Profile> {
    Ok(Private(members.accounts.rename(device(&headers)?, &name)?))
}

async fn replace_key(State(members): Friends, headers: HeaderMap) -> Answer<AccountKey> {
    let key = members.accounts.replace_key(device(&headers)?)?;
    Ok(Private(AccountKey { key }))
}

async fn sign_out(State(members): Friends, headers: HeaderMap) -> Result<StatusCode, Failure> {
    members.accounts.sign_out(device(&headers)?)?;
    Ok(StatusCode::NO_CONTENT)
}
