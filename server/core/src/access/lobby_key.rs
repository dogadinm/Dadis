//! The shared code that allows a new account or a new computer: `l1.<key>`.
use subtle::ConstantTimeEq;

const PREFIX: &str = "l1.";

pub fn valid(key: &str) -> bool {
    (16..=64).contains(&key.len())
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

/// Whether an HTTP request has the code: `Authorization: Bearer l1.<key>`.
pub fn allowed_bearer(header: &str, key: &str) -> bool {
    super::bearer(header, PREFIX)
        .is_some_and(|code| valid(key) && bool::from(code.as_bytes().ct_eq(key.as_bytes())))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_long_keys_of_plain_characters() {
        assert!(valid("test-key_1234567"));
        assert!(!valid("small"));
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
}
