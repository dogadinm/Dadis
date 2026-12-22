//! Public routes. Input, limits and access codes are checked here, before a Durable Object is
//! woken. Whether a group still exists is checked by its voice room.
use dadis_core::{
    access::{invitation, lobby_key},
    limits::{NAME_LIMIT, ROOM_LIMIT, field},
};
use dadis_protocol::{lobby, voice};
use serde::Deserialize;
use serde_json::json;
use uuid::Uuid;
use worker::{Context, Date, Env, Error, Method, Request, Response, Result, event};

use crate::{
    diagnostics,
    durable_objects::{self, Destination},
    media_server,
};

#[event(fetch)]
pub async fn fetch(req: Request, env: Env, _ctx: Context) -> Result<Response> {
    match handle(&req, &env).await {
        Ok(response) => Ok(response),
        Err(Refusal::Status(status, message)) => reply(status, message),
        Err(Refusal::Failure(error)) => Err(error),
    }
}

/// Why a request did not reach a Durable Object.
enum Refusal {
    Status(u16, &'static str),
    Failure(Error),
}

impl From<Error> for Refusal {
    fn from(error: Error) -> Self {
        Self::Failure(error)
    }
}

type Checked<T> = std::result::Result<T, Refusal>;

const INVALID_INPUT: Refusal = Refusal::Status(400, "invalid_input");
const NOT_CONFIGURED: Refusal = Refusal::Status(503, "not_configured");

#[derive(Deserialize)]
struct Join {
    room: Option<String>,
    name: String,
}

async fn handle(req: &Request, env: &Env) -> Checked<Response> {
    if req.method() != Method::Get {
        return Err(Refusal::Status(405, "method_not_allowed"));
    }
    let protocol = match req.path().as_str() {
        "/health" => None,
        "/v1/voice" => Some(voice::PROTOCOL),
        "/v1/lobby" => Some(lobby::PROTOCOL),
        _ => return Err(Refusal::Status(404, "not_found")),
    };
    let invite_key = invite_key(env)?;
    let Some(protocol) = protocol else {
        return Ok(reply(200, "ok")?);
    };
    require_websocket(req)?;

    let join = req.query::<Join>().map_err(|_| INVALID_INPUT)?;
    let name = field(&join.name, NAME_LIMIT).ok_or(INVALID_INPUT)?;
    // Only the lobby is entered without naming a room.
    let room = if protocol == lobby::PROTOCOL {
        None
    } else {
        let room = join.room.as_deref().and_then(|v| field(v, ROOM_LIMIT));
        Some(room.ok_or(INVALID_INPUT)?)
    };
    limit_joins(req, env).await?;

    let codes = req
        .headers()
        .get("Sec-WebSocket-Protocol")?
        .unwrap_or_default();
    let destination = authorize(env, &codes, room, &invite_key)?;
    // Only the verified destination and display name cross the Durable Object boundary.
    Ok(durable_objects::connect(env, destination, name, protocol).await?)
}

/// The invitation key, once everything that a call needs is configured.
fn invite_key(env: &Env) -> Checked<String> {
    let key = secret(env, "DADIS_INVITE_KEY")?;
    if !invitation::valid_key(&key) || media_server(env).is_err() {
        return Err(NOT_CONFIGURED);
    }
    Ok(key)
}

fn secret(env: &Env, name: &str) -> Checked<String> {
    let secret = env.secret(name).map_err(|_| NOT_CONFIGURED)?;
    Ok(secret.to_string())
}

fn require_websocket(req: &Request) -> Checked<()> {
    let upgrade = req.headers().get("Upgrade")?;
    if !upgrade.is_some_and(|value| value.eq_ignore_ascii_case("websocket")) {
        return Err(Refusal::Status(426, "websocket_required"));
    }
    Ok(())
}

async fn limit_joins(req: &Request, env: &Env) -> Checked<()> {
    let ip = req
        .headers()
        .get("CF-Connecting-IP")?
        .unwrap_or_else(|| "local".to_owned());
    if !env.rate_limiter("JOIN_LIMIT")?.limit(ip).await?.success {
        return Err(Refusal::Status(429, "rate_limited"));
    }
    Ok(())
}

/// Check the access code from `Sec-WebSocket-Protocol` and decide where it leads.
fn authorize<'a>(
    env: &Env,
    codes: &str,
    room: Option<&'a str>,
    invite_key: &str,
) -> Checked<Destination<'a>> {
    let Some(room) = room else {
        check_lobby_key(env, codes, lobby::PROTOCOL)?;
        return Ok(Destination::Lobby);
    };
    if lobby_key::offered(codes) {
        check_lobby_key(env, codes, voice::PROTOCOL)?;
        // A group has one room, addressed by the canonical form of its ID.
        if !Uuid::try_parse(room).is_ok_and(|id| id.to_string() == room) {
            return Err(Refusal::Status(404, "missing"));
        }
        return Ok(Destination::Group(room));
    }
    let now = Date::now().as_millis() / 1000;
    if !invitation::allowed(codes, room, invite_key, now) {
        return Err(Refusal::Status(403, "invalid_invite"));
    }
    Ok(Destination::Direct(room))
}

fn check_lobby_key(env: &Env, codes: &str, protocol: &str) -> Checked<()> {
    let key = secret(env, "DADIS_LOBBY_KEY")?;
    if !lobby_key::valid(&key) {
        return Err(NOT_CONFIGURED);
    }
    if !lobby_key::allowed(codes, protocol, &key) {
        return Err(Refusal::Status(403, "invalid_lobby_key"));
    }
    Ok(())
}

fn reply(status: u16, message: &str) -> Result<Response> {
    // Skip malformed requests from scanners. They say nothing about real participants.
    if matches!(status, 403 | 429 | 503) {
        diagnostics::refused(status, message);
    }
    let mut res = Response::from_json(&json!({"status":message,"protocol":voice::PROTOCOL}))?;
    res.headers_mut().set("Cache-Control", "no-store")?;
    Ok(res.with_status(status))
}
