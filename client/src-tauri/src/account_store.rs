//! Keeps the user signed in: one entry per server in the Credential Manager of Windows.
//! Windows encrypts it for the current user. It is not a part of Dadis.exe or its settings.
use std::{io, ptr::null_mut, slice};

use windows_sys::Win32::{
    Foundation::ERROR_NOT_FOUND,
    Security::Credentials::{
        CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW, CredDeleteW, CredFree,
        CredReadW, CredWriteW,
    },
};

/// The name of the entry, which the user can find in the Credential Manager.
fn target(server: &str) -> Vec<u16> {
    wide(&format!("Dadis:{server}"))
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

/// A missing entry is a normal answer, any other failure is an error.
fn check(succeeded: i32) -> Result<bool, String> {
    if succeeded != 0 {
        return Ok(true);
    }
    let error = io::Error::last_os_error();
    if error.raw_os_error() == Some(ERROR_NOT_FOUND as i32) {
        return Ok(false);
    }
    Err(error.to_string())
}

#[tauri::command]
pub(crate) fn load_account(server: String) -> Result<Option<String>, String> {
    let target = target(&server);
    let mut entry: *mut CREDENTIALW = null_mut();
    // SAFETY: the name ends with zero, and `entry` receives a pointer that is freed below.
    if !check(unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut entry) })? {
        return Ok(None);
    }
    // SAFETY: after a success Windows guarantees a valid entry until CredFree.
    let account = unsafe {
        let CREDENTIALW {
            CredentialBlob: start,
            CredentialBlobSize: size,
            ..
        } = *entry;
        let account = if start.is_null() {
            Vec::new()
        } else {
            slice::from_raw_parts(start, size as usize).to_vec()
        };
        CredFree(entry.cast());
        account
    };
    // An entry changed by hand is the same as no entry.
    Ok(String::from_utf8(account).ok())
}

#[tauri::command]
pub(crate) fn save_account(server: String, account: String) -> Result<(), String> {
    let mut target = target(&server);
    let mut user = wide("Dadis");
    let mut account = account.into_bytes();
    let entry = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: target.as_mut_ptr(),
        UserName: user.as_mut_ptr(),
        CredentialBlob: account.as_mut_ptr(),
        CredentialBlobSize: account.len() as u32,
        // Stay after a restart, but do not follow the user to other computers of a company.
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        ..Default::default()
    };
    // SAFETY: every pointer in `entry` refers to a buffer that lives until the end of the call.
    check(unsafe { CredWriteW(&entry, 0) }).map(|_| ())
}

#[tauri::command]
pub(crate) fn remove_account(server: String) -> Result<(), String> {
    let target = target(&server);
    // SAFETY: the name ends with zero.
    check(unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) }).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_account_is_saved_replaced_and_removed() {
        let server = || format!("https://test-{}.invalid", std::process::id());
        assert_eq!(load_account(server()), Ok(None));
        for account in [r#"{"name":"Вася"}"#, r#"{"name":"Петя"}"#] {
            save_account(server(), account.into()).unwrap();
            assert_eq!(load_account(server()), Ok(Some(account.into())));
        }
        remove_account(server()).unwrap();
        remove_account(server()).unwrap();
        assert_eq!(load_account(server()), Ok(None));
    }
}
