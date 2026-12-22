//! Cloudflare entry point. Authentication happens before allocating a room.
//!
//! A request goes through `http`, which checks it, and `durable_objects`, which finds its
//! `lobby` or `room`. The room negotiates audio with `sfu`, and `diagnostics` reports on it all.
#![cfg(target_arch = "wasm32")]

mod diagnostics;
mod durable_objects;
mod http;
mod lobby;
mod room;
mod sfu;
mod websocket;

/// The only place that names a concrete media server.
fn media_server(
    env: &worker::Env,
) -> worker::Result<impl dadis_core::media::MediaServer<Error = worker::Error>> {
    sfu::RealtimeSfu::new(env).map(diagnostics::Observed)
}
