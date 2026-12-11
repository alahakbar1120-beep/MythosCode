use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{oneshot, Mutex};

pub type KiroResult<T> = std::result::Result<T, String>;
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/* One real Kiro CLI process and its JSON-RPC 2.0 channel over stdin/stdout.
   Nothing here reads or copies Kiro credentials: the CLI owns the sign-in. */
#[derive(Default)]
pub struct SessionTotals {
    pub credits: f64,
    pub turns: u32,
    pub last_turn: f64,
    pub context_pct: Option<f64>,
    pub last_turn_ms: Option<u64>,
}

pub struct Acp {
    pub path: String,
    pub version: String,
    pub child: Mutex<Child>,
    pub stdin: Mutex<ChildStdin>,
    pub next_id: AtomicU64,
    pub pending: Mutex<HashMap<u64, oneshot::Sender<KiroResult<Value>>>>,
    pub waiting: Mutex<HashMap<String, oneshot::Sender<Value>>>,
    pub credits: Mutex<HashMap<String, SessionTotals>>,
}

/* The outer state uses std locks: a command takes it, clones the handle and
   drops the guard before it waits on the process. */
pub struct KiroState(pub StdMutex<Option<Arc<Acp>>>, pub StdMutex<Option<Value>>);

impl Default for KiroState {
    fn default() -> Self {
        KiroState(StdMutex::new(None), StdMutex::new(None))
    }
}

fn trace(app: &AppHandle, frame: &Value) {
    let Ok(dir) = app.path().app_data_dir() else { return };
    let dir = dir.join("kiro");
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    use std::io::Write;
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("acp-trace.jsonl"))
    {
        let line = json!({"at": now_ms(), "frame": frame}).to_string();
        let _ = writeln!(file, "{line}");
    }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn emit(app: &AppHandle, event: &str, payload: Value) {
    let _ = app.emit(event, payload);
}

async fn write_frame(acp: &Acp, frame: &Value) -> KiroResult<()> {
    let mut stdin = acp.stdin.lock().await;
    stdin
        .write_all((frame.to_string() + "\n").as_bytes())
        .await
        .map_err(err)?;
    stdin.flush().await.map_err(err)
}

async fn notify_frame(acp: &Acp, method: &str, params: Value) -> KiroResult<()> {
    write_frame(acp, &json!({"jsonrpc": "2.0", "method": method, "params": params})).await
}

async fn call(acp: &Acp, method: &str, params: Value, timeout: Duration) -> KiroResult<Value> {
    let id = acp.next_id.fetch_add(1, Ordering::SeqCst) + 1;
    let (tx, rx) = oneshot::channel();
    acp.pending.lock().await.insert(id, tx);
    let frame = json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params});
    if let Err(e) = write_frame(acp, &frame).await {
        acp.pending.lock().await.remove(&id);
        return Err(e);
    }
    match tokio::time::timeout(timeout, rx).await {
        Ok(Ok(value)) => value,
        Ok(Err(_)) => Err("The Kiro ACP process stopped before it answered.".to_string()),
        Err(_) => {
            acp.pending.lock().await.remove(&id);
            Err(format!(
                "Kiro did not answer {} within {} seconds.",
                method,
                timeout.as_secs()
            ))
        }
    }
}

/* Credits arrive only as a Kiro notification: meteringUsage with unit
   "credit". Sum is kept per session; the turn value is replaced each time. */
/* Credits for this CLI version arrive inside session/update notifications:
   _meta.kiro.promptTurnSummaries per turn and _meta.kiro.credits per session.
   The older _kiro.dev/metadata shape is still accepted as a fallback. */
async fn record_metadata(acp: &Acp, app: &AppHandle, params: &Value) {
    record_metering(acp, app, params, 0.0, None, None, true).await;
}

async fn record_metering(
    acp: &Acp,
    app: &AppHandle,
    params: &Value,
    direct_turn: f64,
    context_pct: Option<f64>,
    duration_ms: Option<u64>,
    is_turn: bool,
) {
    let session = params
        .get("sessionId")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let mut turn = direct_turn;
    if let Some(items) = params.get("meteringUsage").and_then(Value::as_array) {
        for item in items {
            let unit = item.get("unit").and_then(Value::as_str).unwrap_or("");
            if unit != "credit" && unit != "credits" {
                continue;
            }
            if let Some(value) = item.get("value").and_then(Value::as_f64) {
                turn += value;
            }
        }
    }
    let snapshot = {
        let mut map = acp.credits.lock().await;
        let entry = map.entry(session.clone()).or_default();
        if turn > 0.0 && is_turn {
            entry.credits += turn;
            entry.last_turn = turn;
            entry.turns += 1;
        }
        if let Some(value) = context_pct {
            entry.context_pct = Some(value);
        }
        if let Some(duration) = duration_ms {
            entry.last_turn_ms = Some(duration);
        }
        json!({
            "sessionId": session,
            "turnCredits": turn,
            "sessionCredits": entry.credits,
            "turns": entry.turns,
            "contextUsagePercentage": entry.context_pct,
            "turnDurationMs": entry.last_turn_ms,
            "source": "kiro-metadata"
        })
    };
    emit(app, "kiro://credits", snapshot);
}

/* One session/update payload. Credits live in _meta.kiro on this CLI version;
   context usage is a plain percentage, so the meter ratio is that number. */
async fn record_update_metering(acp: &Acp, app: &AppHandle, params: &Value) {
    let kiro = params
        .pointer("/update/_meta/kiro")
        .cloned()
        .unwrap_or(Value::Null);
    if kiro.is_null() {
        return;
    }
    let context = kiro
        .pointer("/contextUsage/usagePercentage")
        .and_then(Value::as_f64);
    let duration = kiro.get("elapsedTime").and_then(Value::as_u64);
    let mut turn = 0.0f64;
    if let Some(items) = kiro.get("promptTurnSummaries").and_then(Value::as_array) {
        for item in items {
            let unit = item.get("unit").and_then(Value::as_str).unwrap_or("");
            if unit != "credit" && unit != "credits" {
                continue;
            }
            if let Some(value) = item.get("usage").and_then(Value::as_f64) {
                turn += value;
            }
        }
    }
    if turn > 0.0 {
        record_metering(acp, app, params, turn, context, duration, true).await;
        return;
    }
    if context.is_some() {
        record_metering(acp, app, params, 0.0, context, duration, false).await;
    }
}

fn spawn_reader(acp: Arc<Acp>, app: AppHandle, stdout: tokio::process::ChildStdout) {
    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        loop {
            let line = match lines.next_line().await {
                Ok(Some(line)) => line,
                Ok(None) => break,
                Err(_) => break,
            };
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let frame: Value = match serde_json::from_str(trimmed) {
                Ok(value) => value,
                Err(_) => {
                    emit(&app, "kiro://stderr", json!({"text": trimmed}));
                    continue;
                }
            };
            trace(&app, &frame);
            let method = frame.get("method").and_then(Value::as_str).unwrap_or("");
            let id = frame.get("id").cloned();
            if !method.is_empty() && id.is_none() {
                let params = frame.get("params").cloned().unwrap_or(Value::Null);
                match method {
                    "session/update" => {
                        record_update_metering(&acp, &app, &params).await;
                        emit(&app, "kiro://update", params);
                    }
                    "_kiro.dev/metadata" => record_metadata(&acp, &app, &params).await,
                    "session/notification" => emit(&app, "kiro://update", params),
                    _ => emit(
                        &app,
                        "kiro://notice",
                        json!({"method": method, "params": params}),
                    ),
                }
                continue;
            }
            if !method.is_empty() {
                /* Agent to client request, for example session/request_permission. */
                let key = match &id {
                    Some(Value::Number(n)) => n.to_string(),
                    Some(Value::String(s)) => s.clone(),
                    _ => String::new(),
                };
                let (tx, rx) = oneshot::channel();
                acp.waiting.lock().await.insert(key.clone(), tx);
                emit(
                    &app,
                    "kiro://request",
                    json!({"requestId": key, "method": method, "params": frame.get("params").cloned().unwrap_or(Value::Null)}),
                );
                let answer = tokio::time::timeout(Duration::from_secs(1800), rx).await;
                acp.waiting.lock().await.remove(&key);
                let reply = match answer {
                    Ok(Ok(value)) => json!({"jsonrpc": "2.0", "id": id, "result": value}),
                    _ => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": {"code": -32601, "message": "The client did not answer this request."}
                    }),
                };
                trace(&app, &reply);
                if write_frame(&acp, &reply).await.is_err() {
                    break;
                }
                continue;
            }
            if let Some(id) = id {
                let key = match id {
                    Value::Number(n) => n.as_u64(),
                    Value::String(s) => s.parse::<u64>().ok(),
                    _ => None,
                };
                if let Some(n) = key {
                    if let Some(tx) = acp.pending.lock().await.remove(&n) {
                        let outcome = if let Some(error) = frame.get("error") {
                            let message = error
                                .get("message")
                                .and_then(Value::as_str)
                                .unwrap_or("Kiro returned an error");
                            let code = error.get("code").and_then(Value::as_i64).unwrap_or(0);
                            Err(format!("{message} (code {code})"))
                        } else {
                            Ok(frame.get("result").cloned().unwrap_or(Value::Null))
                        };
                        let _ = tx.send(outcome);
                    }
                }
            }
        }
        /* The process ended: answer everything still waiting, then say so. */
        let mut pending = acp.pending.lock().await;
        for (_, tx) in pending.drain() {
            let _ = tx.send(Err("The Kiro ACP process stopped. Reconnect to continue.".into()));
        }
        drop(pending);
        emit(
            &app,
            "kiro://status",
            json!({"running": false, "reason": "process-exit"}),
        );
    });
}

fn candidates() -> Vec<String> {
    let mut list: Vec<String> = Vec::new();
    if let Ok(path) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path) {
            for name in ["kiro-cli.exe", "kiro-cli"] {
                let full = dir.join(name);
                if full.is_file() {
                    list.push(full.to_string_lossy().to_string());
                }
            }
        }
    }
    let mut extra: Vec<PathBuf> = Vec::new();
    if let Ok(home) = std::env::var("USERPROFILE") {
        extra.push(PathBuf::from(&home).join(".local/bin/kiro-cli.exe"));
        extra.push(PathBuf::from(&home).join(".kiro/bin/kiro-cli.exe"));
        extra.push(PathBuf::from(&home).join(".local/bin/kiro-cli"));
    }
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        /* The Windows installer puts the binary in Kiro-Cli. */
        extra.push(PathBuf::from(&local).join("Kiro-Cli/kiro-cli.exe"));
        extra.push(PathBuf::from(&local).join("Kiro-Cli/bin/kiro-cli.exe"));
        extra.push(PathBuf::from(&local).join("Programs/Kiro-Cli/kiro-cli.exe"));
        extra.push(PathBuf::from(&local).join("Programs/Kiro/kiro-cli.exe"));
        extra.push(PathBuf::from(&local).join("Kiro/bin/kiro-cli.exe"));
        extra.push(PathBuf::from(&local).join("Programs/kiro-cli/kiro-cli.exe"));
    }
    if let Ok(folder) = std::env::var("ProgramFiles") {
        extra.push(PathBuf::from(&folder).join("Kiro/kiro-cli.exe"));
    }
    for candidate in extra {
        if candidate.is_file() {
            list.push(candidate.to_string_lossy().to_string());
        }
    }
    list.push("kiro-cli".to_string());
    list.dedup();
    list
}

async fn read_version(path: &str) -> Option<String> {
    let mut cmd = Command::new(path);
    cmd.arg("--version")
        .stdin(Stdio::null())
        .env("TERM", "dumb");
    let output = tokio::time::timeout(Duration::from_secs(20), cmd.output())
    .await
    .ok()?
    .ok()?;
    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if text.is_empty() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return if stderr.is_empty() { None } else { Some(stderr) };
    }
    Some(text.lines().next().unwrap_or("").to_string())
}

async fn launch(path: &str) -> KiroResult<(Child, ChildStdin, tokio::process::ChildStdout)> {
    let mut command = Command::new(path);
    command
        .arg("acp")
        .arg("--agent-engine=v3")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    {
        /* No console window: stdio only. The CREATE_NEW_PROCESS_GROUP flag in
           the old probe came from the shell, not from session/new. */
        command.creation_flags(0x08000000);
    }
    let mut child = command
        .spawn()
        .map_err(|e| format!("Could not start \"{path} acp --agent-engine=v3\": {e}"))?;
    let stdin = child.stdin.take().ok_or("Kiro ACP has no stdin")?;
    let stdout = child.stdout.take().ok_or("Kiro ACP has no stdout")?;
    let stderr = child.stderr.take();
    if let Some(stderr) = stderr {
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                eprintln!("[kiro] {line}");
            }
        });
    }
    Ok((child, stdin, stdout))
}

const CLIENT_NAME: &str = "Mythos Kiro";

fn initialize_params() -> Value {
    json!({
        "protocolVersion": 1,
        "clientCapabilities": {
            /* Kiro does its own file and command work. The client only shows
               what the agent reports, so fs and terminal callbacks stay off. */
            "fs": {"readTextFile": false, "writeTextFile": false},
            "terminal": false,
            "auth": {"terminal": true}
        },
        "clientInfo": {"name": CLIENT_NAME, "version": env!("CARGO_PKG_VERSION")}
    })
}

async fn close(acp: Arc<Acp>) {
    let mut child = acp.child.lock().await;
    let _ = child.start_kill();
    let _ = tokio::time::timeout(Duration::from_secs(5), child.wait()).await;
}

#[tauri::command]
pub async fn kiro_detect() -> KiroResult<Value> {
    let mut tried: Vec<String> = Vec::new();
    for candidate in candidates() {
        match read_version(&candidate).await {
            Some(version) => {
                return Ok(json!({
                    "found": true,
                    "path": candidate,
                    "version": version,
                    "tried": tried
                }))
            }
            None => tried.push(candidate),
        }
    }
    Ok(json!({
        "found": false,
        "path": "",
        "version": "",
        "tried": tried,
        "hint": "Install Kiro CLI from https://kiro.dev/docs/getting-started/installation/ and run kiro-cli login."
    }))
}

#[tauri::command]
pub async fn kiro_login(app: AppHandle, state: State<'_, KiroState>, path: Option<String>) -> KiroResult<Value> {
    let path = match path {
        Some(value) if !value.trim().is_empty() => value,
        _ => match state.1.lock().ok().and_then(|v| v.clone()) {
            Some(info) => info
                .get("path")
                .and_then(Value::as_str)
                .unwrap_or("kiro-cli")
                .to_string(),
            None => "kiro-cli".to_string(),
        },
    };
    let previous = state.0.lock().ok().and_then(|v| v.clone());
    if let Some(acp) = previous {
        close(acp).await;
    }
    if let Ok(mut slot) = state.0.lock() {
        *slot = None;
    }
    /* A console window runs the official sign-in. No token is read here. */
    #[cfg(windows)]
    {
        let command = format!("\"{path}\" login");
        std::process::Command::new("cmd")
            .args(["/C", "start", "Mythos Kiro sign-in", "cmd", "/C", command.as_str(), "&", "pause"])
            .current_dir(app.path().home_dir().unwrap_or_else(|_| PathBuf::from(".")))
            .spawn()
            .map_err(|e| format!("Could not open the Kiro sign-in window: {e}"))?;
    }
    #[cfg(not(windows))]
    {
        std::process::Command::new(&path)
            .arg("login")
            .spawn()
            .map_err(|e| format!("Could not start kiro-cli login: {e}"))?;
    }
    Ok(json!({"started": true, "path": path, "next": "Finish the sign-in in the window, then reconnect."}))
}

#[tauri::command]
pub async fn kiro_connect(app: AppHandle, state: State<'_, KiroState>, path: Option<String>, cwd: Option<String>) -> KiroResult<Value> {
    let existing = state.0.lock().ok().and_then(|v| v.clone());
    if let Some(open) = existing {
        close(open).await;
    }
    if let Ok(mut slot) = state.0.lock() {
        *slot = None;
    }
    let path = match path {
        Some(value) if !value.trim().is_empty() => value,
        _ => {
            let detected = kiro_detect().await?;
            if detected.get("found").and_then(Value::as_bool) != Some(true) {
                return Err(detected
                    .get("hint")
                    .and_then(Value::as_str)
                    .unwrap_or("Kiro CLI was not found on this computer.")
                    .to_string());
            }
            detected
                .get("path")
                .and_then(Value::as_str)
                .unwrap_or("kiro-cli")
                .to_string()
        }
    };
    let version = read_version(&path).await.unwrap_or_default();
    let (child, stdin, stdout) = launch(&path).await?;
    let acp = Arc::new(Acp {
        path: path.clone(),
        version: version.clone(),
        child: Mutex::new(child),
        stdin: Mutex::new(stdin),
        next_id: AtomicU64::new(0),
        pending: Mutex::new(HashMap::new()),
        waiting: Mutex::new(HashMap::new()),
        credits: Mutex::new(HashMap::new()),
    });
    spawn_reader(acp.clone(), app.clone(), stdout);
    let mut params = initialize_params();
    let cwd_owned = cwd.filter(|value| !value.trim().is_empty());
    if let Some(value) = cwd_owned.clone() {
        params["cwd"] = Value::String(value);
    }
    let result = call(&acp, "initialize", params, Duration::from_secs(60)).await?;
    /* The real CLI lists auth methods even when signed in, so the list alone
       proves nothing. A throwaway session/new answers the question: it works
       when signed in and fails with an auth error when signed out. */
    let mut authenticated = result
        .get("authMethods")
        .and_then(Value::as_array)
        .map(|list| list.is_empty())
        .unwrap_or(true);
    let mut auth_methods = result.get("authMethods").cloned().unwrap_or(Value::Null);
    let probe_cwd = cwd_owned.unwrap_or_else(|| {
            std::env::temp_dir()
                .join("mythos-kiro-probe")
                .to_string_lossy()
                .to_string()
        });
    let _ = std::fs::create_dir_all(&probe_cwd);
    let probe = call(
        &acp,
        "session/new",
        json!({"cwd": probe_cwd, "mcpServers": []}),
        Duration::from_secs(90),
    )
    .await;
    match &probe {
        Ok(value) => {
            authenticated = true;
            if let Some(id) = value.get("sessionId").and_then(Value::as_str) {
                let _ = call(
                    &acp,
                    "session/close",
                    json!({"sessionId": id}),
                    Duration::from_secs(15),
                )
                .await;
            }
        }
        Err(message) => {
            let lowered = message.to_lowercase();
            if lowered.contains("authentication")
                || lowered.contains("sign in")
                || lowered.contains("sign-in")
                || lowered.contains("login")
                || lowered.contains("unauthorized")
                || lowered.contains("credential")
            {
                authenticated = false;
            } else {
                authenticated = false;
                auth_methods = json!([{"id":"kiro-login-terminal","name":"Log in to Kiro","type":"terminal","args":["--login"]}]);
            }
        }
    }
    let load_session = result
        .get("agentCapabilities")
        .and_then(|caps| caps.get("loadSession"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let info = json!({
        "running": true,
        "path": path,
        "version": version,
        "authenticated": authenticated,
        "loadSession": load_session,
        "authMethods": auth_methods,
        "agentCapabilities": result.get("agentCapabilities").cloned().unwrap_or(Value::Null),
        "agentInfo": result.get("agentInfo").cloned().unwrap_or(Value::Null),
        "protocolVersion": result.get("protocolVersion").cloned().unwrap_or(Value::Null)
    });
    if let Ok(mut slot) = state.0.lock() {
        *slot = Some(acp);
    }
    if let Ok(mut slot) = state.1.lock() {
        *slot = Some(info.clone());
    }
    emit(&app, "kiro://status", info.clone());
    Ok(info)
}

#[tauri::command]
pub async fn kiro_disconnect(app: AppHandle, state: State<'_, KiroState>) -> KiroResult<Value> {
    let open = state.0.lock().ok().and_then(|v| v.clone());
    if let Some(acp) = open {
        close(acp).await;
    }
    if let Ok(mut slot) = state.0.lock() {
        *slot = None;
    }
    emit(&app, "kiro://status", json!({"running": false, "reason": "disconnected"}));
    Ok(json!({"running": false}))
}

#[tauri::command]
pub async fn kiro_status(state: State<'_, KiroState>) -> KiroResult<Value> {
    let running = state.0.lock().ok().map(|v| v.is_some()).unwrap_or(false);
    let info = state.1.lock().ok().and_then(|v| v.clone()).unwrap_or(Value::Null);
    Ok(json!({"running": running, "info": info}))
}

fn client(state: &State<'_, KiroState>) -> KiroResult<Arc<Acp>> {
    state
        .0
        .lock()
        .ok()
        .and_then(|v| v.clone())
        .ok_or_else(|| "Kiro CLI is not connected. Connect it in Settings → Kiro.".to_string())
}

/* The official sign-in path: the client asks the agent to authenticate and
   Kiro runs its own terminal login. No token passes through this app. */
#[tauri::command]
pub async fn kiro_authenticate(state: State<'_, KiroState>, method_id: String) -> KiroResult<Value> {
    let acp = client(&state)?;
    call(&acp, "authenticate", json!({"methodId": method_id}), Duration::from_secs(900)).await
}

#[tauri::command]
pub async fn kiro_models(state: State<'_, KiroState>) -> KiroResult<Value> {
    let acp = client(&state)?;
    let output = tokio::time::timeout(
        Duration::from_secs(60),
        Command::new(&acp.path)
            .args(["chat", "--list-models", "-f", "json"])
            .stdin(Stdio::null())
            .output(),
    )
    .await
    .ok()
    .and_then(|result| result.ok())
    .map(|output| String::from_utf8_lossy(&output.stdout).to_string())
    .unwrap_or_default();
    let parsed: Value = serde_json::from_str(output.trim()).unwrap_or(Value::Null);
    if parsed.is_null() {
        return Err("Kiro did not return a model list.".to_string());
    }
    Ok(parsed)
}

#[tauri::command]
pub async fn kiro_permission_presets(
    state: State<'_, KiroState>,
    mode: Option<String>,
    session_id: Option<String>,
) -> KiroResult<Value> {
    let acp = client(&state)?;
    match mode.as_deref() {
        Some("list") => call(&acp, "_kiro/permissions/presets/list", json!({}), Duration::from_secs(60)).await,
        Some("stores") => call(&acp, "_kiro/permissions/presets/stores", json!({}), Duration::from_secs(60)).await,
        Some("add") => {
            let id = session_id.unwrap_or_default();
            call(&acp, "_kiro/permissions/presets/add", json!({"presetId": id}), Duration::from_secs(60)).await
        }
        Some("remove") => {
            let id = session_id.unwrap_or_default();
            call(&acp, "_kiro/permissions/presets/remove", json!({"presetId": id}), Duration::from_secs(60)).await
        }
        _ => call(&acp, "_kiro/permissions/presets/list", json!({}), Duration::from_secs(60)).await,
    }
}

#[tauri::command]
pub async fn kiro_new_session(app: AppHandle, state: State<'_, KiroState>, cwd: String, mode_id: Option<String>, model_id: Option<String>, effort_id: Option<String>) -> KiroResult<Value> {
    let acp = client(&state)?;
    let mut meta = serde_json::Map::new();
    if let Some(mode) = mode_id.filter(|v| !v.is_empty()) {
        meta.insert("modeId".into(), Value::String(mode));
    }
    if let Some(model) = model_id.filter(|v| !v.is_empty()) {
        meta.insert("modelId".into(), Value::String(model));
    }
    if let Some(effort) = effort_id.filter(|v| !v.is_empty()) {
        meta.insert("effort".into(), Value::String(effort));
    }
    let mut params = json!({"cwd": cwd, "mcpServers": []});
    if !meta.is_empty() {
        params["_meta"] = json!({"kiro": Value::Object(meta)});
    }
    let result = call(&acp, "session/new", params, Duration::from_secs(180)).await?;
    emit(&app, "kiro://session", json!({"action": "new", "result": result}));
    Ok(result)
}

#[tauri::command]
pub async fn kiro_load_session(app: AppHandle, state: State<'_, KiroState>, session_id: String, cwd: String) -> KiroResult<Value> {
    let acp = client(&state)?;
    let params = json!({"sessionId": session_id, "cwd": cwd, "mcpServers": []});
    let result = call(&acp, "session/load", params, Duration::from_secs(180)).await?;
    emit(&app, "kiro://session", json!({"action": "load", "result": result}));
    Ok(result)
}

#[tauri::command]
pub async fn kiro_list_sessions(state: State<'_, KiroState>, cwd: Option<String>) -> KiroResult<Value> {
    let acp = client(&state)?;
    let mut params = json!({});
    if let Some(cwd) = cwd.filter(|v| !v.is_empty()) {
        params["cwd"] = Value::String(cwd);
    }
    call(&acp, "session/list", params, Duration::from_secs(60)).await
}

#[tauri::command]
pub async fn kiro_set_config_option(state: State<'_, KiroState>, session_id: String, config_id: String, value: String) -> KiroResult<Value> {
    let acp = client(&state)?;
    let params = json!({"sessionId": session_id, "configId": config_id, "value": value});
    call(&acp, "session/set_config_option", params, Duration::from_secs(60)).await
}

#[tauri::command]
pub async fn kiro_set_mode(state: State<'_, KiroState>, session_id: String, mode_id: String) -> KiroResult<Value> {
    let acp = client(&state)?;
    let params = json!({"sessionId": session_id, "modeId": mode_id});
    call(&acp, "session/set_mode", params, Duration::from_secs(60)).await
}

#[tauri::command]
pub async fn kiro_prompt(app: AppHandle, state: State<'_, KiroState>, session_id: String, text: String, images: Option<Vec<Value>>) -> KiroResult<Value> {
    let acp = client(&state)?;
    let mut content = vec![json!({"type": "text", "text": text})];
    if let Some(list) = images {
        for image in list {
            content.push(json!({
                "type": "image",
                "mimeType": image.get("mimeType").cloned().unwrap_or(Value::String("image/png".into())),
                "data": image.get("data").cloned().unwrap_or(Value::String(String::new()))
            }));
        }
    }
    let params = json!({"sessionId": session_id, "prompt": content, "content": content});
    emit(&app, "kiro://turn", json!({"state": "sent", "sessionId": session_id}));
    let result = call(&acp, "session/prompt", params, Duration::from_secs(60 * 60)).await;
    emit(&app, "kiro://turn", json!({
        "state": match &result { Ok(_) => "done", Err(_) => "error" },
        "sessionId": session_id,
        "result": match &result { Ok(value) => value.clone(), Err(e) => Value::String(e.clone()) }
    }));
    result
}

#[tauri::command]
pub async fn kiro_cancel(app: AppHandle, state: State<'_, KiroState>, session_id: String) -> KiroResult<Value> {
    let acp = client(&state)?;
    notify_frame(&acp, "session/cancel", json!({"sessionId": session_id})).await?;
    emit(&app, "kiro://turn", json!({"state": "cancelled", "sessionId": session_id}));
    Ok(json!({"cancelled": true}))
}

#[tauri::command]
pub async fn kiro_respond(state: State<'_, KiroState>, request_id: String, result: Value) -> KiroResult<Value> {
    let acp = client(&state)?;
    let sender = acp.waiting.lock().await.remove(&request_id);
    match sender {
        Some(tx) => {
            let _ = tx.send(result);
            Ok(json!({"answered": true}))
        }
        None => Err("This request is no longer waiting for an answer.".into()),
    }
}

#[tauri::command]
pub async fn kiro_credits(state: State<'_, KiroState>, session_id: Option<String>) -> KiroResult<Value> {
    let acp = client(&state)?;
    let map = acp.credits.lock().await;
    match session_id.filter(|v| !v.is_empty()) {
        Some(id) => {
            let entry = map.get(&id);
            Ok(json!({
                "sessionId": id,
                "sessionCredits": entry.map(|e| e.credits).unwrap_or(0.0),
                "turnCredits": entry.map(|e| e.last_turn).unwrap_or(0.0),
                "turns": entry.map(|e| e.turns).unwrap_or(0),
                "contextUsagePercentage": entry.and_then(|e| e.context_pct),
                "turnDurationMs": entry.and_then(|e| e.last_turn_ms)
            }))
        }
        None => Ok(json!(map
            .iter()
            .map(|(id, value)| (id.clone(), value.credits))
            .collect::<HashMap<String, f64>>())),
    }
}

#[tauri::command]
pub async fn kiro_open_trace(app: AppHandle) -> KiroResult<Value> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(err)?
        .join("kiro")
        .join("acp-trace.jsonl");
    Ok(json!({"path": dir.to_string_lossy()}))
}

/* Project file list for the workspace panel. Read only, bounded, and it never
   leaves the chosen folder. The agent reads and edits files itself. */
#[tauri::command]
pub async fn kiro_list_files(root: String) -> KiroResult<Value> {
    let base = PathBuf::from(&root)
        .canonicalize()
        .map_err(|_| "This project folder is not available.".to_string())?;
    if !base.is_dir() {
        return Err("This project folder is not available.".into());
    }
    const SKIP: [&str; 12] = [
        ".git",
        "node_modules",
        "target",
        "dist",
        "build",
        ".venv",
        "venv",
        "__pycache__",
        ".next",
        ".gradle",
        ".idea",
        "Releases",
    ];
    let mut files: Vec<String> = Vec::new();
    let mut stack: Vec<(PathBuf, u8)> = vec![(base.clone(), 0)];
    while let Some((dir, depth)) = stack.pop() {
        if depth > 8 || files.len() >= 1500 {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            if files.len() >= 1500 {
                break;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || SKIP.contains(&name.as_str()) {
                continue;
            }
            let Ok(kind) = entry.file_type() else { continue };
            if kind.is_symlink() {
                continue;
            }
            let path = entry.path();
            if kind.is_dir() {
                stack.push((path, depth + 1));
            } else if kind.is_file() {
                if let Ok(relative) = path.strip_prefix(&base) {
                    files.push(relative.to_string_lossy().replace('\\', "/"));
                }
            }
        }
    }
    files.sort();
    Ok(json!({"root": base.to_string_lossy(), "files": files}))
}
