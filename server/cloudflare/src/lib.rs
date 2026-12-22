//! Cloudflare entry point. Authentication happens before allocating a room.
#![cfg(target_arch = "wasm32")]

mod diagnostics;
mod http;
mod lobby;
mod room;
mod sfu;

fn media_server(
    env: &worker::Env,
) -> worker::Result<impl dadis_core::media::MediaServer<Error = worker::Error>> {
    sfu::RealtimeSfu::new(env).map(diagnostics::Observed)
}
