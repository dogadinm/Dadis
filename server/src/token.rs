//! Выдача «пропусков» (токенов) в комнаты LiveKit.
//!
//! Токен LiveKit — это обычный JWT, подписанный секретным ключом.
//! LiveKit проверяет подпись и видит: кто это, в какую комнату и что ему можно.
//! Секрет знает только наш сервер, поэтому подделать токен клиент не может.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use jsonwebtoken::{EncodingKey, Header, encode};
use serde::Serialize;
use uuid::Uuid;

use crate::config::Config;

/// Сколько живёт токен. `const` — константа, известная при компиляции.
const TOKEN_TTL: Duration = Duration::from_secs(6 * 60 * 60); // 6 часов

/// Права внутри комнаты. `#[derive(Serialize)]` — Rust сам сгенерирует
/// код превращения структуры в JSON (как pydantic `.model_dump_json()`).
/// `rename_all = "camelCase"` — поле `room_join` в JSON станет `roomJoin`,
/// как того ждёт LiveKit.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VideoGrant {
    room_join: bool,
    room: String,
    can_publish: bool,
    can_subscribe: bool,
}

/// Содержимое JWT по формату LiveKit.
#[derive(Serialize)]
struct Claims {
    iss: String,  // кто выдал — API key
    sub: String,  // identity — уникальный ID участника в комнате
    name: String, // отображаемое имя
    nbf: u64,     // «не раньше чем» (unix-время)
    exp: u64,     // «истекает в» (unix-время)
    video: VideoGrant,
}

/// Создать токен для входа `display_name` в комнату `room`.
///
/// `&Config`, `&str` — «заимствование»: функция только смотрит на данные,
/// не забирая их себе. Это и есть знаменитый borrow checker Rust.
pub fn create_token(config: &Config, room: &str, display_name: &str) -> anyhow::Result<String> {
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();

    // Identity должна быть уникальной: если двое зайдут с одним identity,
    // LiveKit выкинет первого. Поэтому добавляем случайный хвост.
    // Позже, с аккаунтами, тут будет ID пользователя из базы.
    let suffix = Uuid::new_v4().simple().to_string();
    let identity = format!("{display_name}#{}", &suffix[..6]);

    let claims = Claims {
        iss: config.api_key.clone(),
        sub: identity,
        name: display_name.to_string(),
        nbf: now,
        exp: now + TOKEN_TTL.as_secs(),
        video: VideoGrant {
            room_join: true,
            room: room.to_string(),
            can_publish: true,
            can_subscribe: true,
        },
    };

    // Header::default() = алгоритм HS256, который использует LiveKit.
    // `from_secret` возвращает Result (ошибка, если секрет пустой) — отсюда `?`
    let key = EncodingKey::from_secret(config.api_secret.as_bytes())?;
    let token = encode(&Header::default(), &claims, &key)?;
    Ok(token)
}
