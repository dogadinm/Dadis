//! The push-to-talk key, which also works while another window is active.
use std::{
    ptr::null_mut,
    sync::{
        OnceLock,
        mpsc::{self, Receiver, RecvTimeoutError, Sender},
    },
    time::Duration,
};

use tauri::{Manager, State, WindowEvent, ipc::Channel, webview::PageLoadEvent};
use windows_sys::Win32::UI::{
    Input::KeyboardAndMouse::{
        GetAsyncKeyState, MOD_NOREPEAT, RegisterHotKey, UnregisterHotKey, VK_F8, VK_F9, VK_F10,
    },
    WindowsAndMessaging::{MSG, PM_REMOVE, PeekMessageW, WM_HOTKEY},
};

pub fn install(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    builder
        .manage(TalkKey::default())
        .on_page_load(|view, payload| {
            if matches!(payload.event(), PageLoadEvent::Started) {
                view.state::<TalkKey>().stop(None);
            }
        })
        .on_window_event(|window, event| {
            if matches!(event, WindowEvent::Destroyed) {
                window.state::<TalkKey>().stop(None);
            }
        })
}

fn virtual_key(key: &str) -> Option<u16> {
    match key {
        "F8" => Some(VK_F8),
        "F9" => Some(VK_F9),
        "F10" => Some(VK_F10),
        _ => None,
    }
}

enum Request {
    Listen(u16, Channel<Option<bool>>),
    Stop(Option<u32>),
}

#[derive(Default)]
pub(crate) struct TalkKey(OnceLock<Sender<Request>>);

impl TalkKey {
    fn stop(&self, id: Option<u32>) {
        if let Some(worker) = self.0.get() {
            let _ = worker.send(Request::Stop(id));
        }
    }
}

#[tauri::command]
pub(crate) fn listen_talk_key(
    state: State<'_, TalkKey>,
    key: String,
    events: Channel<Option<bool>>,
) -> Result<(), &'static str> {
    let key = virtual_key(&key).ok_or("Unsupported talk key")?;
    let worker = state.0.get_or_init(|| {
        let (tx, rx) = mpsc::channel();
        // If spawning fails the receiver is dropped and send reports the error.
        let _ = std::thread::Builder::new()
            .name("dadis-talk-key".into())
            .spawn(move || run(rx));
        tx
    });
    worker
        .send(Request::Listen(key, events))
        .map_err(|_| "Talk key unavailable")
}

#[tauri::command]
pub(crate) fn stop_talk_key(state: State<'_, TalkKey>, id: u32) {
    state.stop(Some(id));
}

// Windows delivers WM_HOTKEY on the thread that owns the registration.
// Serialize replacement and cleanup there, sleeping indefinitely outside a call.
fn run(rx: Receiver<Request>) {
    let mut active: Option<Registration> = None;
    loop {
        let request = match &mut active {
            None => rx.recv().ok(),
            Some(current) => match rx.recv_timeout(Duration::from_millis(12)) {
                Ok(request) => Some(request),
                Err(RecvTimeoutError::Disconnected) => return,
                Err(RecvTimeoutError::Timeout) => {
                    if !current.update() {
                        active.take();
                    }
                    continue;
                }
            },
        };
        match request {
            None => return,
            Some(Request::Listen(key, events)) => {
                drop(active.take());
                active = Registration::new(key, events);
            }
            Some(Request::Stop(id)) => {
                if id.is_none() || id == active.as_ref().map(|current| current.events.id()) {
                    active.take();
                }
            }
        }
    }
}

const HOTKEY_ID: i32 = 1;

struct Registration {
    key: u16,
    events: Channel<Option<bool>>,
    held: bool,
}

impl Registration {
    fn new(key: u16, events: Channel<Option<bool>>) -> Option<Self> {
        // Create the thread message queue and discard any previous registration's presses.
        take_press();
        if unsafe { RegisterHotKey(null_mut(), HOTKEY_ID, MOD_NOREPEAT, u32::from(key)) } == 0 {
            let _ = events.send(None);
            return None;
        }
        Some(Self {
            key,
            events,
            held: false,
        })
    }

    fn update(&mut self) -> bool {
        let change = key_change(self.held, take_press(), || {
            (unsafe { GetAsyncKeyState(i32::from(self.key)) }) < 0
        });
        let Some(held) = change else {
            return true;
        };
        self.held = held;
        self.events.send(Some(held)).is_ok()
    }
}

// WM_HOTKEY only reports presses. Check release solely for the selected,
// registered key, and only after Windows has notified us of a press.
fn key_change(held: bool, pressed: bool, is_down: impl FnOnce() -> bool) -> Option<bool> {
    if !pressed && !held {
        return None;
    }
    let down = is_down();
    (down != held).then_some(down)
}

fn take_press() -> bool {
    let mut message = MSG::default();
    let mut pressed = false;
    while unsafe { PeekMessageW(&mut message, null_mut(), WM_HOTKEY, WM_HOTKEY, PM_REMOVE) } != 0 {
        pressed |= message.message == WM_HOTKEY && message.wParam == HOTKEY_ID as usize;
    }
    pressed
}

impl Drop for Registration {
    fn drop(&mut self) {
        unsafe { UnregisterHotKey(null_mut(), HOTKEY_ID) };
        if self.held {
            let _ = self.events.send(Some(false));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_dedicated_talk_keys_can_be_registered() {
        assert_eq!(virtual_key("F8"), Some(VK_F8));
        assert_eq!(virtual_key("F9"), Some(VK_F9));
        assert_eq!(virtual_key("F10"), Some(VK_F10));
        for other in ["F7", "F11", "F12", "A", "Ctrl+F8", ""] {
            assert_eq!(virtual_key(other), None);
        }
    }

    #[test]
    fn idle_keys_are_never_polled_and_stale_presses_do_not_open_the_mic() {
        assert_eq!(key_change(false, false, || panic!("idle poll")), None);
        assert_eq!(key_change(false, true, || false), None);
    }

    #[test]
    fn a_hold_emits_one_press_and_one_release_even_with_repeat_messages() {
        assert_eq!(key_change(false, true, || true), Some(true));
        assert_eq!(key_change(true, true, || true), None);
        assert_eq!(key_change(true, false, || true), None);
        assert_eq!(key_change(true, false, || false), Some(false));
    }
}
