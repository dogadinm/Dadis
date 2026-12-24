//! The SQLite file with everything the server remembers: people, groups and their messages.
use std::{
    fs, io,
    path::Path,
    sync::{Mutex, MutexGuard, PoisonError},
    time::Duration,
};

use anyhow::{Context, bail};
use dadis_core::lobby::Groups;
use dadis_protocol::{account, chat, lobby};
use rusqlite::{Connection, OpenFlags, Transaction};

use crate::groups;

const FILE: &str = "dadis.db";
/// Where the groups were before version 2 of the database. The file stays, but nobody reads it.
const OLD_GROUPS: &str = "groups.json";

const VERSION_1: &str = "
CREATE TABLE users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    folded_name TEXT NOT NULL UNIQUE,
    key_digest BLOB NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE devices (
    id INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    key_digest BLOB NOT NULL UNIQUE,
    seen_at INTEGER NOT NULL
) STRICT;
CREATE INDEX devices_of_user ON devices (user_id);
PRAGMA user_version = 1;
";

/// `deleted_at` is in seconds, `sent_at` in milliseconds.
const VERSION_2: &str = "
CREATE TABLE groups (
    position INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    deleted_at INTEGER
) STRICT;
CREATE TABLE messages (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    group_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES users (id),
    text TEXT NOT NULL,
    sent_at INTEGER NOT NULL
) STRICT;
CREATE INDEX messages_of_group ON messages (group_id, number);
PRAGMA user_version = 2;
";

/// Every query takes well under a millisecond, so one connection serves everyone.
pub struct Database(Mutex<Connection>);

impl Database {
    pub fn open(dir: &Path) -> anyhow::Result<Self> {
        fs::create_dir_all(dir).context("Не удалось создать DADIS_DATA_DIR")?;
        Self::start(Connection::open(dir.join(FILE)), Some(dir))
    }

    /// For commands that run next to the server. They must not create a file it cannot write.
    pub fn open_existing(dir: &Path) -> anyhow::Result<Self> {
        let flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX;
        Self::start(
            Connection::open_with_flags(dir.join(FILE), flags),
            Some(dir),
        )
    }

    #[cfg(test)]
    pub fn in_memory() -> std::sync::Arc<Self> {
        std::sync::Arc::new(Self::start(Connection::open_in_memory(), None).unwrap())
    }

    fn start(db: rusqlite::Result<Connection>, dir: Option<&Path>) -> anyhow::Result<Self> {
        let mut db = db.context("Не удалось открыть базу dadis.db")?;
        db.busy_timeout(Duration::from_secs(5))?;
        db.pragma_update(None, "foreign_keys", true)?;
        migrate(&mut db, dir).context("Не удалось подготовить базу dadis.db")?;
        Ok(Self(Mutex::new(db)))
    }

    /// A panic elsewhere cannot leave half of a change: SQLite rolls it back.
    pub fn lock(&self) -> MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Do everything in `work` or nothing.
    pub fn change<T, C: Failed>(
        &self,
        work: impl FnOnce(&Transaction) -> Result<T, Problem<C>>,
    ) -> Result<T, C> {
        let mut db = self.lock();
        let result = db.transaction().map_err(Problem::from).and_then(|step| {
            let value = work(&step)?;
            step.commit()?;
            Ok(value)
        });
        result.map_err(|problem| match problem {
            Problem::Refused(code) => code,
            Problem::Database(error) => {
                // Errors of SQLite describe the query, never its values.
                tracing::error!("ошибка базы: {error}");
                C::SERVER
            }
        })
    }
}

/// What people are told when the database itself fails.
pub trait Failed {
    const SERVER: Self;
}

pub enum Problem<C> {
    Refused(C),
    Database(rusqlite::Error),
}

impl<C> From<rusqlite::Error> for Problem<C> {
    fn from(error: rusqlite::Error) -> Self {
        Self::Database(error)
    }
}

macro_rules! failures {
    ($($code:ty),+) => {$(
        impl Failed for $code {
            const SERVER: Self = Self::Server;
        }

        impl From<$code> for Problem<$code> {
            fn from(code: $code) -> Self {
                Self::Refused(code)
            }
        }
    )+};
}

failures!(account::ErrorCode, chat::ErrorCode, lobby::ErrorCode);

/// Tables of later versions are added as further steps.
fn migrate(db: &mut Connection, dir: Option<&Path>) -> anyhow::Result<()> {
    let step = db.transaction()?;
    let version: u32 = step.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if version > 2 {
        bail!("База создана более новой версией сервера");
    }
    if version < 1 {
        step.execute_batch(VERSION_1)?;
    }
    if version < 2 {
        step.execute_batch(VERSION_2)?;
        for group in old_groups(dir)?.list() {
            groups::add(&step, group)?;
        }
    }
    Ok(step.commit()?)
}

fn old_groups(dir: Option<&Path>) -> anyhow::Result<Groups> {
    let Some(dir) = dir else {
        return Ok(Groups::default());
    };
    match fs::read(dir.join(OLD_GROUPS)) {
        Ok(saved) => serde_json::from_slice(&saved).context("Файл groups.json повреждён"),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Groups::default()),
        Err(error) => Err(error).context("Не удалось прочитать groups.json"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn folder() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("dadis-db-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_database_from_the_future_is_left_alone() {
        let db = Connection::open_in_memory().unwrap();
        db.pragma_update(None, "user_version", 3).unwrap();
        assert!(Database::start(Ok(db), None).is_err());
    }

    #[test]
    fn people_and_groups_of_the_previous_version_stay() {
        let dir = folder();
        let db = Connection::open(dir.join(FILE)).unwrap();
        db.execute_batch(VERSION_1).unwrap();
        db.execute(
            "INSERT INTO users VALUES ('u', 'Вася', 'вася', x'00', 0)",
            [],
        )
        .unwrap();
        drop(db);
        let saved = r#"[{"id":"1","name":"Друзья"},{"id":"2","name":"Игры"}]"#;
        fs::write(dir.join(OLD_GROUPS), saved).unwrap();

        // The second start must not read the old file again.
        for _ in 0..2 {
            let db = Database::open(&dir).unwrap();
            let db = db.lock();
            let groups = groups::load(&db).unwrap();
            assert_eq!(serde_json::to_string(&groups).unwrap(), saved);
            let people: u32 = db
                .query_row("SELECT count(*) FROM users", [], |row| row.get(0))
                .unwrap();
            assert_eq!(people, 1);
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_damaged_list_stops_the_start_instead_of_losing_groups() {
        let dir = folder();
        fs::write(dir.join(OLD_GROUPS), "[{").unwrap();
        assert!(Database::open(&dir).is_err());
        // The next attempt with a repaired file still finds the groups.
        fs::write(dir.join(OLD_GROUPS), r#"[{"id":"1","name":"Друзья"}]"#).unwrap();
        let db = Database::open(&dir).unwrap();
        assert!(groups::load(&db.lock()).unwrap().contains("1"));
        drop(db);
        fs::remove_dir_all(dir).unwrap();
    }
}
