//! Настройки сервера из переменных окружения / файла `.env`.
//!
//! Python-аналогия:
//!     load_dotenv()
//!     config = Config(livekit_url=os.environ["LIVEKIT_URL"], ...)

use std::path::{Path, PathBuf};

use anyhow::Context;

const DEFAULT_WEB_DIR: &str = "client/web";

/// `pub struct` — как `@dataclass` в Python. `pub` = видно из других модулей.
pub struct Config {
    pub livekit_url: String,
    pub api_key: String,
    pub api_secret: String,
    pub server_addr: String,
    pub web_dir: Option<PathBuf>,
}

// `impl` — здесь живут методы структуры (как методы класса в Python).
impl Config {
    /// Загрузить настройки. Возвращает `Result`: либо `Ok(Config)`, либо ошибку.
    /// В Rust нет исключений — ошибки это обычные значения, которые надо обработать.
    pub fn from_env() -> anyhow::Result<Self> {
        // `.ok()` — «если файла .env нет, ничего страшного» (игнорируем ошибку)
        let env_file = dotenvy::dotenv().ok();

        Ok(Self {
            // `?` в конце = «если тут ошибка — сразу верни её из функции».
            // Похоже на то, как исключение в Python летит наверх.
            livekit_url: required("LIVEKIT_URL")?,
            api_key: required("LIVEKIT_API_KEY")?,
            api_secret: required("LIVEKIT_API_SECRET")?,
            server_addr: optional("SERVER_ADDR", "127.0.0.1:3000"),
            web_dir: client_dir(&optional("WEB_DIR", DEFAULT_WEB_DIR), env_file.as_deref()),
        })
    }
}

/// Обязательная переменная: если её нет — понятная ошибка.
fn required(key: &str) -> anyhow::Result<String> {
    std::env::var(key).with_context(|| format!("переменная {key} не задана (см. .env.example)"))
}

/// Необязательная переменная со значением по умолчанию.
/// Python: os.environ.get(key, default)
fn optional(key: &str, default: &str) -> String {
    std::env::var(key).unwrap_or_else(|_| default.to_string())
}

/// Пустой WEB_DIR оставляет только API. Старый .env с WEB_DIR=web тоже работает.
fn client_dir(value: &str, env_file: Option<&Path>) -> Option<PathBuf> {
    if value.is_empty() {
        return None;
    }
    let root = env_file.and_then(Path::parent).unwrap_or(Path::new("."));
    let dir = root.join(value);
    if Path::new(value) == Path::new("web") && !dir.exists() {
        return Some(root.join(DEFAULT_WEB_DIR));
    }
    Some(dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_web_dir_relative_to_env_file() {
        let env = Some(Path::new("project/.env"));
        assert_eq!(
            client_dir(DEFAULT_WEB_DIR, env),
            Some(PathBuf::from("project/client/web"))
        );
        assert_eq!(
            client_dir("frontend/dist", env),
            Some(PathBuf::from("project/frontend/dist"))
        );
    }

    #[test]
    fn legacy_web_dir_uses_moved_client() {
        let env = Some(Path::new("project/.env"));
        assert_eq!(client_dir("web", env), client_dir(DEFAULT_WEB_DIR, env));
    }

    #[test]
    fn blank_web_dir_disables_static_files() {
        assert_eq!(client_dir("", None), None);
    }
}
