//! Who is who. The rest of the server asks only one question here: whose device key is this?
//! The rules are in `dadis_core`, this file keeps people and their computers in SQLite.
use std::sync::{Arc, Mutex, PoisonError};

use dadis_core::{
    access::account_key::{device_key, digest, parse_sign_in_key, sign_in_key},
    account::{Name, USER_LIMIT, name},
    lobby::Visitor,
};
use dadis_protocol::account::{ErrorCode, Profile, SignedIn};
use rusqlite::{OptionalExtension, Transaction, ffi, params};
use uuid::Uuid;

use crate::{
    database::{self, Database},
    now, now_ms,
};

/// How often the last visit is written down, in seconds.
const VISIT_STEP: i64 = 60 * 60;

type Answer<T> = Result<T, ErrorCode>;
type Problem = database::Problem<ErrorCode>;

pub struct Accounts {
    db: Arc<Database>,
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
    pub fn new(db: Arc<Database>) -> Self {
        Self {
            db,
            attempts: Mutex::default(),
        }
    }

    /// Count one more attempt to create an account or to guess a key.
    pub fn allow_attempt(&self) -> Answer<()> {
        let mut attempts = self.attempts.lock().unwrap_or_else(PoisonError::into_inner);
        match attempts.allow_message(now_ms()) {
            true => Ok(()),
            false => Err(ErrorCode::RateLimited),
        }
    }

    pub fn create(&self, wanted: &str) -> Answer<SignedIn> {
        let wanted = name(wanted).ok_or(ErrorCode::InvalidName)?;
        let id = Uuid::new_v4().to_string();
        let key = sign_in_key(random()?);
        self.db.change(|db| {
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
        self.db.change(|db| {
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
        let (person, seen) = self.db.change(|db| {
            Ok(db
                .query_row(
                    "SELECT users.id, users.name, devices.seen_at
                     FROM devices JOIN users ON users.id = devices.user_id
                     WHERE devices.key_digest = ?1",
                    [digest(device)],
                    |row| Ok((profile(row)?, row.get::<_, i64>(2)?)),
                )
                .optional()?
                .ok_or(ErrorCode::SignedOut)?)
        })?;
        if now - seen >= VISIT_STEP {
            // A separate change: on a full disk it fails, and people must still get in.
            let _: Answer<()> = self.db.change(|db| {
                db.execute(
                    "UPDATE devices SET seen_at = ?1 WHERE key_digest = ?2",
                    params![now, digest(device)],
                )?;
                Ok(())
            });
        }
        Ok(person)
    }

    /// Whether a computer that is known only by its fingerprint is still signed in.
    pub fn is_signed_in(&self, person: &str, computer: &str) -> Answer<bool> {
        self.db.change(|db| {
            let mut query = db.prepare_cached(
                "SELECT count(*) FROM devices
                 WHERE user_id = ?1 AND lower(substr(hex(key_digest), 1, 12)) = ?2",
            )?;
            let count: u32 = query.query_row([person, computer], |row| row.get(0))?;
            Ok(count > 0)
        })
    }

    pub fn rename(&self, device: &str, wanted: &str) -> Answer<Profile> {
        let Name { text, folded } = name(wanted).ok_or(ErrorCode::InvalidName)?;
        let person = self.find(device)?;
        self.db.change(|db| {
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
        self.db.change(|db| {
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
        self.db.change(|db| {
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
        let mut db = self.db.lock();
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
        let db = self.db.lock();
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
}

/// The name is the only value here that can repeat.
fn taken(error: rusqlite::Error) -> Problem {
    match error.sqlite_error_code() {
        Some(ffi::ErrorCode::ConstraintViolation) => ErrorCode::NameTaken.into(),
        _ => error.into(),
    }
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

#[cfg(test)]
mod tests {
    use super::*;
    use dadis_core::access::account_key::fingerprint;

    fn accounts() -> Accounts {
        Accounts::new(Database::in_memory())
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
        let vasya = &first.profile.id;
        for (person, device, expected) in [
            (vasya, &first.device, false),
            (vasya, &second.device, true),
            (vasya, &other.device, false),
        ] {
            let signed_in = accounts.is_signed_in(person, &fingerprint(device));
            assert_eq!(signed_in, Ok(expected));
        }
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
    fn people_get_in_when_nothing_more_can_be_written() {
        let accounts = accounts();
        let person = accounts.create("Вася").unwrap();
        {
            let db = accounts.db.lock();
            db.execute("UPDATE devices SET seen_at = 0", []).unwrap();
            db.pragma_update(None, "query_only", true).unwrap();
        }
        assert_eq!(accounts.find(&person.device), Ok(person.profile));
    }

    #[test]
    fn the_database_holds_no_usable_keys() {
        let accounts = accounts();
        let person = accounts.create("Вася").unwrap();
        let db = accounts.db.lock();
        let stored: Vec<u8> = db
            .query_row("SELECT key_digest FROM users", [], |row| row.get(0))
            .unwrap();
        assert_eq!(stored, digest(&person.key));
    }

    #[test]
    fn the_number_of_accounts_and_attempts_is_limited() {
        let accounts = accounts();
        {
            let db = accounts.db.lock();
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
