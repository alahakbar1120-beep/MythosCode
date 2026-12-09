mod workspace;
mod connectors;
mod skills;
mod gemini;
mod keys;
mod http_proxy;
use std::collections::VecDeque;
use std::sync::{atomic::AtomicBool, Mutex};
use serde_json::Value;
#[derive(Default)]
pub struct AppState {
    workspace: Mutex<Option<std::path::PathBuf>>,
    policy: Mutex<workspace::Policy>,
    action_busy: AtomicBool,
    gemini_requests: Mutex<VecDeque<String>>,
}
struct ActiveService;
#[async_trait::async_trait]
impl<R: tauri::Runtime> tauri_plugin_background_service::BackgroundService<R> for ActiveService {
    async fn init(&mut self, _ctx: &tauri_plugin_background_service::ServiceContext<R>) -> std::result::Result<(), tauri_plugin_background_service::ServiceError> { Ok(()) }
    async fn run(&mut self, ctx: &tauri_plugin_background_service::ServiceContext<R>) -> std::result::Result<(), tauri_plugin_background_service::ServiceError> {
        ctx.shutdown.cancelled().await;
        Ok(())
    }
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_background_service::init_with_service(|| ActiveService))
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![workspace::choose_workspace, workspace::set_policy, workspace::workspace_action, connectors::github_readme, skills::list_skills, skills::create_skill_file, skills::update_skill_file, skills::delete_skill_file, skills::open_skills_folder, gemini::list_gemini_accounts, gemini::save_gemini_account, gemini::delete_gemini_account, gemini::gemini_generate, gemini::gemini_chat, gemini::inspect_gemini_models, gemini::test_gemini_models, gemini::test_gemini_key, http_proxy::http_fetch])
        .run(tauri::generate_context!())
        .expect("MythicAI runtime failed");
}
pub type Result<T> = std::result::Result<T, String>;
fn err(e: impl std::fmt::Display) -> String { e.to_string() }
fn http() -> Result<reqwest::Client> {
    reqwest::Client::builder().redirect(reqwest::redirect::Policy::none())
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(std::time::Duration::from_secs(300)).build().map_err(err)
}
pub fn obj(value: &Value, key: &str) -> Result<String> {
    value.get(key).and_then(Value::as_str).filter(|s| !s.is_empty())
        .map(str::to_owned).ok_or_else(|| format!("Missing field: {key}"))
}
