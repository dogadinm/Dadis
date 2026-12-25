//! Creating accounts, signing in and out. A new computer proves with the lobby code that it may
//! come in at all. After that its device key is enough, here and everywhere else.
use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, FromRequestParts, State},
    http::{HeaderMap, StatusCode, header, request::Parts},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use dadis_core::access::lobby_key;
use dadis_protocol::account::{
    AccountFailure, AccountKey, AccountName, ErrorCode, Profile, SignedIn,
};

use super::{App, Friend, Private, device, text};

type Friends = State<Arc<App>>;
type Answer<T> = Result<Private<T>, Failure>;

pub(super) fn routes(app: Arc<App>) -> Router {
    Router::new()
        .route("/v1/account", get(show).post(create).patch(rename))
        .route("/v1/account/key", post(replace_key))
        .route("/v1/session", post(sign_in).delete(sign_out))
        .layer(DefaultBodyLimit::max(1024))
        .with_state(app)
}

pub(super) struct Failure(ErrorCode);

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

/// A computer without an account yet that knows the lobby code. Like `Friend`, it is checked before
/// the body.
struct Newcomer;

impl FromRequestParts<Arc<App>> for Newcomer {
    type Rejection = Failure;

    async fn from_request_parts(parts: &mut Parts, app: &Arc<App>) -> Result<Self, Failure> {
        let code = text(&parts.headers, header::AUTHORIZATION);
        if !lobby_key::allowed_bearer(code, app.lobby.key()) {
            tracing::warn!("отказано во входе: неверный код лобби");
            return Err(ErrorCode::InvalidCode.into());
        }
        app.accounts.allow_attempt()?;
        Ok(Self)
    }
}

async fn create(
    State(app): Friends,
    _: Newcomer,
    Json(AccountName { name }): Json<AccountName>,
) -> Answer<SignedIn> {
    Ok(Private(app.accounts.create(&name)?))
}

async fn sign_in(
    State(app): Friends,
    _: Newcomer,
    Json(AccountKey { key }): Json<AccountKey>,
) -> Answer<SignedIn> {
    Ok(Private(app.accounts.sign_in(&key)?))
}

async fn show(State(app): Friends, headers: HeaderMap) -> Answer<Profile> {
    Ok(Private(app.accounts.find(device(&headers)?)?))
}

async fn rename(
    State(app): Friends,
    _: Friend,
    headers: HeaderMap,
    Json(AccountName { name }): Json<AccountName>,
) -> Answer<Profile> {
    let person = app.accounts.rename(device(&headers)?, &name)?;
    app.online.rename(&person);
    Ok(Private(person))
}

async fn replace_key(State(app): Friends, headers: HeaderMap) -> Answer<AccountKey> {
    let key = app.accounts.replace_key(device(&headers)?)?;
    Ok(Private(AccountKey { key }))
}

async fn sign_out(State(app): Friends, headers: HeaderMap) -> Result<StatusCode, Failure> {
    app.accounts.sign_out(device(&headers)?)?;
    Ok(StatusCode::NO_CONTENT)
}
