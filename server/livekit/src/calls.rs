//! Who is in which call. Only LiveKit knows it, so the server asks it every second. Nothing is
//! kept between the questions, so a restart of either program cannot leave a wrong answer behind.
//!
//! LiveKit does not know about accounts and groups. So the server also removes everyone who may no
//! longer be there. Dadis.exe leaves such a call by itself, a changed client would stay.
use std::{sync::Arc, time::Duration};

use anyhow::ensure;
use axum::{
    body::{Body, to_bytes},
    http::{Request, header},
};
use dadis_protocol::{account::Profile, lobby::Call};
use hyper_util::{
    client::legacy::{Client, connect::HttpConnector},
    rt::TokioExecutor,
};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};
use tokio::sync::watch;

use crate::{accounts::Accounts, config::Config, lobby::Lobby, token};

const TIMEOUT: Duration = Duration::from_secs(5);
const ANSWER_LIMIT: usize = 1024 * 1024;
/// LiveKit refuses the tokens that were signed before the given second. Some seconds more include
/// a token from this very moment.
const REVOKE_AHEAD: i64 = 5;

pub struct Calls {
    config: Arc<Config>,
    livekit: Client<HttpConnector, Body>,
    list: watch::Sender<Vec<Call>>,
}

#[derive(Deserialize)]
struct Rooms {
    rooms: Vec<Room>,
}

#[derive(Deserialize)]
struct Room {
    name: String,
}

#[derive(Deserialize)]
struct Participants {
    participants: Vec<Participant>,
}

#[derive(Deserialize)]
struct Participant {
    identity: String,
    name: String,
    /// Milliseconds since 1970. LiveKit writes large numbers as text.
    joined_at_ms: String,
}

impl Calls {
    pub fn new(config: Arc<Config>) -> Self {
        Self {
            config,
            livekit: Client::builder(TokioExecutor::new()).build_http(),
            list: watch::Sender::default(),
        }
    }

    /// The current calls and then every change.
    pub fn watch(&self) -> watch::Receiver<Vec<Call>> {
        let mut list = self.list.subscribe();
        list.mark_changed();
        list
    }

    /// Ask LiveKit again. Without an answer nobody is shown: a wrong list is worse than none.
    pub async fn refresh(&self, lobby: &Lobby, accounts: &Accounts) -> anyhow::Result<()> {
        let calls = match tokio::time::timeout(TIMEOUT, self.load(lobby, accounts)).await {
            Ok(calls) => calls,
            Err(timeout) => Err(timeout.into()),
        };
        let (calls, result) = match calls {
            Ok(calls) => (calls, Ok(())),
            Err(error) => (Vec::new(), Err(error)),
        };
        self.list.send_if_modified(|list| {
            let changed = *list != calls;
            *list = calls;
            changed
        });
        result
    }

    async fn load(&self, lobby: &Lobby, accounts: &Accounts) -> anyhow::Result<Vec<Call>> {
        let Rooms { mut rooms } = self.ask("ListRooms", "", json!({})).await?;
        // LiveKit has no fixed order, and a new order is not a change.
        rooms.sort_by(|a, b| a.name.cmp(&b.name));
        let mut calls = Vec::new();
        for Room { name: group } in rooms {
            let request = json!({"room": group});
            let answer: Participants = self.ask("ListParticipants", &group, request).await?;
            // Checked after the answer, so a group or a computer that is only a moment old counts.
            let open = lobby.contains(&group).await;
            let (friends, guests): (Vec<_>, Vec<_>) = answer
                .participants
                .into_iter()
                .partition(|participant| open && may_stay(accounts, &participant.identity));
            for Participant { identity, .. } in guests {
                self.remove(&group, &identity).await;
            }
            let people = people(friends);
            // A room stays for a while after the last person has left.
            if !people.is_empty() {
                calls.push(Call { group, people });
            }
        }
        Ok(calls)
    }

    /// Without `revoke_token_ts` a changed client would come back at once with its old token.
    /// Nobody needs this identity again: a new sign-in has another key and a new group another ID.
    /// A failure does not hide the others: the next question comes in a second.
    async fn remove(&self, group: &str, identity: &str) {
        let request = json!({
            "room": group,
            "identity": identity,
            "revoke_token_ts": crate::now() + REVOKE_AHEAD,
        });
        match self.ask::<Value>("RemoveParticipant", group, request).await {
            Ok(_) => tracing::info!("участник без доступа удалён из звонка"),
            Err(error) => tracing::warn!("не удалось удалить участника из звонка: {error:#}"),
        }
    }

    async fn ask<T: DeserializeOwned>(
        &self,
        method: &str,
        room: &str,
        body: Value,
    ) -> anyhow::Result<T> {
        let token = token::create_admin_token(&self.config, room)?;
        let address = &self.config.livekit_api;
        let request = Request::post(format!("{address}/twirp/livekit.RoomService/{method}"))
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))?;
        let answer = self.livekit.request(request).await?;
        ensure!(answer.status().is_success(), "{}", answer.status());
        let body = to_bytes(Body::new(answer.into_body()), ANSWER_LIMIT).await?;
        Ok(serde_json::from_slice(&body)?)
    }
}

/// A failure of the database is not a reason to throw everyone out.
fn may_stay(accounts: &Accounts, identity: &str) -> bool {
    let (person, computer) = token::person_and_computer(identity);
    accounts.is_signed_in(person, computer) != Ok(false)
}

/// Those who came first are first. A person with two computers in a call is still one person.
fn people(mut participants: Vec<Participant>) -> Vec<Profile> {
    participants.sort_by_cached_key(|participant| {
        let joined: u64 = participant.joined_at_ms.parse().unwrap_or_default();
        (joined, participant.identity.clone())
    });
    let mut people: Vec<Profile> = Vec::new();
    for Participant { identity, name, .. } in participants {
        let (id, _) = token::person_and_computer(&identity);
        if people.iter().all(|person| person.id != id) {
            let id = id.to_owned();
            people.push(Profile { id, name });
        }
    }
    people
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::Database;

    #[test]
    fn a_broken_database_throws_nobody_out() {
        let db = Database::in_memory();
        let accounts = Accounts::new(db.clone());
        assert!(!may_stay(&accounts, "a#111111111111"));
        db.lock().execute("DROP TABLE devices", []).unwrap();
        assert!(may_stay(&accounts, "a#111111111111"));
    }

    #[test]
    fn people_are_listed_once_in_the_order_they_came() {
        let participant = |identity: &str, joined_at_ms: &str| Participant {
            identity: identity.into(),
            name: identity.to_uppercase(),
            joined_at_ms: joined_at_ms.into(),
        };
        let people = people(vec![
            participant("a#222222", "1000"),
            participant("b#333333", "999"),
            participant("a#111111", "998"),
        ]);
        let ids: Vec<_> = people.iter().map(|person| person.id.as_str()).collect();
        assert_eq!(ids, ["a", "b"]);
        assert_eq!(people[1].name, "B#333333");
    }
}
