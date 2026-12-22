//! One Durable Object owns the WebSockets of one authorized room.
use std::cell::RefCell;
use std::collections::HashSet;

use dadis_core::media::{MediaServer, Publication, Subscription};
use dadis_core::room::{Action, Member};
use dadis_protocol::{Command, Event, PROTOCOL, parse};
use serde::Deserialize;
use uuid::Uuid;
use worker::{
    Date, DurableObject, Env, Error, Request, Response, Result, State, WebSocket,
    WebSocketIncomingMessage, WebSocketPair, WebSocketRequestResponsePair, durable_object,
};

use crate::media_server;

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
        }
    }

    async fn fetch(&self, req: Request) -> Result<Response> {
        #[derive(Deserialize)]
        struct Guest {
            name: String,
        }
        let guest = req.query::<Guest>()?;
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
            return self.remove(&ws).await;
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
        if result.is_err() {
            // The upstream mutation may have succeeded. Resume on fresh peer connections.
            let _ = reject(&ws, "media_error");
            let _ = ws.close(Some(1011), Some("media_error"));
            return self.remove(&ws).await;
        }
        Ok(())
    }

    async fn websocket_close(
        &self,
        ws: WebSocket,
        _code: usize,
        _reason: String,
        _clean: bool,
    ) -> Result<()> {
        self.remove(&ws).await
    }

    async fn websocket_error(&self, ws: WebSocket, _error: Error) -> Result<()> {
        self.remove(&ws).await
    }
}

impl VoiceRoom {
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

    async fn remove(&self, ws: &WebSocket) -> Result<()> {
        let Some(member) = ws.deserialize_attachment::<Member>()? else {
            return Ok(());
        };
        ws.serialize_attachment(Option::<Member>::None)?;
        self.broadcast()?;
        let sfu = media_server(&self.env)?;
        for tracks in member.into_tracks() {
            if sfu.close(&tracks.session, &tracks.mids).await.is_err() {
                worker::console_warn!("SFU cleanup incomplete");
            }
        }
        Ok(())
    }
}
