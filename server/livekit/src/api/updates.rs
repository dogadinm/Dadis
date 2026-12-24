//! New versions of Dadis.exe. The installer contains the lobby code, so only friends get it.
//! `npm --prefix server/vps run release` puts the files here, and the app checks their signature.
use std::{io::ErrorKind, path::PathBuf, sync::Arc};

use axum::{
    Router,
    extract::{Request, State},
    http::{StatusCode, header},
    middleware::{Next, from_fn_with_state},
    response::{IntoResponse, Response},
    routing::get,
};
use dadis_core::access::{account_key, lobby_key};
use tower_http::services::ServeDir;

use super::{Members, text};

pub(super) fn routes(members: Arc<Members>, dir: PathBuf) -> Router {
    let files = ServeDir::new(&dir).append_index_html_on_directories(false);
    Router::new()
        .route("/v1/updates/latest.json", get(latest))
        .with_state(dir)
        .nest_service("/v1/updates/files", files)
        .layer(from_fn_with_state(members, admit))
}

/// A signed-in computer always gets updates, also after the lobby code has changed.
/// The code itself is enough for a person who has not signed in yet.
async fn admit(State(members): State<Arc<Members>>, request: Request, next: Next) -> Response {
    let code = text(request.headers(), header::AUTHORIZATION);
    let known = account_key::bearer(code).is_some_and(|key| members.accounts.find(key).is_ok());
    if !known && !lobby_key::allowed_bearer(code, members.lobby.key()) {
        return StatusCode::FORBIDDEN.into_response();
    }
    next.run(request).await
}

/// The description of the newest version, or an empty answer before the first release.
async fn latest(State(dir): State<PathBuf>) -> Response {
    match tokio::fs::read(dir.join("latest.json")).await {
        Ok(text) => (
            [
                (header::CONTENT_TYPE, "application/json"),
                (header::CACHE_CONTROL, "no-store"),
            ],
            text,
        )
            .into_response(),
        Err(err) if err.kind() == ErrorKind::NotFound => StatusCode::NO_CONTENT.into_response(),
        Err(err) => {
            tracing::error!("не удалось прочитать latest.json: {err}");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}
