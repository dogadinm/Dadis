//! The shared list of groups in memory, with a copy on disk. The rules are in `dadis_core::lobby`.
//! The server for Cloudflare does the same with a Durable Object.
use std::{fs, io, path::PathBuf, time::Duration};

use anyhow::Context;
use axum::extract::ws::{CloseFrame, Message, WebSocket};
use dadis_core::lobby::{Groups, Visitor};
use dadis_protocol::lobby::{Command, ErrorCode, Event, parse};
use tokio::sync::{Mutex, watch};
use uuid::Uuid;

use crate::{config::LobbyConfig, now_ms};

/// Clients ping every 25 seconds. A lost network does not close the connection by itself.
const SILENCE_LIMIT: Duration = Duration::from_secs(150);

pub struct Lobby {
    key: String,
    file: PathBuf,
    groups: Mutex<Groups>,
    /// The latest list as a ready message. Every connection waits for its changes.
    list: watch::Sender<String>,
}

impl Lobby {
    pub fn open(config: &LobbyConfig) -> anyhow::Result<Self> {
        fs::create_dir_all(&config.data_dir).context("Не удалось создать DADIS_DATA_DIR")?;
        let file = config.data_dir.join("groups.json");
        let groups = match fs::read(&file) {
            Ok(saved) => serde_json::from_slice(&saved).context("Файл groups.json повреждён")?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => Groups::default(),
            Err(error) => return Err(error).context("Не удалось прочитать groups.json"),
        };
        Ok(Self {
            key: config.key.clone(),
            file,
            list: watch::Sender::new(message(&groups)),
            groups: Mutex::new(groups),
        })
    }

    pub fn key(&self) -> &str {
        &self.key
    }

    pub async fn contains(&self, id: &str) -> bool {
        self.groups.lock().await.contains(id)
    }

    /// Keep one client informed until it leaves, stops answering or loses its access.
    pub async fn serve(&self, mut socket: WebSocket, may_stay: impl Fn() -> bool) {
        let mut list = self.list.subscribe();
        list.mark_changed();
        let mut visitor = Visitor::default();
        loop {
            // Both branches only wait, so the one that loses does not drop a message.
            let reply = tokio::select! {
                changed = list.changed() => match changed {
                    Ok(()) => Some(list.borrow_and_update().clone()),
                    Err(_) => return,
                },
                received = tokio::time::timeout(SILENCE_LIMIT, socket.recv()) => match received {
                    Ok(Some(Ok(Message::Close(_)) | Err(_)) | None) | Err(_) => return,
                    Ok(Some(Ok(received))) => {
                        if !visitor.allow_message(now_ms()) {
                            let _ = socket.send(error(ErrorCode::RateLimited).into()).await;
                            return close(socket, "rate_limited").await;
                        }
                        // Clients ping regularly, so this also ends idle connections.
                        if !may_stay() {
                            return close(socket, "signed_out").await;
                        }
                        self.answer(received).await
                    }
                },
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
        self.apply(command).await.err().map(error)
    }

    async fn apply(&self, command: Command) -> Result<(), ErrorCode> {
        let mut groups = self.groups.lock().await;
        // Change a copy: a list that was not saved must not be shown to anyone.
        let mut next = groups.clone();
        next.apply(command, || Uuid::new_v4().to_string())?;
        self.save(&next).map_err(|error| {
            tracing::error!("не удалось сохранить список групп: {error}");
            ErrorCode::Server
        })?;
        self.list.send_replace(message(&next));
        *groups = next;
        Ok(())
    }

    /// Replace the file in one step, so a power loss cannot leave half of it.
    fn save(&self, groups: &Groups) -> io::Result<()> {
        let draft = self.file.with_extension("new");
        fs::write(&draft, serde_json::to_vec(groups)?)?;
        fs::rename(draft, &self.file)
    }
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
