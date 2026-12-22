//! Media operations used by the Dadis signaling protocol.
//! Session identifiers are opaque to the room and never returned to clients.

// Workers run on a single thread, so these futures need not implement Send.
pub trait MediaServer {
    type Error;

    fn publish(
        &self,
        mid: &str,
        offer: &str,
    ) -> impl Future<Output = Result<Publication, Self::Error>>;

    fn subscribe(
        &self,
        receiver: Option<&str>,
        publisher: &str,
    ) -> impl Future<Output = Result<Subscription, Self::Error>>;

    fn answer(&self, receiver: &str, sdp: &str) -> impl Future<Output = Result<(), Self::Error>>;

    fn close(
        &self,
        session: &str,
        mids: &[String],
    ) -> impl Future<Output = Result<(), Self::Error>>;
}

pub struct Publication {
    pub session: String,
    pub answer: String,
}

pub struct Subscription {
    pub session: String,
    pub mid: String,
    pub offer: String,
}
