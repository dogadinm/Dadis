//! HTTP API работает независимо от раздачи файлов клиента.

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

/// Параметры запроса `?room=...&name=...`.
/// axum сам разберёт их в эту структуру (как pydantic-модель в FastAPI).
#[derive(Deserialize)]
struct TokenQuery {
    room: String,
    name: String,
}

/// Ответ в JSON: `{ "token": "...", "url": "ws://..." }`
#[derive(Serialize)]
struct TokenResponse {
    token: String,
    url: String,
}

/// Тип ошибки обработчика: HTTP-код + текст. axum сам превратит его в ответ.
type ApiError = (StatusCode, String);

/// Обработчик GET /api/token.
///
/// Аргументы — «экстракторы»: axum сам достаёт из запроса общее состояние
/// (`State`) и параметры (`Query`). Как зависимости (Depends) в FastAPI.
async fn get_token(
    State(config): State<Arc<Config>>,
    Query(q): Query<TokenQuery>,
) -> Result<Json<TokenResponse>, ApiError> {
    let room = q.room.trim();
    let name = q.name.trim();

    // Простая проверка ввода. `.chars().count()` — длина в символах,
    // а не в байтах (кириллица занимает 2 байта на символ).
    if room.is_empty() || name.is_empty() {
        return Err(bad_request("room и name не должны быть пустыми"));
    }
    if room.chars().count() > 64 || name.chars().count() > 32 {
        return Err(bad_request("слишком длинное имя комнаты или пользователя"));
    }

    // `map_err` — превращаем внутреннюю ошибку в HTTP 500,
    // а подробности пишем только в лог сервера (не показываем клиенту).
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
