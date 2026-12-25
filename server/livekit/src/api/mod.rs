//! HTTP routes: accounts, the lobby, chats, room tokens and updates, independent of static file hosting.

use std::{
    sync::{Arc, Weak},
    time::Duration,
};

use axum::{
    Json, Router,
    extract::{FromRequestParts, Query, State, WebSocketUpgrade},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header, request::Parts},
    response::{IntoResponse, Response},
    routing::get,
};
use dadis_core::access::account_key;
use dadis_protocol::{
    account::{ErrorCode, Profile as Person},
    lobby::PROTOCOL,
};
use serde::{Deserialize, Serialize};
use tower_http::{cors::CorsLayer, timeout::TimeoutLayer};

use crate::{
    accounts::Accounts,
    calls::Calls,
    chat::Chat,
    config::{Config, Profile},
    database::Database,
    lobby::{Lobby, News},
    online::Online,
    token,
};

mod account;
mod chat;
mod updates;

/// In the lobby, in bytes.
const MESSAGE_LIMIT: usize = 4096;
/// How often the server looks for groups that the owner has restored.
const REFRESH: Duration = Duration::from_secs(60);
/// How often the server looks who is in the calls.
const CALLS_REFRESH: Duration = Duration::from_secs(1);
/// How long a request with a body may take. An unfinished one must not stay open forever.
const REQUEST_LIMIT: Duration = Duration::from_secs(10);

struct App {
    config: Arc<Config>,
    lobby: Lobby,
    accounts: Accounts,
    chat: Chat,
    calls: Calls,
    online: Online,
}

pub fn routes(config: Arc<Config>) -> anyhow::Result<Router> {
    // Restrict cross-origin reads to the packaged app and the local Vite dev server.
    // Same-origin web clients do not require a CORS grant.
    let mut origins = vec![
        HeaderValue::from_static("http://tauri.localhost"),
        HeaderValue::from_static("https://tauri.localhost"),
        HeaderValue::from_static("tauri://localhost"),
    ];
    if config.profile == Profile::Development {
        origins.extend([
            HeaderValue::from_static("http://127.0.0.1:1420"),
            HeaderValue::from_static("http://localhost:1420"),
        ]);
    }

    let cors = CorsLayer::new()
        .allow_methods([Method::GET])
        .allow_headers([header::AUTHORIZATION])
        .allow_origin(origins);
    let write_cors = cors
        .clone()
        .allow_methods([Method::GET, Method::POST, Method::PATCH, Method::DELETE])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE]);
    let limit = TimeoutLayer::with_status_code(StatusCode::REQUEST_TIMEOUT, REQUEST_LIMIT);
    let data_dir = &config.lobby.data_dir;
    let updates = data_dir.join("updates");
    let db = Arc::new(Database::open(data_dir)?);
    let app = Arc::new(App {
        lobby: Lobby::open(config.lobby.key.clone(), db.clone())?,
        accounts: Accounts::new(db.clone()),
        chat: Chat::new(db),
        calls: Calls::new(config.clone()),
        online: Online::default(),
        config,
    });
    let running = Arc::downgrade(&app);
    tokio::spawn(async move {
        while let Some(app) = running.upgrade() {
            app.lobby.refresh().await;
            drop(app);
            tokio::time::sleep(REFRESH).await;
        }
    });
    tokio::spawn(watch_calls(Arc::downgrade(&app)));
    Ok(Router::new()
        .route("/health", get(async || "ok"))
        .route("/api/token", get(get_token).layer(cors))
        .route("/v1/lobby", get(join_lobby))
        .with_state(app.clone())
        .merge(
            account::routes(app.clone())
                .merge(chat::routes(app.clone()))
                .route_layer(limit)
                .route_layer(write_cors),
        )
        .merge(updates::routes(app, updates)))
}

async fn watch_calls(running: Weak<App>) {
    let mut failed = false;
    while let Some(app) = running.upgrade() {
        let result = app.calls.refresh(&app.lobby, &app.accounts).await;
        drop(app);
        // One line for a failure, not one every second.
        if let Err(error) = &result
            && !failed
        {
            tracing::warn!("LiveKit не сообщает, кто в звонках: {error:#}");
        }
        failed = result.is_err();
        tokio::time::sleep(CALLS_REFRESH).await;
    }
}

/// Clients that show the chat add `chat=1`, those that show who is in a call add `calls=1`, and
/// those that show who has Dadis open add `online=1`.
#[derive(Deserialize)]
struct LobbyQuery {
    chat: Option<String>,
    calls: Option<String>,
    online: Option<String>,
}

/// Open the shared list of groups for a computer that is signed in to an account.
async fn join_lobby(
    State(app): State<Arc<App>>,
    Query(query): Query<LobbyQuery>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Response {
    let protocols = text(&headers, header::SEC_WEBSOCKET_PROTOCOL);
    let device = account_key::offered(protocols, PROTOCOL).map(str::to_owned);
    let known = device.and_then(|device| Some((app.accounts.find(&device).ok()?, device)));
    let Some((person, device)) = known else {
        tracing::warn!("отказано во входе в лобби");
        return StatusCode::FORBIDDEN.into_response();
    };
    upgrade
        .protocols([PROTOCOL])
        .max_message_size(MESSAGE_LIMIT)
        // Otherwise one unfinished frame may take 16 MiB, and every quiet connection 128 KiB.
        .max_frame_size(MESSAGE_LIMIT)
        .read_buffer_size(MESSAGE_LIMIT)
        .on_upgrade(async move |socket| {
            // A failure of the database is not a reason to throw everyone out.
            let may_stay = || app.accounts.find(&device) != Err(ErrorCode::SignedOut);
            // Everyone counts, also with an old Dadis that does not show the others.
            let _present = app.online.enter(person);
            let news = News {
                chat: query.chat.is_some().then(|| app.chat.news()),
                calls: query.calls.is_some().then(|| app.calls.watch()),
                online: query.online.is_some().then(|| app.online.watch()),
            };
            app.lobby.serve(socket, news, may_stay).await;
        })
}

fn text(headers: &HeaderMap, name: header::HeaderName) -> &str {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
}

/// The person behind the device key of a request.
fn person(app: &App, headers: &HeaderMap) -> Result<Person, ErrorCode> {
    app.accounts.find(device(headers)?)
}

/// The device key of a request.
fn device(headers: &HeaderMap) -> Result<&str, ErrorCode> {
    account_key::bearer(text(headers, header::AUTHORIZATION)).ok_or(ErrorCode::SignedOut)
}

/// The person who asks. Handlers with a body take it as an argument, so a stranger is refused
/// before the server waits for the body.
struct Friend(Person);

impl FromRequestParts<Arc<App>> for Friend {
    type Rejection = account::Failure;

    async fn from_request_parts(
        parts: &mut Parts,
        app: &Arc<App>,
    ) -> Result<Self, Self::Rejection> {
        Ok(Self(person(app, &parts.headers)?))
    }
}

/// Answers may contain keys and messages.
struct Private<T>(T);

impl<T: Serialize> IntoResponse for Private<T> {
    fn into_response(self) -> Response {
        ([(header::CACHE_CONTROL, "no-store")], Json(self.0)).into_response()
    }
}

/// Older clients also send a name, but only the one of the account counts.
#[derive(Deserialize)]
struct TokenQuery {
    room: String,
}

/// The browser needs both the room token and the LiveKit URL.
#[derive(Serialize)]
struct TokenResponse {
    token: String,
    url: String,
}

/// Axum converts a status code and a message into a plain-text error response.
type ApiError = (StatusCode, String);

/// Issue a LiveKit token for an existing group to a person who is signed in.
async fn get_token(
    State(app): State<Arc<App>>,
    Query(TokenQuery { room }): Query<TokenQuery>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let known = device(&headers).and_then(|device| Ok((device, app.accounts.find(device)?)));
    let (device, person) = known.map_err(|code| match code {
        ErrorCode::Server => internal_error(),
        _ => {
            tracing::warn!("отказано в выдаче токена");
            (StatusCode::FORBIDDEN, "нужно войти".to_string())
        }
    })?;
    if !app.lobby.contains(&room).await {
        return Err((StatusCode::NOT_FOUND, "нет такой группы".to_string()));
    }

    // Keep signing errors in the server logs and return a generic message to the client.
    let token = token::create_token(&app.config, &room, &person, device).map_err(|err| {
        tracing::error!("не удалось создать токен: {err:#}");
        internal_error()
    })?;

    tracing::info!("выдан токен LiveKit");

    // Each response contains credentials for one participant and must not be cached.
    Ok((
        [(header::CACHE_CONTROL, "no-store")],
        Json(TokenResponse {
            token,
            url: app.config.livekit_url.clone(),
        }),
    ))
}

fn internal_error() -> ApiError {
    let message = "внутренняя ошибка".to_string();
    (StatusCode::INTERNAL_SERVER_ERROR, message)
}

#[cfg(test)]
mod account_tests;
#[cfg(test)]
mod chat_tests;
#[cfg(test)]
mod lobby_tests;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod updates_tests;
