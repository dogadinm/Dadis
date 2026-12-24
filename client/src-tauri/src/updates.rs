//! Finds a newer Dadis on the own server and starts its installer.
//! The address and the public key come from scripts/package-friends.mjs. Other builds have none.
use std::{
    fs,
    path::PathBuf,
    sync::{Mutex, PoisonError},
    time::Duration,
};

use serde::Serialize;
use tauri::{AppHandle, Manager, State, ipc::Channel};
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

#[derive(Serialize)]
pub(crate) struct NewVersion {
    version: String,
    /// Its installer has already run on this computer, but Dadis stayed the same.
    tried: bool,
}

/// Remembers the version whose installer was started. Otherwise an installer that changes nothing
/// would restart Dadis forever, because Dadis installs updates at its start.
fn attempt(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_local_data_dir().map_err(text)?;
    fs::create_dir_all(&dir).map_err(text)?;
    Ok(dir.join("update-attempt"))
}

/// A newer version, if there is one.
#[tauri::command]
pub(crate) async fn check_update(
    app: AppHandle,
    found: State<'_, Found>,
    credential: String,
) -> Result<Option<NewVersion>, String> {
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
    let tried = fs::read_to_string(attempt(&app)?).unwrap_or_default();
    let version = update.as_ref().map(|update| NewVersion {
        version: update.version.clone(),
        tried: update.version == tried,
    });
    found.replace(update);
    Ok(version)
}

/// Download the version found before, reporting percents. The installer closes and restarts Dadis,
/// so this command returns only after a failure.
#[tauri::command]
pub(crate) async fn install_update(
    app: AppHandle,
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
        Ok(installer) => start(&app, &update, &installer),
        Err(err) => Err(text(err)),
    };
    // Let the user try again.
    found.replace(Some(update));
    result
}

fn start(app: &AppHandle, update: &Update, installer: &[u8]) -> Result<(), String> {
    let attempt = attempt(app)?;
    fs::write(&attempt, &update.version).map_err(text)?;
    let result = update.install(installer).map_err(text);
    // Still here, so the installer did not start.
    let _ = fs::remove_file(attempt);
    result
}

fn text(err: impl ToString) -> String {
    err.to_string()
}
