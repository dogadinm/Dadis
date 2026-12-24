//! Rules for the names of accounts. The keys are in `access::account_key`.
use crate::limits::{NAME_LIMIT, field};

/// Enough for friends, and an upper bound for a leaked lobby code.
pub const USER_LIMIT: u32 = 200;

#[derive(Debug, PartialEq, Eq)]
pub struct Name {
    pub text: String,
    /// Two people may not differ only in letter case. Unique in the database.
    pub folded: String,
}

pub fn name(value: &str) -> Option<Name> {
    let text = field(value, NAME_LIMIT)?;
    Some(Name {
        text: text.to_owned(),
        folded: text.to_lowercase(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_trimmed_and_compared_without_letter_case() {
        let vasya = name(" Вася ").unwrap();
        assert_eq!(vasya.text, "Вася");
        assert_eq!(vasya.folded, name("ВАСЯ").unwrap().folded);
        for wrong in ["", "  ", "a\nb", &"🎧".repeat(33)] {
            assert_eq!(name(wrong), None);
        }
    }
}
