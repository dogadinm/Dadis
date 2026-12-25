//! Messages of the groups in SQLite, and the news about them for everyone who is in the lobby.
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, PoisonError},
};

use dadis_core::{
    chat::{Allowance, PAGE, STORAGE_LIMIT, text},
    lobby::Visitor,
};
use dadis_protocol::{
    account::Profile,
    chat::{ChatMessage, ErrorCode, MessagePage, NewMessage},
    lobby::Event,
};
use rusqlite::{Connection, OptionalExtension, Row, params};
use tokio::sync::broadcast;
use uuid::Uuid;

use crate::{database::Database, now_ms};

/// A client that falls this far behind is disconnected and reads the messages again.
const NEWS: usize = 256;
const COLUMNS: &str = "SELECT number, messages.id, text, sent_at, users.id, users.name
    FROM messages JOIN users ON users.id = author_id";

type Answer<T> = Result<T, ErrorCode>;

pub struct Chat {
    db: Arc<Database>,
    /// How much each person has written lately. There are at most `USER_LIMIT` people.
    senders: Mutex<HashMap<String, Sender>>,
    news: broadcast::Sender<Event>,
    storage_limit: u64,
}

#[derive(Default)]
struct Sender {
    pace: Visitor,
    day: Allowance,
}

impl Chat {
    pub fn new(db: Arc<Database>) -> Self {
        Self {
            db,
            senders: Mutex::default(),
            news: broadcast::Sender::new(NEWS),
            storage_limit: STORAGE_LIMIT,
        }
    }

    pub fn news(&self) -> broadcast::Receiver<Event> {
        self.news.subscribe()
    }

    /// The latest messages of a group, or the ones before the given number.
    pub fn read(&self, me: &Profile, group: &str, before: Option<u32>) -> Answer<MessagePage> {
        self.db.change(|db| {
            let mut query = db.prepare_cached(&format!(
                "{COLUMNS} WHERE group_id = ?1 AND number < ?2 ORDER BY number DESC LIMIT ?3"
            ))?;
            let before = before.map_or(i64::MAX, i64::from);
            let mut messages = query
                .query_map(params![group, before, PAGE as i64 + 1], message)?
                .collect::<Result<Vec<_>, _>>()?;
            let more = messages.len() > PAGE;
            messages.truncate(PAGE);
            messages.reverse();
            Ok(MessagePage {
                me: me.id.clone(),
                messages,
                more,
            })
        })
    }

    /// Write a message. The same request again returns the message that is already there.
    pub fn write(&self, author: &Profile, group: &str, new: NewMessage) -> Answer<ChatMessage> {
        let text = text(&new.text).ok_or(ErrorCode::InvalidMessage)?;
        // One spelling of the ID, or a repeated message could look like another one.
        if Uuid::parse_str(&new.id).map(|id| id.to_string()).as_ref() != Ok(&new.id) {
            return Err(ErrorCode::InvalidMessage);
        }
        self.allow(&author.id, |sender, now| sender.day.allow(text, now))?;
        let (message, repeated) = self.db.change(|db| {
            if let Some((known, place)) = find(db, &new.id)? {
                let same = known.author.id == author.id && place == group;
                return match same {
                    true => Ok((known, true)),
                    false => Err(ErrorCode::InvalidMessage.into()),
                };
            }
            if used_space(db)? >= self.storage_limit {
                tracing::error!("в чате закончилось место, новые сообщения не принимаются");
                return Err(ErrorCode::Server.into());
            }
            let sent_at = now_ms();
            db.execute(
                "INSERT INTO messages (id, group_id, author_id, text, sent_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![new.id, group, author.id, text, sent_at as i64],
            )?;
            let message = ChatMessage {
                id: new.id,
                number: db.last_insert_rowid() as u32,
                author: author.clone(),
                text: text.to_owned(),
                sent_at,
            };
            Ok((message, false))
        })?;
        if !repeated {
            self.announce(Event::Message {
                group: group.to_owned(),
                message: message.clone(),
            });
        }
        Ok(message)
    }

    /// A message that is already gone is fine: the previous answer may have been lost.
    pub fn delete(&self, person: &Profile, group: &str, id: &str) -> Answer<()> {
        self.allow(&person.id, |_, _| true)?;
        let deleted = self.db.change(|db| {
            let Some((message, _)) = find(db, id)?.filter(|(_, place)| place == group) else {
                return Ok(false);
            };
            if message.author.id != person.id {
                return Err(ErrorCode::NotYours.into());
            }
            db.execute("DELETE FROM messages WHERE id = ?1", [id])?;
            Ok(true)
        })?;
        if deleted {
            self.announce(Event::Removed {
                group: group.to_owned(),
                id: id.to_owned(),
            });
        }
        Ok(())
    }

    /// Count one more request of a person. `more` checks what else this request needs.
    fn allow(&self, person: &str, more: impl FnOnce(&mut Sender, u64) -> bool) -> Answer<()> {
        let mut senders = self.senders.lock().unwrap_or_else(PoisonError::into_inner);
        let sender = senders.entry(person.to_owned()).or_default();
        let now = now_ms();
        match sender.pace.allow_message(now) && more(sender, now) {
            true => Ok(()),
            false => Err(ErrorCode::RateLimited),
        }
    }

    fn announce(&self, event: Event) {
        // It fails only when nobody listens.
        let _ = self.news.send(event);
    }
}

/// In bytes. The space of deleted messages is free again, although the file does not shrink.
fn used_space(db: &Connection) -> rusqlite::Result<u64> {
    let read = |name| db.pragma_query_value(None, name, |row| row.get::<_, u32>(0));
    let pages = read("page_count")? - read("freelist_count")?;
    Ok(u64::from(pages) * u64::from(read("page_size")?))
}

/// A message and the group it is in.
fn find(db: &Connection, id: &str) -> rusqlite::Result<Option<(ChatMessage, String)>> {
    let place = db
        .query_row("SELECT group_id FROM messages WHERE id = ?1", [id], |row| {
            row.get(0)
        })
        .optional()?;
    let Some(place) = place else {
        return Ok(None);
    };
    let query = format!("{COLUMNS} WHERE messages.id = ?1");
    Ok(Some((db.query_row(&query, [id], message)?, place)))
}

fn message(row: &Row) -> rusqlite::Result<ChatMessage> {
    Ok(ChatMessage {
        number: row.get(0)?,
        id: row.get(1)?,
        text: row.get(2)?,
        sent_at: row.get::<_, i64>(3)? as u64,
        author: Profile {
            id: row.get(4)?,
            name: row.get(5)?,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{accounts::Accounts, groups};
    use dadis_protocol::lobby::Group;

    fn setup() -> (Chat, Accounts, Profile) {
        let db = Database::in_memory();
        for id in ["games", "music"] {
            let group = Group {
                id: id.into(),
                name: id.into(),
            };
            groups::add(&db.lock(), &group).unwrap();
        }
        let accounts = Accounts::new(db.clone());
        let person = accounts.create("Вася").unwrap().profile;
        (Chat::new(db), accounts, person)
    }

    fn new(text: &str) -> NewMessage {
        NewMessage {
            id: Uuid::new_v4().to_string(),
            text: text.into(),
        }
    }

    #[test]
    fn pages_go_back_to_the_first_message() {
        let (chat, _, person) = setup();
        // Put the history straight into the database, because people may not write so fast.
        for index in 0..PAGE * 2 + 1 {
            chat.db
                .lock()
                .execute(
                    "INSERT INTO messages (id, group_id, author_id, text, sent_at)
                     VALUES (?1, 'games', ?2, ?1, 0)",
                    params![index.to_string(), person.id],
                )
                .unwrap();
        }
        chat.write(&person, "music", new("другая группа")).unwrap();
        let mut before = None;
        let mut texts = Vec::new();
        for (size, more) in [(PAGE, true), (PAGE, true), (1, false)] {
            let page = chat.read(&person, "games", before).unwrap();
            assert_eq!((page.messages.len(), page.more), (size, more));
            before = Some(page.messages[0].number);
            let page = page.messages.into_iter().map(|m| m.text);
            texts.splice(0..0, page);
        }
        let all: Vec<_> = (0..PAGE * 2 + 1).map(|index| index.to_string()).collect();
        assert_eq!(texts, all);
    }

    #[test]
    fn a_repeated_request_writes_and_announces_once() {
        let (chat, accounts, person) = setup();
        let mut news = chat.news();
        let id = Uuid::new_v4().to_string();
        let again = || NewMessage {
            id: id.clone(),
            text: " Привет ".into(),
        };
        let first = chat.write(&person, "games", again()).unwrap();
        assert_eq!(first.text, "Привет");
        assert_eq!(chat.write(&person, "games", again()), Ok(first.clone()));
        let page = chat.read(&person, "games", None).unwrap();
        assert_eq!(page.messages, vec![first]);
        assert!(news.try_recv().is_ok());
        assert!(news.try_recv().is_err());

        // Nobody can take over the ID of a message.
        let other = accounts.create("Петя").unwrap().profile;
        let refused = Err(ErrorCode::InvalidMessage);
        assert_eq!(chat.write(&other, "games", again()), refused);
        assert_eq!(chat.write(&person, "music", again()), refused);
    }

    #[test]
    fn only_the_author_deletes_a_message() {
        let (chat, accounts, person) = setup();
        let other = accounts.create("Петя").unwrap().profile;
        let id = chat.write(&person, "games", new("ой")).unwrap().id;
        let mut news = chat.news();
        assert_eq!(chat.delete(&other, "games", &id), Err(ErrorCode::NotYours));
        assert_eq!(chat.delete(&person, "music", &id), Ok(()));
        assert!(news.try_recv().is_err());
        assert_eq!(chat.delete(&person, "games", &id), Ok(()));
        assert_eq!(chat.delete(&person, "games", &id), Ok(()));
        let gone = Event::Removed {
            group: "games".into(),
            id,
        };
        assert_eq!(news.try_recv(), Ok(gone));
        assert!(news.try_recv().is_err());
        assert!(
            chat.read(&person, "games", None)
                .unwrap()
                .messages
                .is_empty()
        );
    }

    #[test]
    fn a_new_name_shows_on_old_messages_and_floods_are_stopped() {
        let (chat, accounts, _) = setup();
        let person = accounts.create("Петя").unwrap();
        chat.write(&person.profile, "games", new("раз")).unwrap();
        accounts.rename(&person.device, "Пётр").unwrap();
        let page = chat.read(&person.profile, "games", None).unwrap();
        assert_eq!(page.messages[0].author.name, "Пётр");
        let mut refused = 0;
        for _ in 0..60 {
            if chat.write(&person.profile, "games", new("два")) == Err(ErrorCode::RateLimited) {
                refused += 1;
            }
        }
        assert_eq!(refused, 1);
    }

    #[test]
    fn a_full_chat_can_still_be_read_and_cleaned() {
        let (mut chat, accounts, person) = setup();
        for _ in 0..20 {
            chat.write(&person, "games", new(&"я".repeat(2000)))
                .unwrap();
        }
        chat.storage_limit = used_space(&chat.db.lock()).unwrap();
        let refused = chat.write(&person, "games", new("два"));
        assert_eq!(refused, Err(ErrorCode::Server));
        assert!(accounts.create("Петя").is_ok());
        let page = chat.read(&person, "games", None).unwrap();
        assert_eq!(page.messages.len(), 20);
        for message in page.messages {
            assert_eq!(chat.delete(&person, "games", &message.id), Ok(()));
        }
        assert!(chat.write(&person, "games", new("два")).is_ok());
    }

    #[test]
    fn a_person_cannot_fill_the_disk_by_writing_slowly() {
        let (chat, _, person) = setup();
        let text = "я".repeat(2000);
        let mut written = 0;
        while chat.write(&person, "games", new(&text)).is_ok() {
            written += 1;
            // As if ten seconds had passed.
            chat.senders
                .lock()
                .unwrap()
                .get_mut(&person.id)
                .unwrap()
                .pace = Visitor::default();
        }
        assert_eq!(written, 975);
    }

    #[test]
    fn a_hidden_group_keeps_its_messages_until_it_is_forgotten() {
        let (chat, _, person) = setup();
        chat.write(&person, "games", new("память")).unwrap();
        let count = |db: &Connection| groups::hidden(db).unwrap().first().map(|g| g.messages);
        {
            let db = chat.db.lock();
            groups::hide(&db, "games").unwrap();
            groups::forget_old(&db).unwrap();
            assert_eq!(count(&db), Some(1));
            groups::show(&db, "games", "Игры").unwrap();
        }
        let page = chat.read(&person, "games", None).unwrap();
        assert_eq!(page.messages.len(), 1);
        let db = chat.db.lock();
        db.execute("UPDATE groups SET deleted_at = 0 WHERE id = 'games'", [])
            .unwrap();
        groups::forget_old(&db).unwrap();
        assert_eq!(count(&db), None);
        let left: u32 = db
            .query_row("SELECT count(*) FROM messages", [], |row| row.get(0))
            .unwrap();
        assert_eq!(left, 0);
    }
}
