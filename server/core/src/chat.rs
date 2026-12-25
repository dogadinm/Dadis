//! Rules for the messages of a chat.
use crate::limits::trim;

/// In Unicode characters. Same as `TEXT_LIMIT` in client/src/shared/validation.ts.
pub const TEXT_LIMIT: usize = 2000;
/// How many messages one request returns.
pub const PAGE: usize = 50;
/// How much room all messages may take, in bytes. After that the chat is read-only, and the disk
/// still has space for people, their computers and groups.
pub const STORAGE_LIMIT: u64 = 1024 * 1024 * 1024;
/// How much of it one person may fill in a day. Nobody types that much, only a program does.
const DAY_LIMIT: u64 = 4 * 1024 * 1024;
/// What the database keeps next to a text: the IDs, the time and the indexes.
const MESSAGE_COST: u64 = 300;
const DAY_MS: u64 = 24 * 60 * 60 * 1000;

/// How much one person has written since `start_ms`. The host keeps it between messages.
#[derive(Default)]
pub struct Allowance {
    start_ms: u64,
    bytes: u64,
}

impl Allowance {
    pub fn allow(&mut self, text: &str, now_ms: u64) -> bool {
        if now_ms.saturating_sub(self.start_ms) >= DAY_MS {
            *self = Self {
                start_ms: now_ms,
                bytes: 0,
            };
        }
        let bytes = self.bytes + text.len() as u64 + MESSAGE_COST;
        if bytes > DAY_LIMIT {
            return false;
        }
        self.bytes = bytes;
        true
    }
}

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

    #[test]
    fn a_person_can_write_a_lot_but_not_without_end() {
        let mut allowance = Allowance::default();
        let long = "я".repeat(TEXT_LIMIT);
        let now = DAY_MS * 3;
        let written = (0..10_000).filter(|_| allowance.allow(&long, now)).count();
        assert_eq!(written, 975);
        assert!(!allowance.allow(&long, now + DAY_MS - 1));
        assert!(allowance.allow(&long, now + DAY_MS));
    }
}
