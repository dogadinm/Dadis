//! Links from the chat open in the browser of the user and never inside Dadis.
use tauri::{
    Url,
    webview::{NewWindowFeatures, NewWindowResponse},
};

pub fn open<R: tauri::Runtime>(url: Url, _: NewWindowFeatures) -> NewWindowResponse<R> {
    // Any other scheme could start a program.
    if matches!(url.scheme(), "http" | "https") {
        show(&url);
    }
    NewWindowResponse::Deny
}

#[cfg(windows)]
fn show(url: &Url) {
    use std::ptr;
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};

    let wide = |text: &str| text.encode_utf16().chain([0]).collect::<Vec<_>>();
    let (action, target) = (wide("open"), wide(url.as_str()));
    // SAFETY: both strings end with a zero and live until the call returns.
    unsafe {
        ShellExecuteW(
            ptr::null_mut(),
            action.as_ptr(),
            target.as_ptr(),
            ptr::null(),
            ptr::null(),
            SW_SHOWNORMAL,
        );
    }
}

#[cfg(not(windows))]
fn show(_: &Url) {}
