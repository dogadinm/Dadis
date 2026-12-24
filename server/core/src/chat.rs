//! Rules for the messages of a chat.
use crate::limits::trim;

/// In Unicode characters. Same as `TEXT_LIMIT` in client/src/shared/validation.ts.
pub const TEXT_LIMIT: usize = 2000;
/// How many messages one request returns.
pub const PAGE: usize = 50;

/// A trimmed text, or `None` when it is empty, too long or has control characters.
/// Unlike a name it may have several lines.
pub fn text(value: &str) -> Option<&str> {
    let text = trim(value);
    let control = |b: u8| b < 0x20 && !matches!(b, b'\n' | b'\t');
    (!text.is_empty() && text.chars().count() <= TEXT_LIMIT && !text.bytes().any(control))
        .then_some(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_text_may_have_lines_but_no_other_control_characters() {
        assert_eq!(text(" \nпривет\n\tвсем \n"), Some("привет\n\tвсем"));
        for wrong in ["", " \n ", "a\0b", "a\r\nb"] {
            assert_eq!(text(wrong), None);
        }
        assert!(text(&"🎧".repeat(TEXT_LIMIT)).is_some());
        assert_eq!(text(&"a".repeat(TEXT_LIMIT + 1)), None);
    }
}
