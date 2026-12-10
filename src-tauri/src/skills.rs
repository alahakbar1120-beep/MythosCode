use crate::Result;
use serde_json::{json, Value};
use std::{fs, path::PathBuf, process::Command};
use tauri::{AppHandle, Manager};

const MAX_SKILL_BYTES: u64 = 64 * 1024;

fn directory(app: &AppHandle) -> Result<PathBuf> {
    let root = app.path().app_data_dir().map_err(crate::err)?.join("skills");
    fs::create_dir_all(&root).map_err(crate::err)?;
    Ok(root)
}

fn command_name(raw: &str) -> Result<String> {
    let value = raw.trim().trim_end_matches(".md");
    if value.is_empty() || value.len() > 64 || !value.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("Skill filename must use 1–64 letters, numbers, hyphens or underscores.".into());
    }
    Ok(value.to_ascii_lowercase())
}

#[tauri::command]
pub async fn list_skills(app: AppHandle) -> Result<Value> {
    let root = directory(&app)?;
    let mut skills = Vec::new();
    for entry in fs::read_dir(&root).map_err(crate::err)? {
        let entry = entry.map_err(crate::err)?;
        let kind = entry.file_type().map_err(crate::err)?;
        if !kind.is_file() || kind.is_symlink() || entry.path().extension().and_then(|x| x.to_str()) != Some("md") {
            continue;
        }
        let metadata = entry.metadata().map_err(crate::err)?;
        if metadata.len() > MAX_SKILL_BYTES { continue; }
        let body = match fs::read_to_string(entry.path()) { Ok(v) => v, Err(_) => continue };
        let name = entry.path().file_stem().and_then(|x| x.to_str()).unwrap_or_default().to_owned();
        if name.is_empty() { continue; }
        skills.push(json!({"name": name, "body": body, "path": entry.path().to_string_lossy()}));
    }
    skills.sort_by(|a,b| a["name"].as_str().unwrap_or("").cmp(b["name"].as_str().unwrap_or("")));
    Ok(json!({"directory": root.to_string_lossy(), "skills": skills}))
}

/* A cheap fingerprint of the Skills folder: file names, sizes and modified
   times. The frontend polls this and only rereads the files when it changes. */
#[tauri::command]
pub async fn skills_signature(app: AppHandle) -> Result<String> {
    let root = directory(&app)?;
    let mut parts: Vec<String> = Vec::new();
    for entry in fs::read_dir(&root).map_err(crate::err)? {
        let entry = entry.map_err(crate::err)?;
        let kind = match entry.file_type() { Ok(value) => value, Err(_) => continue };
        if !kind.is_file() || kind.is_symlink() || entry.path().extension().and_then(|x| x.to_str()) != Some("md") { continue; }
        let metadata = match entry.metadata() { Ok(value) => value, Err(_) => continue };
        let modified = metadata.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis()).unwrap_or(0);
        parts.push(format!("{}:{}:{}", entry.file_name().to_string_lossy(), metadata.len(), modified));
    }
    parts.sort();
    Ok(parts.join("|"))
}

#[tauri::command]
pub async fn create_skill_file(app: AppHandle, name: String, body: String) -> Result<String> {
    if body.len() as u64 > MAX_SKILL_BYTES { return Err("Skill file is larger than 64 KiB.".into()); }
    if body.trim().is_empty() { return Err("Skill instructions cannot be empty.".into()); }
    let name = command_name(&name)?;
    let path = directory(&app)?.join(format!("{name}.md"));
    if path.exists() { return Err(format!("Skill /{name} already exists.")); }
    fs::write(&path, body).map_err(crate::err)?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn update_skill_file(app: AppHandle, name: String, body: String) -> Result<()> {
    if body.len() as u64 > MAX_SKILL_BYTES { return Err("Skill file is larger than 64 KiB.".into()); }
    if body.trim().is_empty() { return Err("Skill instructions cannot be empty.".into()); }
    let name = command_name(&name)?;
    let path = directory(&app)?.join(format!("{name}.md"));
    let metadata = fs::symlink_metadata(&path).map_err(crate::err)?;
    if !metadata.file_type().is_file() || metadata.file_type().is_symlink() {
        return Err("Only regular Markdown skill files can be updated.".into());
    }
    fs::write(path, body).map_err(crate::err)
}

#[tauri::command]
pub async fn delete_skill_file(app: AppHandle, name: String) -> Result<()> {
    let name = command_name(&name)?;
    let path = directory(&app)?.join(format!("{name}.md"));
    let metadata = fs::symlink_metadata(&path).map_err(crate::err)?;
    if !metadata.file_type().is_file() || metadata.file_type().is_symlink() { return Err("Only regular Markdown skill files can be removed.".into()); }
    fs::remove_file(path).map_err(crate::err)
}

#[tauri::command]
pub async fn open_skills_folder(app: AppHandle) -> Result<()> {
    let path = directory(&app)?;
    #[cfg(target_os = "windows")]
    let result = Command::new("explorer").arg(&path).spawn();
    #[cfg(target_os = "macos")]
    let result = Command::new("open").arg(&path).spawn();
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    let result = Command::new("xdg-open").arg(&path).spawn();
    result.map(|_| ()).map_err(crate::err)
}
