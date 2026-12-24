//! Accounts of people, over HTTP. Only the own server has them, see docs/vps.md.
use serde::{Deserialize, Serialize};

/// The public part of an account. The ID never changes, unlike the name.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Profile {
    pub id: String,
    pub name: String,
}

/// The answer to a new account or to a sign-in on another computer.
#[derive(Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SignedIn {
    pub profile: Profile,
    /// Opens the account on another computer. People can see and copy it.
    pub key: String,
    /// Signs this computer in from now on. People never see it.
    pub device: String,
}

#[derive(Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct AccountName {
    pub name: String,
}

#[derive(Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct AccountKey {
    pub key: String,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AccountFailure {
    pub code: ErrorCode,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "AccountErrorCode"))]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    InvalidName,
    NameTaken,
    /// The server has no room for more accounts.
    Limit,
    /// The key of an account is wrong or was replaced.
    InvalidKey,
    /// The shared lobby code is wrong.
    InvalidCode,
    /// This computer is not signed in, or not any more.
    SignedOut,
    RateLimited,
    Server,
}
