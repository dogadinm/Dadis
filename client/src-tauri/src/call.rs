//! What the shell has to know about the call. Only the page takes part in it.
use serde::Deserialize;
use tauri::WebviewWindow;

use crate::{memory, tray};

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Call {
    None,
    /// The microphone is off.
    Muted,
    /// The microphone is on, so the others may hear the user.
    Open,
}

#[tauri::command]
pub(crate) fn set_call(window: WebviewWindow, call: Call) {
    memory::call_changed(&window, call != Call::None);
    tray::show_call(&window, call);
}
