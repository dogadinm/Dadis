//! HTTP routes: the lobby and room tokens, independent of static file hosting.

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{Query, State, WebSocketUpgrade},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    response::{IntoResponse, Response},
    routing::get,
};
use dadis_core::{
    access::lobby_key,
    limits::{NAME_LIMIT, field},
};
use dadis_protocol::lobby::PROTOCOL;
use serde::{Deserialize, Serialize};
use tower_http::cors::CorsLayer;

use crate::{
    config::{Config, Profile},
    lobby::Lobby,
    token,
};

struct App {
    config: Arc<Config>,
    lobby: Option<Arc<Lobby>>,
}

pub fn routes(config: Arc<Config>) -> anyhow::Result<Router> {
    let lobby = match &config.lobby {
        Some(settings) => Some(Arc::new(Lobby::open(settings)?)),
        None => None,
    };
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
    Ok(Router::new()
        .route("/health", get(async || "ok"))
        .route("/api/token", get(get_token).layer(cors))
        .route("/v1/lobby", get(join_lobby))
        .with_state(Arc::new(App { config, lobby })))
}

#[derive(Deserialize)]
struct LobbyQuery {
    name: String,
}

/// Open the shared list of groups. The protocol is the same as on Cloudflare.
async fn join_lobby(
    State(app): State<Arc<App>>,
    Query(q): Query<LobbyQuery>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Response {
    let Some(lobby) = &app.lobby else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if field(&q.name, NAME_LIMIT).is_none() {
        return StatusCode::BAD_REQUEST.into_response();
    }
    if !lobby_key::allowed(
        text(&headers, header::SEC_WEBSOCKET_PROTOCOL),
        PROTOCOL,
        lobby.key(),
    ) {
        tracing::warn!("отказано во входе в лобби");
        return StatusCode::FORBIDDEN.into_response();
    }
    let lobby = Arc::clone(lobby);
    upgrade
        .protocols([PROTOCOL])
        .max_message_size(4096)
        .on_upgrade(async move |socket| lobby.serve(socket).await)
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
/// With a lobby, only its members may enter, and only the groups that exist.
async fn get_token(
    State(app): State<Arc<App>>,
    Query(q): Query<TokenQuery>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let config = &app.config;
    if let Some(lobby) = &app.lobby {
        if !lobby_key::allowed_bearer(text(&headers, header::AUTHORIZATION), lobby.key()) {
            tracing::warn!("отказано в выдаче токена");
            return Err((StatusCode::FORBIDDEN, "неверный код".to_string()));
        }
        if !lobby.contains(&q.room).await {
            return Err((StatusCode::NOT_FOUND, "нет такой группы".to_string()));
        }
    }

    let room = q.room.trim();
    let name = q.name.trim();

    // Count Unicode characters so multibyte names use the same limits as ASCII names.
    if room.is_empty() || name.is_empty() {
        return Err(bad_request("room и name не должны быть пустыми"));
    }
    if room.chars().count() > 64 || name.chars().count() > 32 {
        return Err(bad_request("слишком длинное имя комнаты или пользователя"));
    }

    // Keep signing errors in the server logs and return a generic message to the client.
    let token = token::create_token(config, room, name).map_err(|err| {
        tracing::error!("не удалось создать токен: {err:#}");
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "внутренняя ошибка".to_string(),
        )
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

fn bad_request(msg: &str) -> ApiError {
    (StatusCode::BAD_REQUEST, msg.to_string())
}

#[cfg(test)]
mod lobby_tests;
#[cfg(test)]
mod tests;
