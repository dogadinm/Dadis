//! Commands for the owner of the server. Whoever can start this program there may use them,
//! so the application itself needs no special rights. server/vps/users.mjs calls them over SSH.
use std::{io, path::Path, sync::Arc};

use anyhow::{Context, bail};
use dadis_core::lobby::{GROUP_LIMIT, HIDDEN_DAYS};
use dadis_protocol::lobby::ErrorCode;

use crate::{accounts::Accounts, database::Database, groups};

const COMMANDS: [&str; 4] = ["users", "new-key", "deleted-groups", "restore-group"];

pub fn run(command: &str, data_dir: &Path) -> anyhow::Result<()> {
    if !COMMANDS.contains(&command) {
        bail!("Неизвестная команда. Доступны: {}.", COMMANDS.join(", "));
    }
    let db = Arc::new(Database::open_existing(data_dir)?);
    match command {
        "users" => show(&Accounts::new(db)),
        "new-key" => {
            let key = Accounts::new(db)
                .restore(&line()?)?
                .context("Пользователя с таким именем нет. Список покажет команда users.")?;
            println!("{key}");
            Ok(())
        }
        "deleted-groups" => show_deleted(&db),
        _ => {
            let name = restore_group(&db, &line()?, &line()?)?;
            println!("{name}");
            Ok(())
        }
    }
}

/// Names come from the standard input, so no shell on the way can change them.
fn line() -> io::Result<String> {
    let mut line = String::new();
    io::stdin().read_line(&mut line)?;
    Ok(line.trim().to_owned())
}

fn show_deleted(db: &Database) -> anyhow::Result<()> {
    let hidden = groups::hidden(&db.lock())?;
    if hidden.is_empty() {
        println!("За последние {HIDDEN_DAYS} дней группы не удаляли.");
    }
    for group in hidden {
        println!(
            "{}  |  удалена {}  |  сообщений: {}",
            group.name, group.deleted, group.messages
        );
    }
    Ok(())
}

/// Bring back the last deleted group with this name, if needed under another one.
/// The running server notices it within a minute.
fn restore_group(db: &Database, name: &str, new_name: &str) -> anyhow::Result<String> {
    let mut db = db.lock();
    let step = db.transaction()?;
    let folded = name.to_lowercase();
    let group = groups::hidden(&step)?
        .into_iter()
        .find(|group| group.name.to_lowercase() == folded)
        .context("Такой удалённой группы нет. Список покажет команда deleted-groups.")?;
    let wanted = if new_name.is_empty() {
        &group.name
    } else {
        new_name
    };
    let free = match groups::load(&step)?.free_name(wanted) {
        Ok(free) => free,
        Err(ErrorCode::Duplicate) => {
            bail!("Группа «{wanted}» уже есть. Укажите вторым другое название.")
        }
        Err(ErrorCode::Limit) => bail!("В лобби уже {GROUP_LIMIT} группы. Сначала удалите лишнюю."),
        Err(_) => bail!("Такое название не подходит."),
    };
    groups::show(&step, &group.id, &free)?;
    step.commit()?;
    Ok(free)
}

fn show(accounts: &Accounts) -> anyhow::Result<()> {
    let people = accounts.list()?;
    if people.is_empty() {
        println!("Пользователей пока нет.");
    }
    for person in people {
        println!(
            "{}  |  создан {}  |  заходил {}  |  компьютеров: {}",
            person.name, person.created, person.seen, person.devices
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use dadis_protocol::lobby::Group;

    #[test]
    fn a_deleted_group_comes_back_under_a_free_name() {
        let db = Database::in_memory();
        let add = |id: &str| {
            let (id, name) = (id.to_owned(), "Друзья".to_owned());
            groups::add(&db.lock(), &Group { id, name }).unwrap();
        };
        add("old");
        assert!(restore_group(&db, "Друзья", "").is_err());
        groups::hide(&db.lock(), "old").unwrap();
        add("new");
        assert!(restore_group(&db, "Друзья", "").is_err());
        assert_eq!(restore_group(&db, "друзья", "Старые").unwrap(), "Старые");
        let list = groups::load(&db.lock()).unwrap();
        let names: Vec<_> = list.list().iter().map(|group| &group.name).collect();
        assert_eq!(names, ["Старые", "Друзья"]);
    }
}
