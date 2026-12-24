//! Groups in the database. A deleted group is hidden with its messages, so the owner of the server
//! can bring it back for some time.
use dadis_core::lobby::{Groups, HIDDEN_DAYS};
use dadis_protocol::lobby::Group;
use rusqlite::{Connection, Result, params};

use crate::now;

const DAY: i64 = 24 * 60 * 60;

/// One line of the list for the owner of the server.
pub struct Hidden {
    pub id: String,
    pub name: String,
    pub deleted: String,
    pub messages: u32,
}

pub fn load(db: &Connection) -> Result<Groups> {
    let mut query =
        db.prepare("SELECT id, name FROM groups WHERE deleted_at IS NULL ORDER BY position")?;
    let groups = query.query_map([], |row| {
        Ok(Group {
            id: row.get(0)?,
            name: row.get(1)?,
        })
    })?;
    Ok(groups.collect::<Result<Vec<_>>>()?.into())
}

pub fn add(db: &Connection, group: &Group) -> Result<()> {
    db.execute(
        "INSERT INTO groups (id, name) VALUES (?1, ?2)",
        params![group.id, group.name],
    )?;
    Ok(())
}

pub fn hide(db: &Connection, id: &str) -> Result<()> {
    db.execute(
        "UPDATE groups SET deleted_at = ?1 WHERE id = ?2",
        params![now(), id],
    )?;
    Ok(())
}

pub fn show(db: &Connection, id: &str, name: &str) -> Result<()> {
    db.execute(
        "UPDATE groups SET deleted_at = NULL, name = ?1 WHERE id = ?2",
        params![name, id],
    )?;
    Ok(())
}

/// The last deleted first.
pub fn hidden(db: &Connection) -> Result<Vec<Hidden>> {
    let mut query = db.prepare(
        "SELECT id, name, strftime('%d.%m.%Y', deleted_at, 'unixepoch'),
                (SELECT count(*) FROM messages WHERE group_id = groups.id)
         FROM groups WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, position DESC",
    )?;
    let groups = query.query_map([], |row| {
        Ok(Hidden {
            id: row.get(0)?,
            name: row.get(1)?,
            deleted: row.get(2)?,
            messages: row.get(3)?,
        })
    })?;
    groups.collect()
}

/// Delete for good what nobody has brought back in time. The messages go with their group.
pub fn forget_old(db: &Connection) -> Result<()> {
    db.execute(
        "DELETE FROM groups WHERE deleted_at < ?1",
        [now() - i64::from(HIDDEN_DAYS) * DAY],
    )?;
    Ok(())
}
