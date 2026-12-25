//! The two keys of an account. The host provides the random bytes and stores only digests.
//!
//! - The sign-in key opens the account on another computer. People see it and type it in.
//! - The device key signs one computer in every day. It travels as `u1.<key>` in the same
//!   places as the lobby code.
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use sha2::{Digest, Sha256};

const DEVICE_PREFIX: &str = "u1.";
const LABEL: &str = "DADIS";
/// Without 0, 1, I and O, which are easy to confuse.
const ALPHABET: &[u8; 32] = b"23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const LENGTH: usize = 20;
const GROUP: usize = 4;

/// 100 random bits, for example `DADIS-7K4M-X9PQ-2HTR-W6NB-E3VC`.
pub fn sign_in_key(random: [u8; LENGTH]) -> String {
    format(random.map(|byte| ALPHABET[usize::from(byte % 32)]))
}

/// The same key in its usual form, however it was typed: `None` when it cannot be a key.
pub fn parse_sign_in_key(typed: &str) -> Option<String> {
    let typed = typed.trim().to_ascii_uppercase();
    let symbols: Vec<u8> = typed
        .strip_prefix(LABEL)
        .unwrap_or(&typed)
        .bytes()
        .filter(|byte| !matches!(byte, b'-' | b' '))
        .take(LENGTH + 1)
        .collect();
    let symbols: [u8; LENGTH] = symbols.try_into().ok()?;
    symbols
        .iter()
        .all(|symbol| ALPHABET.contains(symbol))
        .then(|| format(symbols))
}

fn format(symbols: [u8; LENGTH]) -> String {
    let mut key = LABEL.to_owned();
    for (index, symbol) in symbols.into_iter().enumerate() {
        if index % GROUP == 0 {
            key.push('-');
        }
        key.push(char::from(symbol));
    }
    key
}

pub fn device_key(random: [u8; 32]) -> String {
    URL_SAFE_NO_PAD.encode(random)
}

/// The device key that a WebSocket client offers next to `protocol`.
pub fn offered<'a>(header: &'a str, protocol: &str) -> Option<&'a str> {
    super::code(header, protocol, DEVICE_PREFIX)
}

/// The device key of an HTTP request: `Authorization: Bearer u1.<key>`.
pub fn bearer(header: &str) -> Option<&str> {
    super::bearer(header, DEVICE_PREFIX)
}

/// Keys are long and random, so a plain digest is enough. Passwords would need a slow one.
pub fn digest(key: &str) -> [u8; 32] {
    Sha256::digest(key).into()
}

/// A short public name for one computer. It tells nothing about the key itself.
pub fn fingerprint(key: &str) -> String {
    digest(key)[..6]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_typed_key_is_recognized_with_any_case_and_separators() {
        let key = sign_in_key(std::array::from_fn(|index| index as u8 * 13));
        assert_eq!(key.len(), "DADIS-7K4M-X9PQ-2HTR-W6NB-E3VC".len());
        let bare = key.strip_prefix("DADIS-").unwrap();
        for typed in [
            key.clone(),
            format!("  {} ", key.to_lowercase()),
            bare.to_owned(),
            key.replace('-', ""),
            key.replace('-', " "),
        ] {
            assert_eq!(parse_sign_in_key(&typed).as_ref(), Some(&key));
        }
    }

    #[test]
    fn other_text_is_not_a_key() {
        let key = sign_in_key([7; 20]);
        for typed in [
            String::new(),
            "DADIS".to_owned(),
            key[..key.len() - 1].to_owned(),
            format!("{key}A"),
            key.replace('9', "0"),
            "Вася".to_owned(),
        ] {
            assert_eq!(parse_sign_in_key(&typed), None, "{typed}");
        }
    }

    #[test]
    fn device_keys_are_read_only_from_their_own_prefix() {
        let key = device_key([1; 32]);
        assert_eq!(key.len(), 43);
        assert_eq!(bearer(&format!("Bearer u1.{key}")), Some(&*key));
        assert_eq!(
            offered(&format!("dadis.lobby.v1, u1.{key}"), "dadis.lobby.v1"),
            Some(&*key)
        );
        assert_eq!(bearer("Bearer l1.test-key_1234567"), None);
        assert_eq!(
            offered(&format!("dadis.v1, u1.{key}"), "dadis.lobby.v1"),
            None
        );
    }

    #[test]
    fn digests_stay_the_same_because_they_are_stored() {
        assert_eq!(
            digest("abc")[..4],
            [0xba, 0x78, 0x16, 0xbf],
            "SHA-256 of abc"
        );
    }
}
