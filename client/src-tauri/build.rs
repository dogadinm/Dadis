use std::{env, fs, path::PathBuf};

fn worker_origin(value: &str, allow_local: bool) -> String {
    const HELP: &str = "Set a valid HTTPS origin without credentials or a path in client/worker.txt (see client/worker.txt.example)";
    let url = url::Url::parse(value.trim_start_matches('\u{feff}').trim()).expect(HELP);
    let host = url.host_str().expect(HELP);
    let local = allow_local && url.scheme() == "http" && matches!(host, "localhost" | "127.0.0.1");
    assert!(
        (url.scheme() == "https" || local)
            && !host.trim_end_matches('.').ends_with(".invalid")
            && url.username().is_empty()
            && url.password().is_none()
            && url.path() == "/"
            && url.query().is_none()
            && url.fragment().is_none(),
        "{HELP}"
    );
    url.origin().ascii_serialization()
}

/// The address and lobby code to embed, or empty values for a build without a pinned server.
/// `isPinnedBuild` in client/src/adapters/platform/pinnedServer.ts repeats this condition.
fn pinned_server() -> (String, String) {
    // The friends build deliberately ships a revocable lobby credential.
    // Never bundle the file itself, the invitation signer, or the SFU credentials.
    if env::var("PROFILE").as_deref() != Ok("release")
        || env::var_os("VITE_DADIS_LOCAL_HOST").is_some()
        || env::var_os("VITE_DADIS_LOCAL_PORT").is_some()
        || matches!(
            env::var("VITE_DADIS_VOICE_BACKEND").as_deref(),
            Ok("livekit" | "cloudflare")
        )
    {
        return (String::new(), String::new());
    }
    let (origin, key) = if let Ok(server) = env::var("VITE_DADIS_SERVER_URL") {
        // A custom target requires its own explicitly provided code.
        (
            worker_origin(&server, true),
            env::var("DADIS_DESKTOP_LOBBY_KEY").unwrap_or_default(),
        )
    } else {
        let address = fs::read_to_string("../worker.txt").expect(
            "Copy client/worker.txt.example to client/worker.txt and enter your Worker HTTPS origin",
        );
        let origin = worker_origin(&address, false);
        let config = fs::read_to_string("../../server/.env.cloudflare").unwrap_or_default();
        let value = |name| {
            config
                .trim_start_matches('\u{feff}')
                .lines()
                .filter_map(|line| line.split_once('='))
                .filter(|(field, _)| field.trim() == name)
                .map(|(_, raw)| raw.trim().trim_matches(['"', '\'']))
                .next_back()
                .unwrap_or_default()
        };
        let code = value("DADIS_LOBBY_KEY");
        if !code.is_empty()
            && [value("DADIS_INVITE_KEY"), value("REALTIME_SFU_APP_SECRET")].contains(&code)
        {
            panic!("The lobby credential must be separate from server secrets");
        }
        (origin, code.to_owned())
    };
    if !(16..=64).contains(&key.len())
        || !key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    {
        panic!(
            "Configure DADIS_LOBBY_KEY with npm --prefix server/cloudflare run setup before building the desktop client"
        );
    }
    (origin, key)
}

fn main() {
    println!("cargo:rerun-if-changed=../worker.txt");
    println!("cargo:rerun-if-changed=../../server/.env.cloudflare");
    for name in [
        "DADIS_DESKTOP_LOBBY_KEY",
        "VITE_DADIS_VOICE_BACKEND",
        "VITE_DADIS_LOCAL_HOST",
        "VITE_DADIS_LOCAL_PORT",
        "VITE_DADIS_SERVER_URL",
    ] {
        println!("cargo:rerun-if-env-changed={name}");
    }
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let (origin, key) = pinned_server();
    fs::write(out.join("worker-url"), origin).expect("Cannot prepare the desktop Worker address");
    fs::write(out.join("lobby-key"), key).expect("Cannot prepare the desktop lobby credential");
    tauri_build::build()
}
