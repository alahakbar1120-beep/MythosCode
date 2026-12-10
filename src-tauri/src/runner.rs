/* Real project runner.
   The model can only ask for operations. This module validates every request,
   keeps it inside the selected workspace, applies the permission policy and
   performs the real work. Every operation returns a structured result and
   sends real events to the Activity Log. */

use crate::workspace::{backup_change, relative, search_project, Policy};
use crate::{err, obj, AppState, Result};
use serde_json::{json, Value};
use sha2::Digest as _;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{ipc::Channel, AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

const MAX_READ: u64 = 2 * 1024 * 1024;
const MAX_WRITE: usize = 1024 * 1024;
const MAX_STREAM: usize = 128 * 1024;
const MAX_ARCHIVE: u64 = 512 * 1024 * 1024;
const MAX_DOWNLOAD: u64 = 256 * 1024 * 1024;
const MAX_ENTRIES: usize = 4000;
const DEFAULT_TIMEOUT: u64 = 120_000;
const MAX_TIMEOUT: u64 = 600_000;
const SECRET_ENV: [&str; 14] = [
    "OPENAI_API_KEY", "ACCESS_TOKEN", "GITHUB_TOKEN", "GH_TOKEN", "AWS_SECRET_ACCESS_KEY",
    "AWS_SESSION_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "GOOGLE_API_KEY",
    "GEMINI_API_KEY", "GOOGLE_APPLICATION_CREDENTIALS", "NVIDIA_API_KEY", "GROQ_API_KEY",
    "HUGGINGFACE_TOKEN",
];

struct Ctx {
    app: AppHandle,
    root: PathBuf,
    policy: Policy,
    channel: Channel<Value>,
    request_id: String,
    cancel: Arc<AtomicBool>,
}

impl Ctx {
    fn emit(&self, event: Value) {
        let _ = self.channel.send(event);
    }
    fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::SeqCst)
    }
    fn audit(&self, op: &str, detail: &str, outcome: &str, duration: Option<u128>) {
        let Ok(dir) = self.app.path().app_data_dir() else { return };
        if std::fs::create_dir_all(&dir).is_err() {
            return;
        }
        let line = json!({
            "at": now_ms(),
            "requestId": self.request_id,
            "op": op,
            "detail": detail.chars().take(600).collect::<String>(),
            "outcome": outcome,
            "durationMs": duration,
            "project": self.root.to_string_lossy(),
        });
        if let Ok(mut file) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join("runner-audit.jsonl"))
        {
            let _ = writeln!(file, "{line}");
        }
    }
    fn finish(&self, op: &str, started: Instant, mut data: Value) -> Value {
        let duration = started.elapsed().as_millis();
        if let Some(object) = data.as_object_mut() {
            object.insert("ok".into(), Value::Bool(true));
            object.insert("op".into(), Value::String(op.to_owned()));
            object.insert("durationMs".into(), json!(duration));
        }
        self.emit(json!({"type":"completed","op":op,"requestId":self.request_id,"durationMs":duration,"result":data}));
        self.audit(op, "done", "completed", Some(duration));
        data
    }
    fn fail(&self, op: &str, message: impl Into<String>) -> Value {
        let message = message.into();
        self.emit(json!({"type":"error","op":op,"requestId":self.request_id,"error":message}));
        self.audit(op, &message, "error", None);
        json!({"ok":false,"op":op,"error":message})
    }
    /* Ask Everything asks for every protected operation. Ask Important asks
       only for operations that can destroy work or execute code. Full Access
       never asks, but the workspace limits below always apply. */
    fn permission(&self, op: &str, detail: &str) -> bool {
        let important = matches!(
            op,
            "run_command" | "install_dependencies" | "run_tests" | "build_app" | "delete_file"
                | "move_file" | "rename_file" | "download_file" | "extract_archive" | "delete_dir"
        );
        let ask = match self.policy {
            Policy::Always => true,
            Policy::Important => important,
            Policy::FullWorkspace => false,
        };
        if !ask {
            return true;
        }
        self.emit(json!({"type":"permission","op":op,"requestId":self.request_id,"detail":detail}));
        let granted = self
            .app
            .dialog()
            .message(format!(
                "Runner wants to {detail}\n\nFolder: {}\nMode: {}",
                self.root.display(),
                match self.policy {
                    Policy::Always => "Ask everything",
                    Policy::Important => "Ask important",
                    Policy::FullWorkspace => "Full access (not used)"
                }
            ))
            .title("Mythos Code - permission required")
            .buttons(MessageDialogButtons::OkCancel)
            .blocking_show();
        self.emit(json!({"type":"permission-result","op":op,"granted":granted}));
        if !granted {
            self.audit(op, detail, "declined", None);
        }
        granted
    }
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_millis())
        .unwrap_or(0)
}

fn relative_path(root: &Path, input: &str, create: bool) -> Result<PathBuf> {
    relative(root, input, create)
}

/* ---------- read / list / search ---------- */

fn read_file(ctx: &Ctx, path: &str) -> Result<Value> {
    let file = relative_path(&ctx.root, path, false)?;
    if !file.is_file() {
        return Err(format!("Not a file inside the project: {path}"));
    }
    let size = std::fs::metadata(&file).map_err(err)?.len();
    if size > MAX_READ {
        return Err(format!("File is larger than 2 MiB: {path}"));
    }
    let bytes = std::fs::read(&file).map_err(err)?;
    if bytes.contains(&0) {
        return Err(format!("This is a binary file: {path}"));
    }
    let text = String::from_utf8_lossy(&bytes).into_owned();
    let truncated = text.len() > 400_000;
    let text: String = if truncated { text.chars().take(400_000).collect() } else { text };
    ctx.emit(json!({"type":"file","action":"read","path":path,"size":size}));
    Ok(json!({"path":path,"text":text,"size":size,"truncated":truncated}))
}

fn list_dir(ctx: &Ctx, path: Option<String>) -> Result<Value> {
    let dir = match path.as_deref() {
        Some(value) if !value.is_empty() => relative_path(&ctx.root, value, false)?,
        _ => ctx.root.clone(),
    };
    if !dir.is_dir() {
        return Err("This folder does not exist inside the project.".into());
    }
    let mut entries = Vec::new();
    for entry in std::fs::read_dir(&dir).map_err(err)? {
        if entries.len() >= MAX_ENTRIES {
            break;
        }
        let entry = entry.map_err(err)?;
        let kind = entry.file_type().map_err(err)?;
        if kind.is_symlink() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let item_path = entry.path();
        let Ok(rel) = item_path.strip_prefix(&ctx.root) else { continue };
        entries.push(json!({
            "name": name,
            "path": rel.to_string_lossy().replace('\\', "/"),
            "kind": if kind.is_dir() { "dir" } else { "file" },
            "size": entry.metadata().map(|m| m.len()).unwrap_or(0),
        }));
    }
    entries.sort_by(|a, b| a.get("path").and_then(Value::as_str).cmp(&b.get("path").and_then(Value::as_str)));
    Ok(json!({"path":path.unwrap_or_default(),"entries":entries}))
}

fn search_files(ctx: &Ctx, query: &str) -> Result<Value> {
    let mut result = search_project(&ctx.root, query)?;
    if let Some(object) = result.as_object_mut() {
        object.insert("op".into(), Value::String("search_files".into()));
    }
    ctx.emit(json!({"type":"file","action":"search","path":query}));
    Ok(result)
}

/* ---------- write / edit / move / delete ---------- */

fn write_file(app: &AppHandle, ctx: &Ctx, path: &str, text: &str, append: bool) -> Result<Value> {
    if text.len() > MAX_WRITE {
        return Err("File content exceeds 1 MiB. Split the change.".into());
    }
    let file = relative_path(&ctx.root, path, true)?;
    if file.is_dir() {
        return Err(format!("A folder cannot be replaced by a file: {path}"));
    }
    let existed = file.is_file();
    if existed {
        backup_change(app, &ctx.root, &file, path, true)?;
    }
    if let Some(parent) = file.parent() {
        std::fs::create_dir_all(parent).map_err(err)?;
    }
    let _ = relative_path(&ctx.root, path, true)?;
    if append && existed {
        let mut handle = std::fs::OpenOptions::new().append(true).open(&file).map_err(err)?;
        handle.write_all(text.as_bytes()).map_err(err)?;
    } else {
        std::fs::write(&file, text).map_err(err)?;
    }
    ctx.emit(json!({"type":"file","action":if existed{"update"}else{"create"},"path":path,"size":text.len()}));
    Ok(json!({"path":path,"bytes":text.len(),"created":!existed,"backup":existed}))
}

fn edit_file(app: &AppHandle, ctx: &Ctx, path: &str, search: &str, replace: &str, all: bool) -> Result<Value> {
    if search.is_empty() {
        return Err("The text to replace is empty.".into());
    }
    let file = relative_path(&ctx.root, path, false)?;
    if !file.is_file() {
        return Err(format!("Not a file inside the project: {path}"));
    }
    let text = std::fs::read_to_string(&file).map_err(err)?;
    let count = text.matches(search).count();
    if count == 0 {
        return Err(format!("The text was not found in {path}."));
    }
    if count > 1 && !all {
        return Err(format!("The text occurs {count} times in {path}. Add more context or set all."));
    }
    let next = if all { text.replace(search, replace) } else { text.replacen(search, replace, 1) };
    if next.len() > MAX_WRITE {
        return Err("The edited file would exceed 1 MiB.".into());
    }
    backup_change(app, &ctx.root, &file, path, true)?;
    std::fs::write(&file, &next).map_err(err)?;
    ctx.emit(json!({"type":"file","action":"update","path":path,"replacements":if all{count}else{1}}));
    Ok(json!({"path":path,"replacements":if all{count}else{1},"backup":true}))
}

fn delete_file(app: &AppHandle, ctx: &Ctx, path: &str) -> Result<Value> {
    let file = relative_path(&ctx.root, path, false)?;
    if !file.is_file() {
        return Err("Only a regular file inside the project can be deleted.".into());
    }
    backup_change(app, &ctx.root, &file, path, true)?;
    std::fs::remove_file(&file).map_err(err)?;
    ctx.emit(json!({"type":"file","action":"delete","path":path}));
    Ok(json!({"path":path,"deleted":true,"backup":true}))
}

fn make_dir(ctx: &Ctx, path: &str) -> Result<Value> {
    let dir = relative_path(&ctx.root, path, true)?;
    std::fs::create_dir_all(&dir).map_err(err)?;
    ctx.emit(json!({"type":"file","action":"mkdir","path":path}));
    Ok(json!({"path":path,"created":true}))
}

fn move_path(ctx: &Ctx, from: &str, to: &str, overwrite: bool) -> Result<Value> {
    let source = relative_path(&ctx.root, from, false)?;
    let target = relative_path(&ctx.root, to, true)?;
    if !source.exists() {
        return Err(format!("Missing source path: {from}"));
    }
    if source == target {
        return Err("The source and destination are the same path.".into());
    }
    if target.exists() && !overwrite {
        return Err(format!("The destination already exists: {to}"));
    }
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(err)?;
    }
    match std::fs::rename(&source, &target) {
        Ok(()) => {}
        Err(_) => {
            if source.is_dir() {
                return Err("The folder could not be moved.".into());
            }
            std::fs::copy(&source, &target).map_err(err)?;
            std::fs::remove_file(&source).map_err(err)?;
        }
    }
    ctx.emit(json!({"type":"file","action":"move","path":from,"to":to}));
    Ok(json!({"from":from,"to":to,"moved":true}))
}

/* ---------- commands ---------- */

async fn drain<R: tokio::io::AsyncRead + Unpin>(
    reader: R,
    channel: Channel<Value>,
    stream: &'static str,
    request_id: String,
) -> Vec<u8> {
    use tokio::io::{AsyncBufReadExt, BufReader};
    let mut reader = BufReader::new(reader);
    let mut collected: Vec<u8> = Vec::new();
    let mut line = String::new();
    loop {
        line.clear();
        match reader.read_line(&mut line).await {
            Ok(0) => break,
            Ok(_) => {}
            Err(_) => break,
        }
        if collected.len() < MAX_STREAM {
            let take = (MAX_STREAM - collected.len()).min(line.len());
            collected.extend_from_slice(&line.as_bytes()[..take]);
            let _ = channel.send(json!({
                "type":"output","stream":stream,"requestId":request_id,"text":line
            }));
        }
    }
    collected
}

async fn stop_tree(pid: Option<u32>, child: &mut tokio::process::Child) {
    #[cfg(windows)]
    if let Some(pid) = pid {
        let pid = pid.to_string();
        let mut killer = tokio::process::Command::new("taskkill");
        killer
            .args(["/PID", pid.as_str(), "/T", "/F"])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        let _ = tokio::time::timeout(Duration::from_secs(10), killer.status()).await;
    }
    let _ = child.kill().await;
    let _ = child.wait().await;
}

async fn run_shell(
    ctx: &Ctx,
    command: &str,
    cwd: Option<&str>,
    timeout_ms: u64,
    label: &str,
) -> Result<Value> {
    if command.trim().is_empty() {
        return Err("The command is empty.".into());
    }
    if command.len() > 8000 {
        return Err("The command is longer than 8000 characters.".into());
    }
    let workdir = match cwd {
        Some(dir) if !dir.is_empty() => relative_path(&ctx.root, dir, false)?,
        _ => ctx.root.clone(),
    };
    if !workdir.is_dir() {
        return Err("The command folder is not inside the project.".into());
    }
    if !ctx.permission("run_command", &format!("run: {command}")) {
        return Err("Command declined by the user.".into());
    }
    let mut process = tokio::process::Command::new(if cfg!(windows) { "cmd.exe" } else { "/bin/sh" });
    if cfg!(windows) {
        process.args(["/D", "/S", "/C"]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt as _;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            process.as_std_mut().creation_flags(CREATE_NO_WINDOW);
            process.as_std_mut().raw_arg(format!("\"{command}\""));
        }
    } else {
        process.args(["-c", command]);
    }
    process
        .current_dir(&workdir)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    for name in SECRET_ENV {
        process.env_remove(name);
    }
    ctx.emit(json!({"type":"action","op":"run_command","command":command,"label":label}));
    let started = Instant::now();
    let mut child = process
        .spawn()
        .map_err(|e| format!("Cannot start the command. Check that the tool is installed: {e}"))?;
    let pid = child.id();
    let stdout = child.stdout.take().ok_or("Missing stdout")?;
    let stderr = child.stderr.take().ok_or("Missing stderr")?;
    let out_task = tokio::spawn(drain(stdout, ctx.channel.clone(), "stdout", ctx.request_id.clone()));
    let err_task = tokio::spawn(drain(stderr, ctx.channel.clone(), "stderr", ctx.request_id.clone()));
    let limit = Duration::from_millis(timeout_ms.clamp(1000, MAX_TIMEOUT));
    let mut timed_out = false;
    let mut cancelled = false;
    let status = loop {
        if ctx.cancelled() {
            cancelled = true;
            stop_tree(pid, &mut child).await;
            break None;
        }
        match tokio::time::timeout(Duration::from_millis(150), child.wait()).await {
            Ok(Ok(status)) => break Some(status),
            Ok(Err(e)) => {
                let _ = child.kill().await;
                return Err(err(e));
            }
            Err(_) => {
                if started.elapsed() > limit {
                    timed_out = true;
                    stop_tree(pid, &mut child).await;
                    break None;
                }
            }
        }
    };
    let out = out_task.await.map_err(err)?;
    let errs = err_task.await.map_err(err)?;
    let duration = started.elapsed().as_millis();
    let stdout_text = String::from_utf8_lossy(&out).into_owned();
    let stderr_text = String::from_utf8_lossy(&errs).into_owned();
    if cancelled {
        ctx.emit(json!({"type":"cancelled","op":"run_command","command":command}));
        return Ok(json!({
            "op":"run_command","cancelled":true,"command":command,"stdout":stdout_text,"stderr":stderr_text,
            "durationMs":duration,"exitCode":Value::Null,"note":"The user cancelled this command."
        }));
    }
    if timed_out {
        return Err(format!(
            "The command did not finish within {}s and was stopped.",
            limit.as_secs()
        ));
    }
    let status = status.ok_or("The command ended without a status.")?;
    let exit = status.code();
    let success = status.success();
    ctx.emit(json!({
        "type":"action-result","op":"run_command","command":command,"success":success,
        "exitCode":exit,"durationMs":duration
    }));
    Ok(json!({
        "command": command,
        "exitCode": exit,
        "success": success,
        "stdout": stdout_text,
        "stderr": stderr_text,
        "durationMs": duration,
        "limit": "Each stream is capped at 128 KiB."
    }))
}

/* ---------- downloads ---------- */

fn download_client() -> Result<reqwest::Client> {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::limited(5))
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(600))
        .user_agent("MythosCode/1.4")
        .build()
        .map_err(err)
}

async fn download_file(ctx: &Ctx, url: &str, path: &str) -> Result<Value> {
    let parsed = url::Url::parse(url).map_err(|_| "The download URL is not valid.".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Only http and https downloads are allowed.".into());
    }
    let target = relative_path(&ctx.root, path, true)?;
    if target.is_dir() {
        return Err("The download destination is a folder.".into());
    }
    if !ctx.permission("download_file", &format!("download {url} into {path}")) {
        return Err("Download declined by the user.".into());
    }
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(err)?;
    }
    let _ = relative_path(&ctx.root, path, true)?;
    ctx.emit(json!({"type":"action","op":"download_file","url":url,"path":path}));
    use tokio::io::AsyncWriteExt;
    let started = Instant::now();
    let mut response = download_client()?
        .get(parsed)
        .send()
        .await
        .map_err(|e| format!("The download failed: {e}"))?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("The server answered with HTTP {}.", status.as_u16()));
    }
    let temp = target.with_extension(format!("mythos-{}.part", uuid::Uuid::new_v4().simple()));
    let mut file = tokio::fs::File::create(&temp).await.map_err(err)?;
    let mut total: u64 = 0;
    let mut hash = sha2::Sha256::new();
    loop {
        if ctx.cancelled() {
            let _ = tokio::fs::remove_file(&temp).await;
            return Ok(json!({"op":"download_file","cancelled":true,"path":path}));
        }
        match response.chunk().await {
            Ok(Some(chunk)) => {
                total += chunk.len() as u64;
                if total > MAX_DOWNLOAD {
                    let _ = file.shutdown().await;
                    let _ = tokio::fs::remove_file(&temp).await;
                    return Err("The download is larger than 256 MiB and was stopped.".into());
                }
                hash.update(&chunk);
                file.write_all(&chunk).await.map_err(err)?;
            }
            Ok(None) => break,
            Err(e) => {
                let _ = file.shutdown().await;
                let _ = tokio::fs::remove_file(&temp).await;
                return Err(format!("The download stopped: {e}"));
            }
        }
    }
    file.flush().await.map_err(err)?;
    file.sync_all().await.map_err(err)?;
    drop(file);
    if total == 0 {
        let _ = tokio::fs::remove_file(&temp).await;
        return Err("The download was empty. Nothing was saved.".into());
    }
    std::fs::rename(&temp, &target).map_err(err)?;
    let digest = hash.finalize();
    let sha = digest.iter().map(|byte| format!("{byte:02x}")).collect::<String>();
    ctx.emit(json!({"type":"file","action":"download","path":path,"size":total}));
    Ok(json!({
        "path": path,
        "bytes": total,
        "sha256": sha,
        "contentType": response.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string(),
        "durationMs": started.elapsed().as_millis(),
        "note": "A downloaded file is never executed."
    }))
}

/* ---------- archives ---------- */

fn entry_target(base: &Path, name: &str) -> Result<PathBuf> {
    if name.is_empty() {
        return Err("An archive entry has an empty name.".into());
    }
    let raw = Path::new(name);
    let mut out = base.to_path_buf();
    for component in raw.components() {
        match component {
            Component::Normal(part) => {
                let text = part.to_string_lossy();
                if text == ".git" || text == ".env" || text.starts_with(".env.") {
                    return Err("An archive entry points at a protected path.".into());
                }
                out.push(part);
            }
            Component::CurDir => {}
            _ => return Err("An archive entry tries to leave the destination folder.".into()),
        }
    }
    Ok(out)
}

fn check_budget(total: u64, add: u64) -> Result<u64> {
    let next = total.saturating_add(add);
    if next > MAX_ARCHIVE {
        return Err("The archive is larger than 512 MiB when unpacked.".into());
    }
    Ok(next)
}

fn extract_zip(source: &Path, destination: &Path, ctx: &Ctx) -> Result<Value> {
    let file = std::fs::File::open(source).map_err(err)?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("This ZIP file cannot be read: {e}"))?;
    let mut total: u64 = 0;
    let mut count = 0_usize;
    let mut files = Vec::new();
    for index in 0..archive.len() {
        if ctx.cancelled() {
            return Ok(json!({"op":"extract_archive","cancelled":true}));
        }
        if count >= MAX_ENTRIES {
            return Err("The archive contains too many entries.".into());
        }
        let mut entry = archive.by_index(index).map_err(|e| format!("ZIP entry {index} is damaged: {e}"))?;
        let name = entry.name().to_string();
        let target = entry_target(destination, &name)?;
        if entry.is_dir() {
            std::fs::create_dir_all(&target).map_err(err)?;
            continue;
        }
        if let Some(mode) = entry.unix_mode() {
            if mode & 0o170000 == 0o120000 {
                return Err("The archive contains a symbolic link. Nothing was unpacked.".into());
            }
        }
        total = check_budget(total, entry.size())?;
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(err)?;
        }
        let mut out = std::fs::File::create(&target).map_err(err)?;
        std::io::copy(&mut entry, &mut out).map_err(err)?;
        count += 1;
        if files.len() < 200 {
            files.push(json!({"path":target.strip_prefix(destination).unwrap_or(&target).to_string_lossy().replace('\\', "/"),"size":entry.size()}));
        }
    }
    Ok(json!({"unpacked":count,"bytes":total,"files":files}))
}

fn extract_tar(source: &Path, destination: &Path, gz: bool, ctx: &Ctx) -> Result<Value> {
    let file = std::fs::File::open(source).map_err(err)?;
    let reader: Box<dyn std::io::Read> = if gz {
        Box::new(flate2::read::GzDecoder::new(file))
    } else {
        Box::new(file)
    };
    let mut archive = tar::Archive::new(reader);
    let entries = archive.entries().map_err(|e| format!("This tar archive cannot be read: {e}"))?;
    let mut total: u64 = 0;
    let mut count = 0_usize;
    let mut files = Vec::new();
    for entry in entries {
        if ctx.cancelled() {
            return Ok(json!({"op":"extract_archive","cancelled":true}));
        }
        if count >= MAX_ENTRIES {
            return Err("The archive contains too many entries.".into());
        }
        let mut entry = entry.map_err(|e| format!("Tar entry is damaged: {e}"))?;
        let kind = entry.header().entry_type();
        if !kind.is_file() && !kind.is_dir() {
            return Err("The archive contains links or special files. Nothing was unpacked.".into());
        }
        let path = entry.path().map_err(err)?.to_string_lossy().replace('\\', "/");
        let target = entry_target(destination, &path)?;
        if kind.is_dir() {
            std::fs::create_dir_all(&target).map_err(err)?;
            continue;
        }
        let size = entry.header().size().unwrap_or(0);
        total = check_budget(total, size)?;
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(err)?;
        }
        let mut out = std::fs::File::create(&target).map_err(err)?;
        std::io::copy(&mut entry, &mut out).map_err(err)?;
        count += 1;
        if files.len() < 200 {
            files.push(json!({"path":path,"size":size}));
        }
    }
    Ok(json!({"unpacked":count,"bytes":total,"files":files}))
}

fn extract_archive(ctx: &Ctx, path: &str, dest: &str) -> Result<Value> {
    let source = relative_path(&ctx.root, path, false)?;
    if !source.is_file() {
        return Err(format!("Archive not found inside the project: {path}"));
    }
    let destination = relative_path(&ctx.root, dest, true)?;
    std::fs::create_dir_all(&destination).map_err(err)?;
    if !ctx.permission("extract_archive", &format!("unpack {path} into {dest}")) {
        return Err("Extraction declined by the user.".into());
    }
    ctx.emit(json!({"type":"action","op":"extract_archive","path":path,"dest":dest}));
    let name = source.file_name().and_then(|v| v.to_str()).unwrap_or("").to_ascii_lowercase();
    let result = if name.ends_with(".zip") {
        extract_zip(&source, &destination, ctx)?
    } else if name.ends_with(".tar.gz") || name.ends_with(".tgz") {
        extract_tar(&source, &destination, true, ctx)?
    } else if name.ends_with(".tar") {
        extract_tar(&source, &destination, false, ctx)?
    } else {
        return Err("Only .zip, .tar, .tar.gz and .tgz archives can be unpacked.".into());
    };
    if let Some(object) = result.as_object() {
        if object.get("cancelled").is_none() {
            ctx.emit(json!({"type":"file","action":"extract","path":path,"dest":dest}));
        }
    }
    Ok(result)
}

/* ---------- tool detection and project helpers ---------- */

fn which_tool(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    let exts: Vec<String> = if cfg!(windows) {
        std::env::var("PATHEXT")
            .unwrap_or_else(|_| ".EXE;.CMD;.BAT;.COM".into())
            .split(';')
            .map(|item| item.to_ascii_lowercase())
            .collect()
    } else {
        vec![String::new()]
    };
    for dir in std::env::split_paths(&path) {
        for ext in &exts {
            let candidate = dir.join(format!("{name}{ext}"));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn environments() -> Value {
    let names = [
        "node", "npm", "pnpm", "yarn", "bun", "deno", "cargo", "rustc", "python", "python3", "pip",
        "pip3", "git", "flutter", "dart", "mvn", "gradle", "go", "dotnet", "java", "pytest", "uv",
    ];
    let found: Vec<Value> = names
        .iter()
        .filter_map(|name| {
            which_tool(name).map(|path| json!({"name":name,"path":path.to_string_lossy()}))
        })
        .collect();
    let shell = if cfg!(windows) {
        json!({"shell":"cmd.exe","supports":"/D /S /C <command>"})
    } else {
        json!({"shell":"/bin/sh","supports":"-c <command>"})
    };
    json!({"ok":true,"tools":found,"execution":shell})
}

fn has(root: &Path, name: &str) -> bool {
    root.join(name).exists()
}

fn install_command(root: &Path) -> Result<String> {
    if has(root, "pnpm-lock.yaml") {
        Ok("pnpm install".into())
    } else if has(root, "yarn.lock") {
        Ok("yarn install".into())
    } else if has(root, "package.json") {
        Ok("npm install --no-audit --no-fund".into())
    } else if has(root, "Cargo.toml") {
        Ok("cargo fetch".into())
    } else if has(root, "requirements.txt") {
        Ok(format!("{} -m pip install -r requirements.txt", if cfg!(windows) { "python" } else { "python3" }))
    } else if has(root, "pyproject.toml") {
        Ok(format!("{} -m pip install -e .", if cfg!(windows) { "python" } else { "python3" }))
    } else if has(root, "pubspec.yaml") {
        Ok("flutter pub get".into())
    } else if has(root, "gradlew.bat") || has(root, "gradlew") {
        Ok(if cfg!(windows) { "gradlew.bat --refresh-dependencies".into() } else { "./gradlew --refresh-dependencies".into() })
    } else if has(root, "pom.xml") {
        Ok("mvn -B dependency:go-offline".into())
    } else if has(root, "go.mod") {
        Ok("go mod download".into())
    } else {
        Err("No supported dependency manifest was found in this project.".into())
    }
}

fn test_command(root: &Path) -> Result<String> {
    if has(root, "package.json") {
        Ok("npm test".into())
    } else if has(root, "Cargo.toml") {
        Ok("cargo test".into())
    } else if has(root, "pyproject.toml") || has(root, "pytest.ini") || root.join("tests").is_dir() {
        Ok(format!("{} -m pytest", if cfg!(windows) { "python" } else { "python3" }))
    } else if has(root, "pubspec.yaml") {
        Ok("flutter test".into())
    } else if has(root, "gradlew.bat") || has(root, "gradlew") {
        Ok(if cfg!(windows) { "gradlew.bat test".into() } else { "./gradlew test".into() })
    } else if has(root, "pom.xml") {
        Ok("mvn -B test".into())
    } else if has(root, "go.mod") {
        Ok("go test ./...".into())
    } else {
        Err("No supported test setup was found in this project.".into())
    }
}

fn build_command(root: &Path) -> Result<String> {
    if has(root, "package.json") {
        Ok("npm run build".into())
    } else if has(root, "Cargo.toml") {
        Ok("cargo build".into())
    } else if has(root, "pubspec.yaml") {
        Ok("flutter build apk --release".into())
    } else if has(root, "gradlew.bat") || has(root, "gradlew") {
        Ok(if cfg!(windows) { "gradlew.bat build".into() } else { "./gradlew build".into() })
    } else if has(root, "pom.xml") {
        Ok("mvn -B package -DskipTests".into())
    } else if has(root, "go.mod") {
        Ok("go build ./...".into())
    } else if has(root, "pyproject.toml") {
        Ok(format!("{} -m build", if cfg!(windows) { "python" } else { "python3" }))
    } else {
        Err("No supported build setup was found in this project.".into())
    }
}

#[tauri::command]
pub async fn runner_environments() -> Result<Value> {
    Ok(environments())
}

#[tauri::command]
pub async fn runner_cancel(state: State<'_, AppState>, request_id: String) -> Result<()> {
    let map = state.runner_cancels.lock().map_err(err)?;
    if let Some(flag) = map.get(&request_id) {
        flag.store(true, Ordering::SeqCst);
    }
    Ok(())
}

#[tauri::command]
pub async fn runner_op(
    app: AppHandle,
    state: State<'_, AppState>,
    request: Value,
    on_event: Channel<Value>,
) -> Result<Value> {
    let root = state.workspace.lock().map_err(err)?.clone();
    let policy = *state.policy.lock().map_err(err)?;
    let Some(root) = root else {
        return Ok(json!({"ok":false,"error":"Choose a project folder first."}));
    };
    let op = obj(&request, "op")?;
    let request_id = request
        .get("requestId")
        .and_then(Value::as_str)
        .unwrap_or("local")
        .chars()
        .take(128)
        .collect::<String>();
    let flag = Arc::new(AtomicBool::new(false));
    {
        let mut map = state.runner_cancels.lock().map_err(err)?;
        map.insert(request_id.clone(), flag.clone());
    }
    let ctx = Ctx {
        app: app.clone(),
        root,
        policy,
        channel: on_event,
        request_id: request_id.clone(),
        cancel: flag,
    };
    let started = Instant::now();
    let string = |key: &str| request.get(key).and_then(Value::as_str).unwrap_or("").to_string();
    let result: Result<Value> = match op.as_str() {
        "read_file" => {
            let path = string("path");
            if !ctx.permission("read_file", &format!("read {path}")) {
                Err("Read declined by the user.".into())
            } else {
                let started = Instant::now();
                read_file(&ctx, &path).map(|value| ctx.finish("read_file", started, value))
            }
        }
        "list_dir" => {
            let path = request.get("path").and_then(Value::as_str).unwrap_or("").to_string();
            if !ctx.permission("list_dir", &format!("list {path}")) {
                Err("Listing declined by the user.".into())
            } else {
                let started = Instant::now();
                list_dir(&ctx, Some(path)).map(|value| ctx.finish("list_dir", started, value))
            }
        }
        "search_files" => {
            let query = string("query");
            if !ctx.permission("search_files", &format!("search the project for {query}")) {
                Err("Search declined by the user.".into())
            } else {
                let started = Instant::now();
                search_files(&ctx, &query).map(|value| ctx.finish("search_files", started, value))
            }
        }
        "write_file" | "create_file" => {
            let path = string("path");
            if !ctx.permission("write_file", &format!("write {path}")) {
                Err("Write declined by the user.".into())
            } else {
                let started = Instant::now();
                write_file(&app, &ctx, &path, &string("content"), false)
                    .map(|value| ctx.finish("write_file", started, value))
            }
        }
        "append_file" => {
            let path = string("path");
            if !ctx.permission("append_file", &format!("append to {path}")) {
                Err("Write declined by the user.".into())
            } else {
                let started = Instant::now();
                write_file(&app, &ctx, &path, &string("content"), true)
                    .map(|value| ctx.finish("append_file", started, value))
            }
        }
        "edit_file" => {
            let path = string("path");
            if !ctx.permission("edit_file", &format!("edit {path}")) {
                Err("Edit declined by the user.".into())
            } else {
                let started = Instant::now();
                edit_file(
                    &app,
                    &ctx,
                    &path,
                    &string("search"),
                    &string("replace"),
                    request.get("all").and_then(Value::as_bool).unwrap_or(false),
                )
                .map(|value| ctx.finish("edit_file", started, value))
            }
        }
        "delete_file" => {
            let path = string("path");
            if !ctx.permission("delete_file", &format!("delete {path}")) {
                Err("Delete declined by the user.".into())
            } else {
                let started = Instant::now();
                delete_file(&app, &ctx, &path).map(|value| ctx.finish("delete_file", started, value))
            }
        }
        "delete_dir" => {
            let path = string("path");
            if !ctx.permission("delete_dir", &format!("delete the folder {path}")) {
                Err("Delete declined by the user.".into())
            } else {
                let dir = relative_path(&ctx.root, &path, false)?;
                if !dir.is_dir() {
                    Err("Only a folder inside the project can be deleted.".into())
                } else {
                    std::fs::remove_dir_all(&dir).map_err(err)?;
                    ctx.emit(json!({"type":"file","action":"delete","path":path}));
                    Ok(ctx.finish("delete_dir", started, json!({"path":path,"deleted":true})))
                }
            }
        }
        "make_dir" | "create_directory" => {
            let path = string("path");
            if !ctx.permission("make_dir", &format!("create the folder {path}")) {
                Err("Folder creation declined by the user.".into())
            } else {
                let started = Instant::now();
                make_dir(&ctx, &path).map(|value| ctx.finish("make_dir", started, value))
            }
        }
        "move_file" | "rename_file" => {
            let from = string("from");
            let to = string("to");
            if !ctx.permission(&op, &format!("move {from} to {to}")) {
                Err("Move declined by the user.".into())
            } else {
                let started = Instant::now();
                move_path(
                    &ctx,
                    &from,
                    &to,
                    request.get("overwrite").and_then(Value::as_bool).unwrap_or(false),
                )
                .map(|value| ctx.finish(&op, started, value))
            }
        }
        "run_command" | "install_dependencies" | "run_tests" | "build_app" => {
            let command = match op.as_str() {
                "install_dependencies" => install_command(&ctx.root),
                "run_tests" => test_command(&ctx.root),
                "build_app" => build_command(&ctx.root),
                _ => Ok(string("command")),
            };
            match command {
                Ok(command) => {
                    let timeout = request
                        .get("timeoutMs")
                        .and_then(Value::as_u64)
                        .unwrap_or(DEFAULT_TIMEOUT);
                    let cwd = request.get("cwd").and_then(Value::as_str).unwrap_or("").to_string();
                    run_shell(&ctx, &command, Some(&cwd), timeout, &op).await
                }
                Err(message) => Err(message),
            }
        }
        "download_file" => download_file(&ctx, &string("url"), &string("path")).await,
        "extract_archive" => extract_archive(&ctx, &string("path"), &string("dest")),
        "environments" => Ok(environments()),
        _ => Err(format!("Unknown runner operation: {op}")),
    };
    if let Ok(mut map) = state.runner_cancels.lock() {
        map.remove(&request_id);
    }
    match result {
        Ok(mut value) => {
            if value.get("ok").is_none() {
                if let Some(object) = value.as_object_mut() {
                    object.insert("ok".into(), Value::Bool(true));
                }
            }
            if value.get("op").is_none() {
                if let Some(object) = value.as_object_mut() {
                    object.insert("op".into(), Value::String(op));
                }
            }
            if value.get("durationMs").is_none() {
                let duration = started.elapsed().as_millis();
                if let Some(object) = value.as_object_mut() {
                    object.insert("durationMs".into(), json!(duration));
                }
            }
            Ok(value)
        }
        Err(message) => Ok(ctx.fail(&op, message)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn archive_entries_stay_inside_the_destination() {
        let base = Path::new("C:/project/assets");
        assert!(entry_target(base, "src/app.ts").is_ok());
        assert!(entry_target(base, "../escape.ts").is_err());
        assert!(entry_target(base, "/etc/passwd").is_err());
        assert!(entry_target(base, "a/../../b.ts").is_err());
        assert!(entry_target(base, "").is_err());
    }

    #[test]
    fn protected_names_are_not_extracted() {
        let base = Path::new("C:/project");
        assert!(entry_target(base, ".env").is_err());
        assert!(entry_target(base, ".env.local").is_err());
        assert!(entry_target(base, "config/.git").is_err());
    }

    #[test]
    fn archive_budget_is_limited() {
        assert_eq!(check_budget(0, 1024).unwrap(), 1024);
        assert!(check_budget(MAX_ARCHIVE - 1, 10).is_err());
    }

    #[test]
    fn tool_detection_returns_a_list() {
        let value = environments();
        assert!(value.get("tools").and_then(Value::as_array).is_some());
        assert!(value.pointer("/execution/shell").is_some());
    }

    #[test]
    fn project_commands_follow_the_manifest() {
        let dir = std::env::temp_dir().join(format!("mythos-runner-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("package.json"), "{}").unwrap();
        assert_eq!(test_command(&dir).unwrap(), "npm test");
        assert_eq!(build_command(&dir).unwrap(), "npm run build");
        assert!(install_command(&dir).unwrap().starts_with("npm install"));
        std::fs::write(dir.join("Cargo.toml"), "[package]").unwrap();
        std::fs::remove_file(dir.join("package.json")).unwrap();
        assert_eq!(test_command(&dir).unwrap(), "cargo test");
        assert_eq!(build_command(&dir).unwrap(), "cargo build");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
