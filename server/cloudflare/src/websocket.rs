//! WebSocket steps that the lobby and the voice rooms share.
use serde::Serialize;
use wasm_bindgen::{JsCast, prelude::wasm_bindgen};
use worker::{
    Response, Result, State, WebSocket, WebSocketPair, WebSocketRequestResponsePair, js_sys::Date,
};

#[wasm_bindgen]
extern "C" {
    // The worker crate does not expose this method of the Durable Object state.
    type PingLog;
    #[wasm_bindgen(method, js_name = getWebSocketAutoResponseTimestamp)]
    fn last_answer(this: &PingLog, ws: &web_sys::WebSocket) -> Option<Date>;
}

/// Answer "ping" without waking a hibernated Durable Object.
pub fn answer_pings(state: &State) {
    if let Ok(pair) = WebSocketRequestResponsePair::new("ping", "pong") {
        state.set_websocket_auto_response(&pair);
    }
}

/// When `answer_pings` last replied to this client, in milliseconds.
pub fn last_ping(state: &State, ws: &WebSocket) -> Option<u64> {
    let log: &PingLog = state.as_raw().unchecked_ref();
    log.last_answer(ws.as_ref())
        .map(|date| date.get_time() as u64)
}

/// Accept a client. The attachment stays with the socket while the object hibernates.
pub fn accept<T: Serialize>(
    state: &State,
    protocol: &str,
    attachment: T,
) -> Result<(WebSocket, Response)> {
    let WebSocketPair { client, server } = WebSocketPair::new()?;
    state.accept_web_socket(&server);
    server.serialize_attachment(attachment)?;
    let mut response = Response::from_websocket(client)?;
    response
        .headers_mut()
        .set("Sec-WebSocket-Protocol", protocol)?;
    Ok((server, response))
}

pub fn is_open(ws: &WebSocket) -> bool {
    ws.as_ref().ready_state() == web_sys::WebSocket::OPEN
}
