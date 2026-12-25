//! Load only the settings file selected by the process environment.

use std::path::{Path, PathBuf};

use anyhow::{Context, bail, ensure};
use axum::http::Uri;
use dadis_core::access::lobby_key;

const DEFAULT_WEB_DIR: &str = "client/dist";
/// LiveKit runs on the same computer. Its administrative API is closed to the internet.
const LIVEKIT_API: &str = "http://127.0.0.1:7880";

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Profile {
    Development,
    Production,
}

impl Profile {
    fn parse(value: &str) -> anyhow::Result<Self> {
        match value {
            "development" => Ok(Self::Development),
            "production" => Ok(Self::Production),
            _ => bail!("DADIS_ENV должен быть development или production"),
        }
    }

    fn filename(self) -> &'static str {
        match self {
            Self::Development => ".env",
            Self::Production => ".env.production",
        }
    }
}

/// Server settings shared by the API handlers. Never log the full configuration.
pub struct Config {
    pub profile: Profile,
    /// Where clients find LiveKit.
    pub livekit_url: String,
    /// Where this server finds it.
    pub livekit_api: String,
    pub api_key: String,
    pub api_secret: String,
    pub server_addr: String,
    pub web_dir: Option<PathBuf>,
    pub lobby: LobbyConfig,
}

pub struct LobbyConfig {
    /// The code that every client knows. It allows to create an account.
    pub key: String,
    /// Where accounts, groups and messages survive a restart.
    pub data_dir: PathBuf,
}

impl Config {
    pub fn from_env() -> anyhow::Result<Self> {
        // Select the profile before reading any file. Production never falls back to .env.
        let profile = Profile::parse(&optional("DADIS_ENV", "development"))?;
        let filename = profile.filename();
        let file = match dotenvy::from_filename(filename) {
            Ok(path) => Some(path),
            Err(dotenvy::Error::Io(err)) if err.kind() == std::io::ErrorKind::NotFound => None,
            // Parser errors may include a full line containing credentials.
            Err(_) => bail!("Не удалось загрузить {filename}. Проверьте доступ и синтаксис файла."),
        };
        ensure!(
            Profile::parse(&optional("DADIS_ENV", "development"))? == profile,
            "Задайте DADIS_ENV перед запуском процесса, а не внутри файла"
        );
        let default_dir = match profile {
            Profile::Development => DEFAULT_WEB_DIR,
            Profile::Production => "",
        };
        let config = Self {
            profile,
            livekit_url: required("LIVEKIT_URL")?,
            livekit_api: LIVEKIT_API.into(),
            api_key: required("LIVEKIT_API_KEY")?,
            api_secret: required("LIVEKIT_API_SECRET")?,
            server_addr: optional("SERVER_ADDR", "127.0.0.1:3000"),
            web_dir: client_dir(&optional("WEB_DIR", default_dir), file.as_deref()),
            lobby: LobbyConfig {
                key: required("DADIS_LOBBY_KEY")?,
                data_dir: data_dir(),
            },
        };
        config.validate()?;
        Ok(config)
    }

    fn validate(&self) -> anyhow::Result<()> {
        let uri = self
            .livekit_url
            .parse::<Uri>()
            .map_err(|_| anyhow::anyhow!("Проверьте LIVEKIT_URL"))?;
        ensure!(
            matches!(uri.scheme_str(), Some("ws" | "wss"))
                && uri.host().is_some_and(|host| !host.is_empty())
                && !self.livekit_url.contains(['@', '#'])
                && uri.query().is_none(),
            "LIVEKIT_URL должен быть адресом ws:// или wss:// без учётных данных"
        );
        if uri.scheme_str() == Some("ws") {
            ensure!(
                self.profile == Profile::Development
                    && uri.host().is_some_and(|host| {
                        host == "127.0.0.1" || host.eq_ignore_ascii_case("localhost")
                    }),
                "Адрес ws:// допустим только в разработке на localhost или 127.0.0.1. Используйте wss://"
            );
        }
        if self.profile == Profile::Production {
            ensure!(
                self.api_key.trim() != "devkey",
                "Замените тестовый LIVEKIT_API_KEY"
            );
            ensure!(
                self.api_secret.trim().len() >= 32,
                "Для production нужен LIVEKIT_API_SECRET длиной от 32 байт"
            );
        }
        ensure!(
            lobby_key::valid(&self.lobby.key) && self.lobby.key != self.api_secret,
            "DADIS_LOBBY_KEY должен отличаться от LIVEKIT_API_SECRET и содержать от 16 до 64 латинских букв, цифр, _ или -"
        );
        if let Some(dir) = &self.web_dir {
            ensure!(
                !dir.join(".env").exists() && !dir.join(".env.production").exists(),
                "WEB_DIR не должен содержать файлы конфигурации сервера"
            );
        }
        Ok(())
    }
}

pub fn data_dir() -> PathBuf {
    optional("DADIS_DATA_DIR", "data").into()
}

fn required(key: &str) -> anyhow::Result<String> {
    std::env::var(key)
        .ok()
        .filter(|value| !value.trim().is_empty())
        .with_context(|| format!("Переменная {key} не задана"))
}

fn optional(key: &str, default: &str) -> String {
    std::env::var(key).unwrap_or_else(|_| default.to_string())
}

/// Serve the Vite build for both legacy defaults. Empty WEB_DIR still disables static files.
fn client_dir(value: &str, env_file: Option<&Path>) -> Option<PathBuf> {
    if value.is_empty() {
        return None;
    }
    let root = env_file.and_then(Path::parent).unwrap_or(Path::new("."));
    let path = Path::new(value);
    if path == Path::new("web") || path == Path::new("client/web") {
        return Some(root.join(DEFAULT_WEB_DIR));
    }
    Some(root.join(path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_web_dir_relative_to_env_file() {
        let env = Some(Path::new("project/.env"));
        assert_eq!(
            client_dir(DEFAULT_WEB_DIR, env),
            Some(PathBuf::from("project/client/dist"))
        );
        assert_eq!(
            client_dir("frontend/dist", env),
            Some(PathBuf::from("project/frontend/dist"))
        );
    }

    #[test]
    fn legacy_web_dir_uses_moved_client() {
        let env = Some(Path::new("project/.env"));
        for value in ["web", "client/web"] {
            assert_eq!(client_dir(value, env), client_dir(DEFAULT_WEB_DIR, env));
        }
        let custom = std::env::current_dir().unwrap().join("custom/web");
        assert_eq!(client_dir(custom.to_str().unwrap(), env), Some(custom));
    }

    #[test]
    fn blank_web_dir_disables_static_files() {
        assert_eq!(client_dir("", None), None);
    }

    fn sample() -> Config {
        Config {
            profile: Profile::Development,
            livekit_url: "wss://livekit.example.test".into(),
            livekit_api: LIVEKIT_API.into(),
            api_key: "test-key".into(),
            api_secret: "test-only-signing-key-with-32-bytes".into(),
            server_addr: "127.0.0.1:0".into(),
            web_dir: None,
            lobby: LobbyConfig {
                key: "test-lobby-key-123".into(),
                data_dir: "data".into(),
            },
        }
    }

    #[test]
    fn the_lobby_needs_its_own_key() {
        for key in ["short", "not a valid lobby key", &sample().api_secret] {
            let mut config = sample();
            config.lobby.key = key.into();
            assert!(config.validate().is_err());
        }
    }

    #[test]
    fn production_has_a_separate_settings_file() {
        assert_eq!(Profile::parse("development").unwrap().filename(), ".env");
        assert_eq!(
            Profile::parse("production").unwrap().filename(),
            ".env.production"
        );
        assert!(Profile::parse("prodution").is_err());
    }

    #[test]
    fn livekit_must_be_a_websocket_endpoint_without_credentials() {
        for url in [
            "https://example.test",
            "ws://",
            "wss://key@example.test",
            "wss://example.test?token=x",
            "wss://example.test#fragment",
        ] {
            let config = Config {
                livekit_url: url.into(),
                ..sample()
            };
            assert!(config.validate().is_err());
        }
    }

    #[test]
    fn development_requires_wss_for_remote_media() {
        let mut config = sample();
        for url in [
            "ws://127.0.0.1:7880",
            "ws://localhost:7880",
            "wss://media.test",
        ] {
            config.livekit_url = url.into();
            config.validate().unwrap();
        }
        config.livekit_url = "ws://media.test:7880".into();
        assert!(config.validate().is_err());
    }

    #[test]
    fn development_defaults_are_not_valid_in_production() {
        Config {
            profile: Profile::Production,
            ..sample()
        }
        .validate()
        .unwrap();
        for mut config in [
            Config {
                livekit_url: "ws://localhost:7880".into(),
                ..sample()
            },
            Config {
                api_key: "devkey".into(),
                ..sample()
            },
            Config {
                api_secret: "secret".into(),
                ..sample()
            },
        ] {
            config.validate().unwrap();
            config.profile = Profile::Production;
            assert!(config.validate().is_err());
        }
    }
}
