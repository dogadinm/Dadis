//! The shared lobby persists the group directory; no media is negotiated here.
use crate::diagnostics;
use dadis_core::lobby::Groups;
use dadis_protocol::lobby::{Command, ErrorCode, Event, PROTOCOL, parse};
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use worker::{
    Date, DurableObject, Env, Error, Method, Request, Response, Result, State, Stub, WebSocket,
    WebSocketIncomingMessage, WebSocketPair, WebSocketRequestResponsePair, durable_object,
};

pub fn lobby_stub(env: &Env) -> Result<Stub> {
    env.durable_object("LOBBY")?.get_by_name("friends")
}

pub fn group_stub(env: &Env, id: &str) -> Result<Stub> {
    env.durable_object("ROOMS")?
        .get_by_name(&format!("group:{id}"))
}

#[derive(Serialize, Deserialize, Default)]
struct Window {
    start_ms: u64,
    count: u32,
}

fn reject(ws: &WebSocket, code: ErrorCode) -> Result<()> {
    ws.send(&Event::Error { code })
}

fn snapshot(groups: &Groups) -> Result<String> {
    Ok(serde_json::to_string(&Event::Groups {
        groups: groups.list().to_vec(),
    })?)
}

#[durable_object]
pub struct Lobby {
    state: State,
    env: Env,
}

impl DurableObject for Lobby {
    fn new(state: State, env: Env) -> Self {
        if let Ok(pair) = WebSocketRequestResponsePair::new("ping", "pong") {
            state.set_websocket_auto_response(&pair);
        }
        Self { state, env }
    }

    async fn fetch(&self, req: Request) -> Result<Response> {
        let groups = self.groups().await?;
        // Internal lookup by VoiceRoom, never exposed by the public fetch handler.
        if let Some(id) = req.path().strip_prefix("/groups/") {
            return Ok(Response::empty()?.with_status(if groups.contains(id) { 204 } else { 404 }));
        }
        let WebSocketPair { client, server } = WebSocketPair::new()?;
        self.state.accept_web_socket(&server);
        server.serialize_attachment(Window::default())?;
        server.send_with_str(snapshot(&groups)?)?;
        let mut response = Response::from_websocket(client)?;
        response
            .headers_mut()
            .set("Sec-WebSocket-Protocol", PROTOCOL)?;
        Ok(response)
    }

    async fn websocket_message(
        &self,
        ws: WebSocket,
        message: WebSocketIncomingMessage,
    ) -> Result<()> {
        let Some(mut window) = ws.deserialize_attachment::<Window>()? else {
            return Ok(());
        };
        let now = Date::now().as_millis();
        if now.saturating_sub(window.start_ms) >= 10_000 {
            window.start_ms = now;
            window.count = 0;
        }
        if window.count >= 60 {
            let _ = reject(&ws, ErrorCode::RateLimited);
            return ws.close(Some(1008), Some("rate_limited"));
        }
        window.count += 1;
        ws.serialize_attachment(&window)?;
        let WebSocketIncomingMessage::String(text) = message else {
            return reject(&ws, ErrorCode::InvalidMessage);
        };
        if text == "ping" {
            return ws.send_with_str("pong");
        }
        let Some(command) = parse(&text) else {
            return reject(&ws, ErrorCode::InvalidMessage);
        };
        if let Err(error) = self.handle(&ws, command).await {
            diagnostics::failed("lobby", None, &error);
            return reject(&ws, ErrorCode::Server);
        }
        Ok(())
    }

    async fn websocket_close(
        &self,
        _ws: WebSocket,
        _code: usize,
        _reason: String,
        _clean: bool,
    ) -> Result<()> {
        Ok(())
    }

    async fn websocket_error(&self, _ws: WebSocket, _error: Error) -> Result<()> {
        Ok(())
    }
}

impl Lobby {
    async fn groups(&self) -> Result<Groups> {
        Ok(self
            .state
            .storage()
            .get::<Groups>("groups")
            .await?
            .unwrap_or_default())
    }

    async fn handle(&self, ws: &WebSocket, command: Command) -> Result<()> {
        // Only await storage between the read and write so input gates serialize mutations.
        let mut groups = self.groups().await?;
        let deleted = match groups.apply(command, || Uuid::new_v4().to_string()) {
            Ok(id) => id,
            Err(code) => return reject(ws, code),
        };
        self.state.storage().put("groups", &groups).await?;
        let message = snapshot(&groups)?;
        for listener in self.state.get_websockets() {
            let _ = listener.send_with_str(&message);
        }

        if let Some(id) = deleted {
            let request = Request::new("https://room.internal/", Method::Delete)?;
            let response = group_stub(&self.env, &id)?
                .fetch_with_request(request)
                .await?;
            if response.status_code() != 204 {
                return Err("Group shutdown failed".into());
            }
        }
        Ok(())
    }
}
