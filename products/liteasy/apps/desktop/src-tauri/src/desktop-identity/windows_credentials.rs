use std::io;
use std::ptr::{null, null_mut};
use windows_sys::Win32::Foundation::LocalFree;
use windows_sys::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
};
use winreg::enums::{HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE, REG_BINARY};
use winreg::{RegKey, RegValue};

const VALUE_NAME: &str = "RefreshCredentialV1";
const READ_FAILED: &str = "oauth_secure_storage_read_failed";
const WRITE_FAILED: &str = "oauth_secure_storage_write_failed";
const DELETE_FAILED: &str = "oauth_secure_storage_delete_failed";
const INVALID: &str = "oauth_secure_storage_invalid";

pub(super) const STORE: CredentialStore<'static> = CredentialStore {
    path: r"Software\Liteasy\DesktopIdentity",
};

pub(super) struct CredentialStore<'a> {
    path: &'a str,
}

impl CredentialStore<'_> {
    pub(super) fn load(
        &self,
        load_legacy: impl FnOnce() -> Result<String, String>,
    ) -> Result<String, String> {
        let user = RegKey::predef(HKEY_CURRENT_USER);
        let value = user
            .open_subkey_with_flags(self.path, KEY_QUERY_VALUE)
            .and_then(|key| key.get_raw_value(VALUE_NAME));
        let value = match value {
            Ok(value) => value,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return load_legacy(),
            Err(_) => return Err(READ_FAILED.into()),
        };
        if value.vtype != REG_BINARY {
            return Err(INVALID.into());
        }
        let cleartext = transform(&value.bytes, false).ok_or(READ_FAILED)?;
        String::from_utf8(cleartext).map_err(|_| INVALID.into())
    }

    pub(super) fn save(
        &self,
        serialized: &str,
        clear_legacy: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        let bytes = transform(serialized.as_bytes(), true).ok_or(WRITE_FAILED)?;
        let user = RegKey::predef(HKEY_CURRENT_USER);
        let (key, _) = user
            .create_subkey_with_flags(self.path, KEY_SET_VALUE)
            .map_err(|_| WRITE_FAILED)?;
        key.set_raw_value(
            VALUE_NAME,
            &RegValue {
                bytes,
                vtype: REG_BINARY,
            },
        )
        .map_err(|_| WRITE_FAILED)?;
        let _ = clear_legacy();
        Ok(())
    }

    pub(super) fn clear(
        &self,
        clear_legacy: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        clear_legacy()?;
        let user = RegKey::predef(HKEY_CURRENT_USER);
        match user
            .open_subkey_with_flags(self.path, KEY_SET_VALUE)
            .and_then(|key| key.delete_value(VALUE_NAME))
        {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err(DELETE_FAILED.into()),
        }
    }
}

fn transform(bytes: &[u8], protect: bool) -> Option<Vec<u8>> {
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len().try_into().ok()?,
        pbData: bytes.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    unsafe {
        let ok = if protect {
            CryptProtectData(
                &input,
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 || output.pbData.is_null() {
            return None;
        }
        let result = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData.cast());
        Some(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn migrates_rotates_and_clears_large_windows_credentials() {
        let path = format!(
            r"Software\LiteasyDesktopIdentityTest-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let store = CredentialStore { path: &path };
        let legacy = RefCell::new(Some("legacy-credential".to_string()));
        let load_legacy = || {
            legacy
                .borrow()
                .clone()
                .ok_or_else(|| "oauth_session_not_found".into())
        };
        let clear_legacy = || {
            legacy.borrow_mut().take();
            Ok(())
        };
        assert_eq!(store.load(load_legacy).unwrap(), "legacy-credential");

        let credential = format!(
            r#"{{"name":"测试","refreshToken":"{}"}}"#,
            "a".repeat(8 * 1024)
        );
        store.save(&credential, clear_legacy).unwrap();
        assert!(legacy.borrow().is_none());
        let user = RegKey::predef(HKEY_CURRENT_USER);
        let key = user.open_subkey(&path).unwrap();
        let protected = key.get_raw_value(VALUE_NAME).unwrap();
        assert_eq!(protected.vtype, REG_BINARY);
        assert!(!protected
            .bytes
            .windows(64)
            .any(|window| window == [b'a'; 64]));
        assert_eq!(store.load(load_legacy).unwrap(), credential);

        let rotated = credential.replace('a', "b");
        store.save(&rotated, clear_legacy).unwrap();
        assert_eq!(store.load(load_legacy).unwrap(), rotated);
        store.clear(clear_legacy).unwrap();
        store.clear(clear_legacy).unwrap();
        assert_eq!(
            store.load(load_legacy).unwrap_err(),
            "oauth_session_not_found"
        );
        drop(key);
        user.delete_subkey(&path).unwrap();
    }
}
