mod workspace;
mod kiro;
use std::sync::{atomic::AtomicBool,Mutex};
#[derive(Default)]
pub struct AppState {
    pub(crate) workspace: Mutex<Option<std::path::PathBuf>>,
    pub(crate) policy: Mutex<workspace::Policy>,
    pub(crate) action_busy: AtomicBool,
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
        .manage(kiro::KiroState::default())
        .invoke_handler(tauri::generate_handler![
            workspace::choose_workspace,
            workspace::select_workspace,
            kiro::kiro_detect,
            kiro::kiro_login,
            kiro::kiro_authenticate,
            kiro::kiro_connect,
            kiro::kiro_disconnect,
            kiro::kiro_status,
            kiro::kiro_models,
            kiro::kiro_permission_presets,
            kiro::kiro_new_session,
            kiro::kiro_load_session,
            kiro::kiro_list_sessions,
            kiro::kiro_set_config_option,
            kiro::kiro_set_mode,
            kiro::kiro_prompt,
            kiro::kiro_cancel,
            kiro::kiro_respond,
            kiro::kiro_credits,
            kiro::kiro_open_trace,
            kiro::kiro_list_files
        ])
        .run(tauri::generate_context!())
        .expect("Mythos Kiro runtime failed");
}
pub type Result<T> = std::result::Result<T, String>;
fn err(e: impl std::fmt::Display) -> String { e.to_string() }
pub fn obj(value: &serde_json::Value, key: &str) -> Result<String> {
    value.get(key).and_then(serde_json::Value::as_str).filter(|s| !s.is_empty())
        .map(str::to_owned).ok_or_else(|| format!("Missing field: {key}"))
}
