//! HTTP routes: accounts, the lobby, room tokens and updates, independent of static file hosting.

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{Query, State, WebSocketUpgrade},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    response::{IntoResponse, Response},
    routing::get,
};
use dadis_core::access::account_key;
use dadis_protocol::{account::ErrorCode, lobby::PROTOCOL};
use serde::{Deserialize, Serialize};
use tower_http::cors::CorsLayer;

use crate::{
    accounts::Accounts,
    config::{Config, Profile},
    lobby::Lobby,
    token,
};

mod account;
mod updates;

struct App {
    config: Arc<Config>,
    /// Without them the server is open to everyone, which is only for development.
    members: Option<Arc<Members>>,
}

/// What only friends with an account may use.
struct Members {
    lobby: Lobby,
    accounts: Accounts,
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
    let account_cors = cors
        .clone()
        .allow_methods([Method::GET, Method::POST, Method::PATCH, Method::DELETE])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE]);
    let mut private = Router::new();
    let mut members = None;
    if let Some(settings) = &config.lobby {
        let friends = Arc::new(Members {
            lobby: Lobby::open(settings)?,
            accounts: Accounts::open(&settings.data_dir)?,
        });
        private = account::routes(friends.clone())
            .layer(account_cors)
            .merge(updates::routes(
                friends.clone(),
                settings.data_dir.join("updates"),
            ));
        members = Some(friends);
    }
    Ok(Router::new()
        .route("/health", get(async || "ok"))
        .route("/api/token", get(get_token).layer(cors))
        .route("/v1/lobby", get(join_lobby))
        .with_state(Arc::new(App { config, members }))
        .merge(private))
}

/// Open the shared list of groups. The messages are the same as on Cloudflare, but a device key
/// takes the place of the lobby code.
async fn join_lobby(
    State(app): State<Arc<App>>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Response {
    let Some(members) = &app.members else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let protocols = text(&headers, header::SEC_WEBSOCKET_PROTOCOL);
    let device = account_key::offered(protocols, PROTOCOL).map(str::to_owned);
    let Some(device) = device.filter(|device| members.accounts.find(device).is_ok()) else {
        tracing::warn!("отказано во входе в лобби");
        return StatusCode::FORBIDDEN.into_response();
    };
    let members = Arc::clone(members);
    upgrade
        .protocols([PROTOCOL])
        .max_message_size(4096)
        .on_upgrade(async move |socket| {
            // A failure of the database is not a reason to throw everyone out.
            let may_stay = || members.accounts.find(&device) != Err(ErrorCode::SignedOut);
            members.lobby.serve(socket, may_stay).await;
        })
}

fn text(headers: &HeaderMap, name: header::HeaderName) -> &str {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
}

/// Axum extracts the room and display name from the query string.
#[derive(Deserialize)]
struct TokenQuery {
    room: String,
    name: String,
}

/// The browser needs both the room token and the LiveKit URL.
#[derive(Serialize)]
struct TokenResponse {
    token: String,
    url: String,
}

/// Axum converts a status code and a message into a plain-text error response.
type ApiError = (StatusCode, String);

/// Issue a LiveKit token for the requested room and display name.
///
/// With accounts, only signed-in people may enter, under their own names, and only the groups
/// that exist.
async fn get_token(
    State(app): State<Arc<App>>,
    Query(q): Query<TokenQuery>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let config = &app.config;
    let mut person = None;
    if let Some(members) = &app.members {
        let device = account_key::bearer(text(&headers, header::AUTHORIZATION));
        let found = device.map_or(Err(ErrorCode::SignedOut), |key| members.accounts.find(key));
        person = Some(found.map_err(|code| match code {
            ErrorCode::Server => internal_error(),
            _ => {
                tracing::warn!("отказано в выдаче токена");
                (StatusCode::FORBIDDEN, "нужно войти".to_string())
            }
        })?);
        if !members.lobby.contains(&q.room).await {
            return Err((StatusCode::NOT_FOUND, "нет такой группы".to_string()));
        }
    }

    let room = q.room.trim();
    let name = person.as_ref().map_or(q.name.trim(), |person| &person.name);
    let id = person.as_ref().map_or(name, |person| &person.id);

    // Count Unicode characters so multibyte names use the same limits as ASCII names.
    if room.is_empty() || name.is_empty() {
        return Err(bad_request("room и name не должны быть пустыми"));
    }
    if room.chars().count() > 64 || name.chars().count() > 32 {
        return Err(bad_request("слишком длинное имя комнаты или пользователя"));
    }

    // Keep signing errors in the server logs and return a generic message to the client.
    let token = token::create_token(config, room, id, name).map_err(|err| {
        tracing::error!("не удалось создать токен: {err:#}");
        internal_error()
    })?;

    tracing::info!("выдан токен LiveKit");

    // Each response contains credentials for one participant and must not be cached.
    Ok((
        [(header::CACHE_CONTROL, "no-store")],
        Json(TokenResponse {
            token,
            url: config.livekit_url.clone(),
        }),
    ))
}

fn internal_error() -> ApiError {
    let message = "внутренняя ошибка".to_string();
    (StatusCode::INTERNAL_SERVER_ERROR, message)
}

fn bad_request(msg: &str) -> ApiError {
    (StatusCode::BAD_REQUEST, msg.to_string())
}

#[cfg(test)]
mod account_tests;
#[cfg(test)]
mod lobby_tests;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod updates_tests;
