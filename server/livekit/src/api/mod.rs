//! HTTP routes for the Dadis API, independent of static file hosting.

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{Query, State},
    http::{HeaderValue, Method, StatusCode, header},
    response::IntoResponse,
    routing::get,
};
use serde::{Deserialize, Serialize};
use tower_http::cors::CorsLayer;

use crate::{
    config::{Config, Profile},
    token,
};

pub fn routes(config: Arc<Config>) -> Router {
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
        .allow_origin(origins);
    Router::new()
        .route("/api/token", get(get_token).layer(cors))
        .with_state(config)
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
async fn get_token(
    State(config): State<Arc<Config>>,
    Query(q): Query<TokenQuery>,
) -> Result<impl IntoResponse, ApiError> {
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
    let token = token::create_token(&config, room, name).map_err(|err| {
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
mod tests;
