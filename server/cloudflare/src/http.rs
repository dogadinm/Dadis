use dadis_core::{access, lobby};
use dadis_protocol::{PROTOCOL, lobby::PROTOCOL as LOBBY_PROTOCOL};
use serde::Deserialize;
use serde_json::json;
use uuid::Uuid;
use worker::{Context, Date, Env, Method, Request, Response, Result, Url, event};

use crate::{
    diagnostics,
    lobby::{group_stub, lobby_stub},
    media_server,
};

fn reply(status: u16, message: &str) -> Result<Response> {
    // Skip malformed requests from scanners. They say nothing about real participants.
    if matches!(status, 403 | 429 | 503) {
        diagnostics::refused(status, message);
    }
    let mut res = Response::from_json(&json!({"status":message,"protocol":PROTOCOL}))?;
    res.headers_mut().set("Cache-Control", "no-store")?;
    Ok(res.with_status(status))
}

#[derive(Deserialize)]
struct Join {
    room: Option<String>,
    name: String,
}

#[event(fetch)]
pub async fn fetch(req: Request, env: Env, _ctx: Context) -> Result<Response> {
    if req.method() != Method::Get {
        return reply(405, "method_not_allowed");
    }
    let path = req.path();
    if !matches!(path.as_str(), "/health" | "/v1/voice" | "/v1/lobby") {
        return reply(404, "not_found");
    }

    let Ok(key) = env.secret("DADIS_INVITE_KEY") else {
        return reply(503, "not_configured");
    };
    let key = key.to_string();
    if !access::valid_key(&key) || media_server(&env).is_err() {
        return reply(503, "not_configured");
    }
    if path == "/health" {
        return reply(200, "ok");
    }
    if !req
        .headers()
        .get("Upgrade")?
        .is_some_and(|s| s.eq_ignore_ascii_case("websocket"))
    {
        return reply(426, "websocket_required");
    }
    let Ok(join) = req.query::<Join>() else {
        return reply(400, "invalid_input");
    };
    let Some(name) = access::field(&join.name, 32) else {
        return reply(400, "invalid_input");
    };
    let is_lobby = path == "/v1/lobby";
    let room = match join.room.as_deref().and_then(|v| access::field(v, 64)) {
        Some(id) => id,
        None if is_lobby => "",
        None => return reply(400, "invalid_input"),
    };
    let ip = req
        .headers()
        .get("CF-Connecting-IP")?
        .unwrap_or_else(|| "local".to_owned());
    if !env.rate_limiter("JOIN_LIMIT")?.limit(ip).await?.success {
        return reply(429, "rate_limited");
    }
    let protocols = req
        .headers()
        .get("Sec-WebSocket-Protocol")?
        .unwrap_or_default();
    let protocol = if is_lobby { LOBBY_PROTOCOL } else { PROTOCOL };
    let with_lobby_key = is_lobby
        || protocols
            .split_once(',')
            .is_some_and(|(_, token)| token.trim_start().starts_with("l1."));

    // Only the verified destination and display name cross the Durable Object boundary.
    let mut url = Url::parse("https://room.internal/")?;
    let stub = if with_lobby_key {
        let Ok(code) = env.secret("DADIS_LOBBY_KEY") else {
            return reply(503, "not_configured");
        };
        let code = code.to_string();
        if !lobby::valid_key(&code) {
            return reply(503, "not_configured");
        }
        if !lobby::allowed(&protocols, protocol, &code) {
            return reply(403, "invalid_lobby_key");
        }
        if is_lobby {
            lobby_stub(&env)?
        } else {
            if !Uuid::try_parse(room).is_ok_and(|id| id.to_string() == room) {
                return reply(404, "missing");
            }
            url.query_pairs_mut().append_pair("group", room);
            group_stub(&env, room)?
        }
    } else {
        if !access::allowed(&protocols, room, &key, Date::now().as_millis() / 1000) {
            return reply(403, "invalid_invite");
        }
        env.durable_object("ROOMS")?
            .get_by_name(&format!("direct:{room}"))?
    };
    url.query_pairs_mut().append_pair("name", name);
    let mut internal = Request::new(url.as_str(), Method::Get)?;
    internal.headers_mut()?.set("Upgrade", "websocket")?;
    internal
        .headers_mut()?
        .set("Sec-WebSocket-Protocol", protocol)?;
    stub.fetch_with_request(internal).await
}
