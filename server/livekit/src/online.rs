//! Who has Dadis open. The open connections to the lobby are the only source, so nothing is stored
//! and a restart of the server cannot leave a wrong answer behind.
use std::collections::HashMap;

use dadis_protocol::account::Profile;
use tokio::sync::watch;

#[derive(Default)]
pub struct Online {
    people: watch::Sender<HashMap<String, Present>>,
}

struct Present {
    name: String,
    /// A person may use two computers, and a new connection can come before the old one is closed.
    connections: usize,
}

/// One open connection. The person leaves with the last of them.
pub struct Presence<'a> {
    online: &'a Online,
    id: String,
}

impl Online {
    #[must_use = "the person leaves when this is dropped"]
    pub fn enter(&self, Profile { id, name }: Profile) -> Presence<'_> {
        self.people.send_if_modified(|people| {
            let known = people.contains_key(&id);
            let person = people.entry(id.clone()).or_insert(Present {
                name,
                connections: 0,
            });
            person.connections += 1;
            !known
        });
        Presence { online: self, id }
    }

    pub fn rename(&self, Profile { id, name }: &Profile) {
        self.people
            .send_if_modified(|people| match people.get_mut(id) {
                Some(person) if person.name != *name => {
                    person.name.clone_from(name);
                    true
                }
                _ => false,
            });
    }

    /// The people of this moment and then every change.
    pub fn watch(&self) -> News {
        let mut people = self.people.subscribe();
        people.mark_changed();
        News(people)
    }
}

impl Drop for Presence<'_> {
    fn drop(&mut self) {
        self.online.people.send_if_modified(|people| {
            let Some(person) = people.get_mut(&self.id) else {
                return false;
            };
            person.connections -= 1;
            let left = person.connections == 0;
            if left {
                people.remove(&self.id);
            }
            left
        });
    }
}

pub struct News(watch::Receiver<HashMap<String, Present>>);

impl News {
    /// Sorted by name: a person whose connection was lost for a moment returns to the same place.
    pub async fn next(&mut self) -> Option<Vec<Profile>> {
        self.0.changed().await.ok()?;
        let mut people: Vec<_> = self
            .0
            .borrow_and_update()
            .iter()
            .map(|(id, person)| Profile {
                id: id.clone(),
                name: person.name.clone(),
            })
            .collect();
        people.sort_by_cached_key(|person| person.name.to_lowercase());
        Some(people)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn person(id: &str, name: &str) -> Profile {
        Profile {
            id: id.into(),
            name: name.into(),
        }
    }

    #[tokio::test]
    async fn a_person_leaves_with_the_last_connection() {
        let online = Online::default();
        let mut news = online.watch();
        assert_eq!(news.next().await.unwrap(), []);

        let (vasya, alex) = (person("1", "вася"), person("2", "Alex"));
        let first = online.enter(vasya.clone());
        let _alex = online.enter(alex.clone());
        assert_eq!(news.next().await.unwrap(), [alex.clone(), vasya.clone()]);

        let second = online.enter(vasya);
        drop(first);
        assert!(!news.0.has_changed().unwrap());
        drop(second);
        assert_eq!(news.next().await.unwrap(), [alex]);
    }

    #[tokio::test]
    async fn a_new_name_is_shown_at_once() {
        let online = Online::default();
        let _here = online.enter(person("1", "Вася"));
        let mut news = online.watch();
        news.next().await;
        // Someone who is not here does not appear, and the same name is no news.
        online.rename(&person("2", "Alex"));
        online.rename(&person("1", "Вася"));
        assert!(!news.0.has_changed().unwrap());
        online.rename(&person("1", "Василий"));
        assert_eq!(news.next().await.unwrap(), [person("1", "Василий")]);
    }
}
