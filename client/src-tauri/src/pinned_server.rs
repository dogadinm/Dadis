//! The server of the friends build. `build.rs` embeds its address and lobby code.

#[tauri::command]
pub(crate) fn worker_url() -> &'static str {
    include_str!(concat!(env!("OUT_DIR"), "/worker-url"))
}

/// `cloudflare` or `vps`. The app needs a different voice engine for each.
#[tauri::command]
pub(crate) fn server_kind() -> &'static str {
    env!("DADIS_SERVER_KIND")
}

/// The lobby code is given out only for the embedded server.
#[tauri::command]
pub(crate) fn lobby_key(server: String) -> &'static str {
    if server != worker_url() {
        return "";
    }
    include_str!(concat!(env!("OUT_DIR"), "/lobby-key"))
}
