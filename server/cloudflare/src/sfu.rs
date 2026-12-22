//! Server-side signaling for one microphone and one receiving peer connection per participant.

use std::fmt;

use dadis_core::media::{MediaServer, Publication, Subscription};
use serde::Deserialize;
use serde_json::{Value, json};
use worker::{Env, Error, Fetch, Method, Request, RequestInit, RequestRedirect};

const APP_ID: &str = "REALTIME_SFU_APP_ID";
const APP_SECRET: &str = "REALTIME_SFU_APP_SECRET";

pub struct RealtimeSfu {
    endpoint: String,
    secret: String,
}

type Result<T> = std::result::Result<T, SfuError>;

pub enum SfuError {
    /// The SFU answered with a refusal, so the session is as it was before the request.
    Refused(String),
    /// There was no usable answer. The SFU may still have changed the session.
    Unknown(String),
}

impl fmt::Display for SfuError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let (Self::Refused(text) | Self::Unknown(text)) = self;
        f.write_str(text)
    }
}

impl From<&str> for SfuError {
    fn from(text: &str) -> Self {
        Self::Unknown(text.to_owned())
    }
}

impl From<Error> for SfuError {
    fn from(error: Error) -> Self {
        Self::Unknown(error.to_string())
    }
}

impl From<SfuError> for Error {
    fn from(error: SfuError) -> Self {
        error.to_string().into()
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Reply {
    session_id: Option<String>,
    session_description: Option<Description>,
    tracks: Option<Vec<Track>>,
    error_code: Option<String>,
}

#[derive(Deserialize)]
struct Description {
    #[serde(rename = "type")]
    kind: String,
    sdp: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Track {
    mid: Option<String>,
    error_code: Option<String>,
}

impl Reply {
    // Successful HTTP status codes can still contain per-track failures.
    fn checked(self) -> Result<Self> {
        let mut tracks = self.tracks.iter().flatten();
        let code = self
            .error_code
            .as_deref()
            .or_else(|| tracks.find_map(|track| track.error_code.as_deref()));
        if let Some(code) = code {
            let text = format!("SFU rejected operation: {}", safe_code(code));
            return Err(SfuError::Refused(text));
        }
        Ok(self)
    }

    fn negotiation(self, expected: &str) -> Result<(Track, String)> {
        let mut tracks = self.tracks.unwrap_or_default().into_iter();
        match (tracks.next(), tracks.next(), self.session_description) {
            (Some(track), None, Some(description))
                if description.kind == expected && !description.sdp.trim().is_empty() =>
            {
                Ok((track, description.sdp))
            }
            _ => Err("Invalid SFU negotiation".into()),
        }
    }
}

fn binding(env: &Env, key: &str) -> worker::Result<String> {
    Ok(env.secret(key).or_else(|_| env.var(key))?.to_string())
}

// Only a plain identifier is safe to put in an error that will be logged.
fn safe_code(code: &str) -> &str {
    if valid_id(code) && code.len() <= 64 {
        code
    } else {
        "unknown"
    }
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

impl RealtimeSfu {
    pub fn new(env: &Env) -> worker::Result<Self> {
        let app = binding(env, APP_ID)?;
        let secret = binding(env, APP_SECRET)?;
        if app.len() > 128
            || !valid_id(&app)
            || secret.is_empty()
            || secret.bytes().any(|b| !b.is_ascii_graphic())
        {
            return Err("Invalid SFU configuration".into());
        }
        Ok(Self {
            endpoint: format!("https://rtc.live.cloudflare.com/v1/apps/{app}/sessions"),
            secret,
        })
    }

    async fn request(&self, method: Method, path: &str, body: Option<Value>) -> Result<Reply> {
        let mut init = RequestInit::new();
        init.with_method(method)
            .with_redirect(RequestRedirect::Manual)
            .with_body(body.map(|value| value.to_string().into()));
        init.headers.set("Content-Type", "application/json")?;
        init.headers
            .set("Authorization", &format!("Bearer {}", self.secret))
            .map_err(|_| "Invalid SFU authorization")?;
        let url = format!("{}/{path}", self.endpoint);
        let request = Request::new_with_init(&url, &init).map_err(|_| "Invalid SFU request")?;
        let signal = web_sys::AbortSignal::timeout_with_u32(10_000).into();
        let mut response = Fetch::Request(request)
            .send_with_signal(&signal)
            .await
            .map_err(|_| "SFU unreachable or timed out")?;
        let status = response.status_code();
        if !(200..300).contains(&status) {
            let reply = response.json::<Reply>().await.ok();
            let code = reply.and_then(|reply| reply.error_code);
            let code = safe_code(code.as_deref().unwrap_or("unknown"));
            let text = format!("SFU HTTP {status}: {code}");
            return Err(if (400..500).contains(&status) {
                SfuError::Refused(text)
            } else {
                SfuError::Unknown(text)
            });
        }
        response
            .json::<Reply>()
            .await
            .map_err(|_| "Invalid SFU response")?
            .checked()
    }

    async fn create(&self) -> Result<String> {
        self.request(Method::Post, "new", None)
            .await?
            .session_id
            .filter(|id| valid_id(id))
            .ok_or_else(|| "Invalid SFU session".into())
    }
}

impl MediaServer for RealtimeSfu {
    type Error = SfuError;

    async fn publish(&self, mid: &str, sdp: &str) -> Result<Publication> {
        let session = self.create().await?;
        let body = json!({
            "sessionDescription": { "type": "offer", "sdp": sdp },
            "tracks": [{ "location": "local", "mid": mid, "trackName": "mic" }]
        });
        let result = self
            .request(Method::Post, &format!("{session}/tracks/new"), Some(body))
            .await?;
        let (_, answer) = result.negotiation("answer")?;
        Ok(Publication { session, answer })
    }

    async fn subscribe(&self, existing: Option<&str>, publisher: &str) -> Result<Subscription> {
        let session = match existing {
            Some(id) => id.to_owned(),
            None => self.create().await?,
        };
        let body = json!({
            "tracks": [{ "location": "remote", "sessionId": publisher, "trackName": "mic" }]
        });
        let result = self
            .request(Method::Post, &format!("{session}/tracks/new"), Some(body))
            .await?;
        let (track, offer) = result.negotiation("offer")?;
        let mid = track
            .mid
            .filter(|value| !value.is_empty())
            .ok_or("Missing remote mid")?;
        Ok(Subscription {
            session,
            mid,
            offer,
        })
    }

    async fn answer(&self, session: &str, sdp: &str) -> Result<()> {
        let body = json!({ "sessionDescription": { "type": "answer", "sdp": sdp } });
        self.request(Method::Put, &format!("{session}/renegotiate"), Some(body))
            .await?;
        Ok(())
    }

    async fn close(&self, session: &str, mids: &[String]) -> Result<()> {
        if mids.is_empty() {
            return Ok(());
        }
        let tracks: Vec<_> = mids.iter().map(|mid| json!({ "mid": mid })).collect();
        let body = json!({ "tracks": tracks, "force": true });
        self.request(Method::Put, &format!("{session}/tracks/close"), Some(body))
            .await?;
        Ok(())
    }
}
