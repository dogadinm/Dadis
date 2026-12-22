//! Everything the Worker reports about itself. Other modules only call the functions below.
//!
//! Entries appear under Workers Logs in the Cloudflare dashboard, one object per event.
//! Never pass names, room titles, access codes, SDP or SFU session IDs to this module.
//! A participant ID is random, issued per connection and also shown in the client's report.
use serde_json::{Value, json};
use worker::{Error, js_sys::JSON};

mod media;

pub use media::Observed;

/// A request was refused before a WebSocket was opened.
pub fn refused(status: u16, reason: &str) {
    warn(json!({"event": "refused", "status": status, "reason": reason}));
}

pub fn joined(member: &str, members: usize) {
    info(json!({"event": "joined", "member": member, "members": members}));
}

pub fn left(member: &str, reason: &str, members: usize) {
    info(json!({"event": "left", "member": member, "reason": reason, "members": members}));
}

pub fn group_closed(members: usize) {
    info(json!({"event": "group_closed", "members": members}));
}

/// An operation failed. `member` is absent when it does not concern one participant.
pub fn failed(operation: &str, member: Option<&str>, error: &Error) {
    warn(json!({
        "event": "failed",
        "operation": operation,
        "member": member,
        "error": error.to_string(),
    }));
}

// Workers Logs can only filter by field when it receives an object instead of text.
fn info(entry: Value) {
    if let Ok(entry) = JSON::parse(&entry.to_string()) {
        web_sys::console::log_1(&entry);
    }
}

fn warn(entry: Value) {
    if let Ok(entry) = JSON::parse(&entry.to_string()) {
        web_sys::console::warn_1(&entry);
    }
}
