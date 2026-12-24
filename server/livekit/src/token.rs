//! Sign room access tokens for LiveKit.
//!
//! LiveKit verifies the JWT signature and enforces the room permissions.
//! The signing secret stays on the server.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use jsonwebtoken::{EncodingKey, Header, encode};
use serde::Serialize;
use uuid::Uuid;

use crate::config::Config;

/// Lifetime of a room access token.
const TOKEN_TTL: Duration = Duration::from_secs(6 * 60 * 60); // 6 hours

/// LiveKit expects camelCase grant names in the JWT, such as `roomJoin`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VideoGrant {
    room_join: bool,
    room: String,
    can_publish: bool,
    can_subscribe: bool,
}

/// JWT claims understood by LiveKit.
#[derive(Serialize)]
struct Claims {
    iss: String,  // LiveKit API key
    sub: String,  // Unique participant identity within the room
    name: String, // Display name
    nbf: u64,     // Earliest valid Unix timestamp
    exp: u64,     // Expiration as a Unix timestamp
    video: VideoGrant,
}

/// Issue a token for `display_name` to join `room`. `person` is the ID of the account, or the
/// name when there are no accounts.
pub fn create_token(
    config: &Config,
    room: &str,
    person: &str,
    display_name: &str,
) -> anyhow::Result<String> {
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();

    // LiveKit disconnects the previous participant when an identity is reused.
    // Add a random suffix, so one person can use two computers and names may repeat.
    let suffix = Uuid::new_v4().simple().to_string();
    let identity = format!("{person}#{}", &suffix[..6]);

    let claims = Claims {
        iss: config.api_key.clone(),
        sub: identity,
        name: display_name.to_string(),
        nbf: now,
        exp: now + TOKEN_TTL.as_secs(),
        video: VideoGrant {
            room_join: true,
            room: room.to_string(),
            can_publish: true,
            can_subscribe: true,
        },
    };

    // The default JWT header selects HS256 for signing with the LiveKit API secret.
    let key = EncodingKey::from_secret(config.api_secret.as_bytes())?;
    let token = encode(&Header::default(), &claims, &key)?;
    Ok(token)
}
