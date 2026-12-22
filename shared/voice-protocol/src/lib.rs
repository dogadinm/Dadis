//! Public messages shared by the Worker, native Rust clients and, through generated types, the TypeScript client.
use serde::{Deserialize, Serialize};

pub mod lobby;
#[cfg(test)]
mod typescript;

pub const PROTOCOL: &str = "dadis.v1";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Participant {
    pub id: String,
    pub name: String,
    pub ready: bool,
    pub muted: bool,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "VoiceEvent"))]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Event {
    Welcome {
        id: String,
    },
    Members {
        members: Vec<Participant>,
    },
    Published {
        sdp: String,
    },
    Offer {
        id: String,
        mid: String,
        sdp: String,
    },
    Subscribed,
    Error {
        code: String,
    },
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "VoiceCommand"))]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Command {
    Publish { mid: String, sdp: String },
    Ready,
    Mute { muted: bool },
    Subscribe { id: String },
    Answer { sdp: String },
}

fn audio_sdp(sdp: &str, single: bool) -> bool {
    if !sdp.starts_with("v=0") {
        return false;
    }
    let mut found = false;
    for line in sdp.split(['\r', '\n', '\u{2028}', '\u{2029}']) {
        if line.starts_with("m=") {
            if (found && single) || !line.starts_with("m=audio ") {
                return false;
            }
            found = true;
        }
    }
    found
}

pub fn parse(message: &str) -> Option<Command> {
    // Preserve the WebSocket protocol limit in JavaScript UTF-16 code units.
    const MAX_UNITS: usize = 65_536;
    if message.len() > MAX_UNITS * 3 || message.encode_utf16().count() > MAX_UNITS {
        return None;
    }
    let command = serde_json::from_str::<Command>(message).ok()?;
    let valid = match &command {
        Command::Publish { mid, sdp } => {
            (1..=24).contains(&mid.len())
                && mid
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
                && audio_sdp(sdp, true)
        }
        Command::Ready | Command::Mute { .. } => true,
        Command::Subscribe { id } => {
            id.len() == 36
                && id
                    .bytes()
                    .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f' | b'-'))
        }
        Command::Answer { sdp } => audio_sdp(sdp, false),
    };
    valid.then_some(command)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const AUDIO: &str = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=mid:0\r\n";

    #[test]
    fn accepts_only_one_audio_track_for_publish_and_multiple_for_answer() {
        let publish = |mid: &str, sdp: &str| {
            parse(&json!({"type": "publish", "mid": mid, "sdp": sdp}).to_string())
        };
        let answer = |sdp: &str| parse(&json!({"type": "answer", "sdp": sdp}).to_string());
        assert!(matches!(
            publish("mic_1-2", AUDIO),
            Some(Command::Publish { .. })
        ));
        assert!(publish("", AUDIO).is_none());
        assert!(publish("a/b", AUDIO).is_none());
        assert!(publish(&"a".repeat(25), AUDIO).is_none());
        let two = format!("{AUDIO}m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n");
        assert!(publish("0", &two).is_none());
        assert!(matches!(answer(&two), Some(Command::Answer { .. })));
        assert!(answer("v=0").is_none());
        assert!(answer(&format!("{AUDIO}m=video 9 RTP/AVP 96")).is_none());
        assert!(answer(&format!("{AUDIO}\rm=application 9")).is_none());
    }

    #[test]
    fn validates_control_messages_and_discards_unsolicited_session_ids() {
        assert!(matches!(parse(r#"{"type":"ready"}"#), Some(Command::Ready)));
        assert!(matches!(
            parse(r#"{"type":"mute","muted":false}"#),
            Some(Command::Mute { muted: false })
        ));
        let id = "32ea04ab-f3aa-4ac7-a3a6-c0c696706ad9";
        let message = json!({"type":"subscribe","id":id,"sessionId":"ignored"});
        assert!(
            matches!(parse(&message.to_string()), Some(Command::Subscribe { id: got }) if got == id)
        );
        for message in [
            "invalid",
            r#"{"type":"subscribe","id":"123"}"#,
            r#"{"type":"mute","muted":"false"}"#,
            r#"{"type":"unknown"}"#,
        ] {
            assert!(parse(message).is_none());
        }
    }

    #[test]
    fn limits_message_length_before_decoding_json() {
        let ready = r#"{"type":"ready"}"#;
        let at_limit = format!("{ready}{}", " ".repeat(65_536 - ready.len()));
        assert!(parse(&at_limit).is_some());
        assert!(parse(&format!("{at_limit} ")).is_none());
    }
}
