#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
mod talk_key;

use tauri::{
    AppHandle, Manager, WindowEvent,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

#[tauri::command]
fn worker_url() -> &'static str {
    include_str!(concat!(env!("OUT_DIR"), "/worker-url"))
}

#[tauri::command]
fn lobby_key(server: String) -> &'static str {
    if server != worker_url() {
        return "";
    }
    include_str!(concat!(env!("OUT_DIR"), "/lobby-key"))
}

fn restore(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn main() {
    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = talk_key::install(builder).invoke_handler(tauri::generate_handler![
        worker_url,
        lobby_key,
        talk_key::listen_talk_key,
        talk_key::stop_talk_key
    ]);
    #[cfg(not(windows))]
    let builder = builder.invoke_handler(tauri::generate_handler![worker_url, lobby_key]);
    builder
        .setup(|app| {
            // Use an isolated WebView2 profile for end-to-end tests when configured.
            let mut window =
                tauri::WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?;
            if let Some(dir) = std::env::var_os("WEBVIEW2_USER_DATA_FOLDER") {
                window = window.data_directory(dir.into());
            }
            window.build()?;

            let open = MenuItem::with_id(app, "open", "Открыть Dadis", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Выйти из Dadis", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            TrayIconBuilder::with_id("dadis")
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
        })
        .on_window_event(|window, event| {
            // Only minimize to the tray. Closing the window must end the call.
            if matches!(event, WindowEvent::Resized(_)) && window.is_minimized().unwrap_or(false) {
                // If Explorer cannot locate the tray icon, keep the taskbar button usable.
                let visible_tray = window
                    .app_handle()
                    .tray_by_id("dadis")
                    .and_then(|tray| tray.rect().ok().flatten());
                if visible_tray.is_some() {
                    let _ = window.hide();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("failed to start Dadis");
}
