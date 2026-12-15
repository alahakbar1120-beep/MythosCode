mod accounts;
mod cli;
mod model;
mod tasks;
mod vault;

use model::Store;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager};
use vault::Vault;

pub type Result<T> = std::result::Result<T, String>;

pub struct AppState {
    pub vault: Option<Vault>,
    pub store: tokio::sync::Mutex<Store>,
    pub data_dir: PathBuf,
    pub vault_error: Option<String>,
    pub login_cancel: AtomicBool,
    pub login_busy: AtomicBool,
    pub task_busy: AtomicBool,
    pub task_cancel: Mutex<HashMap<String, Arc<AtomicBool>>>,
    pub ag_lock: tokio::sync::Mutex<()>,
}

impl AppState {
    fn create(app: &AppHandle) -> Self {
        let data_dir = app.path().app_data_dir().unwrap_or_else(|_| std::env::temp_dir().join("ai.mythos.pool"));
        let mut vault_error: Option<String> = None;
        if let Err(e) = std::fs::create_dir_all(&data_dir) {
            vault_error = Some(format!("Не удалось создать папку данных: {e}"));
        }
        let _ = std::fs::create_dir_all(data_dir.join("logs"));
        // Plaintext run profiles are short-lived. Any folder left from a crash is removed at start.
        let _ = std::fs::remove_dir_all(data_dir.join("runs"));
        let _ = std::fs::create_dir_all(data_dir.join("runs"));
        let mut vault: Option<Vault> = None;
        let mut store = Store { version: 1, ..Store::default() };
        if vault_error.is_none() {
            match Vault::open(&data_dir) {
                Ok(opened) => match opened.load() {
                    Ok(loaded) => {
                        store = loaded;
                        vault = Some(opened);
                    }
                    Err(e) => {
                        vault = Some(opened);
                        vault_error = Some(e);
                    }
                },
                Err(e) => vault_error = Some(e),
            }
        }
        Self {
            vault,
            store: tokio::sync::Mutex::new(store),
            data_dir,
            vault_error,
            login_cancel: AtomicBool::new(false),
            login_busy: AtomicBool::new(false),
            task_busy: AtomicBool::new(false),
            task_cancel: Mutex::new(HashMap::new()),
            ag_lock: tokio::sync::Mutex::new(()),
        }
    }

    pub fn ensure_vault(&self) -> Result<()> {
        if let Some(error) = &self.vault_error {
            return Err(error.clone());
        }
        if self.vault.is_none() {
            return Err("Локальное хранилище недоступно.".into());
        }
        Ok(())
    }

    pub fn save(&self, store: &Store) -> Result<()> {
        self.ensure_vault()?;
        let vault = self.vault.as_ref().ok_or_else(|| "Локальное хранилище недоступно.".to_string())?;
        vault.save(store)
    }
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let state = AppState::create(&app.handle());
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            accounts::get_state,
            accounts::add_account,
            accounts::cancel_login,
            accounts::refresh_account,
            accounts::refresh_all_accounts,
            accounts::remove_account,
            accounts::move_account,
            accounts::set_account_enabled,
            accounts::update_settings,
            accounts::choose_project,
            tasks::start_task,
            tasks::stop_task
        ])
        .run(tauri::generate_context!())
        .expect("Mythos Pool runtime failed");
}
