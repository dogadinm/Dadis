//! Finds a newer Dadis on the own server and starts its installer.
//! The address and the public key come from scripts/package-friends.mjs. Other builds have none.
use std::{
    sync::{Mutex, PoisonError},
    time::Duration,
};

use tauri::{AppHandle, State, ipc::Channel};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

/// The version that the last check has found.
#[derive(Default)]
pub(crate) struct Found(Mutex<Option<Update>>);

impl Found {
    fn replace(&self, update: Option<Update>) -> Option<Update> {
        std::mem::replace(
            &mut self.0.lock().unwrap_or_else(PoisonError::into_inner),
            update,
        )
    }
}

pub fn install(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Found::default())
}

/// The number of a newer version, if there is one.
#[tauri::command]
pub(crate) async fn check_update(
    app: AppHandle,
    found: State<'_, Found>,
    credential: String,
) -> Result<Option<String>, String> {
    let updater = app
        .updater_builder()
        .header("Authorization", format!("Bearer {credential}"))
        .map_err(|_| "invalid credential")?
        // A limit for the whole request would interrupt the download on a slow connection.
        .configure_client(|client| {
            client
                .connect_timeout(Duration::from_secs(15))
                .read_timeout(Duration::from_secs(30))
        })
        .build();
    let update = match updater {
        Ok(updater) => updater.check().await.map_err(text)?,
        Err(Error::EmptyEndpoints) => None,
        Err(err) => return Err(text(err)),
    };
    let version = update.as_ref().map(|update| update.version.clone());
    found.replace(update);
    Ok(version)
}

/// Download the version found before, reporting percents. The installer closes and restarts Dadis,
/// so this command returns only after a failure.
#[tauri::command]
pub(crate) async fn install_update(
    found: State<'_, Found>,
    progress: Channel<u64>,
) -> Result<(), String> {
    let update = found.replace(None).ok_or("no update")?;
    let mut received = 0;
    let mut shown = 0;
    let download = update.download(
        |size, total| {
            received += size as u64;
            let percent = total.map_or(0, |total| received * 100 / total.max(1));
            if percent != shown {
                shown = percent;
                // The page may be reloading. The download does not depend on it.
                let _ = progress.send(percent);
            }
        },
        || {},
    );
    let result = match download.await {
        Ok(installer) => update.install(installer),
        Err(err) => Err(err),
    };
    // Let the user try again.
    found.replace(Some(update));
    result.map_err(text)
}

fn text(err: Error) -> String {
    err.to_string()
}
