//! The desktop shell: one window, the tray icon and what the page cannot do by itself.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
mod account_store;
mod links;
mod memory;
mod pinned_server;
#[cfg(windows)]
mod talk_key;
mod tray;
mod updates;

use std::env;

use tauri::WebviewWindowBuilder;

/// End-to-end tests use an isolated WebView2 profile.
const TEST_PROFILE: &str = "WEBVIEW2_USER_DATA_FOLDER";

fn main() {
    let mut builder = tauri::Builder::default();
    // A shortcut opens the window of Dadis that is already in the tray. Local builds and tests
    // may run next to the installed app. Only a server for friends has HTTPS.
    let for_friends = pinned_server::server_url().starts_with("https://");
    if for_friends && env::var_os(TEST_PROFILE).is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            tray::restore(app);
        }));
    }
    let builder = memory::install(updates::install(builder));
    #[cfg(windows)]
    let builder = talk_key::install(builder).invoke_handler(tauri::generate_handler![
        pinned_server::server_url,
        pinned_server::lobby_key,
        account_store::load_account,
        account_store::save_account,
        account_store::remove_account,
        memory::set_in_call,
        talk_key::listen_talk_key,
        talk_key::stop_talk_key,
        updates::check_update,
        updates::install_update
    ]);
    #[cfg(not(windows))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        pinned_server::server_url,
        pinned_server::lobby_key,
        memory::set_in_call,
        updates::check_update,
        updates::install_update
    ]);
    builder
        .setup(|app| {
            let mut window = WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                .on_new_window(links::open);
            if let Some(dir) = env::var_os(TEST_PROFILE) {
                window = window.data_directory(dir.into());
            }
            window.build()?;
            tray::create(app)?;
            Ok(())
        })
        .on_window_event(tray::hide_closed)
        .run(tauri::generate_context!())
        .expect("failed to start Dadis");
}
