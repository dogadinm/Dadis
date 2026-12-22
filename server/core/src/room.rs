//! Room decisions shared by native and WebAssembly servers.
//! The caller supplies the room snapshot, participant ID and time.
use std::collections::BTreeMap;

use dadis_protocol::voice::{Command, Participant};
use serde::{Deserialize, Serialize};

use crate::limits;

/// Clients ping every 25 seconds. A hidden window may do so only once a minute,
/// so allow two missed pings before treating the connection as lost.
const SILENCE_LIMIT_MS: u64 = 150_000;

#[derive(Serialize, Deserialize)]
pub struct Member {
    public: Participant,
    sender: Option<Sender>,
    receiver: Option<Receiver>,
    window_ms: u64,
    count: u32,
}

#[derive(Serialize, Deserialize)]
struct Sender {
    session: String,
    mid: String,
}

#[derive(Serialize, Deserialize)]
struct Receiver {
    session: String,
    mids: BTreeMap<String, String>,
    pending: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Action {
    Broadcast,
    Publish {
        mid: String,
        sdp: String,
    },
    Subscribe {
        source: String,
        publisher: String,
        receiver: Option<String>,
    },
    Answer {
        receiver: String,
        sdp: String,
    },
}

pub struct CloseTracks {
    pub session: String,
    pub mids: Vec<String>,
}

impl Member {
    pub fn new(id: String, name: String, now_ms: u64) -> Self {
        Self {
            public: Participant {
                id,
                name,
                muted: true,
                ready: false,
            },
            sender: None,
            receiver: None,
            window_ms: now_ms,
            count: 0,
        }
    }

    pub fn participant(&self) -> &Participant {
        &self.public
    }

    pub fn allow_message(&mut self, now_ms: u64) -> bool {
        limits::allow_message(&mut self.window_ms, &mut self.count, now_ms)
    }

    /// Whether the connection vanished without closing. `window_ms` starts at the time of
    /// joining and follows later messages. Pings are answered elsewhere and passed in here.
    pub fn is_silent(&self, last_ping_ms: Option<u64>, now_ms: u64) -> bool {
        let last_seen = self.window_ms.max(last_ping_ms.unwrap_or(0));
        now_ms.saturating_sub(last_seen) > SILENCE_LIMIT_MS
    }

    // Only subscription needs a roster. Caller provides the other members of this room.
    pub fn command(&mut self, command: Command, room: &[Member]) -> Result<Action, &'static str> {
        match command {
            Command::Publish { mid, sdp } => {
                if self.sender.is_some() {
                    return Err("already_published");
                }
                Ok(Action::Publish { mid, sdp })
            }
            Command::Ready | Command::Mute { .. } => {
                if self.sender.is_none() {
                    return Err("not_published");
                }
                if let Command::Mute { muted } = command {
                    self.public.muted = muted;
                } else {
                    self.public.ready = true;
                }
                Ok(Action::Broadcast)
            }
            Command::Subscribe { id } => {
                let rx = self.receiver.as_ref();
                if rx.is_some_and(|rx| rx.pending) {
                    return Err("answer_required");
                }
                let sender = room
                    .iter()
                    .find(|m| m.public.ready && m.public.id == id && id != self.public.id)
                    .and_then(|m| m.sender.as_ref())
                    .ok_or("unavailable")?;
                if rx.is_some_and(|rx| rx.mids.contains_key(&id)) {
                    return Err("already_subscribed");
                }
                Ok(Action::Subscribe {
                    source: id,
                    publisher: sender.session.clone(),
                    receiver: rx.map(|r| r.session.clone()),
                })
            }
            Command::Answer { sdp } => {
                let Some(rx) = self.receiver.as_ref().filter(|rx| rx.pending) else {
                    return Err("unexpected_answer");
                };
                Ok(Action::Answer {
                    receiver: rx.session.clone(),
                    sdp,
                })
            }
        }
    }

    pub fn published(&mut self, session: String, mid: String) {
        self.sender = Some(Sender { session, mid });
    }

    /// Check the fresh room after the media request. A late offer for a departed
    /// source cannot be applied, so the caller must close the affected track.
    pub fn subscribed(&mut self, source: &str, session: &str, mid: &str, room: &[Member]) -> bool {
        let present = |id: &str| room.iter().any(|m| m.public.id == id && m.public.ready);
        if !present(source) {
            return false;
        }
        let rx = self.receiver.get_or_insert_with(|| Receiver {
            session: session.to_owned(),
            mids: BTreeMap::new(),
            pending: false,
        });
        rx.mids.retain(|id, _| present(id));
        rx.mids.insert(source.to_owned(), mid.to_owned());
        rx.pending = true;
        true
    }

    pub fn answered(&mut self) {
        if let Some(rx) = self.receiver.as_mut() {
            rx.pending = false;
        }
    }

    pub fn into_tracks(self) -> Vec<CloseTracks> {
        let mut tracks = Vec::new();
        if let Some(sender) = self.sender {
            tracks.push(CloseTracks {
                session: sender.session,
                mids: vec![sender.mid],
            });
        }
        if let Some(receiver) = self.receiver {
            tracks.push(CloseTracks {
                session: receiver.session,
                mids: receiver.mids.into_values().collect(),
            });
        }
        tracks
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn member(id: &str) -> Member {
        Member::new(id.into(), "Guest".into(), 100)
    }

    #[test]
    fn a_saved_member_keeps_its_format() {
        let saved = json!({
            "public": {"id": "a", "name": "Guest", "ready": true, "muted": false},
            "sender": {"session": "tx", "mid": "0"},
            "receiver": {"session": "rx", "mids": {"b": "1"}, "pending": true},
            "window_ms": 100,
            "count": 2,
        });
        let member: Member = serde_json::from_value(saved.clone()).unwrap();
        assert_eq!(serde_json::to_value(member).unwrap(), saved);
    }

    #[test]
    fn window_is_per_member_and_resets_at_ten_seconds() {
        let mut a = member("a");
        for _ in 0..60 {
            assert!(a.allow_message(100));
        }
        assert!(!a.allow_message(10_099));
        assert!(member("b").allow_message(10_099));
        assert!(a.allow_message(10_100));
    }

    #[test]
    fn a_member_is_silent_without_recent_pings_or_messages() {
        let mut member = member("a");
        assert!(!member.is_silent(None, 150_100));
        assert!(member.is_silent(None, 150_101));
        assert!(!member.is_silent(Some(100_000), 250_000));
        assert!(member.is_silent(Some(100_000), 250_001));
        assert!(member.allow_message(200_000));
        assert!(!member.is_silent(Some(100_000), 350_000));
        // A clock that moved back must not disconnect anyone.
        assert!(!member.is_silent(None, 0));
    }

    #[test]
    fn a_track_is_not_discoverable_until_ready() {
        let mut host = member("a");
        let mut guest = member("b");
        let subscribe = || Command::Subscribe { id: "a".into() };
        assert_eq!(host.command(Command::Ready, &[]), Err("not_published"));
        host.published("session".into(), "0".into());
        assert_eq!(
            guest.command(subscribe(), std::slice::from_ref(&host)),
            Err("unavailable")
        );
        assert_eq!(host.command(Command::Ready, &[]), Ok(Action::Broadcast));
        assert!(host.participant().muted);
        assert!(matches!(
            guest.command(subscribe(), &[host]),
            Ok(Action::Subscribe { receiver: None, .. })
        ));
        assert!(!guest.subscribed("a", "rx", "0", &[]));
        assert!(guest.into_tracks().is_empty());
    }
}
