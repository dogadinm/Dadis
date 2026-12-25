//! Keeps the TypeScript client in step with the Rust message types.
use ts_rs::{Config, TS};

use crate::{account, chat, lobby};

const FILE: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../client/src/shared/protocol.generated.ts"
);

fn generate() -> String {
    let config = Config::new();
    let mut out = format!(
        "// Generated from shared/protocol. Do not edit.\n\
         // Run npm --prefix client run protocol after changing the Rust types.\n\n\
         export const LOBBY_PROTOCOL = \"{}\";\n",
        lobby::PROTOCOL
    );
    for declaration in [
        lobby::Group::decl(&config),
        lobby::Call::decl(&config),
        lobby::Command::decl(&config),
        lobby::Event::decl(&config),
        lobby::ErrorCode::decl(&config),
        account::Profile::decl(&config),
        account::SignedIn::decl(&config),
        account::AccountName::decl(&config),
        account::AccountKey::decl(&config),
        account::AccountFailure::decl(&config),
        account::ErrorCode::decl(&config),
        chat::ChatMessage::decl(&config),
        chat::NewMessage::decl(&config),
        chat::MessagePage::decl(&config),
        chat::ChatFailure::decl(&config),
        chat::ErrorCode::decl(&config),
    ] {
        out += &format!("\nexport {declaration}\n");
    }
    out
}

#[test]
fn typescript_types_are_up_to_date() {
    let expected = generate();
    if std::env::var_os("DADIS_WRITE_PROTOCOL").is_some() {
        std::fs::write(FILE, expected).unwrap();
        return;
    }
    // Git may check the file out with Windows line endings.
    let current = std::fs::read_to_string(FILE)
        .unwrap_or_default()
        .replace("\r\n", "\n");
    assert!(
        current == expected,
        "protocol.generated.ts is outdated. Run npm --prefix client run protocol"
    );
}
