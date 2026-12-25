//! Keys and mouse buttons that also work while a game is active: push-to-talk and the switch of
//! the microphone.
//!
//! A thread looks at the chosen keys many times a second, and only while the page listens to them.
//! The other ways of Windows fit worse. A registered hotkey is silent while Shift or Ctrl is held,
//! knows no mouse buttons and takes the key away from the game. A hook sees and delays all input
//! of the computer, which anti-cheat programs do not like either.
use std::{
    sync::{
        OnceLock,
        mpsc::{self, Receiver, RecvTimeoutError, Sender},
    },
    time::Duration,
};

use tauri::{Manager, State, WindowEvent, ipc::Channel, webview::PageLoadEvent};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, VK_F8, VK_F9, VK_F10, VK_MBUTTON, VK_XBUTTON1, VK_XBUTTON2,
};

/// Much shorter than the shortest press.
const PAUSE: Duration = Duration::from_millis(12);

pub fn install(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    builder
        .manage(Shortcuts::default())
        .on_page_load(|view, payload| {
            if matches!(payload.event(), PageLoadEvent::Started) {
                view.state::<Shortcuts>().send(Request::StopAll);
            }
        })
        .on_window_event(|window, event| {
            if matches!(event, WindowEvent::Destroyed) {
                window.state::<Shortcuts>().send(Request::StopAll);
            }
        })
}

/// The names are the same as in `Shortcuts.ts` of the page.
fn virtual_key(key: &str) -> Option<u16> {
    match key {
        "F8" => Some(VK_F8),
        "F9" => Some(VK_F9),
        "F10" => Some(VK_F10),
        "Mouse3" => Some(VK_MBUTTON),
        "Mouse4" => Some(VK_XBUTTON1),
        "Mouse5" => Some(VK_XBUTTON2),
        _ => None,
    }
}

enum Request {
    Listen(Shortcut),
    Stop(u32),
    StopAll,
}

/// The way to the thread, which starts with the first key.
#[derive(Default)]
pub(crate) struct Shortcuts(OnceLock<Sender<Request>>);

impl Shortcuts {
    fn send(&self, request: Request) {
        if let Some(worker) = self.0.get() {
            let _ = worker.send(request);
        }
    }
}

/// Sends true for every press of the key and false for its release.
#[tauri::command]
pub(crate) fn listen_key(
    state: State<'_, Shortcuts>,
    key: String,
    events: Channel<bool>,
) -> Result<(), &'static str> {
    let key = virtual_key(&key).ok_or("Unsupported key")?;
    state.0.get_or_init(|| {
        let (requests, received) = mpsc::channel();
        std::thread::spawn(move || run(&received));
        requests
    });
    state.send(Request::Listen(Shortcut::new(key, events, is_down(key))));
    Ok(())
}

#[tauri::command]
pub(crate) fn stop_key(state: State<'_, Shortcuts>, id: u32) {
    state.send(Request::Stop(id));
}

fn run(requests: &Receiver<Request>) {
    let mut active = Vec::<Shortcut>::new();
    loop {
        // Outside a call there is nothing to look at, so the thread sleeps.
        let request = if active.is_empty() {
            requests.recv().map_err(RecvTimeoutError::from)
        } else {
            requests.recv_timeout(PAUSE)
        };
        match request {
            Ok(Request::Listen(shortcut)) => active.push(shortcut),
            Ok(Request::Stop(id)) => active.retain(|shortcut| shortcut.events.id() != id),
            Ok(Request::StopAll) => active.clear(),
            Err(RecvTimeoutError::Timeout) => {
                active.retain_mut(|shortcut| shortcut.update(is_down(shortcut.key)));
            }
            Err(RecvTimeoutError::Disconnected) => return,
        }
    }
}

/// Always false while the active window belongs to a program with more rights than Dadis.
fn is_down(key: u16) -> bool {
    // SAFETY: the function only reads the state of the keyboard and accepts any number.
    unsafe { GetAsyncKeyState(i32::from(key)) < 0 }
}

struct Shortcut {
    key: u16,
    events: Channel<bool>,
    held: bool,
}

impl Shortcut {
    /// A key that is already held must be released first, so an old press cannot open the mic.
    fn new(key: u16, events: Channel<bool>, held: bool) -> Self {
        Self { key, events, held }
    }

    /// Returns false when the page is gone.
    fn update(&mut self, held: bool) -> bool {
        if held == self.held {
            return true;
        }
        self.held = held;
        self.events.send(held).is_ok()
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use tauri::ipc::InvokeResponseBody;

    use super::*;

    #[test]
    fn only_keys_that_type_nothing_can_be_chosen() {
        assert_eq!(virtual_key("F8"), Some(VK_F8));
        assert_eq!(virtual_key("Mouse4"), Some(VK_XBUTTON1));
        for other in ["A", "Mouse1", "Shift", "Ctrl+F8", ""] {
            assert_eq!(virtual_key(other), None);
        }
    }

    #[test]
    fn a_press_and_a_release_are_sent_once() {
        assert_eq!(
            sent(false, &[false, true, true, false, false]),
            ["true", "false"]
        );
    }

    #[test]
    fn an_old_press_is_not_a_new_one() {
        assert_eq!(sent(true, &[true, false, true]), ["false", "true"]);
    }

    fn sent(held: bool, states: &[bool]) -> Vec<String> {
        let sent = Arc::new(Mutex::new(Vec::new()));
        let log = Arc::clone(&sent);
        let events = Channel::new(move |body| {
            if let InvokeResponseBody::Json(json) = body {
                log.lock().unwrap().push(json);
            }
            Ok(())
        });
        let mut shortcut = Shortcut::new(VK_F8, events, held);
        for &state in states {
            assert!(shortcut.update(state));
        }
        sent.lock().unwrap().clone()
    }
}
