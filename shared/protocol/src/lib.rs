//! Public messages shared by the server and, through generated types, the TypeScript client.
pub mod account;
pub mod chat;
pub mod lobby;

#[cfg(test)]
mod typescript;
