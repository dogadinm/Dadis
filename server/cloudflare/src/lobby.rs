//! The shared lobby persists the group directory; no media is negotiated here.
use dadis_core::lobby::{Groups, Visitor};
use dadis_protocol::lobby::{Command, ErrorCode, Event, PROTOCOL, parse};
use uuid::Uuid;
use worker::{
    Date, DurableObject, Env, Error, Request, Response, Result, State, WebSocket,
    WebSocketIncomingMessage, durable_object,
};

use crate::{diagnostics, durable_objects, websocket};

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
        websocket::answer_pings(&state);
        Self { state, env }
    }

    async fn fetch(&self, req: Request) -> Result<Response> {
        let groups = self.groups().await?;
        // Internal lookup by VoiceRoom, never exposed by the public fetch handler.
        if let Some(id) = req.path().strip_prefix("/groups/") {
            return Ok(Response::empty()?.with_status(if groups.contains(id) { 204 } else { 404 }));
        }
        let (ws, response) = websocket::accept(&self.state, PROTOCOL, Visitor::default())?;
        ws.send_with_str(snapshot(&groups)?)?;
        Ok(response)
    }

    async fn websocket_message(
        &self,
        ws: WebSocket,
        message: WebSocketIncomingMessage,
    ) -> Result<()> {
        let Some(mut visitor) = ws.deserialize_attachment::<Visitor>()? else {
            return Ok(());
        };
        if !visitor.allow_message(Date::now().as_millis()) {
            let _ = reject(&ws, ErrorCode::RateLimited);
            return ws.close(Some(1008), Some("rate_limited"));
        }
        ws.serialize_attachment(&visitor)?;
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
        match deleted {
            Some(id) => durable_objects::close_group(&self.env, &id).await,
            None => Ok(()),
        }
    }
}
