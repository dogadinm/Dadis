use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;

pub fn field(value: &str, max: usize) -> Option<&str> {
    // Match the JavaScript trim used when issuing room invitations.
    let text = value.trim_matches(|c: char| c == '\u{feff}' || c.is_whitespace() && c != '\u{85}');
    (!text.is_empty() && text.chars().count() <= max && !text.bytes().any(|b| b < 0x20))
        .then_some(text)
}

pub fn valid_key(key: &str) -> bool {
    key.len() == 64 && key.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

pub fn allowed(header: &str, room: &str, key: &str, now_secs: u64) -> bool {
    let Some((protocol, token)) = header.split_once(',') else {
        return false;
    };
    if protocol.trim() != dadis_protocol::PROTOCOL || !valid_key(key) {
        return false;
    }
    let Some((expiry, signature)) = token
        .trim()
        .strip_prefix("v1.")
        .and_then(|v| v.split_once('.'))
    else {
        return false;
    };
    if expiry.len() != 10 || !expiry.bytes().all(|b| b.is_ascii_digit()) || signature.len() != 43 {
        return false;
    }
    let Ok(expires) = expiry.parse::<u64>() else {
        return false;
    };
    if expires <= now_secs {
        return false;
    }

    // tools/invite.mjs signs JSON.stringify([room, expires]) using the UTF-8 key as written.
    let (Ok(signature), Ok(payload), Ok(mut mac)) = (
        URL_SAFE_NO_PAD.decode(signature),
        serde_json::to_vec(&(room, expires)),
        Hmac::<Sha256>::new_from_slice(key.as_bytes()),
    ) else {
        return false;
    };
    mac.update(&payload);
    mac.verify_slice(&signature).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    // Fixed fixture issued by tools/invite.mjs for "Друзья" with the test key below.
    const HEADER: &str = "dadis.v1, v1.2000000000.T0WMM3A_0Zh3FIIQSD8m4f8HuqPDpWMmMJC2alZpKM4";

    #[test]
    fn trims_before_counting_code_points_and_rejects_controls() {
        assert_eq!(field(" \u{feff}И🎮\t", 2), Some("И🎮"));
        assert_eq!(field("🎮🎮🎮", 2), None);
        assert_eq!(field(" \n ", 64), None);
        assert_eq!(field("x\0y", 32), None);
    }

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
