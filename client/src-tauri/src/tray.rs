//! The tray icon. A closed window hides there and the call continues.
use tauri::{
    App, AppHandle, Manager, Window, WindowEvent,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

use crate::memory;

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

/// The close button hides the window, as in other apps for calls. The menu of the icon ends Dadis.
/// A minimized window stays in the taskbar.
pub(crate) fn hide_closed(window: &Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        // If Explorer cannot locate the tray icon, nobody could open the window again.
        let visible_tray = window
            .app_handle()
            .tray_by_id(ID)
            .and_then(|tray| tray.rect().ok().flatten());
        if visible_tray.is_some() && window.hide().is_ok() {
            api.prevent_close();
            memory::window_changed(window.app_handle());
        }
    }
}

pub(crate) fn restore(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        memory::window_changed(app);
    }
}
