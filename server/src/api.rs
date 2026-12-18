//! HTTP routes for the Dadis API, independent of static file hosting.

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    routing::get,
};
use serde::{Deserialize, Serialize};

use crate::{config::Config, token};

pub fn routes(config: Arc<Config>) -> Router {
    Router::new()
        .route("/api/token", get(get_token))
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
) -> Result<Json<TokenResponse>, ApiError> {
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

    tracing::info!("выдан токен: «{name}» → комната «{room}»");

    Ok(Json(TokenResponse {
        token,
        url: config.livekit_url.clone(),
    }))
}

fn bad_request(msg: &str) -> ApiError {
    (StatusCode::BAD_REQUEST, msg.to_string())
}
