use crate::model::Store;
use crate::Result;
use aes_gcm::aead::{Aead, OsRng, rand_core::RngCore};
use aes_gcm::{Aes256Gcm, KeyInit, Nonce};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

const KEYRING_SERVICE: &str = "mythos.account.pool";
const KEYRING_USER: &str = "vault-key-v1";
const VAULT_FILE: &str = "vault.bin";
const VAULT_BACKUP: &str = "vault.bak";
const DEV_KEY_FILE: &str = "vault-dev.key";

#[derive(Serialize, Deserialize)]
struct Envelope {
    version: u32,
    nonce: String,
    data: String,
}

pub struct Vault {
    pub dir: PathBuf,
    key: [u8; 32],
}

impl Vault {
    pub fn open(dir: &Path) -> Result<Self> {
        fs::create_dir_all(dir).map_err(|e| format!("Не удалось создать папку данных: {e}"))?;
        let key = load_key(dir)?;
        Ok(Self { dir: dir.to_path_buf(), key })
    }

    fn path(&self, name: &str) -> PathBuf {
        self.dir.join(name)
    }

    pub fn load(&self) -> Result<Store> {
        let primary = self.path(VAULT_FILE);
        if !primary.exists() {
            return Ok(Store { version: 1, ..Store::default() });
        }
        match self.read_file(&primary) {
            Ok(store) => Ok(store),
            Err(first) => {
                let backup = self.path(VAULT_BACKUP);
                if backup.exists() {
                    if let Ok(store) = self.read_file(&backup) {
                        return Ok(store);
                    }
                }
                Err(first)
            }
        }
    }

    fn read_file(&self, path: &Path) -> Result<Store> {
        let raw = fs::read_to_string(path).map_err(|e| format!("Не удалось прочитать хранилище: {e}"))?;
        let env: Envelope = serde_json::from_str(&raw).map_err(|_| "Файл хранилища повреждён.".to_string())?;
        let nonce_bytes = B64.decode(env.nonce).map_err(|_| "Файл хранилища повреждён.".to_string())?;
        if nonce_bytes.len() != 12 {
            return Err("Файл хранилища повреждён.".into());
        }
        let cipher = B64.decode(env.data).map_err(|_| "Файл хранилища повреждён.".to_string())?;
        let plain = decrypt(&self.key, &nonce_bytes, &cipher).map_err(|_| {
            "Не удалось расшифровать локальное хранилище. Ключ Windows или файл данных изменён. Данные не удалены.".to_string()
        })?;
        let mut store: Store = serde_json::from_slice(&plain).map_err(|e| format!("Хранилище имеет неверный формат: {e}"))?;
        if store.version == 0 {
            store.version = 1;
        }
        Ok(store)
    }

    pub fn save(&self, store: &Store) -> Result<()> {
        let plain = serde_json::to_vec(store).map_err(|e| format!("Не удалось сохранить данные: {e}"))?;
        let (nonce, cipher) = encrypt(&self.key, &plain)?;
        let env = Envelope { version: 1, nonce: B64.encode(nonce), data: B64.encode(cipher) };
        let raw = serde_json::to_vec(&env).map_err(|e| format!("Не удалось сохранить данные: {e}"))?;
        let target = self.path(VAULT_FILE);
        let tmp = self.path("vault.tmp");
        fs::write(&tmp, &raw).map_err(|e| format!("Не удалось записать хранилище: {e}"))?;
        if target.exists() {
            let _ = fs::copy(&target, self.path(VAULT_BACKUP));
            let _ = fs::remove_file(&target);
        }
        fs::rename(&tmp, &target).map_err(|e| format!("Не удалось заменить хранилище: {e}"))
    }
}

pub fn encrypt(key: &[u8; 32], plain: &[u8]) -> Result<([u8; 12], Vec<u8>)> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| "Неверный ключ шифрования.".to_string())?;
    let mut nonce = [0u8; 12];
    OsRng.fill_bytes(&mut nonce);
    let data = cipher.encrypt(Nonce::from_slice(&nonce), plain).map_err(|_| "Ошибка шифрования.".to_string())?;
    Ok((nonce, data))
}

pub fn decrypt(key: &[u8; 32], nonce: &[u8], data: &[u8]) -> Result<Vec<u8>> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| "Неверный ключ шифрования.".to_string())?;
    cipher.decrypt(Nonce::from_slice(nonce), data).map_err(|_| "Ошибка расшифровки.".to_string())
}

#[cfg(windows)]
fn load_key(_dir: &Path) -> Result<[u8; 32]> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
        .map_err(|e| format!("Windows Credential Manager недоступен: {e}"))?;
    match entry.get_password() {
        Ok(value) => decode_key(&value),
        Err(keyring::Error::NoEntry) => {
            let mut key = [0u8; 32];
            OsRng.fill_bytes(&mut key);
            entry
                .set_password(&B64.encode(key))
                .map_err(|e| format!("Не удалось сохранить ключ шифрования в Windows Credential Manager: {e}"))?;
            Ok(key)
        }
        Err(e) => Err(format!("Не удалось прочитать ключ шифрования из Windows Credential Manager: {e}")),
    }
}

#[cfg(not(windows))]
fn load_key(dir: &Path) -> Result<[u8; 32]> {
    // Development and test fallback outside Windows. The Windows build never uses this branch.
    use std::io::Write;
    let path = dir.join(DEV_KEY_FILE);
    if path.exists() {
        return decode_key(fs::read_to_string(&path).map_err(|e| e.to_string())?.trim());
    }
    let mut key = [0u8; 32];
    OsRng.fill_bytes(&mut key);
    let mut options = fs::OpenOptions::new();
    options.create_new(true).write(true);
    let mut file = options.open(&path).map_err(|e| format!("Не удалось создать локальный ключ: {e}"))?;
    file.write_all(B64.encode(key).as_bytes()).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
    }
    Ok(key)
}

fn decode_key(value: &str) -> Result<[u8; 32]> {
    let bytes = B64.decode(value.trim()).map_err(|_| "Ключ шифрования повреждён.".to_string())?;
    if bytes.len() != 32 {
        return Err("Ключ шифрования имеет неверную длину.".into());
    }
    let mut key = [0u8; 32];
    key.copy_from_slice(&bytes);
    Ok(key)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_encrypts_and_rejects_wrong_key() {
        let key = [7u8; 32];
        let (nonce, data) = encrypt(&key, b"secret value").unwrap();
        assert_ne!(data, b"secret value");
        assert_eq!(decrypt(&key, &nonce, &data).unwrap(), b"secret value");
        let other = [8u8; 32];
        assert!(decrypt(&other, &nonce, &data).is_err());
    }
}
