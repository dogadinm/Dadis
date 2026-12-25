//! Dadis with LiveKit: signs room tokens, keeps the shared lobby, the chats and the accounts. It can also serve the web
//! client. The same program runs on the computer of a developer and on a rented server.
mod accounts;
mod admin;
mod api;
mod calls;
mod chat;
mod config;
mod database;
mod groups;
mod lobby;
mod online;
mod token;

use std::{
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

use tower_http::services::ServeDir;

use crate::config::Config;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();

    if let Some(command) = std::env::args().nth(1) {
        return admin::run(&command, &config::data_dir());
    }

    let config = Arc::new(Config::from_env()?);
    let mut app = api::routes(Arc::clone(&config))?;
    if let Some(dir) = &config.web_dir {
        tracing::info!("Файлы клиента: {}", dir.display());
        app = app.fallback_service(ServeDir::new(dir));
    }

    let listener = tokio::net::TcpListener::bind(&config.server_addr).await?;
    tracing::info!("Сервер запущен: http://{}", listener.local_addr()?);
    axum::serve(listener, app).await?;
    Ok(())
}

fn now() -> i64 {
    (now_ms() / 1000) as i64
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_millis() as u64)
}
