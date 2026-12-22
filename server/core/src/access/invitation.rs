//! A signed invitation to one direct room: `v1.<expiry>.<signature>`.
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use dadis_protocol::voice::PROTOCOL;
use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;

pub fn valid_key(key: &str) -> bool {
    key.len() == 64 && key.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

pub fn allowed(header: &str, room: &str, key: &str, now_secs: u64) -> bool {
    valid_key(key) && verify(header, room, key, now_secs).is_some()
}

fn verify(header: &str, room: &str, key: &str, now_secs: u64) -> Option<()> {
    let (expiry, signature) = super::code(header, PROTOCOL, "v1.")?.split_once('.')?;
    if expiry.len() != 10 || !expiry.bytes().all(|b| b.is_ascii_digit()) || signature.len() != 43 {
        return None;
    }
    let expires = expiry.parse::<u64>().ok()?;
    if expires <= now_secs {
        return None;
    }

    // server/cloudflare/tools/invite.mjs signs JSON.stringify([room, expires]) using the UTF-8 key as written.
    let signature = URL_SAFE_NO_PAD.decode(signature).ok()?;
    let payload = serde_json::to_vec(&(room, expires)).ok()?;
    let mut mac = Hmac::<Sha256>::new_from_slice(key.as_bytes()).ok()?;
    mac.update(&payload);
    mac.verify_slice(&signature).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    // Issued by server/cloudflare/tools/invite.mjs for "Друзья" with the test key below.
    const HEADER: &str = "dadis.v1, v1.2000000000.T0WMM3A_0Zh3FIIQSD8m4f8HuqPDpWMmMJC2alZpKM4";

    #[test]
    fn accepts_the_issued_room_only_before_expiration() {
        let key = "ab".repeat(32);
        assert!(allowed(HEADER, "Друзья", &key, 1_999_999_999));
        assert!(!allowed(HEADER, "Друзья", &key, 2_000_000_000));
        assert!(!allowed(HEADER, "друзья", &key, 1));
        assert!(!allowed(HEADER, "Друзья", &"bb".repeat(32), 1));
        assert!(!allowed(
            &HEADER.replace("2000000000", "2000000001"),
            "Друзья",
            &key,
            1
        ));
    }

    #[test]
    fn rejects_bad_configuration_and_malformed_protocols() {
        for key in ["", "ab", &"AB".repeat(32), &"zz".repeat(32)] {
            assert!(!valid_key(key));
        }
        let key = "ab".repeat(32);
        for header in [
            String::new(),
            HEADER.replace("dadis.v1", "dadis.v2"),
            HEADER.replace("v1.200", "v2.200"),
            HEADER.replace("T0W", "T.W"),
            format!("{HEADER}, extra"),
        ] {
            assert!(!allowed(&header, "Друзья", &key, 1));
        }
    }
}
