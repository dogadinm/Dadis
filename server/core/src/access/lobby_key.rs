//! The shared code that opens the lobby and its voice groups: `l1.<key>`.
use subtle::ConstantTimeEq;

const PREFIX: &str = "l1.";

pub fn valid(key: &str) -> bool {
    (16..=64).contains(&key.len())
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

/// Whether the client offers a lobby code rather than an invitation.
pub fn offered(header: &str) -> bool {
    header
        .split_once(',')
        .is_some_and(|(_, code)| code.trim_start().starts_with(PREFIX))
}

pub fn allowed(header: &str, protocol: &str, key: &str) -> bool {
    super::code(header, protocol, PREFIX).is_some_and(|code| same(code, key))
}

/// The same check for an HTTP request: `Authorization: Bearer l1.<key>`.
pub fn allowed_bearer(header: &str, key: &str) -> bool {
    header
        .strip_prefix("Bearer ")
        .and_then(|token| token.strip_prefix(PREFIX))
        .is_some_and(|code| same(code, key))
}

fn same(code: &str, key: &str) -> bool {
    valid(key) && bool::from(code.as_bytes().ct_eq(key.as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use dadis_protocol::{lobby::PROTOCOL, voice};

    #[test]
    fn checks_the_exact_protocol_key_pair() {
        let key = "test-key_1234567";
        let header = format!("{PROTOCOL}, l1.{key}");
        assert!(allowed(&header, PROTOCOL, key));
        assert!(!allowed(&header, voice::PROTOCOL, key));
        assert!(!allowed(&header, PROTOCOL, "test-key_1234568"));
        assert!(!allowed(&format!("{header},extra"), PROTOCOL, key));
        assert!(!allowed("dadis.lobby.v1,l1.small", PROTOCOL, "small"));
        assert!(!valid(&"a".repeat(65)));
        assert!(!valid("not_a_valid_key!"));
    }

    #[test]
    fn checks_a_bearer_token() {
        let key = "test-key_1234567";
        assert!(allowed_bearer("Bearer l1.test-key_1234567", key));
        for header in [
            "",
            "l1.test-key_1234567",
            "Bearer test-key_1234567",
            "Bearer l1.test-key_1234568",
            "Basic l1.test-key_1234567",
        ] {
            assert!(!allowed_bearer(header, key));
        }
        assert!(!allowed_bearer("Bearer l1.small", "small"));
    }

    #[test]
    fn recognizes_a_lobby_code_by_its_prefix_even_when_the_key_is_wrong() {
        assert!(offered("dadis.v1, l1.wrong"));
        for header in ["", "l1.key", "dadis.v1, v1.2000000000.signature"] {
            assert!(!offered(header));
        }
    }
}
