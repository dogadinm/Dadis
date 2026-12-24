//! Who is who. The rest of the server asks only one question here: whose device key is this?
//! The rules are in `dadis_core`, this file keeps people and their computers in SQLite.
use std::{
    fs,
    path::Path,
    sync::{Mutex, MutexGuard, PoisonError},
    time::Duration,
};

use anyhow::{Context, bail};
use dadis_core::{
    access::account_key::{device_key, digest, parse_sign_in_key, sign_in_key},
    account::{Name, USER_LIMIT, name},
    lobby::Visitor,
};
use dadis_protocol::account::{ErrorCode, Profile, SignedIn};
use rusqlite::{Connection, OpenFlags, OptionalExtension, Transaction, ffi, params};
use uuid::Uuid;

use crate::now_ms;

const FILE: &str = "dadis.db";

/// Tables of later versions are added as further steps, see `migrate`.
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

/// How often the last visit is written down, in seconds.
const VISIT_STEP: i64 = 60 * 60;

type Answer<T> = Result<T, ErrorCode>;

pub struct Accounts {
    // Every query takes well under a millisecond, so one connection serves everyone.
    db: Mutex<Connection>,
    /// Attempts of all visitors together. Behind the proxy they share one address.
    attempts: Mutex<Visitor>,
}

/// One line of the list for the owner of the server.
pub struct Summary {
    pub name: String,
    pub created: String,
    pub seen: String,
    pub devices: u32,
}

impl Accounts {
    pub fn open(dir: &Path) -> anyhow::Result<Self> {
        fs::create_dir_all(dir).context("Не удалось создать DADIS_DATA_DIR")?;
        Self::start(Connection::open(dir.join(FILE)))
    }

    /// For commands that run next to the server. They must not create a file it cannot write.
    pub fn open_existing(dir: &Path) -> anyhow::Result<Self> {
        let flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX;
        Self::start(Connection::open_with_flags(dir.join(FILE), flags))
    }

    fn start(db: rusqlite::Result<Connection>) -> anyhow::Result<Self> {
        let mut db = db.context("Не удалось открыть базу dadis.db")?;
        db.busy_timeout(Duration::from_secs(5))?;
        db.pragma_update(None, "foreign_keys", true)?;
        migrate(&mut db).context("Не удалось подготовить базу dadis.db")?;
        Ok(Self {
            db: Mutex::new(db),
            attempts: Mutex::default(),
        })
    }

    /// Count one more attempt to create an account or to guess a key.
    pub fn allow_attempt(&self) -> Answer<()> {
        let mut attempts = lock(&self.attempts);
        match attempts.allow_message(now_ms()) {
            true => Ok(()),
            false => Err(ErrorCode::RateLimited),
        }
    }

    pub fn create(&self, wanted: &str) -> Answer<SignedIn> {
        let wanted = name(wanted).ok_or(ErrorCode::InvalidName)?;
        let id = Uuid::new_v4().to_string();
        let key = sign_in_key(random()?);
        self.change(|db| {
            let count: u32 = db.query_row("SELECT count(*) FROM users", [], |row| row.get(0))?;
            if count >= USER_LIMIT {
                return Err(ErrorCode::Limit.into());
            }
            db.execute(
                "INSERT INTO users (id, name, folded_name, key_digest, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![id, wanted.text, wanted.folded, digest(&key), now()],
            )
            .map_err(taken)?;
            let device = add_device(db, &id)?;
            let profile = Profile {
                id,
                name: wanted.text,
            };
            Ok(SignedIn {
                profile,
                key,
                device,
            })
        })
    }

    /// Open an existing account on one more computer.
    pub fn sign_in(&self, typed: &str) -> Answer<SignedIn> {
        let key = parse_sign_in_key(typed).ok_or(ErrorCode::InvalidKey)?;
        self.change(|db| {
            let profile = db
                .query_row(
                    "SELECT id, name FROM users WHERE key_digest = ?1",
                    [digest(&key)],
                    profile,
                )
                .optional()?
                .ok_or(ErrorCode::InvalidKey)?;
            let device = add_device(db, &profile.id)?;
            Ok(SignedIn {
                profile,
                key,
                device,
            })
        })
    }

    /// The person behind a device key.
    pub fn find(&self, device: &str) -> Answer<Profile> {
        let now = now();
        self.change(|db| {
            let (person, seen) = db
                .query_row(
                    "SELECT users.id, users.name, devices.seen_at
                     FROM devices JOIN users ON users.id = devices.user_id
                     WHERE devices.key_digest = ?1",
                    [digest(device)],
                    |row| Ok((profile(row)?, row.get::<_, i64>(2)?)),
                )
                .optional()?
                .ok_or(ErrorCode::SignedOut)?;
            if now - seen >= VISIT_STEP {
                db.execute(
                    "UPDATE devices SET seen_at = ?1 WHERE key_digest = ?2",
                    params![now, digest(device)],
                )?;
            }
            Ok(person)
        })
    }

    pub fn rename(&self, device: &str, wanted: &str) -> Answer<Profile> {
        let Name { text, folded } = name(wanted).ok_or(ErrorCode::InvalidName)?;
        let person = self.find(device)?;
        self.change(|db| {
            db.execute(
                "UPDATE users SET name = ?1, folded_name = ?2 WHERE id = ?3",
                params![text, folded, person.id],
            )
            .map_err(taken)?;
            Ok(Profile {
                id: person.id,
                name: text,
            })
        })
    }

    /// Replace the key of an account that may have leaked. Only this computer stays signed in.
    pub fn replace_key(&self, device: &str) -> Answer<String> {
        let person = self.find(device)?;
        let key = sign_in_key(random()?);
        self.change(|db| {
            set_key(db, &person.id, &key)?;
            db.execute(
                "DELETE FROM devices WHERE user_id = ?1 AND key_digest <> ?2",
                params![person.id, digest(device)],
            )?;
            Ok(())
        })?;
        Ok(key)
    }

    pub fn sign_out(&self, device: &str) -> Answer<()> {
        self.change(|db| {
            db.execute(
                "DELETE FROM devices WHERE key_digest = ?1",
                [digest(device)],
            )?;
            Ok(())
        })
    }

    /// A new key for a person who has lost everything. All their computers are signed out.
    /// `None` when there is no such name.
    pub fn restore(&self, wanted: &str) -> anyhow::Result<Option<String>> {
        let Some(wanted) = name(wanted) else {
            return Ok(None);
        };
        let key = sign_in_key(random().map_err(|_| anyhow::anyhow!("Нет случайных чисел"))?);
        let mut db = lock(&self.db);
        let step = db.transaction()?;
        let id: Option<String> = step
            .query_row(
                "SELECT id FROM users WHERE folded_name = ?1",
                [wanted.folded],
                |row| row.get(0),
            )
            .optional()?;
        let Some(id) = id else {
            return Ok(None);
        };
        set_key(&step, &id, &key)?;
        step.execute("DELETE FROM devices WHERE user_id = ?1", [id])?;
        step.commit()?;
        Ok(Some(key))
    }

    pub fn list(&self) -> anyhow::Result<Vec<Summary>> {
        let db = lock(&self.db);
        let mut query = db.prepare(
            "SELECT name, strftime('%d.%m.%Y', created_at, 'unixepoch'),
                    ifnull(strftime('%d.%m.%Y', max(seen_at), 'unixepoch'), '—'), count(devices.id)
             FROM users LEFT JOIN devices ON devices.user_id = users.id
             GROUP BY users.id ORDER BY created_at, name",
        )?;
        let people = query.query_map([], |row| {
            Ok(Summary {
                name: row.get(0)?,
                created: row.get(1)?,
                seen: row.get(2)?,
                devices: row.get(3)?,
            })
        })?;
        Ok(people.collect::<Result<_, _>>()?)
    }

    /// Do everything in `work` or nothing.
    fn change<T>(&self, work: impl FnOnce(&Transaction) -> Result<T, Problem>) -> Answer<T> {
        let mut db = lock(&self.db);
        let result = db.transaction().map_err(Problem::from).and_then(|step| {
            let value = work(&step)?;
            step.commit()?;
            Ok(value)
        });
        result.map_err(|problem| match problem {
            Problem::Refused(code) => code,
            Problem::Database(error) => {
                // Errors of SQLite describe the query, never its values.
                tracing::error!("ошибка базы пользователей: {error}");
                ErrorCode::Server
            }
        })
    }
}

enum Problem {
    Refused(ErrorCode),
    Database(rusqlite::Error),
}

impl From<ErrorCode> for Problem {
    fn from(code: ErrorCode) -> Self {
        Self::Refused(code)
    }
}

impl From<rusqlite::Error> for Problem {
    fn from(error: rusqlite::Error) -> Self {
        Self::Database(error)
    }
}

/// The name is the only value here that can repeat.
fn taken(error: rusqlite::Error) -> Problem {
    match error.sqlite_error_code() {
        Some(ffi::ErrorCode::ConstraintViolation) => ErrorCode::NameTaken.into(),
        _ => error.into(),
    }
}

fn migrate(db: &mut Connection) -> anyhow::Result<()> {
    let step = db.transaction()?;
    let version: u32 = step.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    match version {
        0 => step.execute_batch(VERSION_1)?,
        1 => {}
        _ => bail!("База создана более новой версией сервера"),
    }
    Ok(step.commit()?)
}

fn add_device(db: &Transaction, user_id: &str) -> Result<String, Problem> {
    let key = device_key(random()?);
    db.execute(
        "INSERT INTO devices (user_id, key_digest, seen_at) VALUES (?1, ?2, ?3)",
        params![user_id, digest(&key), now()],
    )?;
    Ok(key)
}

fn set_key(db: &Transaction, user_id: &str, key: &str) -> rusqlite::Result<usize> {
    db.execute(
        "UPDATE users SET key_digest = ?1 WHERE id = ?2",
        params![digest(key), user_id],
    )
}

fn profile(row: &rusqlite::Row) -> rusqlite::Result<Profile> {
    Ok(Profile {
        id: row.get(0)?,
        name: row.get(1)?,
    })
}

fn random<const N: usize>() -> Answer<[u8; N]> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|error| {
        tracing::error!("нет случайных чисел: {error}");
        ErrorCode::Server
    })?;
    Ok(bytes)
}

fn now() -> i64 {
    (now_ms() / 1000) as i64
}

/// A panic elsewhere cannot leave half of a change: SQLite rolls it back.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn accounts() -> Accounts {
        Accounts::start(Connection::open_in_memory()).unwrap()
    }

    #[test]
    fn one_account_works_on_several_computers_with_one_name() {
        let accounts = accounts();
        let first = accounts.create(" Вася ").unwrap();
        assert_eq!(first.profile.name, "Вася");
        let second = accounts.sign_in(&first.key.to_lowercase()).unwrap();
        assert_eq!(second.profile, first.profile);
        assert_eq!(second.key, first.key);
        assert_ne!(second.device, first.device);

        let renamed = accounts.rename(&second.device, "Василий").unwrap();
        assert_eq!(renamed.id, first.profile.id);
        assert_eq!(accounts.find(&first.device), Ok(renamed));
    }

    #[test]
    fn names_are_unique_without_letter_case() {
        let accounts = accounts();
        accounts.create("Вася").unwrap();
        assert_eq!(accounts.create("ВАСЯ").err(), Some(ErrorCode::NameTaken));
        assert_eq!(accounts.create("  ").err(), Some(ErrorCode::InvalidName));
        let petya = accounts.create("Петя").unwrap();
        let rename = |name| accounts.rename(&petya.device, name);
        assert_eq!(rename("вася"), Err(ErrorCode::NameTaken));
        assert_eq!(rename("петя").unwrap().name, "петя");
        assert_eq!(accounts.list().unwrap().len(), 2);
    }

    #[test]
    fn a_replaced_key_signs_out_the_other_computers() {
        let accounts = accounts();
        let first = accounts.create("Вася").unwrap();
        let second = accounts.sign_in(&first.key).unwrap();
        let other = accounts.create("Петя").unwrap();
        let key = accounts.replace_key(&second.device).unwrap();
        assert_eq!(
            accounts.sign_in(&first.key).err(),
            Some(ErrorCode::InvalidKey)
        );
        assert_eq!(accounts.find(&first.device), Err(ErrorCode::SignedOut));
        assert!(accounts.find(&second.device).is_ok());
        assert!(accounts.find(&other.device).is_ok());
        assert_eq!(accounts.sign_in(&key).unwrap().profile, first.profile);
    }

    #[test]
    fn the_owner_can_restore_an_account_by_name() {
        let accounts = accounts();
        let lost = accounts.create("Вася").unwrap();
        assert_eq!(accounts.restore("Петя").unwrap(), None);
        let key = accounts.restore("вася").unwrap().unwrap();
        assert_eq!(accounts.find(&lost.device), Err(ErrorCode::SignedOut));
        assert_eq!(
            accounts.sign_in(&lost.key).err(),
            Some(ErrorCode::InvalidKey)
        );
        assert_eq!(accounts.sign_in(&key).unwrap().profile, lost.profile);
    }

    #[test]
    fn signing_out_forgets_only_this_computer() {
        let accounts = accounts();
        let first = accounts.create("Вася").unwrap();
        let second = accounts.sign_in(&first.key).unwrap();
        accounts.sign_out(&first.device).unwrap();
        assert_eq!(accounts.find(&first.device), Err(ErrorCode::SignedOut));
        assert!(accounts.find(&second.device).is_ok());
        assert_eq!(accounts.list().unwrap()[0].devices, 1);
    }

    #[test]
    fn the_database_holds_no_usable_keys() {
        let accounts = accounts();
        let person = accounts.create("Вася").unwrap();
        let db = lock(&accounts.db);
        let stored: Vec<u8> = db
            .query_row("SELECT key_digest FROM users", [], |row| row.get(0))
            .unwrap();
        assert_eq!(stored, digest(&person.key));
    }

    #[test]
    fn a_database_from_the_future_is_left_alone() {
        let db = Connection::open_in_memory().unwrap();
        db.pragma_update(None, "user_version", 2).unwrap();
        assert!(Accounts::start(Ok(db)).is_err());
    }

    #[test]
    fn the_number_of_accounts_and_attempts_is_limited() {
        let accounts = accounts();
        {
            let db = lock(&accounts.db);
            for index in 0..USER_LIMIT {
                db.execute(
                    "INSERT INTO users VALUES (?1, ?1, ?1, ?2, 0)",
                    params![index.to_string(), digest(&index.to_string())],
                )
                .unwrap();
            }
        }
        assert_eq!(accounts.create("Вася").err(), Some(ErrorCode::Limit));
        while accounts.allow_attempt().is_ok() {}
        assert_eq!(accounts.allow_attempt(), Err(ErrorCode::RateLimited));
    }
}
