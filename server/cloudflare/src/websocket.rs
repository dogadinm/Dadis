//! WebSocket steps that the lobby and the voice rooms share.
use serde::Serialize;
use worker::{Response, Result, State, WebSocket, WebSocketPair, WebSocketRequestResponsePair};

/// Answer "ping" without waking a hibernated Durable Object.
pub fn answer_pings(state: &State) {
    if let Ok(pair) = WebSocketRequestResponsePair::new("ping", "pong") {
        state.set_websocket_auto_response(&pair);
    }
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
