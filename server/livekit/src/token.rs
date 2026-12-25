//! Sign tokens for LiveKit: for people who join a room and for the questions of this server.
//!
//! LiveKit verifies the JWT signature and enforces the room permissions.
//! The signing secret stays on the server.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use dadis_protocol::account::Profile;
use jsonwebtoken::{EncodingKey, Header, encode};
use serde::Serialize;
use uuid::Uuid;

use crate::config::Config;

/// Lifetime of a room access token.
const TOKEN_TTL: Duration = Duration::from_secs(6 * 60 * 60); // 6 hours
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

/// Issue a token for `person` to join `room`.
pub fn create_token(config: &Config, room: &str, person: &Profile) -> anyhow::Result<String> {
    // LiveKit disconnects the previous participant when an identity is reused.
    // Add a random suffix, so one person can use two computers.
    let suffix = Uuid::new_v4().simple().to_string();
    let identity = format!("{}#{}", person.id, &suffix[..6]);

    let grant = VideoGrant {
        room_join: true,
        room: room.to_string(),
        can_publish: true,
        can_subscribe: true,
    };
    sign(config, identity, person.name.clone(), TOKEN_TTL, grant)
}

/// The person behind an identity from `create_token`.
pub fn person_id(identity: &str) -> &str {
    identity.split('#').next().unwrap_or_default()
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
