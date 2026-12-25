//! Messages of the shared, voice-free lobby.
use serde::{Deserialize, Serialize};

use crate::{account::Profile, chat::ChatMessage};

pub const PROTOCOL: &str = "dadis.lobby.v1";
const MAX_BYTES: usize = 1024;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Group {
    pub id: String,
    pub name: String,
}

/// The people who are in the call of a group right now.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Call {
    pub group: String,
    pub people: Vec<Profile>,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "LobbyCommand"))]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
pub enum Command {
    Create { name: String },
    Delete { id: String },
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "LobbyEvent"))]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Event {
    Groups {
        groups: Vec<Group>,
    },
    Error {
        code: ErrorCode,
    },
    /// All calls with people in them. Only clients that ask for the calls get this.
    Calls {
        calls: Vec<Call>,
    },
    /// Everyone who has Dadis open, also those in a call. Only clients that ask for it get this.
    Online {
        people: Vec<Profile>,
    },
    /// A new message in the chat of a group. Only clients that ask for the chat get this and
    /// `Removed`, because older ones disconnect on an unknown event.
    Message {
        group: String,
        message: ChatMessage,
    },
    /// The author has deleted a message.
    Removed {
        group: String,
        id: String,
    },
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "LobbyErrorCode"))]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    InvalidName,
    Duplicate,
    Limit,
    Missing,
    InvalidMessage,
    RateLimited,
    Server,
}

pub fn parse(message: &str) -> Option<Command> {
    if message.len() > MAX_BYTES {
        return None;
    }
    serde_json::from_str(message).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_known_commands_and_fields_within_the_limit() {
        let id = "test".to_owned();
        assert_eq!(
            parse(r#"{"type":"delete","id":"test"}"#),
            Some(Command::Delete { id })
        );
        for message in [
            "invalid",
            r#"{"type":"rename","id":"test"}"#,
            r#"{"type":"create"}"#,
            r#"{"type":"create","name":"a","id":"b"}"#,
        ] {
            assert_eq!(parse(message), None);
        }
        let create = r#"{"type":"create","name":"a"}"#;
        let at_limit = format!("{create}{}", " ".repeat(MAX_BYTES - create.len()));
        assert!(parse(&at_limit).is_some());
        assert_eq!(parse(&format!("{at_limit} ")), None);
    }

    #[test]
    fn events_keep_their_wire_format() {
        let group = Group {
            id: "1".into(),
            name: "Друзья".into(),
        };
        for (event, wire) in [
            (
                Event::Groups {
                    groups: vec![group],
                },
                r#"{"type":"groups","groups":[{"id":"1","name":"Друзья"}]}"#,
            ),
            (
                Event::Error {
                    code: ErrorCode::InvalidName,
                },
                r#"{"type":"error","code":"invalid_name"}"#,
            ),
            (
                Event::Calls {
                    calls: vec![Call {
                        group: "1".into(),
                        people: vec![Profile {
                            id: "4".into(),
                            name: "Вася".into(),
                        }],
                    }],
                },
                r#"{"type":"calls","calls":[{"group":"1","people":[{"id":"4","name":"Вася"}]}]}"#,
            ),
            (
                Event::Online {
                    people: vec![Profile {
                        id: "4".into(),
                        name: "Вася".into(),
                    }],
                },
                r#"{"type":"online","people":[{"id":"4","name":"Вася"}]}"#,
            ),
            (
                Event::Message {
                    group: "1".into(),
                    message: ChatMessage {
                        id: "2".into(),
                        number: 3,
                        author: Profile {
                            id: "4".into(),
                            name: "Вася".into(),
                        },
                        text: "Привет".into(),
                        sent_at: 5,
                    },
                },
                r#"{"type":"message","group":"1","message":{"id":"2","number":3,"author":{"id":"4","name":"Вася"},"text":"Привет","sent_at":5}}"#,
            ),
            (
                Event::Removed {
                    group: "1".into(),
                    id: "2".into(),
                },
                r#"{"type":"removed","group":"1","id":"2"}"#,
            ),
        ] {
            assert_eq!(serde_json::to_string(&event).unwrap(), wire);
        }
    }
}
