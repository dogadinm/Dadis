//! WebView2 gives most of its memory back to Windows while Dadis is out of sight and not in a call.
use std::sync::{Mutex, PoisonError};

use tauri::{AppHandle, Manager, State, WebviewWindow, WindowEvent};

pub fn install(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    builder
        .manage(Memory::default())
        .on_window_event(|window, event| {
            // Windows reports a minimized and a restored window as a change of its size.
            if let WindowEvent::Resized(_) = event {
                window_changed(window.app_handle());
            }
        })
}

#[derive(Default)]
struct Situation {
    hidden: bool,
    in_call: bool,
}

impl Situation {
    /// Windows may move the memory to the disk. Waiting for it would interrupt the voice.
    fn saves_memory(&self) -> bool {
        self.hidden && !self.in_call
    }
}

#[derive(Default)]
pub(crate) struct Memory(Mutex<Situation>);

impl Memory {
    fn update(&self, window: &WebviewWindow, change: impl FnOnce(&mut Situation)) {
        let mut situation = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let before = situation.saves_memory();
        change(&mut situation);
        let now = situation.saves_memory();
        // WebView2 may cause another window event, which needs the lock again.
        drop(situation);
        if now != before {
            save_memory(window, now);
        }
    }
}

/// Call it after hiding or showing the window, which Windows does not report by itself.
pub(crate) fn window_changed(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let hidden = !window.is_visible().unwrap_or(true) || window.is_minimized().unwrap_or_default();
    app.state::<Memory>()
        .update(&window, |situation| situation.hidden = hidden);
}

/// Only the page knows about the call.
#[tauri::command]
pub(crate) fn set_in_call(window: WebviewWindow, memory: State<'_, Memory>, in_call: bool) {
    memory.update(&window, |situation| situation.in_call = in_call);
}

/// The page keeps running either way, and so does its connection to the lobby.
#[cfg(windows)]
fn save_memory(window: &WebviewWindow, on: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        ICoreWebView2_19,
    };
    use windows_core::Interface;

    let level = match on {
        true => COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
        false => COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    };
    // Not worth a message: without it Dadis works the same and only takes more memory.
    let _ = window.with_webview(move |webview| {
        // SAFETY: Tauri runs this on the thread that owns the WebView.
        let _ = unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|webview| webview.cast::<ICoreWebView2_19>())
                .and_then(|webview| webview.SetMemoryUsageTargetLevel(level))
        };
    });
}

#[cfg(not(windows))]
fn save_memory(_: &WebviewWindow, _: bool) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_is_saved_only_out_of_sight_and_outside_a_call() {
        for (hidden, in_call, saves) in [
            (false, false, false),
            (false, true, false),
            (true, true, false),
            (true, false, true),
        ] {
            assert_eq!(Situation { hidden, in_call }.saves_memory(), saves);
        }
    }
}
