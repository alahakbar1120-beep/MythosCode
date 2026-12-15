use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Settings {
    pub theme: String,
    pub tone: String,
    pub reduce_motion: bool,
    pub allow_tools: bool,
    pub kiro_path: String,
    pub agy_path: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: "mythos".into(),
            tone: "dark".into(),
            reduce_motion: false,
            allow_tools: true,
            kiro_path: "kiro-cli".into(),
            agy_path: "agy".into(),
        }
    }
}

#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(default)]
pub struct Store {
    pub version: u32,
    pub accounts: Vec<Account>,
    pub secrets: HashMap<String, String>,
    pub tasks: Vec<Task>,
    pub settings: Settings,
    pub active_ag_account: Option<String>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Account {
    pub id: String,
    pub provider: String,
    pub owner_name: String,
    pub email: Option<String>,
    pub status: String,
    pub status_detail: String,
    pub cooldown_until: Option<u64>,
    pub last_used_at: Option<u64>,
    pub quota: Vec<QuotaWindow>,
    pub quota_updated_at: Option<u64>,
    pub models: Vec<ModelInfo>,
    pub models_updated_at: Option<u64>,
    pub created_at: u64,
    pub enabled: bool,
    pub priority: u32,
    pub cli_version: Option<String>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct QuotaWindow {
    pub group: String,
    pub label: String,
    pub remaining_percent: Option<f64>,
    pub remaining_text: String,
    pub resets_at: Option<u64>,
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Eq)]
pub struct ModelInfo {
    pub id: String,
    pub label: String,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Turn {
    pub id: String,
    pub role: String,
    pub text: String,
    pub created_at: u64,
    pub account_id: Option<String>,
    pub account_label: Option<String>,
    pub model: Option<String>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Attempt {
    pub id: String,
    pub account_id: String,
    pub account_label: String,
    pub kind: String,
    pub message: String,
    pub partial_text: String,
    pub actions: Vec<String>,
    pub created_at: u64,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Task {
    pub id: String,
    pub title: String,
    pub provider: String,
    pub model: String,
    pub project_path: String,
    pub pinned_account_id: Option<String>,
    pub allow_tools: bool,
    pub status: String,
    pub pending_reason: Option<String>,
    pub created_at: u64,
    pub updated_at: u64,
    pub turns: Vec<Turn>,
    pub attempts: Vec<Attempt>,
    pub last_account_id: Option<String>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct StartRequest {
    pub task_id: Option<String>,
    #[serde(default)]
    pub resume: bool,
    pub prompt: String,
    pub provider: String,
    pub model: String,
    pub project_path: String,
    pub pinned_account_id: Option<String>,
    pub allow_tools: bool,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct CliInfo {
    pub provider: String,
    pub name: String,
    pub available: bool,
    pub version: Option<String>,
    pub path: String,
    pub hint: String,
    pub min_ok: bool,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct AppView {
    pub accounts: Vec<Account>,
    pub tasks: Vec<Task>,
    pub settings: Settings,
    pub clis: Vec<CliInfo>,
    pub vault_error: Option<String>,
    pub platform: String,
}

impl Account {
    pub fn display_name(&self) -> String {
        match &self.email {
            Some(email) if !email.trim().is_empty() => {
                if self.owner_name.trim().is_empty() {
                    email.clone()
                } else {
                    format!("{} · {}", self.owner_name, email)
                }
            }
            _ => self.owner_name.clone(),
        }
    }
}

impl Task {
    pub fn summary(&self) -> Task {
        let mut copy = self.clone();
        // Keep the full history for the desktop UI; this helper documents that tasks are sent as-is.
        copy.attempts = self.attempts.clone();
        copy
    }
}
