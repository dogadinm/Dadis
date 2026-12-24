//! The chat of a group. Messages are written and read over HTTP. The lobby connection announces
//! changes, see `lobby::Event`.
use serde::{Deserialize, Serialize};

use crate::account::Profile;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ChatMessage {
    /// Chosen by the sender, so a repeated request does not write the message twice.
    pub id: String,
    /// Grows with every message on the server and gives them one order for everyone.
    pub number: u32,
    pub author: Profile,
    pub text: String,
    /// Milliseconds since 1970 by the clock of the server.
    #[cfg_attr(test, ts(type = "number"))]
    pub sent_at: u64,
}

#[derive(Debug, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct NewMessage {
    pub id: String,
    pub text: String,
}

/// Messages from old to new.
#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct MessagePage {
    /// The ID of the person who asks, to find the own messages.
    pub me: String,
    pub messages: Vec<ChatMessage>,
    /// There are older messages before these.
    pub more: bool,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ChatFailure {
    pub code: ErrorCode,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "ChatErrorCode"))]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    /// The text is empty or too long, or the ID is not a new UUID.
    InvalidMessage,
    /// There is no such group.
    Missing,
    /// Only the author may delete a message.
    NotYours,
    SignedOut,
    RateLimited,
    Server,
}
