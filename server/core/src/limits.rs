//! How long names may be and how often a participant may send messages.

/// Display names and group names, in Unicode characters.
pub const NAME_LIMIT: usize = 32;
/// Names of direct rooms, in Unicode characters.
pub const ROOM_LIMIT: usize = 64;

const WINDOW_MS: u64 = 10_000;
const MESSAGES_PER_WINDOW: u32 = 60;

/// A trimmed value without control characters, or `None` when it is empty or too long.
pub fn field(value: &str, max: usize) -> Option<&str> {
    // Match the JavaScript trim used when issuing room invitations.
    let text = value.trim_matches(|c: char| c == '\u{feff}' || c.is_whitespace() && c != '\u{85}');
    (!text.is_empty() && text.chars().count() <= max && !text.bytes().any(|b| b < 0x20))
        .then_some(text)
}

/// Count one more message. The sender keeps `start_ms` and `count` between messages.
pub(crate) fn allow_message(start_ms: &mut u64, count: &mut u32, now_ms: u64) -> bool {
    if now_ms.saturating_sub(*start_ms) >= WINDOW_MS {
        *start_ms = now_ms;
        *count = 0;
    }
    *count = count.saturating_add(1);
    *count <= MESSAGES_PER_WINDOW
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trims_before_counting_code_points_and_rejects_controls() {
        assert_eq!(field(" \u{feff}И🎮\t", 2), Some("И🎮"));
        assert_eq!(field("🎮🎮🎮", 2), None);
        assert_eq!(field(" \n ", 64), None);
        assert_eq!(field("x\0y", 32), None);
    }

    #[test]
    fn a_new_window_starts_ten_seconds_after_the_previous_one() {
        let (mut start, mut count) = (0, 0);
        for _ in 0..60 {
            assert!(allow_message(&mut start, &mut count, 50_000));
        }
        assert!(!allow_message(&mut start, &mut count, 59_999));
        assert!(allow_message(&mut start, &mut count, 60_000));
        assert_eq!((start, count), (60_000, 1));
    }
}
