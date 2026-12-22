//! The tray icon. A minimized window hides there and the call continues.
use tauri::{
    App, AppHandle, Manager, Window, WindowEvent,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

const ID: &str = "dadis";

pub(crate) fn create(app: &App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Открыть Dadis", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Выйти из Dadis", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    TrayIconBuilder::with_id(ID)
        .icon(app.default_window_icon().expect("missing app icon").clone())
        .tooltip("Dadis")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => restore(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                restore(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

/// Only minimize to the tray. Closing the window must end the call.
pub(crate) fn hide_minimized(window: &Window, event: &WindowEvent) {
    if matches!(event, WindowEvent::Resized(_)) && window.is_minimized().unwrap_or(false) {
        // If Explorer cannot locate the tray icon, keep the taskbar button usable.
        let visible_tray = window
            .app_handle()
            .tray_by_id(ID)
            .and_then(|tray| tray.rect().ok().flatten());
        if visible_tray.is_some() {
            let _ = window.hide();
        }
    }
}

fn restore(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}
