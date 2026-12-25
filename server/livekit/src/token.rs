//! Sign tokens for LiveKit: for people who join a room and for the questions of this server.
//!
//! LiveKit verifies the JWT signature and enforces the room permissions.
//! The signing secret stays on the server.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use dadis_core::access::account_key::fingerprint;
use dadis_protocol::account::Profile;
use jsonwebtoken::{EncodingKey, Header, encode};
use serde::Serialize;

use crate::config::Config;

/// Enough to join. The client asks for a new token for every attempt, and LiveKit itself renews
/// the token of a person who is already in the room.
const TOKEN_TTL: Duration = Duration::from_secs(10 * 60);
/// The server signs a new token for every question.
const ADMIN_TTL: Duration = Duration::from_secs(60);

/// LiveKit expects camelCase grant names in the JWT, such as `roomJoin`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VideoGrant {
    room_join: bool,
    room: String,
    can_publish: bool,
    can_subscribe: bool,
    /// Everyone in the room receives what is published, so nothing but the voice is allowed.
    can_publish_sources: [&'static str; 1],
    can_publish_data: bool,
}

/// What the server itself may do: see all rooms and who is in one of them.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AdminGrant<'a> {
    room_list: bool,
    room_admin: bool,
    room: &'a str,
}

/// JWT claims understood by LiveKit.
#[derive(Serialize)]
struct Claims<Grant> {
    iss: String,  // LiveKit API key
    sub: String,  // Unique participant identity within the room
    name: String, // Display name
    nbf: u64,     // Earliest valid Unix timestamp
    exp: u64,     // Expiration as a Unix timestamp
    video: Grant,
}

/// Issue a token for `person` to join `room` from the computer with the key `device`.
pub fn create_token(
    config: &Config,
    room: &str,
    person: &Profile,
    device: &str,
) -> anyhow::Result<String> {
    // LiveKit disconnects the previous participant when an identity is reused. So one person can
    // use two computers, but one computer is never in the room twice, also after a crash.
    let identity = format!("{}#{}", person.id, fingerprint(device));

    let grant = VideoGrant {
        room_join: true,
        room: room.to_string(),
        can_publish: true,
        can_subscribe: true,
        can_publish_sources: ["microphone"],
        can_publish_data: false,
    };
    sign(config, identity, person.name.clone(), TOKEN_TTL, grant)
}

/// The person and the computer behind an identity from `create_token`.
pub fn person_and_computer(identity: &str) -> (&str, &str) {
    identity.split_once('#').unwrap_or((identity, ""))
}

/// A token for the administrative API. It never leaves the server.
pub fn create_admin_token(config: &Config, room: &str) -> anyhow::Result<String> {
    let grant = AdminGrant {
        room_list: true,
        room_admin: true,
        room,
    };
    sign(
        config,
        "dadis-server".into(),
        String::new(),
        ADMIN_TTL,
        grant,
    )
}

fn sign(
    config: &Config,
    sub: String,
    name: String,
    ttl: Duration,
    video: impl Serialize,
) -> anyhow::Result<String> {
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    let claims = Claims {
        iss: config.api_key.clone(),
        sub,
        name,
        nbf: now,
        exp: now + ttl.as_secs(),
        video,
    };

    // The default JWT header selects HS256 for signing with the LiveKit API secret.
    let key = EncodingKey::from_secret(config.api_secret.as_bytes())?;
    Ok(encode(&Header::default(), &claims, &key)?)
}
