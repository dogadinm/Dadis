//! The desktop shell: one window, the tray icon and what the page cannot do by itself.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
mod account_store;
mod pinned_server;
#[cfg(windows)]
mod talk_key;
mod tray;
mod updates;

use tauri::WebviewWindowBuilder;

fn main() {
    let builder = updates::install(tauri::Builder::default());
    #[cfg(windows)]
    let builder = talk_key::install(builder).invoke_handler(tauri::generate_handler![
        pinned_server::worker_url,
        pinned_server::server_kind,
        pinned_server::lobby_key,
        account_store::load_account,
        account_store::save_account,
        account_store::remove_account,
        talk_key::listen_talk_key,
        talk_key::stop_talk_key,
        updates::check_update,
        updates::install_update
    ]);
    #[cfg(not(windows))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        pinned_server::worker_url,
        pinned_server::server_kind,
        pinned_server::lobby_key,
        updates::check_update,
        updates::install_update
    ]);
    builder
        .setup(|app| {
            // Use an isolated WebView2 profile for end-to-end tests when configured.
            let mut window = WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?;
            if let Some(dir) = std::env::var_os("WEBVIEW2_USER_DATA_FOLDER") {
                window = window.data_directory(dir.into());
            }
            window.build()?;
            tray::create(app)?;
            Ok(())
        })
        .on_window_event(tray::hide_minimized)
        .run(tauri::generate_context!())
        .expect("failed to start Dadis");
}
