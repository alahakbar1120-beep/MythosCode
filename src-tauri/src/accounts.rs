use crate::cli::{self, agslot, KiroEnv};
use crate::model::{Account, AppView, CliInfo, ModelInfo, QuotaWindow, Settings, Store};
use crate::{AppState, Result};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tokio::process::Command;
use uuid::Uuid;

struct FlagGuard<'a>(&'a AtomicBool);
impl Drop for FlagGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

fn clean_owner(owner: &str) -> String {
    let cleaned: String = owner.trim().chars().filter(|c| !c.is_control()).take(48).collect();
    if cleaned.is_empty() { "Аккаунт".into() } else { cleaned }
}

fn duplicate_email(store: &Store, provider: &str, email: &Option<String>, except_id: Option<&str>) -> bool {
    let Some(email) = email.as_ref().map(|e| e.trim().to_lowercase()).filter(|e| !e.is_empty()) else { return false };
    store.accounts.iter().any(|a| {
        a.provider == provider
            && Some(a.id.as_str()) != except_id
            && a.email.as_ref().map(|e| e.trim().to_lowercase()).as_deref() == Some(email.as_str())
    })
}

fn next_priority(store: &Store, provider: &str) -> u32 {
    store.accounts.iter().filter(|a| a.provider == provider).map(|a| a.priority).max().unwrap_or(0) + 1
}

fn normalize_priorities(store: &mut Store) {
    let mut providers: Vec<String> = store.accounts.iter().map(|a| a.provider.clone()).collect();
    providers.sort();
    providers.dedup();
    for provider in providers {
        let mut indexes: Vec<usize> = store.accounts.iter().enumerate().filter(|(_, a)| a.provider == provider).map(|(i, _)| i).collect();
        indexes.sort_by_key(|&i| (store.accounts[i].priority, store.accounts[i].created_at));
        for (rank, index) in indexes.into_iter().enumerate() {
            store.accounts[index].priority = (rank + 1) as u32;
        }
    }
}

fn tail(path: &Path) -> String {
    let raw = fs::read_to_string(path).unwrap_or_default();
    let cleaned = cli::strip_ansi(&raw);
    let cleaned = cleaned.trim();
    if cleaned.chars().count() <= 2200 {
        cleaned.to_string()
    } else {
        cleaned.chars().skip(cleaned.chars().count() - 2200).collect()
    }
}

fn apply_quota(account: &mut Account, quota: Vec<QuotaWindow>, now: u64) {
    if quota.is_empty() {
        return;
    }
    account.quota = quota;
    account.quota_updated_at = Some(now);
}

fn mark_auth_or_clear(account: &mut Account, models_err: Option<&str>, provider: &str, now: u64) {
    if let Some(error) = models_err {
        let failure = cli::classify_failure(provider, "", "", error);
        if failure.kind == "auth" {
            account.status = "auth_error".into();
            account.status_detail = format!("Нужно войти заново: {}", failure.message);
            account.cooldown_until = None;
        }
    } else {
        if matches!(account.status.as_str(), "auth_error" | "error") {
            account.status = "active".into();
            account.status_detail.clear();
            account.cooldown_until = None;
        }
        account.models_updated_at = Some(now);
    }
}

// ---------------------------------------------------------------------------
// Kiro login and data collection
// ---------------------------------------------------------------------------

enum LoginExit {
    Exited(Option<i32>),
    Canceled,
    Timeout,
    Error(String),
}

async fn wait_login_child(child: &mut tokio::process::Child, cancel: &AtomicBool, timeout_secs: u64) -> LoginExit {
    let started = Instant::now();
    loop {
        if cancel.load(Ordering::SeqCst) {
            let _ = child.kill().await;
            let _ = child.wait().await;
            return LoginExit::Canceled;
        }
        if started.elapsed() > Duration::from_secs(timeout_secs) {
            let _ = child.kill().await;
            let _ = child.wait().await;
            return LoginExit::Timeout;
        }
        match child.try_wait() {
            Ok(Some(status)) => return LoginExit::Exited(status.code()),
            Ok(None) => {}
            Err(e) => return LoginExit::Error(e.to_string()),
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
}

async fn kiro_collect(program: &str, data_dir: &Path, secret: &str) -> Result<(String, Vec<ModelInfo>, Option<String>, Vec<QuotaWindow>)> {
    let env = KiroEnv::from_secret(data_dir, secret)?;
    let models_result = cli::kiro_models(program, &env).await;
    let quota = cli::kiro_usage(program, &env).await;
    let updated = env.archive().unwrap_or_else(|_| secret.to_string());
    env.cleanup();
    match models_result {
        Ok(models) => Ok((updated, models, None, quota)),
        Err(error) => Ok((updated, Vec::new(), Some(error), quota)),
    }
}

async fn add_kiro(app_data: &Path, state: &AppState, owner: String, program: &str, version: Option<String>) -> Result<Account> {
    let id = Uuid::new_v4().to_string();
    let env = KiroEnv::new(app_data)?;
    let logs = app_data.join("logs");
    let _ = fs::create_dir_all(&logs);
    let log_path = logs.join(format!("kiro-login-{id}.log"));
    let log_file = fs::File::create(&log_path).map_err(|e| format!("Не удалось создать журнал входа: {e}"))?;
    let log_err = log_file.try_clone().map_err(|e| e.to_string())?;
    let mut cmd = Command::new(program);
    cmd.args(["login"])
        .envs(env.envs())
        .stdin(Stdio::null())
        .stdout(Stdio::from(log_file))
        .stderr(Stdio::from(log_err));
    cli::no_window(&mut cmd);
    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(e) => {
            env.cleanup();
            return Err(format!("Не удалось запустить {program}: {e}. {}", if program == "kiro-cli" { "Проверьте установку Kiro CLI 3.x." } else { "" }));
        }
    };
    let exit = wait_login_child(&mut child, &state.login_cancel, 300).await;
    match exit {
        LoginExit::Canceled => {
            env.cleanup();
            return Err("Вход отменён.".into());
        }
        LoginExit::Timeout => {
            env.cleanup();
            return Err("Вход не завершён за 5 минут. Закройте окно браузера и попробуйте снова.".into());
        }
        LoginExit::Error(e) => {
            env.cleanup();
            return Err(format!("Ошибка ожидания входа Kiro: {e}"));
        }
        LoginExit::Exited(code) => {
            if code != Some(0) {
                let details = tail(&log_path);
                env.cleanup();
                return Err(format!(
                    "kiro-cli login завершился с ошибкой (код {}). {}",
                    code.map(|c| c.to_string()).unwrap_or_else(|| "?".into()),
                    if details.is_empty() { "Проверьте, что kiro-cli 3.x установлен и доступен в PATH.".to_string() } else { details }
                ));
            }
        }
    }
    let who = cli::kiro_whoami(program, &env).await;
    if !who.authenticated {
        let details = tail(&log_path);
        env.cleanup();
        return Err(format!(
            "Браузерный вход завершён, но kiro-cli не подтвердил аккаунт. {}",
            if details.is_empty() { "Проверьте вход командой kiro-cli whoami и версию CLI (нужна 3.x).".to_string() } else { details }
        ));
    }
    let email = who.email.clone();
    let archive = match env.archive() {
        Ok(value) => value,
        Err(e) => {
            env.cleanup();
            return Err(e);
        }
    };
    env.cleanup();
    {
        let store = state.store.lock().await;
        if duplicate_email(&store, cli::PROVIDER_KIRO, &email, None) {
            return Err("Этот аккаунт Kiro уже добавлен в пул. Войти можно только другим аккаунтом.".into());
        }
    }
    let (updated_secret, models, models_err, quota) = kiro_collect(program, app_data, &archive).await?;
    let now = cli::now_ms();
    let status_detail = match &models_err {
        Some(error) => format!("Вход выполнен, но список моделей не получен: {}. Нажмите «Обновить».", cli::strip_ansi(error).chars().take(260).collect::<String>()),
        None => String::new(),
    };
    let mut account = Account {
        id: id.clone(),
        provider: cli::PROVIDER_KIRO.into(),
        owner_name: owner,
        email,
        status: "active".into(),
        status_detail,
        cooldown_until: None,
        last_used_at: None,
        quota: Vec::new(),
        quota_updated_at: None,
        models: Vec::new(),
        models_updated_at: if models_err.is_none() { Some(now) } else { None },
        created_at: now,
        enabled: true,
        priority: 0,
        cli_version: version,
    };
    account.models = models;
    apply_quota(&mut account, quota, now);
    let mut store = state.store.lock().await;
    account.priority = next_priority(&store, cli::PROVIDER_KIRO);
    store.secrets.insert(id, updated_secret);
    store.accounts.push(account.clone());
    if let Err(e) = state.save(&store) {
        store.accounts.retain(|a| a.id != account.id);
        store.secrets.remove(&account.id);
        return Err(e);
    }
    Ok(account)
}

// ---------------------------------------------------------------------------
// Antigravity login and data collection
// ---------------------------------------------------------------------------

async fn ag_collect(program: &str, data_dir: &Path, secret: &str) -> Result<(String, Vec<ModelInfo>, Option<String>, Vec<QuotaWindow>)> {
    agslot::write(data_dir, secret)?;
    let models_result = cli::ag_models(program).await;
    let quota = cli::ag_usage(program).await;
    let updated = agslot::read(data_dir)?
        .filter(|value| cli::ag_credential_valid(value))
        .unwrap_or_else(|| secret.to_string());
    match models_result {
        Ok(models) => Ok((updated, models, None, quota)),
        Err(error) => Ok((updated, Vec::new(), Some(error), quota)),
    }
}

fn restore_slot(data_dir: &Path, previous: &Option<String>) -> Result<()> {
    match previous {
        Some(value) => agslot::write(data_dir, value),
        None => agslot::delete(data_dir),
    }
}

async fn add_antigravity(app_data: &Path, state: &AppState, owner: String, program: &str, version: Option<String>) -> Result<Account> {
    #[cfg(not(windows))]
    {
        let _ = (app_data, state, owner, program, version);
        return Err("Вход Antigravity через системное хранилище доступен только в Windows-приложении.".into());
    }

    #[cfg(windows)]
    {
        let _guard = state.ag_lock.lock().await;
        let previous_slot = agslot::read(app_data).unwrap_or(None);
        let previous_active = state.store.lock().await.active_ag_account.clone();

        if let Err(e) = agslot::delete(app_data) {
            return Err(e);
        }
        let mut cmd = Command::new(program);
        cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        cli::new_console(&mut cmd);
        let mut child = match cmd.spawn() {
            Ok(child) => child,
            Err(e) => {
                let _ = restore_slot(app_data, &previous_slot);
                return Err(format!("Не удалось открыть окно входа Antigravity: {e}. Проверьте, что agy установлен."));
            }
        };
        let pid = child.id().unwrap_or(0);
        let mut captured: Option<String> = None;
        let mut fail_reason: Option<String> = None;
        let started = Instant::now();
        loop {
            if state.login_cancel.load(Ordering::SeqCst) {
                fail_reason = Some("Вход отменён.".into());
                break;
            }
            if let Ok(Some(raw)) = agslot::read(app_data) {
                if cli::ag_credential_valid(&raw) {
                    captured = Some(raw);
                    break;
                }
            }
            match child.try_wait() {
                Ok(Some(status)) => {
                    if let Ok(Some(raw)) = agslot::read(app_data) {
                        if cli::ag_credential_valid(&raw) {
                            captured = Some(raw);
                        }
                    }
                    if captured.is_none() {
                        fail_reason = Some(format!(
                            "Окно входа Antigravity закрылось (код {}), но новый вход не обнаружен. Войдите через Google OAuth в открывшемся окне agy.",
                            status.code().map(|c| c.to_string()).unwrap_or_else(|| "?".into())
                        ));
                    }
                    break;
                }
                Ok(None) => {}
                Err(e) => {
                    fail_reason = Some(format!("Ошибка ожидания входа Antigravity: {e}"));
                    break;
                }
            }
            if started.elapsed() > Duration::from_secs(300) {
                fail_reason = Some("Вход не завершён за 5 минут. Закройте окно agy и попробуйте снова.".into());
                break;
            }
            tokio::time::sleep(Duration::from_millis(700)).await;
        }
        if captured.is_some() {
            tokio::time::sleep(Duration::from_millis(1200)).await;
            if let Ok(Some(raw)) = agslot::read(app_data) {
                if cli::ag_credential_valid(&raw) {
                    captured = Some(raw);
                }
            }
        }
        if pid != 0 {
            cli::kill_tree(pid);
        }
        let _ = tokio::time::timeout(Duration::from_secs(3), child.wait()).await;

        let Some(new_raw) = captured else {
            let _ = restore_slot(app_data, &previous_slot);
            return Err(fail_reason.unwrap_or_else(|| "Вход Antigravity не обнаружен. Убедитесь, что agy 1.5+ установлен и вход выполнен через Google OAuth.".into()));
        };
        let email = cli::ag_email(&new_raw);
        {
            let store = state.store.lock().await;
            if duplicate_email(&store, cli::PROVIDER_AG, &email, None) {
                let _ = restore_slot(app_data, &previous_slot);
                return Err("Этот аккаунт Antigravity уже добавлен в пул. Войти можно только другим аккаунтом.".into());
            }
        }
        // Return the machine's original slot while the password-free handoff is prepared.
        let _ = restore_slot(app_data, &previous_slot);

        let collected = ag_collect(program, app_data, &new_raw).await;
        // Put the original slot back; the new account is activated only for its own task.
        let _ = restore_slot(app_data, &previous_slot);
        let (updated_secret, models, models_err, quota) = match collected {
            Ok(value) => value,
            Err(e) => return Err(e),
        };
        let now = cli::now_ms();
        let id = Uuid::new_v4().to_string();
        let status_detail = match &models_err {
            Some(error) => format!("Вход выполнен, но список моделей не получен: {}. Нажмите «Обновить».", cli::strip_ansi(error).chars().take(260).collect::<String>()),
            None => String::new(),
        };
        let mut account = Account {
            id: id.clone(),
            provider: cli::PROVIDER_AG.into(),
            owner_name: owner,
            email,
            status: "active".into(),
            status_detail,
            cooldown_until: None,
            last_used_at: None,
            quota: Vec::new(),
            quota_updated_at: None,
            models: Vec::new(),
            models_updated_at: if models_err.is_none() { Some(now) } else { None },
            created_at: now,
            enabled: true,
            priority: 0,
            cli_version: version,
        };
        account.models = models;
        apply_quota(&mut account, quota, now);
        let mut store = state.store.lock().await;
        account.priority = next_priority(&store, cli::PROVIDER_AG);
        store.secrets.insert(id.clone(), updated_secret);
        store.accounts.push(account.clone());
        // The original slot is already back in Windows Credential Manager.
        store.active_ag_account = previous_active;
        if let Err(e) = state.save(&store) {
            store.accounts.retain(|a| a.id != account.id);
            store.secrets.remove(&account.id);
            return Err(e);
        }
        Ok(account)
    }
}

#[tauri::command]
pub async fn add_account(app: AppHandle, state: State<'_, AppState>, provider: String, owner_name: String) -> Result<Account> {
    state.ensure_vault()?;
    if state.login_busy.swap(true, Ordering::SeqCst) {
        return Err("Другой вход уже выполняется. Завершите его или нажмите «Отмена».".into());
    }
    let _busy = FlagGuard(&state.login_busy);
    state.login_cancel.store(false, Ordering::SeqCst);
    let app_data = app.path().app_data_dir().map_err(|e| format!("Не удалось определить папку данных: {e}"))?;
    let _ = fs::create_dir_all(&app_data);
    let owner = clean_owner(&owner_name);
    let settings = state.store.lock().await.settings.clone();
    let cli_info = cli::detect_cli(&provider, &settings).await;
    if !cli_info.available {
        return Err(cli_info.hint);
    }
    let program = cli::resolve_program(&provider, if provider == cli::PROVIDER_KIRO { &settings.kiro_path } else { &settings.agy_path });
    let result = match provider.as_str() {
        cli::PROVIDER_KIRO => add_kiro(&app_data, &state, owner, &program, cli_info.version.clone()).await,
        cli::PROVIDER_AG => add_antigravity(&app_data, &state, owner, &program, cli_info.version.clone()).await,
        _ => Err("Неизвестный провайдер. Доступны только Antigravity и Kiro.".into()),
    };
    state.login_cancel.store(false, Ordering::SeqCst);
    result
}

#[tauri::command]
pub fn cancel_login(state: State<'_, AppState>) -> Result<()> {
    state.login_cancel.store(true, Ordering::SeqCst);
    Ok(())
}

// ---------------------------------------------------------------------------
// Refresh, priority and account controls
// ---------------------------------------------------------------------------

async fn snapshot(state: &AppState, id: &str) -> Result<(Account, String, Settings)> {
    let store = state.store.lock().await;
    let account = store.accounts.iter().find(|a| a.id == id).cloned().ok_or_else(|| "Аккаунт не найден.".to_string())?;
    let secret = store.secrets.get(id).cloned().ok_or_else(|| "Вход для аккаунта не найден. Войдите заново.".to_string())?;
    Ok((account, secret, store.settings.clone()))
}

async fn refresh_kiro_account(state: &AppState, id: &str) -> Result<Account> {
    let (_account, secret, settings) = snapshot(state, id).await?;
    let program = cli::resolve_program(cli::PROVIDER_KIRO, &settings.kiro_path);
    let (updated_secret, models, models_err, quota) = kiro_collect(&program, &state.data_dir, &secret).await?;
    let now = cli::now_ms();
    let mut store = state.store.lock().await;
    let auth_only = models_err.as_deref().map(|e| cli::classify_failure(cli::PROVIDER_KIRO, "", "", e).kind == "auth").unwrap_or(false);
    store.secrets.insert(id.to_string(), updated_secret);
    let Some(account) = store.accounts.iter_mut().find(|a| a.id == id) else { return Err("Аккаунт удалён.".into()) };
    if models_err.is_none() {
        account.models = models.clone();
    }
    apply_quota(account, quota, now);
    mark_auth_or_clear(account, models_err.as_deref(), cli::PROVIDER_KIRO, now);
    let result = account.clone();
    state.save(&store)?;
    if let Some(error) = models_err {
        if auth_only {
            return Ok(result);
        }
        return Err(format!("Не удалось обновить данные Kiro: {}", cli::strip_ansi(&error)));
    }
    Ok(result)
}

async fn refresh_ag_account(state: &AppState, id: &str) -> Result<Account> {
    let _guard = state.ag_lock.lock().await;
    let (_account, secret, settings) = snapshot(state, id).await?;
    let program = cli::resolve_program(cli::PROVIDER_AG, &settings.agy_path);
    let previous_slot = agslot::read(&state.data_dir).unwrap_or(None);
    let previous_active = state.store.lock().await.active_ag_account.clone();
    let collected = ag_collect(&program, &state.data_dir, &secret).await;
    if let Err(e) = &collected {
        let _ = restore_slot(&state.data_dir, &previous_slot);
        return Err(e.clone());
    }
    let (updated_secret, models, models_err, quota) = collected?;
    if let Err(e) = restore_slot(&state.data_dir, &previous_slot) {
        return Err(e);
    }
    let now = cli::now_ms();
    let auth_only = models_err.as_deref().map(|e| cli::classify_failure(cli::PROVIDER_AG, "", "", e).kind == "auth").unwrap_or(false);
    let mut store = state.store.lock().await;
    store.secrets.insert(id.to_string(), updated_secret);
    let Some(account) = store.accounts.iter_mut().find(|a| a.id == id) else { return Err("Аккаунт удалён.".into()) };
    if models_err.is_none() {
        account.models = models.clone();
    }
    apply_quota(account, quota, now);
    mark_auth_or_clear(account, models_err.as_deref(), cli::PROVIDER_AG, now);
    let result = account.clone();
    store.active_ag_account = previous_active;
    state.save(&store)?;
    if let Some(error) = models_err {
        if auth_only {
            return Ok(result);
        }
        return Err(format!("Не удалось обновить данные Antigravity: {}", cli::strip_ansi(&error)));
    }
    Ok(result)
}

async fn refresh_account_inner(state: &AppState, id: &str) -> Result<Account> {
    let provider = {
        let store = state.store.lock().await;
        store.accounts.iter().find(|a| a.id == id).map(|a| a.provider.clone()).ok_or_else(|| "Аккаунт не найден.".to_string())?
    };
    if provider == cli::PROVIDER_KIRO {
        refresh_kiro_account(state, id).await
    } else {
        refresh_ag_account(state, id).await
    }
}

#[tauri::command]
pub async fn refresh_account(state: State<'_, AppState>, id: String) -> Result<Account> {
    state.ensure_vault()?;
    refresh_account_inner(&state, &id).await
}

#[tauri::command]
pub async fn refresh_all_accounts(state: State<'_, AppState>) -> Result<Vec<Account>> {
    state.ensure_vault()?;
    let ids: Vec<String> = state.store.lock().await.accounts.iter().map(|a| a.id.clone()).collect();
    for id in ids {
        let _ = refresh_account_inner(&state, &id).await;
    }
    let store = state.store.lock().await;
    Ok(store.accounts.clone())
}

#[tauri::command]
pub async fn remove_account(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<()> {
    state.ensure_vault()?;
    let previous_slot = agslot::read(&state.data_dir).unwrap_or(None);
    let mut store = state.store.lock().await;
    let Some(index) = store.accounts.iter().position(|a| a.id == id) else { return Err("Аккаунт не найден.".into()) };
    let removed = store.accounts.remove(index);
    store.secrets.remove(&id);
    if removed.provider == cli::PROVIDER_AG && store.active_ag_account.as_deref() == Some(id.as_str()) {
        match restore_slot(&state.data_dir, &previous_slot) {
            Ok(()) => {}
            Err(_) => {
                let _ = agslot::delete(&state.data_dir);
            }
        }
        store.active_ag_account = None;
    }
    normalize_priorities(&mut store);
    state.save(&store)?;
    let _ = app;
    Ok(())
}

#[tauri::command]
pub async fn move_account(state: State<'_, AppState>, id: String, direction: String) -> Result<()> {
    state.ensure_vault()?;
    let mut store = state.store.lock().await;
    let provider = store.accounts.iter().find(|a| a.id == id).map(|a| a.provider.clone()).ok_or_else(|| "Аккаунт не найден.".to_string())?;
    let mut indexes: Vec<usize> = store.accounts.iter().enumerate().filter(|(_, a)| a.provider == provider).map(|(i, _)| i).collect();
    indexes.sort_by_key(|&i| (store.accounts[i].priority, store.accounts[i].created_at));
    let Some(pos) = indexes.iter().position(|&i| store.accounts[i].id == id) else { return Err("Аккаунт не найден.".into()) };
    let target = match direction.as_str() {
        "up" if pos > 0 => Some(pos - 1),
        "down" if pos + 1 < indexes.len() => Some(pos + 1),
        _ => None,
    };
    if let Some(target) = target {
        let a = indexes[pos];
        let b = indexes[target];
        let priority_a = store.accounts[a].priority;
        let priority_b = store.accounts[b].priority;
        store.accounts[a].priority = priority_b;
        store.accounts[b].priority = priority_a;
        normalize_priorities(&mut store);
        state.save(&store)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn set_account_enabled(state: State<'_, AppState>, id: String, enabled: bool) -> Result<()> {
    state.ensure_vault()?;
    let mut store = state.store.lock().await;
    let Some(account) = store.accounts.iter_mut().find(|a| a.id == id) else { return Err("Аккаунт не найден.".into()) };
    account.enabled = enabled;
    state.save(&store)?;
    Ok(())
}

#[tauri::command]
pub async fn update_settings(state: State<'_, AppState>, settings: Settings) -> Result<()> {
    state.ensure_vault()?;
    let theme = settings.theme.to_lowercase();
    if !["mythos", "claude", "chatgpt"].contains(&theme.as_str()) {
        return Err("Неизвестная тема.".into());
    }
    let tone = settings.tone.to_lowercase();
    if !["dark", "light", "system"].contains(&tone.as_str()) {
        return Err("Неизвестная цветовая схема.".into());
    }
    let mut clean = settings;
    clean.theme = theme;
    clean.tone = tone;
    clean.kiro_path = if clean.kiro_path.trim().is_empty() { "kiro-cli".into() } else { clean.kiro_path.trim().chars().take(500).collect() };
    clean.agy_path = if clean.agy_path.trim().is_empty() { "agy".into() } else { clean.agy_path.trim().chars().take(500).collect() };
    let mut store = state.store.lock().await;
    store.settings = clean;
    state.save(&store)
}

#[tauri::command]
pub async fn choose_project(app: AppHandle) -> Result<Option<String>> {
    let chosen = app.dialog().file().blocking_pick_folder();
    let Some(chosen) = chosen else { return Ok(None) };
    let root = chosen.into_path().map_err(|e| format!("Не удалось открыть папку: {e}"))?.canonicalize().map_err(|e| format!("Не удалось открыть папку: {e}"))?;
    if !root.is_dir() {
        return Err("Выберите папку проекта.".into());
    }
    if root.parent().is_none() {
        return Err("Выберите папку проекта, а не корень диска.".into());
    }
    if app.path().home_dir().ok().and_then(|p| p.canonicalize().ok()).as_ref() == Some(&root) {
        return Err("Выберите папку проекта, а не всю домашнюю папку.".into());
    }
    Ok(Some(root.to_string_lossy().to_string()))
}

#[tauri::command]
pub async fn get_state(state: State<'_, AppState>) -> Result<AppView> {
    let store = state.store.lock().await.clone();
    let clis: Vec<CliInfo> = vec![
        cli::detect_cli(cli::PROVIDER_AG, &store.settings).await,
        cli::detect_cli(cli::PROVIDER_KIRO, &store.settings).await,
    ];
    let mut accounts = store.accounts;
    accounts.sort_by_key(|a| (if a.provider == cli::PROVIDER_AG { 0 } else { 1 }, a.priority, a.created_at));
    Ok(AppView {
        accounts,
        tasks: store.tasks,
        settings: store.settings,
        clis,
        vault_error: state.vault_error.clone(),
        platform: if cfg!(windows) { "windows".into() } else { "other".into() },
    })
}

// Path helper kept public for tests and future import tools.
pub fn safe_join(root: &Path, relative: &str) -> Option<PathBuf> {
    let mut path = root.to_path_buf();
    for part in relative.split('/') {
        if part.is_empty() || part == "." || part == ".." || part.contains('\\') {
            return None;
        }
        path.push(part);
    }
    Some(path)
}
