//! Access codes. A client sends its code as the second WebSocket subprotocol,
//! so it never appears in a URL: `Sec-WebSocket-Protocol: dadis.v1, <code>`.
pub mod account_key;
pub mod invitation;
pub mod lobby_key;

/// The part of a code after its prefix, when the client asks for `protocol`.
fn code<'a>(header: &'a str, protocol: &str, prefix: &str) -> Option<&'a str> {
    let (selected, code) = header.split_once(',')?;
    if selected.trim() != protocol {
        return None;
    }
    code.trim().strip_prefix(prefix)
}

/// The same part of `Authorization: Bearer <code>` in an HTTP request.
fn bearer<'a>(header: &'a str, prefix: &str) -> Option<&'a str> {
    header.strip_prefix("Bearer ")?.strip_prefix(prefix)
}
