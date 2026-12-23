//! Dadis with LiveKit: signs room tokens and keeps the shared lobby. It can also serve the web
//! client. The same program runs on the computer of a developer and on a rented server.
mod api;
mod config;
mod lobby;
mod token;

use std::sync::Arc;

use tower_http::services::ServeDir;

use crate::config::Config;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();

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
