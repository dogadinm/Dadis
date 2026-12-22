//! One Durable Object owns the WebSockets of one authorized room.
use std::cell::{Cell, RefCell};
use std::collections::HashSet;

use dadis_core::media::{MediaServer, Publication, Subscription};
use dadis_core::room::{Action, Member};
use dadis_protocol::{Command, Event, PROTOCOL, parse};
use serde::Deserialize;
use uuid::Uuid;
use worker::{
    Date, DurableObject, Env, Error, Method, Request, Response, Result, State, WebSocket,
    WebSocketIncomingMessage, WebSocketPair, WebSocketRequestResponsePair, durable_object,
};

use crate::{diagnostics, lobby::lobby_stub, media_server};

fn reject(ws: &WebSocket, code: &str) -> Result<()> {
    ws.send(&Event::Error {
        code: code.to_owned(),
    })
}

fn open(ws: &WebSocket) -> bool {
    ws.as_ref().ready_state() == web_sys::WebSocket::OPEN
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
        if let Ok(pair) = WebSocketRequestResponsePair::new("ping", "pong") {
            state.set_websocket_auto_response(&pair);
        }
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
            let lookup = lobby_stub(&self.env)?
                .fetch_with_str(&format!("https://lobby.internal/groups/{id}"))
                .await?;
            // A deletion can arrive while a successful directory lookup is in flight.
            // After hibernation the directory is authoritative, so no tombstone is needed.
            if self.retired.get() || lookup.status_code() != 204 {
                return Response::error("missing", 404);
            }
        }
        let member = Member::new(
            Uuid::new_v4().to_string(),
            guest.name,
            Date::now().as_millis(),
        );
        let WebSocketPair { client, server } = WebSocketPair::new()?;
        self.state.accept_web_socket(&server);
        server.serialize_attachment(&member)?;
        server.send(&Event::Welcome {
            id: member.participant().id.clone(),
        })?;
        self.broadcast()?;
        diagnostics::joined(&member.participant().id, self.members()?.len());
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
        let env = self.env.clone();
        self.state.wait_until(async move {
            for member in departed {
                if let Err(error) = Self::close_tracks(&env, member).await {
                    diagnostics::failed("group_cleanup", None, &error);
                }
            }
        });
        Ok(Response::empty()?.with_status(204))
    }

    fn members(&self) -> Result<Vec<Member>> {
        self.state
            .get_websockets()
            .iter()
            .filter(|ws| open(ws))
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
        for ws in self.state.get_websockets().iter().filter(|ws| open(ws)) {
            // A closing listener must not interrupt updates to everyone else.
            let _ = ws.send_with_str(&roster);
        }
        Ok(())
    }

    async fn handle(&self, ws: &WebSocket, mut member: Member, command: Command) -> Result<()> {
        let peers = if matches!(command, Command::Subscribe { .. }) {
            self.members()?
        } else {
            Vec::new()
        };
        let action = match member.command(command, &peers) {
            Ok(action) => action,
            Err(code) => return reject(ws, code),
        };
        let sfu = media_server(&self.env)?;
        match action {
            Action::Broadcast => {
                ws.serialize_attachment(&member)?;
                self.broadcast()
            }
            Action::Publish { mid, sdp } => {
                let Publication { session, answer } = sfu.publish(&mid, &sdp).await?;
                // Re-read after every await. The socket may have left or consumed more quota.
                let Some(mut current) = Self::current(ws)? else {
                    return sfu.close(&session, &[mid]).await;
                };
                current.published(session, mid);
                ws.serialize_attachment(&current)?;
                ws.send(&Event::Published { sdp: answer })
            }
            Action::Subscribe {
                source,
                publisher,
                receiver,
            } => {
                let Subscription {
                    session,
                    mid,
                    offer: sdp,
                } = sfu.subscribe(receiver.as_deref(), &publisher).await?;
                let Some(mut current) = Self::current(ws)? else {
                    return sfu.close(&session, &[mid]).await;
                };
                if !current.subscribed(&source, &session, &mid, &self.members()?) {
                    sfu.close(&session, &[mid]).await?;
                    return Err("Publisher left during negotiation".into());
                }
                ws.serialize_attachment(&current)?;
                ws.send(&Event::Offer {
                    id: source,
                    mid,
                    sdp,
                })
            }
            Action::Answer { receiver, sdp } => {
                sfu.answer(&receiver, &sdp).await?;
                let Some(mut current) = Self::current(ws)? else {
                    return Ok(());
                };
                current.answered();
                ws.serialize_attachment(&current)?;
                ws.send(&Event::Subscribed)
            }
        }
    }

    fn current(ws: &WebSocket) -> Result<Option<Member>> {
        if open(ws) {
            ws.deserialize_attachment()
        } else {
            Ok(None)
        }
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

    async fn close_tracks(env: &Env, member: Member) -> Result<()> {
        let sfu = media_server(env)?;
        for tracks in member.into_tracks() {
            // The wrapper reports a failure. Continue with the remaining tracks.
            let _ = sfu.close(&tracks.session, &tracks.mids).await;
        }
        Ok(())
    }
}
