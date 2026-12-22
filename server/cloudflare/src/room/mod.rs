//! One Durable Object owns the WebSockets of one authorized room.
//! This file covers joining and leaving; `negotiation` handles the commands in between.
use std::cell::{Cell, RefCell};
use std::collections::HashSet;
use std::time::Duration;

use dadis_core::media::MediaServer;
use dadis_core::room::Member;
use dadis_protocol::voice::{Event, PROTOCOL, parse};
use serde::Deserialize;
use uuid::Uuid;
use worker::{
    Date, DurableObject, Env, Error, Method, Request, Response, Result, State, WebSocket,
    WebSocketIncomingMessage, durable_object,
};

use crate::{
    diagnostics, durable_objects, media_server,
    websocket::{self, is_open},
};

mod negotiation;

const SILENCE_CHECK: Duration = Duration::from_secs(60);

fn reject(ws: &WebSocket, code: &str) -> Result<()> {
    ws.send(&Event::Error {
        code: code.to_owned(),
    })
}

#[durable_object]
pub struct VoiceRoom {
    state: State,
    env: Env,
    busy: RefCell<HashSet<String>>,
    retired: Cell<bool>,
}

impl DurableObject for VoiceRoom {
    fn new(state: State, env: Env) -> Self {
        websocket::answer_pings(&state);
        Self {
            state,
            env,
            busy: RefCell::default(),
            retired: Cell::new(false),
        }
    }

    async fn fetch(&self, req: Request) -> Result<Response> {
        #[derive(Deserialize)]
        struct Guest {
            name: String,
            group: Option<String>,
        }
        if req.method() == Method::Delete {
            return self.retire();
        }
        let guest = req.query::<Guest>()?;
        if let Some(id) = guest.group {
            let exists = durable_objects::group_exists(&self.env, &id).await?;
            // A deletion can arrive while a successful directory lookup is in flight.
            // After hibernation the directory is authoritative, so no tombstone is needed.
            if self.retired.get() || !exists {
                return Response::error("missing", 404);
            }
        }
        self.remove_silent()?;
        let member = Member::new(
            Uuid::new_v4().to_string(),
            guest.name,
            Date::now().as_millis(),
        );
        let (ws, response) = websocket::accept(&self.state, PROTOCOL, &member)?;
        ws.send(&Event::Welcome {
            id: member.participant().id.clone(),
        })?;
        self.broadcast()?;
        diagnostics::joined(&member.participant().id, self.members()?.len());
        if let Err(error) = self.state.storage().set_alarm(SILENCE_CHECK).await {
            // The call works without the check, and the next member to join repeats it.
            diagnostics::failed("silence_check", None, &error);
        }
        Ok(response)
    }

    async fn alarm(&self) -> Result<Response> {
        self.remove_silent()?;
        if !self.members()?.is_empty() {
            self.state.storage().set_alarm(SILENCE_CHECK).await?;
        }
        Response::empty()
    }

    async fn websocket_message(
        &self,
        ws: WebSocket,
        message: WebSocketIncomingMessage,
    ) -> Result<()> {
        let Some(mut member) = ws.deserialize_attachment::<Member>()? else {
            return Ok(());
        };
        if !member.allow_message(Date::now().as_millis()) {
            ws.close(Some(1008), Some("rate_limited"))?;
            return self.remove(&ws, "rate_limited").await;
        }
        ws.serialize_attachment(&member)?;
        let id = member.participant().id.clone();
        if self.busy.borrow().contains(&id) {
            return reject(&ws, "busy");
        }
        let WebSocketIncomingMessage::String(text) = message else {
            return reject(&ws, "invalid_message");
        };
        if text == "ping" {
            return ws.send_with_str("pong");
        }
        let Some(command) = parse(&text) else {
            return reject(&ws, "invalid_message");
        };

        // An SFU call yields to the runtime. Never start overlapping negotiations on one socket.
        self.busy.borrow_mut().insert(id.clone());
        let result = self.handle(&ws, member, command).await;
        self.busy.borrow_mut().remove(&id);
        if let Err(error) = result {
            diagnostics::failed("voice", Some(&id), &error);
            // The upstream mutation may have succeeded. Resume on fresh peer connections.
            let _ = reject(&ws, "media_error");
            let _ = ws.close(Some(1011), Some("media_error"));
            return self.remove(&ws, "media_error").await;
        }
        Ok(())
    }

    async fn websocket_close(
        &self,
        ws: WebSocket,
        code: usize,
        _reason: String,
        _clean: bool,
    ) -> Result<()> {
        self.remove(&ws, &format!("closed_{code}")).await
    }

    async fn websocket_error(&self, ws: WebSocket, _error: Error) -> Result<()> {
        self.remove(&ws, "socket_error").await
    }
}

impl VoiceRoom {
    fn members(&self) -> Result<Vec<Member>> {
        self.state
            .get_websockets()
            .iter()
            .filter(|ws| is_open(ws))
            .filter_map(|ws| ws.deserialize_attachment().transpose())
            .collect()
    }

    fn broadcast(&self) -> Result<()> {
        let members = self
            .members()?
            .into_iter()
            .map(|m| m.participant().clone())
            .collect();
        let roster = serde_json::to_string(&Event::Members { members })?;
        for ws in self.state.get_websockets().iter().filter(|ws| is_open(ws)) {
            // A closing listener must not interrupt updates to everyone else.
            let _ = ws.send_with_str(&roster);
        }
        Ok(())
    }

    async fn remove(&self, ws: &WebSocket, reason: &str) -> Result<()> {
        let Some(member) = ws.deserialize_attachment::<Member>()? else {
            return Ok(());
        };
        ws.serialize_attachment(Option::<Member>::None)?;
        self.broadcast()?;
        diagnostics::left(&member.participant().id, reason, self.members()?.len());
        Self::close_tracks(&self.env, member).await
    }

    /// A lost network does not close the WebSocket. Remove members who stopped sending pings,
    /// otherwise they stay in the room and others keep asking for their audio.
    fn remove_silent(&self) -> Result<()> {
        let now = Date::now().as_millis();
        let mut departed = Vec::new();
        for ws in self.state.get_websockets() {
            let Some(member) = ws.deserialize_attachment::<Member>()? else {
                continue;
            };
            if member.is_silent(websocket::last_ping(&self.state, &ws), now) {
                ws.serialize_attachment(Option::<Member>::None)?;
                let _ = ws.close(Some(4008), Some("timeout"));
                departed.push(member);
            }
        }
        if departed.is_empty() {
            return Ok(());
        }
        self.broadcast()?;
        let remaining = self.members()?.len();
        for member in &departed {
            diagnostics::left(&member.participant().id, "timeout", remaining);
        }
        self.close_tracks_later(departed);
        Ok(())
    }

    /// The group was deleted: disconnect everyone and refuse new members.
    fn retire(&self) -> Result<Response> {
        self.retired.set(true);
        // Detach every member before starting any asynchronous SFU cleanup.
        let mut departed = Vec::new();
        for ws in self.state.get_websockets() {
            if let Some(member) = ws.deserialize_attachment::<Member>()? {
                ws.serialize_attachment(Option::<Member>::None)?;
                departed.push(member);
            }
            let _ = ws.close(Some(4004), Some("group_deleted"));
        }
        diagnostics::group_closed(departed.len());
        self.close_tracks_later(departed);
        Ok(Response::empty()?.with_status(204))
    }

    /// The SFU can take seconds to answer for a lost session. Do not make anyone wait for it.
    fn close_tracks_later(&self, departed: Vec<Member>) {
        let env = self.env.clone();
        self.state.wait_until(async move {
            for member in departed {
                if let Err(error) = Self::close_tracks(&env, member).await {
                    diagnostics::failed("cleanup", None, &error);
                }
            }
        });
    }

    async fn close_tracks(env: &Env, member: Member) -> Result<()> {
        let sfu = media_server(env)?;
        for tracks in member.into_tracks() {
            // The wrapper reports a failure. Continue with the remaining tracks.
            let _ = sfu.close(&tracks.session, &tracks.mids).await;
        }
        Ok(())
    }
}
