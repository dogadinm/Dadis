//! Carry out one participant's command, with the media server where needed.
//! The rules live in `dadis_core::room`; this file only performs the resulting action.
use dadis_core::media::{MediaServer, Publication, Subscription};
use dadis_core::room::{Action, Member};
use dadis_protocol::voice::{Command, Event};
use worker::{Result, WebSocket};

use super::{VoiceRoom, reject};
use crate::{media_server, sfu::SfuError, websocket::is_open};

impl VoiceRoom {
    pub(super) async fn handle(
        &self,
        ws: &WebSocket,
        mut member: Member,
        command: Command,
    ) -> Result<()> {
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
                let Some(mut current) = current(ws)? else {
                    return Ok(sfu.close(&session, &[mid]).await?);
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
                let result = sfu.subscribe(receiver.as_deref(), &publisher).await;
                let Subscription {
                    session,
                    mid,
                    offer: sdp,
                } = match result {
                    Ok(subscription) => subscription,
                    // The receiving session may now wait for an answer to a lost offer.
                    // Only fresh connections are safe.
                    Err(error @ SfuError::Unknown(_)) if receiver.is_some() => {
                        return Err(error.into());
                    }
                    // The publisher may have vanished without closing the connection. Broken audio
                    // of one participant must not end the call of another. The cause is logged.
                    Err(_) => return reject(ws, "unavailable"),
                };
                let Some(mut current) = current(ws)? else {
                    return Ok(sfu.close(&session, &[mid]).await?);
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
                let Some(mut current) = current(ws)? else {
                    return Ok(());
                };
                current.answered();
                ws.serialize_attachment(&current)?;
                ws.send(&Event::Subscribed)
            }
        }
    }
}

/// The latest saved state of a participant who is still connected.
fn current(ws: &WebSocket) -> Result<Option<Member>> {
    if is_open(ws) {
        ws.deserialize_attachment()
    } else {
        Ok(None)
    }
}
