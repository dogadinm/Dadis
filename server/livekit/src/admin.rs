//! Commands for the owner of the server. Whoever can start this program there may use them,
//! so the application itself needs no special rights. server/vps/users.mjs calls them over SSH.
use std::{io, path::Path};

use anyhow::{Context, bail};

use crate::accounts::Accounts;

pub fn run(command: &str, data_dir: &Path) -> anyhow::Result<()> {
    if !matches!(command, "users" | "new-key") {
        bail!("Неизвестная команда. Доступны users и new-key.");
    }
    let accounts = Accounts::open_existing(data_dir)?;
    if command == "users" {
        return show(&accounts);
    }
    // The name comes from the standard input, so no shell on the way can change it.
    let mut name = String::new();
    io::stdin().read_line(&mut name)?;
    let key = accounts
        .restore(&name)?
        .context("Пользователя с таким именем нет. Список покажет команда users.")?;
    println!("{key}");
    Ok(())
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
