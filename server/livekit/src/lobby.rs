//! The shared list of groups in memory, with a copy in the database. The rules are in
//! `dadis_core::lobby`.
use std::{sync::Arc, time::Duration};

use axum::extract::ws::{CloseFrame, Message, WebSocket};
use dadis_core::lobby::{Change, Groups, Visitor};
use dadis_protocol::lobby::{Call, Command, ErrorCode, Event, parse};
use tokio::{
    sync::{Mutex, broadcast, watch},
    time::{Instant, timeout_at},
};
use uuid::Uuid;

use crate::{database::Database, groups, now_ms, online};

/// Clients ping every 25 seconds. A lost network does not close the connection by itself.
const SILENCE_LIMIT: Duration = Duration::from_secs(150);

pub struct Lobby {
    key: String,
    db: Arc<Database>,
    groups: Mutex<Groups>,
    /// Commands of all people together. A person could open many connections, and every deleted
    /// group stays in the database for a while.
    commands: Mutex<Visitor>,
    /// The latest list as a ready message. Every connection waits for its changes.
    list: watch::Sender<String>,
}

impl Lobby {
    pub fn open(key: String, db: Arc<Database>) -> anyhow::Result<Self> {
        let groups = groups::load(&db.lock())?;
        Ok(Self {
            key,
            db,
            list: watch::Sender::new(message(&groups)),
            groups: Mutex::new(groups),
            commands: Mutex::default(),
        })
    }

    pub fn key(&self) -> &str {
        &self.key
    }

    pub async fn contains(&self, id: &str) -> bool {
        self.groups.lock().await.contains(id)
    }

    /// Take over what the owner has restored, and forget what was deleted long ago.
    pub async fn refresh(&self) {
        let mut groups = self.groups.lock().await;
        let saved: Result<_, ErrorCode> = self.db.change(|db| {
            groups::forget_old(db)?;
            Ok(groups::load(db)?)
        });
        if let Ok(saved) = saved
            && saved != *groups
        {
            self.list.send_replace(message(&saved));
            *groups = saved;
        }
    }

    /// Keep one client informed until it leaves, stops answering or loses its access.
    pub async fn serve(&self, mut socket: WebSocket, mut news: News, may_stay: impl Fn() -> bool) {
        let mut list = self.list.subscribe();
        list.mark_changed();
        let mut visitor = Visitor::default();
        let mut deadline = Instant::now() + SILENCE_LIMIT;
        loop {
            // Every branch only waits, so the ones that lose do not drop a message.
            let next = tokio::select! {
                changed = list.changed() => match changed {
                    Ok(()) => Next::Tell(list.borrow_and_update().clone()),
                    Err(_) => return,
                },
                event = news.next() => match event {
                    Some(event) => Next::Tell(encode(&event)),
                    // The client has missed something. It connects again and reads the chat anew.
                    None => return,
                },
                received = timeout_at(deadline, socket.recv()) => match received {
                    Ok(Some(Ok(Message::Close(_)) | Err(_)) | None) | Err(_) => return,
                    Ok(Some(Ok(received))) => {
                        if !visitor.allow_message(now_ms()) {
                            let _ = socket.send(error(ErrorCode::RateLimited).into()).await;
                            return close(socket, "rate_limited").await;
                        }
                        // News do not count: only an answer shows that the client is there.
                        deadline = Instant::now() + SILENCE_LIMIT;
                        Next::Heard(received)
                    }
                },
            };
            // Clients ping regularly, so this also ends idle connections. And whoever was signed
            // out hears nothing more, even if it never says a word.
            if !may_stay() {
                return close(socket, "signed_out").await;
            }
            let reply = match next {
                Next::Tell(text) => Some(text),
                Next::Heard(message) => self.answer(message).await,
            };
            if let Some(reply) = reply
                && socket.send(reply.into()).await.is_err()
            {
                return;
            }
        }
    }

    /// A successful command has no answer of its own: everyone receives the new list.
    async fn answer(&self, received: Message) -> Option<String> {
        let text = match received {
            Message::Text(text) => text,
            // The library answers WebSocket pings itself.
            Message::Ping(_) | Message::Pong(_) => return None,
            _ => return Some(error(ErrorCode::InvalidMessage)),
        };
        if text == "ping" {
            return Some("pong".to_owned());
        }
        let Some(command) = parse(&text) else {
            return Some(error(ErrorCode::InvalidMessage));
        };
        if !self.commands.lock().await.allow_message(now_ms()) {
            return Some(error(ErrorCode::RateLimited));
        }
        self.apply(command).await.err().map(error)
    }

    async fn apply(&self, command: Command) -> Result<(), ErrorCode> {
        let mut groups = self.groups.lock().await;
        // Change a copy: a list that was not saved must not be shown to anyone.
        let mut next = groups.clone();
        let change = next.apply(command, || Uuid::new_v4().to_string())?;
        self.db.change(|db| {
            match &change {
                Change::Created(group) => groups::add(db, group)?,
                Change::Deleted(id) => groups::hide(db, id)?,
            }
            Ok(())
        })?;
        self.list.send_replace(message(&next));
        *groups = next;
        Ok(())
    }
}

enum Next {
    Tell(String),
    Heard(Message),
}

/// What a client has asked for besides the groups. Older ones do not know these events.
pub struct News {
    pub chat: Option<broadcast::Receiver<Event>>,
    pub calls: Option<watch::Receiver<Vec<Call>>>,
    pub online: Option<online::News>,
}

impl News {
    /// The next event, `None` when some were missed. Without any wishes it waits forever.
    async fn next(&mut self) -> Option<Event> {
        let Self {
            chat,
            calls,
            online,
        } = self;
        tokio::select! {
            Some(event) = async { Some(chat.as_mut()?.recv().await.ok()) } => event,
            Some(event) = async { Some(next_calls(calls.as_mut()?).await) } => event,
            Some(people) = async { Some(online.as_mut()?.next().await) } => {
                people.map(|people| Event::Online { people })
            }
            else => std::future::pending().await,
        }
    }
}

async fn next_calls(list: &mut watch::Receiver<Vec<Call>>) -> Option<Event> {
    list.changed().await.ok()?;
    let calls = list.borrow_and_update().clone();
    Some(Event::Calls { calls })
}

async fn close(mut socket: WebSocket, reason: &'static str) {
    let frame = CloseFrame {
        code: 1008,
        reason: reason.into(),
    };
    let _ = socket.send(Message::Close(Some(frame))).await;
}

fn message(groups: &Groups) -> String {
    encode(&Event::Groups {
        groups: groups.list().to_vec(),
    })
}

fn error(code: ErrorCode) -> String {
    encode(&Event::Error { code })
}

fn encode(event: &Event) -> String {
    serde_json::to_string(event).expect("lobby events contain only text")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_running_server_notices_a_restored_group() {
        let db = Database::in_memory();
        let lobby = Lobby::open("code".into(), db.clone()).unwrap();
        let mut list = lobby.list.subscribe();
        let name = "Друзья".to_owned();
        lobby.apply(Command::Create { name }).await.unwrap();
        let before = list.borrow_and_update().clone();
        let id = lobby.groups.lock().await.list()[0].id.clone();
        lobby
            .apply(Command::Delete { id: id.clone() })
            .await
            .unwrap();
        list.mark_unchanged();
        lobby.refresh().await;
        assert!(!list.has_changed().unwrap());

        groups::show(&db.lock(), &id, "Друзья").unwrap();
        lobby.refresh().await;
        assert!(list.has_changed().unwrap());
        assert_eq!(*list.borrow_and_update(), before);
        assert!(lobby.contains(&id).await);
    }
}
