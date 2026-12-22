//! How Durable Objects are named and what they are asked to do.
//! These internal requests are never reachable from outside the Worker.
use worker::{Env, Method, Request, Response, Result, Stub, Url};

/// Where an admitted participant is sent.
pub enum Destination<'a> {
    Lobby,
    /// The voice room of a lobby group.
    Group(&'a str),
    /// A room opened by a signed invitation, without the lobby.
    Direct(&'a str),
}

/// Hand the WebSocket of an admitted participant over to its Durable Object.
pub async fn connect(
    env: &Env,
    destination: Destination<'_>,
    name: &str,
    protocol: &str,
) -> Result<Response> {
    let mut url = Url::parse("https://room.internal/")?;
    let stub = match destination {
        Destination::Lobby => lobby(env)?,
        Destination::Group(id) => {
            url.query_pairs_mut().append_pair("group", id);
            group_room(env, id)?
        }
        Destination::Direct(room) => room_named(env, &format!("direct:{room}"))?,
    };
    url.query_pairs_mut().append_pair("name", name);
    let mut request = Request::new(url.as_str(), Method::Get)?;
    let headers = request.headers_mut()?;
    headers.set("Upgrade", "websocket")?;
    headers.set("Sec-WebSocket-Protocol", protocol)?;
    stub.fetch_with_request(request).await
}

/// Ask the lobby whether a group has not been deleted yet.
pub async fn group_exists(env: &Env, id: &str) -> Result<bool> {
    let response = lobby(env)?
        .fetch_with_str(&format!("https://lobby.internal/groups/{id}"))
        .await?;
    Ok(response.status_code() == 204)
}

/// End the call in the voice room of a deleted group.
pub async fn close_group(env: &Env, id: &str) -> Result<()> {
    let request = Request::new("https://room.internal/", Method::Delete)?;
    let response = group_room(env, id)?.fetch_with_request(request).await?;
    if response.status_code() != 204 {
        return Err("Group shutdown failed".into());
    }
    Ok(())
}

fn lobby(env: &Env) -> Result<Stub> {
    env.durable_object("LOBBY")?.get_by_name("friends")
}

fn group_room(env: &Env, id: &str) -> Result<Stub> {
    room_named(env, &format!("group:{id}"))
}

fn room_named(env: &Env, name: &str) -> Result<Stub> {
    env.durable_object("ROOMS")?.get_by_name(name)
}
