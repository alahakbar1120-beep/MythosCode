use crate::model::{CliInfo, ModelInfo, QuotaWindow, Settings};
use crate::Result;
use base64::engine::general_purpose::{STANDARD as B64, URL_SAFE_NO_PAD as B64URL};
use base64::Engine;
use chrono::{Datelike, TimeZone, Utc};
use regex::Regex;
use serde_json::{json, Value};
use std::collections::{BTreeMap, VecDeque};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use uuid::Uuid;

pub const PROVIDER_KIRO: &str = "kiro";
pub const PROVIDER_AG: &str = "antigravity";
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

pub fn no_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

pub fn new_console(cmd: &mut Command) {
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NEW_CONSOLE);
    }
}

fn background_std(cmd: &mut std::process::Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

pub fn kill_tree(pid: u32) {
    #[cfg(windows)]
    {
        let mut c = std::process::Command::new("taskkill");
        c.args(["/PID", &pid.to_string(), "/T", "/F"]);
        background_std(&mut c);
        let _ = c.output();
    }
    #[cfg(not(windows))]
    {
        let _ = std::process::Command::new("kill").args(["-9", &pid.to_string()]).output();
    }
}

pub struct CmdOut {
    pub success: bool,
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

pub async fn run_capture(
    program: &str,
    args: &[&str],
    envs: &[(String, String)],
    cwd: Option<&Path>,
    timeout_secs: u64,
) -> Result<CmdOut> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    for (key, value) in envs {
        cmd.env(key, value);
    }
    if let Some(cwd) = cwd {
        cmd.current_dir(cwd);
    }
    no_window(&mut cmd);
    match tokio::time::timeout(Duration::from_secs(timeout_secs), cmd.output()).await {
        Err(_) => Err(format!("Команда {program} не ответила за {timeout_secs} с.")),
        Ok(Err(e)) => Err(format!("Не удалось запустить {program}: {e}")),
        Ok(Ok(out)) => Ok(CmdOut {
            success: out.status.success(),
            code: out.status.code(),
            stdout: String::from_utf8_lossy(&out.stdout).to_string(),
            stderr: String::from_utf8_lossy(&out.stderr).to_string(),
        }),
    }
}

fn parse_version(text: &str) -> Option<(u32, u32, u32)> {
    static VER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(\d+)\.(\d+)(?:\.(\d+))?").unwrap());
    let captures = VER.captures(text)?;
    Some((
        captures.get(1)?.as_str().parse().ok()?,
        captures.get(2)?.as_str().parse().ok()?,
        captures.get(3).and_then(|m| m.as_str().parse().ok()).unwrap_or(0),
    ))
}

pub fn resolve_program(provider: &str, configured: &str) -> String {
    let configured = configured.trim();
    let default = if provider == PROVIDER_KIRO { "kiro-cli" } else { "agy" };
    let requested = if configured.is_empty() { default } else { configured };
    if requested.contains('/') || requested.contains('\\') {
        return requested.to_string();
    }
    if requested != default {
        return requested.to_string();
    }
    if let Some(found) = known_install_candidates(provider) {
        return found.to_string_lossy().to_string();
    }
    requested.to_string()
}

fn known_install_candidates(provider: &str) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if cfg!(windows) {
        let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
        let profile = std::env::var_os("USERPROFILE").map(PathBuf::from);
        if provider == PROVIDER_AG {
            if let Some(local) = &local {
                candidates.push(local.join("agy").join("bin").join("agy.exe"));
                candidates.push(local.join("Programs").join("agy").join("bin").join("agy.exe"));
            }
        } else {
            if let Some(profile) = &profile {
                candidates.push(profile.join(".local").join("bin").join("kiro-cli.exe"));
            }
            if let Some(local) = &local {
                candidates.push(local.join("Programs").join("kiro-cli").join("bin").join("kiro-cli.exe"));
                candidates.push(local.join("kiro-cli").join("bin").join("kiro-cli.exe"));
                candidates.push(local.join("Kiro-Cli").join("kiro-cli.exe"));
            }
        }
    }
    candidates.into_iter().find(|p| p.is_file())
}

pub async fn detect_cli(provider: &str, settings: &Settings) -> CliInfo {
    let configured = if provider == PROVIDER_KIRO { &settings.kiro_path } else { &settings.agy_path };
    let program = resolve_program(provider, configured);
    let name = if provider == PROVIDER_KIRO { "Kiro CLI" } else { "Antigravity CLI" };
    let version_result = run_capture(&program, &["--version"], &[], None, 8).await;
    match version_result {
        Ok(out) => {
            let combined = format!("{} {}", out.stdout.trim(), out.stderr.trim()).trim().to_string();
            let version = parse_version(&combined).map(|(a, b, c)| format!("{a}.{b}.{c}"));
            let min_ok = match (provider, version.as_deref()) {
                (PROVIDER_KIRO, Some(v)) => parse_version(v).map(|(a, _, _)| a >= 3).unwrap_or(false),
                (PROVIDER_AG, Some(v)) => parse_version(v).map(|(a, b, _)| (a, b) >= (1, 5)).unwrap_or(false),
                _ => false,
            };
            let hint = if !out.success && version.is_none() {
                if provider == PROVIDER_KIRO {
                    format!("{name} не запускается. Установите kiro-cli 3.x: https://kiro.dev/docs/cli/setup/ — затем перезапустите приложение.")
                } else {
                    format!("{name} не запускается. Установите Antigravity CLI: https://antigravity.google/download/ — затем перезапустите приложение.")
                }
            } else if !min_ok {
                if provider == PROVIDER_KIRO {
                    format!("Найдена версия {}. Нужна kiro-cli 3.x: обновите CLI командой kiro-cli update.", version.clone().unwrap_or_else(|| "?".into()))
                } else {
                    format!("Найдена версия {}. Для остатка лимита нужна agy 1.5.22 или новее; вход и задачи работают.", version.clone().unwrap_or_else(|| "?".into()))
                }
            } else {
                "CLI найден и готов к работе.".to_string()
            };
            CliInfo {
                provider: provider.to_string(),
                name: name.to_string(),
                available: out.success || version.is_some(),
                version,
                path: program,
                hint,
                min_ok,
            }
        }
        Err(e) => CliInfo {
            provider: provider.to_string(),
            name: name.to_string(),
            available: false,
            version: None,
            path: program,
            hint: if provider == PROVIDER_KIRO {
                format!("Kiro CLI не найден. Установите kiro-cli 3.x: https://kiro.dev/docs/cli/setup/ — затем перезапустите Mythos Pool. Проверка в PowerShell: kiro-cli --version. ({e})")
            } else {
                format!("Antigravity CLI не найден. Установите agy: https://antigravity.google/download/ — затем перезапустите Mythos Pool. Проверка в PowerShell: agy --version. ({e})")
            },
            min_ok: false,
        },
    }
}

// ---------------------------------------------------------------------------
// Kiro profile archive and environment
// ---------------------------------------------------------------------------

const SKIP_DIRS: &[&str] = &[
    "runtime", "bin", "logs", "log", "sessions", "session", "cache", "tmp", "temp", "workspace-roots",
    "history", "node_modules",
];
const SKIP_EXT: &[&str] = &["exe", "dll", "so", "dylib", "pdb", "log", "zip", "vsix", "pak", "node", "map"];
const MAX_ARCHIVE_FILE: u64 = 4 * 1024 * 1024;
const MAX_ARCHIVE_TOTAL: u64 = 32 * 1024 * 1024;
const MAX_ARCHIVE_FILES: usize = 2000;

pub struct KiroEnv {
    pub root: PathBuf,
    pub home: PathBuf,
    pub local_app_data: PathBuf,
    pub app_data: PathBuf,
    pub xdg_data: PathBuf,
    pub xdg_config: PathBuf,
    pub xdg_state: PathBuf,
    pub runtime: PathBuf,
}

impl KiroEnv {
    pub fn new(data_dir: &Path) -> Result<Self> {
        let root = data_dir.join("runs").join(format!("kiro-{}", Uuid::new_v4()));
        let home = root.join("home");
        let local_app_data = root.join("local");
        let app_data = root.join("roaming");
        let xdg_data = root.join("xdg-data");
        let xdg_config = root.join("xdg-config");
        let xdg_state = root.join("xdg-state");
        for dir in [&home, &local_app_data, &app_data, &xdg_data, &xdg_config, &xdg_state] {
            fs::create_dir_all(dir).map_err(|e| format!("Не удалось создать профиль Kiro: {e}"))?;
        }
        let runtime = data_dir.join("runtime").join("kiro");
        let _ = fs::create_dir_all(&runtime);
        Ok(Self { root, home, local_app_data, app_data, xdg_data, xdg_config, xdg_state, runtime })
    }

    pub fn from_secret(data_dir: &Path, secret: &str) -> Result<Self> {
        let env = Self::new(data_dir)?;
        if let Err(e) = restore_archive(secret, &env.root) {
            let _ = fs::remove_dir_all(&env.root);
            return Err(e);
        }
        Ok(env)
    }

    pub fn envs(&self) -> Vec<(String, String)> {
        vec![
            ("KIRO_HOME".into(), self.home.to_string_lossy().to_string()),
            ("LOCALAPPDATA".into(), self.local_app_data.to_string_lossy().to_string()),
            ("APPDATA".into(), self.app_data.to_string_lossy().to_string()),
            ("XDG_DATA_HOME".into(), self.xdg_data.to_string_lossy().to_string()),
            ("XDG_CONFIG_HOME".into(), self.xdg_config.to_string_lossy().to_string()),
            ("XDG_STATE_HOME".into(), self.xdg_state.to_string_lossy().to_string()),
            ("KIRO_RUNTIME_DIR".into(), self.runtime.to_string_lossy().to_string()),
            ("KIRO_LOG_NO_COLOR".into(), "1".into()),
            ("NO_COLOR".into(), "1".into()),
        ]
    }

    pub fn archive(&self) -> Result<String> {
        let mut files: BTreeMap<String, String> = BTreeMap::new();
        let mut total: u64 = 0;
        collect_files(&self.root, &self.root, &mut files, &mut total, 0)?;
        let bytes = serde_json::to_vec(&files).map_err(|e| format!("Не удалось упаковать профиль Kiro: {e}"))?;
        Ok(B64.encode(bytes))
    }

    pub fn cleanup(&self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn collect_files(root: &Path, dir: &Path, files: &mut BTreeMap<String, String>, total: &mut u64, depth: u8) -> Result<()> {
    if depth > 8 || files.len() >= MAX_ARCHIVE_FILES {
        return Ok(());
    }
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return Ok(()),
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let meta = match fs::symlink_metadata(&path) {
            Ok(meta) => meta,
            Err(_) => continue,
        };
        if meta.file_type().is_symlink() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if meta.is_dir() {
            if SKIP_DIRS.contains(&name.to_lowercase().as_str()) {
                continue;
            }
            collect_files(root, &path, files, total, depth + 1)?;
        } else if meta.is_file() {
            if meta.len() > MAX_ARCHIVE_FILE || *total + meta.len() > MAX_ARCHIVE_TOTAL {
                continue;
            }
            let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
            if SKIP_EXT.contains(&ext.as_str()) {
                continue;
            }
            let Ok(rel) = path.strip_prefix(root) else { continue };
            let mut parts = Vec::new();
            let mut valid = true;
            for component in rel.components() {
                match component {
                    Component::Normal(part) => parts.push(part.to_string_lossy().to_string()),
                    _ => {
                        valid = false;
                        break;
                    }
                }
            }
            if !valid || parts.is_empty() {
                continue;
            }
            let Ok(bytes) = fs::read(&path) else { continue };
            let key = parts.join("/");
            files.insert(key, B64.encode(bytes));
            *total += meta.len();
            if files.len() >= MAX_ARCHIVE_FILES {
                break;
            }
        }
    }
    Ok(())
}

fn restore_archive(secret: &str, root: &Path) -> Result<()> {
    let raw = if secret.trim().is_empty() {
        B64.encode(b"{}")
    } else {
        secret.to_string()
    };
    let bytes = B64.decode(&raw).map_err(|_| "Сохранённый профиль Kiro повреждён.".to_string())?;
    let files: BTreeMap<String, String> = serde_json::from_slice(&bytes).map_err(|_| "Сохранённый профиль Kiro повреждён.".to_string())?;
    for (rel, data) in files {
        let mut safe = true;
        let mut path = root.to_path_buf();
        for part in rel.split('/') {
            if part.is_empty() || part == "." || part == ".." || part.contains('\\') {
                safe = false;
                break;
            }
            path.push(part);
        }
        if !safe {
            return Err("Сохранённый профиль Kiro содержит недопустимый путь.".into());
        }
        let bytes = B64.decode(data).map_err(|_| "Сохранённый профиль Kiro повреждён.".to_string())?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("Не удалось восстановить профиль Kiro: {e}"))?;
        }
        fs::write(&path, bytes).map_err(|e| format!("Не удалось восстановить профиль Kiro: {e}"))?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Kiro commands
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
pub struct Whoami {
    pub authenticated: bool,
    pub email: Option<String>,
}

pub async fn kiro_whoami(program: &str, env: &KiroEnv) -> Whoami {
    let out = match run_capture(program, &["whoami", "--format", "json"], &env.envs(), None, 25).await {
        Ok(out) => out,
        Err(_) => return Whoami { authenticated: false, email: None },
    };
    let first_json = out.stdout.lines().map(str::trim_start).find(|line| line.starts_with('{'));
    if let Some(line) = first_json {
        if let Ok(value) = serde_json::from_str::<Value>(line) {
            let account_null = value.get("account").map(Value::is_null).unwrap_or(false);
            let account_type = value.get("accountType").and_then(Value::as_str).unwrap_or("");
            let email = find_email(&value);
            let authenticated = out.success && !(account_null && account_type.is_empty() && email.is_none());
            return Whoami { authenticated, email };
        }
    }
    let combined = format!("{}\n{}", out.stdout, out.stderr);
    let lower = combined.to_lowercase();
    let email = find_email_from_text(&combined);
    let authenticated = out.success && !lower.contains("not logged in") && (lower.contains("logged in with") || lower.contains("authenticated") || email.is_some());
    Whoami { authenticated, email }
}

fn find_email(value: &Value) -> Option<String> {
    match value {
        Value::Object(map) => {
            for key in ["email", "mail", "emailAddress", "id_token_email"] {
                if let Some(found) = map.get(key).and_then(Value::as_str).map(str::trim).filter(|s| s.contains('@')) {
                    return Some(found.to_string());
                }
            }
            if let Some(account) = map.get("account") {
                if let Some(found) = find_email(account) {
                    return Some(found);
                }
            }
            for (_, child) in map {
                if child.is_object() {
                    if let Some(found) = find_email(child) {
                        return Some(found);
                    }
                }
            }
            None
        }
        Value::Array(items) => items.iter().find_map(find_email),
        _ => None,
    }
}

fn find_email_from_text(text: &str) -> Option<String> {
    static EMAIL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}").unwrap());
    EMAIL.find(text).map(|m| m.as_str().to_string())
}

pub fn valid_model_id(id: &str) -> bool {
    let len = id.len();
    if len == 0 || len > 96 {
        return false;
    }
    let lower = id.to_lowercase();
    if ["model", "name", "available", "default", "plan", "usage", "credits", "http"].contains(&lower.as_str()) {
        return false;
    }
    id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/' | ':'))
        && id.chars().any(|c| c.is_ascii_lowercase())
}

pub fn parse_plain_models(text: &str) -> Vec<ModelInfo> {
    let mut result = Vec::new();
    for raw_line in text.lines() {
        let line = raw_line.trim().trim_start_matches(['-', '*', '•', '|']).trim();
        if line.is_empty() {
            continue;
        }
        let lower = line.to_lowercase();
        if lower.starts_with("available") || lower.starts_with("model ") || lower.starts_with("models") || lower.starts_with("usage") || lower.starts_with("total") {
            continue;
        }
        let mut parts = line.splitn(2, |c: char| c.is_whitespace());
        let id = parts.next().unwrap_or("").trim_matches(|c| c == '`' || c == '|' || c == ',');
        let rest = parts.next().unwrap_or("").trim().trim_matches('|').trim();
        if !valid_model_id(id) {
            continue;
        }
        let mut label = rest.to_string();
        if label.is_empty() {
            label = id.to_string();
        }
        label = label.replace('|', " ");
        let label: String = label.chars().take(72).collect();
        if !result.iter().any(|m: &ModelInfo| m.id == id) {
            result.push(ModelInfo { id: id.to_string(), label });
        }
    }
    result
}

pub fn parse_kiro_models_json(text: &str) -> Vec<ModelInfo> {
    let mut result = Vec::new();
    let candidates = std::iter::once(text.trim()).chain(text.lines().map(str::trim).filter(|l| l.starts_with('{')));
    for candidate in candidates {
        if let Ok(value) = serde_json::from_str::<Value>(candidate) {
            let models = value.get("models").and_then(Value::as_array).or_else(|| value.pointer("/command/data/models").and_then(Value::as_array));
            if let Some(models) = models {
                for item in models {
                    let id = item.get("model_id").or_else(|| item.get("id")).or_else(|| item.get("modelId")).and_then(Value::as_str).unwrap_or("");
                    if id.is_empty() {
                        continue;
                    }
                    let label = item.get("model_name").or_else(|| item.get("name")).or_else(|| item.get("displayName")).and_then(Value::as_str).filter(|s| !s.is_empty()).unwrap_or(id);
                    if !result.iter().any(|m: &ModelInfo| m.id == id) {
                        result.push(ModelInfo { id: id.to_string(), label: label.chars().take(72).collect() });
                    }
                }
                if !result.is_empty() {
                    break;
                }
            }
        }
    }
    result
}

pub async fn kiro_models(program: &str, env: &KiroEnv) -> Result<Vec<ModelInfo>> {
    let envs = env.envs();
    let out = run_capture(program, &["chat", "--list-models", "--format", "json"], &envs, None, 30).await?;
    let models = parse_kiro_models_json(&out.stdout);
    if !models.is_empty() {
        return Ok(models);
    }
    let plain = run_capture(program, &["chat", "--list-models"], &envs, None, 30).await?;
    let models = parse_plain_models(&plain.stdout);
    if !models.is_empty() {
        return Ok(models);
    }
    let detail = first_nonempty(&[plain.stderr.as_str(), plain.stdout.as_str(), out.stderr.as_str(), out.stdout.as_str()]);
    Err(format!("Kiro не вернул список моделей. {}", truncate(&detail, 300)))
}

pub fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for next in chars.by_ref() {
                    if next.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn parse_number(raw: &str) -> Option<f64> {
    raw.trim().replace(',', ".").parse::<f64>().ok()
}

fn parse_iso_ms(raw: &str) -> Option<u64> {
    chrono::DateTime::parse_from_rfc3339(raw.trim()).ok().map(|d| d.timestamp_millis()).filter(|ms| *ms > 0).map(|ms| ms as u64)
}

fn kiro_reset_ms(date: &str) -> Option<u64> {
    let clean = date.trim();
    let today = Utc::now().date_naive();
    let parsed = if let Ok(d) = chrono::NaiveDate::parse_from_str(clean, "%Y-%m-%d") {
        d
    } else if let Ok(d) = chrono::NaiveDate::parse_from_str(clean, "%m/%d/%Y") {
        d
    } else if let Ok(d) = chrono::NaiveDate::parse_from_str(clean, "%m/%d") {
        let mut candidate = chrono::NaiveDate::from_ymd_opt(today.year(), d.month(), d.day())?;
        if candidate < today {
            candidate = chrono::NaiveDate::from_ymd_opt(today.year() + 1, d.month(), d.day())?;
        }
        candidate
    } else {
        return None;
    };
    let dt = parsed.and_hms_opt(23, 59, 59)?;
    Some(Utc.from_utc_datetime(&dt).timestamp_millis() as u64)
}

pub fn parse_kiro_usage(text: &str) -> Vec<QuotaWindow> {
    static CREDITS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)credits?\s*\(([\d.,]+)\s+of\s+([\d.,]+)").unwrap());
    static PERCENT_USED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)(\d+(?:[.,]\d+)?)\s*%\s*(?:used|of\s+(?:your\s+)?plan)").unwrap());
    static RESET: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)resets?\s+on\s+(\d{4}-\d{2}-\d{2}|\d{2}/\d{2}(?:/\d{4})?)").unwrap());
    static PLAN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)plan:\s*([^\n|]+)").unwrap());
    let clean = strip_ansi(text);
    let mut remaining: Option<f64> = None;
    if let Some(c) = CREDITS.captures(&clean) {
        if let (Some(used), Some(total)) = (parse_number(&c[1]), parse_number(&c[2])) {
            if total > 0.0 && used >= 0.0 {
                remaining = Some(((total - used) / total * 100.0).clamp(0.0, 100.0));
            }
        }
    }
    if remaining.is_none() {
        if let Some(c) = PERCENT_USED.captures(&clean) {
            if let Some(used) = parse_number(&c[1]) {
                remaining = Some((100.0 - used).clamp(0.0, 100.0));
            }
        }
    }
    let resets_at = RESET.captures(&clean).and_then(|c| kiro_reset_ms(&c[1]));
    let plan = PLAN.captures(&clean).map(|c| c[1].trim().trim_matches('|').trim().to_string()).or_else(|| clean.lines().next().and_then(|h| h.split('|').map(str::trim).find(|p| { let l = p.to_lowercase(); !p.is_empty() && p.len() < 40 && !l.starts_with("estimated") && !l.starts_with("resets") && !p.contains('%') }).map(str::to_string))).filter(|p| !p.is_empty() && p.len() < 40);
    if remaining.is_none() && resets_at.is_none() {
        return Vec::new();
    }
    let label = match plan {
        Some(plan) => format!("Кредиты · {plan}"),
        None => "Кредиты плана".to_string(),
    };
    let remaining_text = match remaining {
        Some(percent) => format!("{:.0}% осталось", percent),
        None => "Остаток не указан CLI".to_string(),
    };
    vec![QuotaWindow { group: "Kiro".into(), label, remaining_percent: remaining, remaining_text, resets_at }]
}

pub async fn kiro_usage(program: &str, env: &KiroEnv) -> Vec<QuotaWindow> {
    let args = ["chat", "--v2", "--no-interactive", "/usage"];
    match run_capture(program, &args, &env.envs(), None, 35).await {
        Ok(out) if out.success => parse_kiro_usage(&format!("{}\n{}", out.stdout, out.stderr)),
        _ => Vec::new(),
    }
}

// ---------------------------------------------------------------------------
// Antigravity credential slot (Windows Credential Manager)
// ---------------------------------------------------------------------------

pub mod agslot {
    use super::*;

    #[cfg(windows)]
    mod imp {
        use super::*;
        use std::ptr::null_mut;
        use windows_sys::Win32::Security::Credentials::{
            CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
        };

        pub const TARGET: &str = "gemini:antigravity";
        pub const USER: &str = "antigravity";
        const MAX_BLOB: usize = 2560;
        const ERROR_NOT_FOUND: i32 = 1168;

        fn wide(text: &str) -> Vec<u16> {
            text.encode_utf16().chain(std::iter::once(0)).collect()
        }

        fn is_not_found() -> bool {
            std::io::Error::last_os_error().raw_os_error() == Some(ERROR_NOT_FOUND)
        }

        pub fn read(_data_dir: &Path) -> Result<Option<String>> {
            let target = wide(TARGET);
            let mut ptr: *mut CREDENTIALW = null_mut();
            let ok = unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut ptr) };
            if ok == 0 {
                if is_not_found() {
                    return Ok(None);
                }
                return Err(format!("Windows Credential Manager: не удалось прочитать вход Antigravity (код {}).", std::io::Error::last_os_error().raw_os_error().unwrap_or(-1)));
            }
            if ptr.is_null() {
                return Ok(None);
            }
            let value = unsafe {
                let cred = &*ptr;
                let bytes = if cred.CredentialBlob.is_null() || cred.CredentialBlobSize == 0 {
                    &[][..]
                } else {
                    std::slice::from_raw_parts(cred.CredentialBlob, cred.CredentialBlobSize as usize)
                };
                let text = String::from_utf8_lossy(bytes).to_string();
                CredFree(ptr as *const core::ffi::c_void);
                text
            };
            Ok(Some(value))
        }

        pub fn write(_data_dir: &Path, value: &str) -> Result<()> {
            if value.is_empty() {
                return Err("Пустой вход Antigravity нельзя сохранить.".into());
            }
            if value.len() > MAX_BLOB {
                return Err(format!("Вход Antigravity больше лимита Windows Credential Manager ({MAX_BLOB} байт). Войдите через agy заново."));
            }
            let mut target = wide(TARGET);
            let mut user = wide(USER);
            let mut blob = value.as_bytes().to_vec();
            let credential = CREDENTIALW {
                Flags: 0,
                Type: CRED_TYPE_GENERIC,
                TargetName: target.as_mut_ptr(),
                Comment: null_mut(),
                LastWritten: unsafe { std::mem::zeroed() },
                CredentialBlobSize: blob.len() as u32,
                CredentialBlob: blob.as_mut_ptr(),
                Persist: CRED_PERSIST_LOCAL_MACHINE,
                AttributeCount: 0,
                Attributes: null_mut(),
                TargetAlias: null_mut(),
                UserName: user.as_mut_ptr(),
            };
            let ok = unsafe { CredWriteW(&credential, 0) };
            if ok == 0 {
                return Err(format!("Windows Credential Manager: не удалось записать вход Antigravity (код {}).", std::io::Error::last_os_error().raw_os_error().unwrap_or(-1)));
            }
            Ok(())
        }

        pub fn delete(_data_dir: &Path) -> Result<()> {
            let target = wide(TARGET);
            let ok = unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) };
            if ok == 0 && !is_not_found() {
                return Err(format!("Windows Credential Manager: не удалось очистить вход Antigravity (код {}).", std::io::Error::last_os_error().raw_os_error().unwrap_or(-1)));
            }
            Ok(())
        }
    }

    #[cfg(not(windows))]
    mod imp {
        use super::*;

        fn path(data_dir: &Path) -> PathBuf {
            data_dir.join("dev-ag-slot.json")
        }

        pub fn read(data_dir: &Path) -> Result<Option<String>> {
            let path = path(data_dir);
            if !path.exists() {
                return Ok(None);
            }
            fs::read_to_string(path).map(Some).map_err(|e| format!("Не удалось прочитать dev-слот Antigravity: {e}"))
        }

        pub fn write(data_dir: &Path, value: &str) -> Result<()> {
            fs::create_dir_all(data_dir).map_err(|e| e.to_string())?;
            fs::write(path(data_dir), value).map_err(|e| format!("Не удалось записать dev-слот Antigravity: {e}"))
        }

        pub fn delete(data_dir: &Path) -> Result<()> {
            let path = path(data_dir);
            if path.exists() {
                let _ = fs::remove_file(path);
            }
            Ok(())
        }
    }

    pub fn read(data_dir: &Path) -> Result<Option<String>> {
        imp::read(data_dir)
    }

    pub fn write(data_dir: &Path, value: &str) -> Result<()> {
        imp::write(data_dir, value)
    }

    pub fn delete(data_dir: &Path) -> Result<()> {
        imp::delete(data_dir)
    }
}

pub fn decode_ag_credential(raw: &str) -> String {
    if let Some(rest) = raw.trim().strip_prefix("go-keyring-base64:") {
        if let Ok(bytes) = B64.decode(rest.trim()) {
            if let Ok(text) = String::from_utf8(bytes) {
                return text;
            }
        }
    }
    raw.trim().to_string()
}

pub fn ag_credential_valid(raw: &str) -> bool {
    let raw = decode_ag_credential(raw);
    let Ok(value) = serde_json::from_str::<Value>(&raw) else { return false };
    let token = value.get("token").unwrap_or(&value);
    let nonempty = |key: &str| token.get(key).and_then(Value::as_str).map(|s| !s.is_empty()).unwrap_or(false);
    nonempty("access_token") || nonempty("refresh_token")
}

fn jwt_email(token: &str) -> Option<String> {
    let payload = token.split('.').nth(1)?;
    let bytes = B64URL.decode(payload).ok()?;
    let value: Value = serde_json::from_slice(&bytes).ok()?;
    for key in ["email", "preferred_username", "upn"] {
        if let Some(found) = value.get(key).and_then(Value::as_str).filter(|s| s.contains('@')) {
            return Some(found.to_string());
        }
    }
    None
}

pub fn ag_email(raw: &str) -> Option<String> {
    let decoded = decode_ag_credential(raw);
    let value: Value = serde_json::from_str(&decoded).ok()?;
    if let Some(found) = find_email(&value) {
        return Some(found);
    }
    for token in [value.get("id_token"), value.get("idToken"), value.pointer("/token/id_token")] {
        if let Some(found) = token.and_then(Value::as_str).and_then(jwt_email) {
            return Some(found);
        }
    }
    None
}

pub async fn ag_models(program: &str) -> Result<Vec<ModelInfo>> {
    let out = run_capture(program, &["models", "--output-format", "json"], &[], None, 25).await?;
    let mut models = parse_kiro_models_json(&out.stdout);
    if models.is_empty() {
        models = parse_ag_models_json(&out.stdout);
    }
    if !models.is_empty() {
        return Ok(models);
    }
    let plain = run_capture(program, &["models"], &[], None, 25).await?;
    let models = parse_plain_models(&plain.stdout);
    if !models.is_empty() {
        return Ok(models);
    }
    let detail = first_nonempty(&[plain.stderr.as_str(), plain.stdout.as_str(), out.stderr.as_str(), out.stdout.as_str()]);
    Err(format!("Antigravity не вернул список моделей. {}", truncate(&detail, 300)))
}

fn parse_ag_models_json(text: &str) -> Vec<ModelInfo> {
    let mut result = Vec::new();
    for line in std::iter::once(text.trim()).chain(text.lines().map(str::trim).filter(|l| l.starts_with('{'))) {
        let Ok(value) = serde_json::from_str::<Value>(line) else { continue };
        let models = value.pointer("/command/data/models").and_then(Value::as_array).or_else(|| value.get("models").and_then(Value::as_array)).or_else(|| value.get("availableModels").and_then(Value::as_array));
        let Some(models) = models else { continue };
        for item in models {
            let id = item.get("id").or_else(|| item.get("modelId")).or_else(|| item.get("model_id")).and_then(Value::as_str).unwrap_or("");
            if id.is_empty() {
                continue;
            }
            let label = item.get("label").or_else(|| item.get("name")).or_else(|| item.get("displayName")).and_then(Value::as_str).filter(|s| !s.is_empty()).unwrap_or(id);
            if !result.iter().any(|m: &ModelInfo| m.id == id) {
                result.push(ModelInfo { id: id.to_string(), label: label.chars().take(72).collect() });
            }
        }
        if !result.is_empty() {
            break;
        }
    }
    result
}

pub fn parse_ag_usage(raw: &str) -> Vec<QuotaWindow> {
    let Ok(value) = serde_json::from_str::<Value>(raw) else { return Vec::new() };
    if value.get("status").and_then(Value::as_str).map(|s| s != "SUCCESS").unwrap_or(false) {
        return Vec::new();
    }
    let mut windows = Vec::new();
    if let Some(groups) = value.pointer("/command/data/groups").and_then(Value::as_array) {
        for group in groups {
            let group_name = group.get("name").and_then(Value::as_str).unwrap_or("Antigravity").to_string();
            let Some(buckets) = group.get("buckets").and_then(Value::as_array) else { continue };
            for bucket in buckets {
                let label = bucket.get("name").and_then(Value::as_str).unwrap_or("Лимит").to_string();
                let fraction = bucket.get("remaining_fraction").and_then(Value::as_f64);
                let remaining_percent = fraction.map(|f| (f * 100.0).clamp(0.0, 100.0));
                let resets_at = bucket.get("reset_time").and_then(Value::as_str).and_then(parse_iso_ms);
                let remaining_text = match remaining_percent {
                    Some(p) => format!("{p:.0}% осталось"),
                    None => "Остаток не указан CLI".to_string(),
                };
                windows.push(QuotaWindow { group: group_name.clone(), label, remaining_percent, remaining_text, resets_at });
            }
        }
    }
    if windows.is_empty() {
        if let Some(response) = value.get("response").and_then(Value::as_str) {
            for line in response.lines() {
                let cols: Vec<&str> = line.split('\t').collect();
                if cols.len() >= 3 {
                    let percent = cols[2].trim().trim_end_matches('%').parse::<f64>().ok().map(|p| p.clamp(0.0, 100.0));
                    let resets_at = cols.get(3).and_then(|s| parse_iso_ms(s));
                    windows.push(QuotaWindow {
                        group: cols[0].trim().to_string(),
                        label: cols[1].trim().to_string(),
                        remaining_percent: percent,
                        remaining_text: cols[2].trim().to_string(),
                        resets_at,
                    });
                }
            }
        }
    }
    windows
}

pub async fn ag_usage(program: &str) -> Vec<QuotaWindow> {
    if let Ok(out) = run_capture(program, &["usage", "--json"], &[], None, 30).await {
        if out.success {
            let windows = parse_ag_usage(&out.stdout);
            if !windows.is_empty() {
                return windows;
            }
        }
    }
    if let Ok(out) = run_capture(program, &["-p", "/usage", "--output-format", "json"], &[], None, 35).await {
        if out.success {
            return parse_ag_usage(&out.stdout);
        }
    }
    Vec::new()
}

// ---------------------------------------------------------------------------
// Streaming task execution
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
pub struct Failure {
    pub kind: String,
    pub message: String,
}

pub struct RunOutcome {
    pub success: bool,
    pub text: String,
    pub actions: Vec<String>,
    pub conversation_id: Option<String>,
    pub exit_code: Option<i32>,
    pub canceled: bool,
    pub timed_out: bool,
    pub failure: Option<Failure>,
}

#[derive(Default)]
struct StreamState {
    text: String,
    final_text: Option<String>,
    final_status: Option<String>,
    error_type: Option<String>,
    retry_type: Option<String>,
    error_message: Option<String>,
    actions: Vec<String>,
    conversation_id: Option<String>,
    saw_result: bool,
}

struct StreamResult {
    state: StreamState,
    exit_code: Option<i32>,
    stderr_tail: String,
    canceled: bool,
    timed_out: bool,
    spawn_error: Option<String>,
}

fn emit_text(tx: &Channel<Value>, task_id: &str, delta: &str) {
    if delta.is_empty() {
        return;
    }
    let _ = tx.send(json!({"type":"text_delta","taskId":task_id,"text":delta}));
}

fn emit_activity(tx: &Channel<Value>, task_id: &str, title: &str, detail: &str) {
    let _ = tx.send(json!({"type":"activity","taskId":task_id,"title":title,"detail":detail}));
}

fn value_detail(value: &Value, max: usize) -> String {
    fn pick(value: &Value, depth: u8) -> Option<String> {
        if depth > 4 {
            return None;
        }
        match value {
            Value::Object(map) => {
                for key in ["CommandLine", "command", "cmd", "path", "file_path", "filePath", "AbsolutePath", "TargetFile", "query", "pattern", "url", "description", "title"] {
                    if let Some(found) = map.get(key).and_then(Value::as_str).filter(|s| !s.trim().is_empty()) {
                        return Some(found.trim().to_string());
                    }
                }
                for (_, child) in map {
                    if let Some(found) = pick(child, depth + 1) {
                        return Some(found);
                    }
                }
                None
            }
            Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
            _ => None,
        }
    }
    pick(value, 0).map(|s| truncate(&s, max)).unwrap_or_default()
}

fn process_kiro_line(line: &str, state: &mut StreamState, tx: &Channel<Value>, task_id: &str) {
    let Ok(event) = serde_json::from_str::<Value>(line.trim()) else { return };
    let kind = event.get("type").and_then(Value::as_str).unwrap_or("");
    let data = event.get("data").unwrap_or(&Value::Null);
    match kind {
        "sessionUpdate" => {
            if let Some(session) = data.get("sessionId").and_then(Value::as_str) {
                state.conversation_id = Some(session.to_string());
            }
            let update = data.get("update").unwrap_or(&Value::Null);
            let update_kind = update.get("sessionUpdate").and_then(Value::as_str).unwrap_or("");
            match update_kind {
                "agent_message_chunk" => {
                    if let Some(text) = update.pointer("/content/text").and_then(Value::as_str) {
                        state.text.push_str(text);
                        emit_text(tx, task_id, text);
                    }
                }
                "tool_call" => {
                    let title = update.get("title").and_then(Value::as_str).filter(|s| !s.trim().is_empty()).unwrap_or("Инструмент Kiro");
                    let detail = value_detail(update.get("rawInput").unwrap_or(&Value::Null), 220);
                    let entry = if detail.is_empty() { title.to_string() } else { format!("{title}: {detail}") };
                    if !state.actions.iter().any(|a| a == &entry) {
                        state.actions.push(entry);
                    }
                    emit_activity(tx, task_id, title, &detail);
                }
                "tool_call_update" => {
                    if let Some(status) = update.get("status").and_then(Value::as_str) {
                        if status != "in_progress" && status != "pending" {
                            let title = update.get("title").and_then(Value::as_str).unwrap_or("Инструмент Kiro");
                            emit_activity(tx, task_id, &format!("{title}: {status}"), "");
                        }
                    }
                }
                _ => {}
            }
        }
        "runStarted" => {
            if let Some(session) = data.get("sessionId").and_then(Value::as_str) {
                state.conversation_id = Some(session.to_string());
            }
        }
        "runFinished" => {
            state.saw_result = true;
            if let Some(session) = data.get("sessionId").and_then(Value::as_str) {
                state.conversation_id = Some(session.to_string());
            }
            if let Some(text) = data.get("finalText").and_then(Value::as_str) {
                state.final_text = Some(text.to_string());
            }
            if let Some(status) = data.get("status").and_then(Value::as_str) {
                state.final_status = Some(status.to_string());
            }
        }
        "runError" => {
            state.saw_result = true;
            state.error_type = data.get("errorType").and_then(Value::as_str).map(str::to_string).or(state.error_type.take());
            state.retry_type = data.get("retryErrorType").and_then(Value::as_str).map(str::to_string).or(state.retry_type.take());
            let message = data.get("message").and_then(Value::as_str).unwrap_or("Kiro завершил задачу с ошибкой.");
            state.error_message = Some(message.to_string());
            state.final_status = Some("error".into());
        }
        _ => {}
    }
}

fn process_ag_line(line: &str, state: &mut StreamState, tx: &Channel<Value>, task_id: &str) {
    let Ok(event) = serde_json::from_str::<Value>(line.trim()) else { return };
    let kind = event.get("event").and_then(Value::as_str).unwrap_or("");
    match kind {
        "init" => {
            if let Some(id) = event.get("conversation_id").and_then(Value::as_str) {
                state.conversation_id = Some(id.to_string());
            }
        }
        "step_update" => {
            let Some(step) = event.get("step_update") else { return };
            let step_type = step.get("step_type").and_then(Value::as_str).unwrap_or("");
            let step_state = step.get("state").and_then(Value::as_str).unwrap_or("");
            if step_type == "agent_response" {
                if let Some(text) = step.get("text_delta").and_then(Value::as_str) {
                    state.text.push_str(text);
                    emit_text(tx, task_id, text);
                }
            } else if step_type == "tool" && step_state == "DONE" {
                let title = step.get("tool_name").and_then(Value::as_str).unwrap_or("Инструмент Antigravity");
                let info = step.get("tool_info").unwrap_or(&Value::Null);
                let detail = value_detail(info.get("parameters").unwrap_or(info), 220);
                let failed = info.get("error").map(|e| !e.is_null()).unwrap_or(false);
                let entry = if detail.is_empty() { title.to_string() } else { format!("{title}: {detail}") };
                if !state.actions.iter().any(|a| a == &entry) {
                    state.actions.push(entry);
                }
                emit_activity(tx, task_id, title, &if failed { format!("ошибка: {detail}") } else { detail });
            }
        }
        "result" => {
            state.saw_result = true;
            let Some(result) = event.get("result") else { return };
            if let Some(id) = result.get("conversation_id").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                state.conversation_id = Some(id.to_string());
            }
            if let Some(text) = result.get("response").and_then(Value::as_str) {
                state.final_text = Some(text.to_string());
            }
            if let Some(status) = result.get("status").and_then(Value::as_str) {
                state.final_status = Some(status.to_string());
            }
            if let Some(error) = result.get("error").and_then(Value::as_str).filter(|s| !s.trim().is_empty()) {
                state.error_message = Some(error.to_string());
            }
        }
        _ => {}
    }
}

#[allow(clippy::too_many_arguments)]
async fn stream_cli<F>(
    program: &str,
    args: &[String],
    envs: &[(String, String)],
    cwd: &Path,
    stdin_data: Option<String>,
    cancel: Arc<AtomicBool>,
    task_id: &str,
    tx: &Channel<Value>,
    mut on_line: F,
) -> StreamResult
where
    F: FnMut(&str, &mut StreamState, &Channel<Value>, &str),
{
    let mut state = StreamState::default();
    let mut cmd = Command::new(program);
    cmd.args(args)
        .current_dir(cwd)
        .stdin(if stdin_data.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    for (key, value) in envs {
        cmd.env(key, value);
    }
    no_window(&mut cmd);
    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(e) => {
            return StreamResult {
                state,
                exit_code: None,
                stderr_tail: String::new(),
                canceled: false,
                timed_out: false,
                spawn_error: Some(format!("Не удалось запустить {program}: {e}")),
            };
        }
    };
    if let Some(data) = stdin_data {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = tokio::time::timeout(Duration::from_secs(20), async {
                let _ = stdin.write_all(data.as_bytes()).await;
                let _ = stdin.shutdown().await;
            })
            .await;
        }
    }
    let (line_tx, mut line_rx) = tokio::sync::mpsc::unbounded_channel::<(bool, String)>();
    if let Some(stdout) = child.stdout.take() {
        let sender = line_tx.clone();
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if sender.send((true, line)).is_err() {
                    break;
                }
            }
        });
    }
    if let Some(stderr) = child.stderr.take() {
        let sender = line_tx.clone();
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if sender.send((false, line)).is_err() {
                    break;
                }
            }
        });
    }
    drop(line_tx);

    let started = Instant::now();
    let max_duration = Duration::from_secs(45 * 60);
    let mut exit_code: Option<i32> = None;
    let mut stderr_tail: VecDeque<String> = VecDeque::new();
    let mut canceled = false;
    let mut timed_out = false;
    let mut rx_open = true;
    loop {
        tokio::select! {
            message = line_rx.recv(), if rx_open => {
                match message {
                    Some((true, line)) => on_line(&line, &mut state, tx, task_id),
                    Some((false, line)) => {
                        stderr_tail.push_back(line);
                        while stderr_tail.len() > 50 { stderr_tail.pop_front(); }
                    }
                    None => rx_open = false,
                }
            }
            _ = tokio::time::sleep(Duration::from_millis(200)) => {
                if cancel.load(Ordering::SeqCst) {
                    canceled = true;
                    let _ = child.kill().await;
                    let _ = child.wait().await;
                    break;
                }
                if started.elapsed() > max_duration {
                    timed_out = true;
                    let _ = child.kill().await;
                    let _ = child.wait().await;
                    break;
                }
                match child.try_wait() {
                    Ok(Some(status)) => {
                        exit_code = status.code();
                        break;
                    }
                    Ok(None) => {}
                    Err(_) => break,
                }
            }
        }
    }
    if exit_code.is_some() {
        tokio::time::sleep(Duration::from_millis(350)).await;
        while let Ok((is_stdout, line)) = line_rx.try_recv() {
            if is_stdout {
                on_line(&line, &mut state, tx, task_id);
            } else {
                stderr_tail.push_back(line);
                while stderr_tail.len() > 50 {
                    stderr_tail.pop_front();
                }
            }
        }
    }
    StreamResult {
        state,
        exit_code,
        stderr_tail: stderr_tail.into_iter().collect::<Vec<_>>().join("\n"),
        canceled,
        timed_out,
        spawn_error: None,
    }
}

static AUTH_TYPES: &[&str] = &[
    "unauthorized", "unauthenticated", "accessdenied", "invalidgrant", "invalidtoken", "expiredtoken",
    "tokenexpired", "notauthorized", "authentication", "credentials", "invalididentitytoken",
];
static LIMIT_TYPES: &[&str] = &["throttl", "toomanyrequests", "ratelimit", "quota", "limitexceeded", "toomanyrequestsexception", "servicequota", "insufficientcredits", "usagelimit"];
static LIMIT_WORDS: &[&str] = &[
    "too many requests", "rate limit", "ratelimit", "quota", "limit reached", "limit exceeded", "limit has been reached",
    "exceeded your", "exceeded the", "out of credits", "insufficient credits", "insufficient balance", "no credits",
    "weekly limit", "five hour limit", "5-hour limit", "usage limit", "credits exhausted", "credit limit", "429",
];
static AUTH_WORDS: &[&str] = &[
    "not logged in", "login required", "authentication required", "authentication failed", "authentication expired",
    "unauthorized", "not authorized", "access denied", "invalid api key", "token expired", "token has expired",
    "expired token", "refresh token", "session expired", "re-authenticate", "reauthenticate", "please sign in", "401 ",
];

/// Classifies a CLI failure. Rate limits and exhausted quotas auto-switch. Auth errors exclude the account
/// until the owner signs in again. All other failures pause the task without switching accounts.
pub fn classify_failure(_provider: &str, error_type: &str, retry_type: &str, message: &str) -> Failure {
    let types = format!("{} {}", error_type, retry_type).to_lowercase();
    let message_clean = strip_ansi(message);
    let lower = message_clean.to_lowercase();
    let auth_type = AUTH_TYPES.iter().any(|word| types.contains(word));
    let limit_type = LIMIT_TYPES.iter().any(|word| types.contains(word));
    let auth_word = AUTH_WORDS.iter().any(|word| lower.contains(word));
    let limit_word = LIMIT_WORDS.iter().any(|word| lower.contains(word));
    let kind = if auth_type || (auth_word && !limit_type) {
        "auth"
    } else if limit_type || limit_word {
        let rate = types.contains("throttl") || types.contains("toomanyrequests") || types.contains("ratelimit")
            || lower.contains("too many requests") || lower.contains("rate limit") || lower.contains("429");
        let quota = types.contains("quota") || lower.contains("quota") || lower.contains("credits") || lower.contains("limit reached") || lower.contains("weekly limit") || lower.contains("five hour limit");
        if rate && !quota {
            "rate_limit"
        } else {
            "quota"
        }
    } else {
        "other"
    };
    Failure { kind: kind.to_string(), message: truncate(message_clean.trim(), 700) }
}

fn first_nonempty(values: &[&str]) -> String {
    values.iter().map(|s| s.trim()).find(|s| !s.is_empty()).unwrap_or("").to_string()
}

fn truncate(text: &str, max: usize) -> String {
    let text = text.trim();
    if text.chars().count() <= max {
        return text.to_string();
    }
    let mut out: String = text.chars().take(max).collect();
    out.push('…');
    out
}

#[allow(clippy::too_many_arguments)]
pub async fn run_kiro_task(
    program: &str,
    env: &KiroEnv,
    model: &str,
    prompt: &str,
    cwd: &Path,
    allow_tools: bool,
    cancel: Arc<AtomicBool>,
    task_id: &str,
    tx: &Channel<Value>,
) -> RunOutcome {
    let mut args: Vec<String> = vec![
        "chat".into(), "--v3".into(), "--no-interactive".into(), "--model".into(), model.into(),
        "--output-format".into(), "stream-json".into(), "--trust-workspace".into(),
    ];
    if allow_tools {
        args.push("--trust-all-tools".into());
    }
    let result = stream_cli(program, &args, &env.envs(), cwd, Some(prompt.to_string()), cancel, task_id, tx, process_kiro_line).await;
    finalize_outcome(result)
}

#[allow(clippy::too_many_arguments)]
pub async fn run_ag_task(
    program: &str,
    model: &str,
    prompt: &str,
    cwd: &Path,
    allow_tools: bool,
    cancel: Arc<AtomicBool>,
    task_id: &str,
    tx: &Channel<Value>,
) -> RunOutcome {
    let mut args: Vec<String> = vec![
        "--input-format".into(), "stream-json".into(), "--output-format".into(), "stream-json".into(),
        "--model".into(), model.into(),
    ];
    if allow_tools {
        args.push("--dangerously-skip-permissions".into());
    } else {
        args.push("--mode".into());
        args.push("default".into());
    }
    let stdin_data = json!({"event":"user","message":{"content":prompt}}).to_string() + "\n";
    let result = stream_cli(program, &args, &[], cwd, Some(stdin_data), cancel, task_id, tx, process_ag_line).await;
    finalize_outcome(result)
}

fn finalize_outcome(result: StreamResult) -> RunOutcome {
    let StreamResult { mut state, exit_code, stderr_tail, canceled, timed_out, spawn_error } = result;
    let text = state.final_text.clone().unwrap_or_else(|| state.text.clone());
    let actions = std::mem::take(&mut state.actions);
    if canceled {
        return RunOutcome { success: false, text, actions, conversation_id: state.conversation_id, exit_code, canceled: true, timed_out: false, failure: None };
    }
    let status = state.final_status.clone().unwrap_or_default().to_lowercase();
    let status_bad = state.saw_result && !status.is_empty() && !matches!(status.as_str(), "success" | "completed" | "ok" | "end_turn");
    let has_error = spawn_error.is_some() || timed_out || state.error_type.is_some() || state.retry_type.is_some()
        || state.error_message.as_ref().map(|m| !m.trim().is_empty()).unwrap_or(false) || status_bad || exit_code != Some(0);
    if !has_error {
        return RunOutcome { success: true, text, actions, conversation_id: state.conversation_id, exit_code, canceled: false, timed_out: false, failure: None };
    }
    let mut message = state.error_message.clone().unwrap_or_default();
    if message.trim().is_empty() {
        message = first_nonempty(&[stderr_tail.as_str()]);
    }
    if message.trim().is_empty() {
        message = match (spawn_error, timed_out, exit_code) {
            (Some(e), _, _) => e,
            (_, true, _) => "CLI не завершил задачу за 45 минут и был остановлен.".to_string(),
            (_, _, Some(code)) => format!("CLI завершился с кодом {code} без пояснения."),
            _ => "CLI завершился с неизвестной ошибкой.".to_string(),
        };
    } else if let Some(code) = exit_code {
        if !matches!(code, 0) {
            message = format!("{message}\n(код выхода {code})");
        }
    }
    let failure = classify_failure("", state.error_type.as_deref().unwrap_or(""), state.retry_type.as_deref().unwrap_or(""), &message);
    RunOutcome { success: false, text, actions, conversation_id: state.conversation_id, exit_code, canceled: false, timed_out, failure: Some(failure) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_kiro_usage_text() {
        let sample = "Estimated Usage | resets on 2026-06-01 | KIRO PRO\nCredits (16.01 of 1000 covered in plan)\n█████ 1% used\n";
        let windows = parse_kiro_usage(sample);
        assert_eq!(windows.len(), 1);
        let percent = windows[0].remaining_percent.unwrap();
        assert!(percent > 98.0 && percent < 99.0);
        assert!(windows[0].label.contains("KIRO PRO"));
        assert!(windows[0].resets_at.is_some());
    }

    #[test]
    fn parses_antigravity_usage_json() {
        let sample = r#"{"status":"SUCCESS","command":{"data":{"groups":[{"name":"Gemini Models","buckets":[{"name":"Weekly Limit Remaining","remaining_fraction":0.4327,"reset_time":"2026-12-20T06:54:52Z"},{"name":"Five Hour Limit Remaining","remaining_fraction":0.0,"reset_time":"2026-12-15T20:37:12Z"}]}]}}}"#;
        let windows = parse_ag_usage(sample);
        assert_eq!(windows.len(), 2);
        assert!((windows[0].remaining_percent.unwrap() - 43.27).abs() < 0.1);
        assert!(windows[0].resets_at.is_some());
        assert_eq!(windows[1].remaining_percent, Some(0.0));
    }

    #[test]
    fn classifies_limits_and_auth() {
        assert_eq!(classify_failure("kiro", "ThrottlingException", "THROTTLING", "Too many requests").kind, "rate_limit");
        assert_eq!(classify_failure("kiro", "UnauthorizedException", "", "token expired").kind, "auth");
        assert_eq!(classify_failure("antigravity", "", "", "ERROR: quota exceeded").kind, "quota");
        assert_eq!(classify_failure("kiro", "", "", "file not found").kind, "other");
    }

    #[test]
    fn parses_plain_model_table() {
        let sample = "gemini-4-neon-xhigh           Gemini 4 Neon (XHigh)\ngemini-4-neon-medium          Gemini 4 Neon (Medium)\n";
        let models = parse_plain_models(sample);
        assert_eq!(models.len(), 2);
        assert_eq!(models[0].id, "gemini-4-neon-xhigh");
        assert_eq!(models[0].label, "Gemini 4 Neon (XHigh)");
    }

    #[test]
    fn parses_kiro_json_models() {
        let sample = r#"{"models":[{"model_name":"auto","model_id":"auto"},{"model_name":"Claude Sonnet","model_id":"claude-sonnet-4.5"}],"default_model":"auto"}"#;
        let models = parse_kiro_models_json(sample);
        assert_eq!(models.len(), 2);
        assert_eq!(models[1].id, "claude-sonnet-4.5");
    }
}
