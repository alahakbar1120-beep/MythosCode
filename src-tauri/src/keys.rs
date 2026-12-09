/* Gemini key storage.
   The Windows credential store is the first choice. Every write is read back,
   because a build without a store feature silently keeps keys in memory and
   loses them at exit. If the store is missing or refuses the key, Mythos keeps
   one local copy in the app data folder so the key still works. */
use crate::{err, Result};
use keyring::Entry;
use serde_json::{Map, Value};
use std::{fs, path::{Path, PathBuf}};
use tauri::{AppHandle, Manager};

const SERVICE: &str = "mythos-code-gemini";

fn entry(name: &str) -> Result<Entry> {
    Entry::new(SERVICE, name).map_err(err)
}

fn keyring_read(name: &str) -> Option<String> {
    entry(name).ok()?.get_password().ok().filter(|key| !key.trim().is_empty())
}

fn keyring_write(name: &str, key: &str) -> bool {
    let Ok(entry) = entry(name) else { return false };
    if entry.set_password(key).is_err() { return false }
    matches!(entry.get_password(), Ok(read) if read == key)
}

fn keyring_delete(name: &str) {
    if let Ok(entry) = entry(name) { let _ = entry.delete_credential(); }
}

fn file_path(app: &AppHandle) -> Result<PathBuf> {
    let dir = app.path().app_data_dir().map_err(err)?;
    fs::create_dir_all(&dir).map_err(err)?;
    Ok(dir.join("gemini-keys.json"))
}

fn read_file(path: &Path) -> Map<String, Value> {
    fs::read_to_string(path).ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|value| value.as_object().cloned())
        .unwrap_or_default()
}

fn write_file(path: &Path, data: &Map<String, Value>) -> Result<()> {
    let temp = path.with_extension("json.tmp");
    fs::write(&temp, serde_json::to_vec_pretty(&Value::Object(data.clone())).map_err(err)?).map_err(err)?;
    if path.exists() { let _ = fs::remove_file(path); }
    fs::rename(temp, path).map_err(err)
}

fn local_remove(app: &AppHandle, name: &str) -> Result<()> {
    let path = file_path(app)?;
    let mut data = read_file(&path);
    if data.remove(name).is_some() { write_file(&path, &data)?; }
    Ok(())
}

/* Save a key and say where it lives: "keyring" or "local". */
pub fn put(app: &AppHandle, name: &str, key: &str) -> Result<String> {
    if keyring_write(name, key) {
        local_remove(app, name)?;
        return Ok("keyring".into());
    }
    let path = file_path(app)?;
    let mut data = read_file(&path);
    data.insert(name.to_owned(), Value::String(key.to_owned()));
    write_file(&path, &data)?;
    Ok("local".into())
}

/* Read a key from the credential store, then from the local copy. A key found
   only in the local copy moves back to the store when the store works again. */
pub fn api_key(app: &AppHandle, account: &str) -> Result<String> {
    if let Some(key) = keyring_read(account) { return Ok(key) }
    let path = file_path(app)?;
    let data = read_file(&path);
    if let Some(key) = data.get(account).and_then(Value::as_str).map(str::to_owned) {
        if keyring_write(account, &key) {
            let mut next = data;
            next.remove(account);
            let _ = write_file(&path, &next);
        }
        return Ok(key);
    }
    Err(format!("No API key is saved for \"{account}\". Open Settings → Account, add the key again and test it."))
}

pub fn delete(app: &AppHandle, name: &str) {
    keyring_delete(name);
    let _ = local_remove(app, name);
}

#[cfg(test)]
mod tests {
    use super::*;

    /* The real Windows store. Ignored by default because it writes to the
       user credential manager for a moment; run it with
       `cargo test --lib -- --ignored` to prove the store feature is built. */
    #[test]
    #[ignore]
    fn credential_store_round_trip() {
        let entry = Entry::new("mythos-code-gemini-selftest", "round-trip").unwrap();
        let key = "selftest-key-1234567890";
        entry.set_password(key).unwrap();
        assert_eq!(entry.get_password().unwrap(), key);
        entry.delete_credential().unwrap();
    }

    #[test]
    fn local_copy_round_trip() {
        let dir = std::env::temp_dir().join(format!("mythos-keys-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("keys.json");
        assert!(read_file(&path).is_empty());

        let mut data = read_file(&path);
        data.insert("work".into(), Value::String("test-key".into()));
        write_file(&path, &data).unwrap();
        assert_eq!(read_file(&path).get("work").and_then(Value::as_str), Some("test-key"));

        let mut data = read_file(&path);
        data.remove("work");
        write_file(&path, &data).unwrap();
        assert!(read_file(&path).is_empty());
        fs::remove_dir_all(&dir).ok();
    }
}
