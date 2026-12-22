//! Timing and errors of every request to the media server.
use std::fmt::Display;

use dadis_core::media::{MediaServer, Publication, Subscription};
use serde_json::json;
use worker::Date;

use super::{info, warn};

/// Wraps a media server to report the duration and result of every operation.
pub struct Observed<M>(pub M);

impl<M> Observed<M> {
    async fn measure<T, E: Display>(
        name: &str,
        call: impl Future<Output = Result<T, E>>,
    ) -> Result<T, E> {
        let start = Date::now().as_millis();
        let result = call.await;
        let ms = Date::now().as_millis().saturating_sub(start);
        match &result {
            Ok(_) => info(json!({"event": "sfu", "operation": name, "ms": ms})),
            Err(error) => warn(json!({
                "event": "sfu_failed", "operation": name, "ms": ms, "error": error.to_string(),
            })),
        }
        result
    }
}

impl<M: MediaServer<Error: Display>> MediaServer for Observed<M> {
    type Error = M::Error;

    async fn publish(&self, mid: &str, offer: &str) -> Result<Publication, M::Error> {
        Self::measure("publish", self.0.publish(mid, offer)).await
    }

    async fn subscribe(
        &self,
        receiver: Option<&str>,
        publisher: &str,
    ) -> Result<Subscription, M::Error> {
        Self::measure("subscribe", self.0.subscribe(receiver, publisher)).await
    }

    async fn answer(&self, receiver: &str, sdp: &str) -> Result<(), M::Error> {
        Self::measure("answer", self.0.answer(receiver, sdp)).await
    }

    async fn close(&self, session: &str, mids: &[String]) -> Result<(), M::Error> {
        // Closing nothing makes no request to the SFU.
        if mids.is_empty() {
            return Ok(());
        }
        Self::measure("close", self.0.close(session, mids)).await
    }
}
