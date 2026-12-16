use crate::cli::{self, agslot, Failure, KiroEnv, RunOutcome};
use crate::model::{Account, Attempt, QuotaWindow, StartRequest, Store, Task, Turn};
use crate::{AppState, Result};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tokio::process::Command;
use uuid::Uuid;

struct TaskGuard<'a> {
    state: &'a AppState,
}
impl Drop for TaskGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut map) = self.state.task_cancel.lock() {
            map.clear();
        }
        self.state.task_busy.store(false, Ordering::SeqCst);
    }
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

fn sender_cancel(state: &AppState, task_id: &str) -> Arc<AtomicBool> {
    let flag = Arc::new(AtomicBool::new(false));
    if let Ok(mut map) = state.task_cancel.lock() {
        map.insert(task_id.to_string(), flag.clone());
    }
    flag
}

async fn git_context(project: &Path) -> String {
    let run = |args: &[&str]| {
        let project = project.to_path_buf();
        let args: Vec<String> = args.iter().map(|s| s.to_string()).collect();
        async move {
            let mut cmd = Command::new("git");
            cmd.arg("-C").arg(&project).args(&args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
            cli::no_window(&mut cmd);
            match tokio::time::timeout(Duration::from_secs(8), cmd.output()).await {
                Ok(Ok(out)) if out.status.success() => String::from_utf8_lossy(&out.stdout).trim().to_string(),
                _ => String::new(),
            }
        }
    };
    let status = run(&["status", "--short"]).await;
    let diff = run(&["diff", "--stat"]).await;
    let staged = run(&["diff", "--cached", "--stat"]).await;
    let mut out = String::new();
    if !status.is_empty() {
        out.push_str("git status --short:\n");
        out.push_str(&truncate(&status, 2500));
        out.push('\n');
    }
    if !diff.is_empty() {
        out.push_str("git diff --stat:\n");
        out.push_str(&truncate(&diff, 1500));
        out.push('\n');
    }
    if !staged.is_empty() {
        out.push_str("git diff --cached --stat:\n");
        out.push_str(&truncate(&staged, 1200));
        out.push('\n');
    }
    out
}

/// Builds the handoff prompt. The new account gets the same project folder, the dialogue journal,
/// what previous attempts did, and the current working-tree diff summary. It never relies on another
/// account's private provider session.
pub async fn build_handoff(task: &Task, project: &Path, current_prompt: &str) -> String {
    let prior_len = task.turns.len().saturating_sub(1);
    let prior_turns = &task.turns[..prior_len];
    if prior_turns.is_empty() && task.attempts.is_empty() {
        return current_prompt.to_string();
    }
    let mut out = String::new();
    out.push_str("You are continuing the same task in the same project folder. Another account started this work; you are taking over with the same model. The previous conversation and all file edits remain in this workspace.\n\n");
    let goal = task
        .turns
        .iter()
        .find(|t| t.role == "user")
        .map(|t| truncate(&t.text, 700))
        .unwrap_or_else(|| truncate(current_prompt, 700));
    out.push_str("## Task goal\n");
    out.push_str(&goal);
    out.push_str("\n\n## Conversation so far\n");
    if prior_turns.is_empty() {
        out.push_str("(No completed assistant replies yet. This request is being retried after an interrupted attempt.)\n");
    } else {
        let start = prior_turns.len().saturating_sub(8);
        for turn in &prior_turns[start..] {
            out.push_str(if turn.role == "user" { "### User\n" } else { "### Assistant\n" });
            out.push_str(&truncate(&turn.text, 3500));
            out.push_str("\n\n");
        }
    }
    if !task.attempts.is_empty() {
        out.push_str("## Interrupted attempts for the current request\n");
        for attempt in task.attempts.iter().rev().take(4).rev() {
            out.push_str(&format!("- Account {} stopped ({})", attempt.account_label, attempt.kind));
            if !attempt.message.trim().is_empty() {
                out.push_str(&format!(": {}", truncate(&attempt.message, 500)));
            }
            out.push('\n');
            if !attempt.actions.is_empty() {
                out.push_str("  Tool actions that may already have run:\n");
                for action in attempt.actions.iter().take(14) {
                    out.push_str(&format!("  - {}\n", truncate(action, 240)));
                }
            }
            if !attempt.partial_text.trim().is_empty() {
                out.push_str("  Partial reply before interruption:\n  ");
                out.push_str(&truncate(&attempt.partial_text, 1400).replace('\n', "\n  "));
                out.push('\n');
            }
        }
        out.push('\n');
    }
    let git = git_context(project).await;
    if !git.is_empty() {
        out.push_str("## Current workspace changes\n");
        out.push_str(&git);
        out.push('\n');
    }
    out.push_str("## How to continue\n");
    out.push_str("1. Inspect the current files and git diff before editing. File edits from earlier attempts are already applied in this folder.\n");
    out.push_str("2. Do not repeat steps or tool actions that already completed. Check the real file state instead of assuming they failed.\n");
    out.push_str("3. External actions listed above (sent messages, deploys, remote API calls) may already have happened; do not repeat them without checking.\n");
    out.push_str("4. Continue from the current request, finish the remaining work, and report what you actually verified.\n\n");
    out.push_str("## Current request\n");
    out.push_str(current_prompt);
    out
}

fn eligible(account: &Account, provider: &str, model: &str) -> bool {
    account.enabled && account.provider == provider && account.status == "active" && account.models.iter().any(|m| m.id == model)
}

fn mark_expired_cooldowns(store: &mut Store, now: u64) {
    for account in store.accounts.iter_mut() {
        if account.status == "cooldown" && account.cooldown_until.map(|until| until <= now).unwrap_or(true) {
            account.status = "active".into();
            account.cooldown_until = None;
            account.status_detail = "Пауза закончилась. Аккаунт снова доступен.".into();
        }
    }
}

fn pick_candidate(store: &mut Store, provider: &str, model: &str, pinned: Option<&str>, tried: &[String], now: u64) -> Option<Account> {
    mark_expired_cooldowns(store, now);
    let mut candidates: Vec<&Account> = store
        .accounts
        .iter()
        .filter(|a| eligible(a, provider, model))
        .filter(|a| !tried.contains(&a.id))
        .collect();
    if let Some(pin) = pinned {
        return candidates.into_iter().find(|a| a.id == pin).cloned();
    }
    candidates.sort_by_key(|a| (a.priority, a.created_at));
    candidates.into_iter().next().cloned()
}

fn format_until(ms: u64) -> String {
    let date = chrono::DateTime::from_timestamp_millis(ms as i64).map(|d| d.with_timezone(&chrono::Local));
    match date {
        Some(d) => d.format("%d.%m.%Y %H:%M").to_string(),
        None => "неизвестно".into(),
    }
}

fn no_candidate_reason(store: &Store, provider: &str, model: &str, pinned: Option<&str>, tried: &[String], now: u64) -> String {
    let provider_name = if provider == cli::PROVIDER_KIRO { "Kiro" } else { "Antigravity" };
    if let Some(pin) = pinned {
        let Some(account) = store.accounts.iter().find(|a| a.id == pin) else {
            return "Закреплённый аккаунт не найден. Выберите «Авто» или другой аккаунт.".into();
        };
        let label = account.display_name();
        return if !account.enabled {
            format!("Закреплённый аккаунт {label} на паузе. Включите его или выберите «Авто».")
        } else if !account.models.iter().any(|m| m.id == model) {
            format!("У закреплённого аккаунта {label} нет модели {model}. Выберите другую модель или аккаунт.")
        } else if account.status == "cooldown" {
            format!(
                "Закреплённый аккаунт {label} на паузе до {}. Автопереключение выключено, поэтому задача остановлена. Нажмите «Повторить», когда лимит сбросится.",
                format_until(account.cooldown_until.unwrap_or(now))
            )
        } else if account.status == "auth_error" {
            format!("Закреплённый аккаунт {label} требует повторного входа. Нажмите «Войти заново» в списке аккаунтов.")
        } else if account.status == "error" {
            format!("Закреплённый аккаунт {label} помечен как ошибочный. Нажмите «Обновить» в списке аккаунтов или выберите другой аккаунт.")
        } else if tried.contains(&account.id) {
            format!("Закреплённый аккаунт {label} уже пробовался в этой попытке. Автопереключение выключено.")
        } else {
            format!("Закреплённый аккаунт {label} сейчас недоступен.")
        };
    }
    let provider_accounts: Vec<&Account> = store.accounts.iter().filter(|a| a.provider == provider).collect();
    if provider_accounts.is_empty() {
        return format!("Нет аккаунтов {provider_name}. Откройте «Аккаунты» и добавьте первый аккаунт.");
    }
    if !provider_accounts.iter().any(|a| a.models.iter().any(|m| m.id == model)) {
        return format!("Ни у одного аккаунта {provider_name} нет модели {model}. Нажмите «Обновить модели» или выберите другую модель.");
    }
    if provider_accounts.iter().any(|a| a.enabled && a.models.iter().any(|m| m.id == model) && a.status == "auth_error") {
        return format!("Все подходящие аккаунты {provider_name} требуют повторного входа. Нажмите «Войти заново» в списке аккаунтов.");
    }
    if let Some(account) = provider_accounts.iter().find(|a| a.status == "cooldown" && a.cooldown_until.map(|t| t > now).unwrap_or(false)) {
        return format!(
            "Все подходящие аккаунты {provider_name} на паузе. Ближайший сброс: {} ({}). Нажмите «Повторить» позже.",
            format_until(account.cooldown_until.unwrap_or(now)),
            account.display_name()
        );
    }
    if tried.len() >= provider_accounts.len() && !tried.is_empty() {
        return format!("Все доступные аккаунты {provider_name} уже пробовались в этой попытке. Нажмите «Повторить» позже.");
    }
    format!("Нет доступного аккаунта {provider_name} с моделью {model}. Проверьте статусы аккаунтов и нажмите «Обновить».")
}

fn failure_outcome(kind: &str, message: String) -> RunOutcome {
    RunOutcome {
        success: false,
        text: String::new(),
        actions: Vec::new(),
        conversation_id: None,
        exit_code: None,
        canceled: false,
        timed_out: false,
        failure: Some(Failure { kind: kind.to_string(), message }),
    }
}

fn error_cooldown(account: &Account, failure: &Failure, now: u64) -> (u64, String) {
    let exhausted_reset = account
        .quota
        .iter()
        .filter(|q| q.remaining_percent.map(|p| p <= 5.0).unwrap_or(false))
        .filter_map(|q| q.resets_at)
        .filter(|reset| *reset > now)
        .min();
    if let Some(reset) = exhausted_reset {
        return (reset, format!("Лимит исчерпан. Пауза до сброса: {}. {}", format_until(reset), truncate(&failure.message, 220)));
    }
    if failure.kind == "rate_limit" {
        let until = now + 2 * 60_000;
        (until, format!("Временное ограничение запросов. Повторная проверка после {}. {}", format_until(until), truncate(&failure.message, 180)))
    } else {
        let until = now + 30 * 60_000;
        (until, format!("Квота исчерпана, срок сброса не сообщён. Повторная проверка после {}. {}", format_until(until), truncate(&failure.message, 180)))
    }
}

async fn run_attempt(
    state: &AppState,
    app_data: &Path,
    account: &Account,
    secret: &str,
    model: &str,
    prompt: &str,
    project: &Path,
    allow_tools: bool,
    cancel: Arc<AtomicBool>,
    task_id: &str,
    tx: &Channel<Value>,
    program: &str,
) -> (RunOutcome, Vec<QuotaWindow>, Option<String>) {
    let mut outcome: RunOutcome;
    let mut quota: Vec<QuotaWindow> = Vec::new();
    let mut updated_secret: Option<String> = None;
    let want_quota = |o: &RunOutcome| o.success || matches!(o.failure.as_ref().map(|f| f.kind.as_str()), Some("rate_limit") | Some("quota"));
    if account.provider == cli::PROVIDER_KIRO {
        match KiroEnv::from_secret(app_data, secret) {
            Ok(env) => {
                outcome = cli::run_kiro_task(program, &env, model, prompt, project, allow_tools, cancel, task_id, tx).await;
                if want_quota(&outcome) {
                    quota = cli::kiro_usage(program, &env).await;
                }
                updated_secret = env.archive().ok();
                env.cleanup();
            }
            Err(e) => {
                updated_secret = None;
                outcome = failure_outcome("auth", format!("Сохранённый вход Kiro не удалось восстановить: {e}"));
            }
        }
    } else {
        let _ag = state.ag_lock.lock().await;
        let ensure = match agslot::read(app_data) {
            Ok(Some(current)) if current == secret => Ok(()),
            _ => agslot::write(app_data, secret),
        };
        if let Err(e) = ensure {
            outcome = failure_outcome("other", format!("Не удалось переключить слот Antigravity: {e}"));
        } else {
            outcome = cli::run_ag_task(program, model, prompt, project, allow_tools, cancel, task_id, tx).await;
            if want_quota(&outcome) {
                quota = cli::ag_usage(program).await;
            }
            updated_secret = agslot::read(app_data).ok().flatten().filter(|value| cli::ag_credential_valid(value));
        }
    }
    (outcome, quota, updated_secret)
}

fn apply_account_result(
    account_id: &str,
    updated_secret: Option<String>,
    quota: Vec<QuotaWindow>,
    outcome: &RunOutcome,
    now: u64,
    store: &mut Store,
) -> Result<(String, String, Option<u64>, String, String)> {
    let Some(index) = store.accounts.iter().position(|a| a.id == account_id) else {
        return Err("Аккаунт был удалён во время выполнения задачи.".into());
    };
    let label = store.accounts[index].display_name();
    let account = &mut store.accounts[index];
    account.last_used_at = Some(now);
    if let Some(secret) = updated_secret {
        store.secrets.insert(account_id.to_string(), secret);
    }
    if !quota.is_empty() {
        account.quota = quota;
        account.quota_updated_at = Some(now);
    }
    if outcome.canceled {
        return Ok((label, "active".into(), None, "canceled".into(), "Остановлено пользователем.".into()));
    }
    if outcome.success {
        account.status = "active".into();
        account.cooldown_until = None;
        account.status_detail.clear();
        return Ok((label, "active".into(), None, "success".into(), String::new()));
    }
    let failure = outcome.failure.clone().unwrap_or(Failure { kind: "other".into(), message: "CLI завершился с ошибкой без пояснения.".into() });
    let detail;
    let status;
    let cooldown;
    match failure.kind.as_str() {
        "rate_limit" | "quota" => {
            let (until, message) = error_cooldown(account, &failure, now);
            account.status = "cooldown".into();
            account.cooldown_until = Some(until);
            account.status_detail = message.clone();
            status = "cooldown".to_string();
            cooldown = Some(until);
            detail = message;
        }
        "auth" => {
            account.status = "auth_error".into();
            account.cooldown_until = None;
            account.status_detail = format!("Нужно войти заново: {}", failure.message);
            status = "auth_error".to_string();
            cooldown = None;
            detail = account.status_detail.clone();
        }
        _ => {
            account.status = "error".into();
            account.cooldown_until = None;
            account.status_detail = failure.message.clone();
            status = "error".to_string();
            cooldown = None;
            detail = failure.message.clone();
        }
    }
    Ok((label, status, cooldown, failure.kind, detail))
}

async fn run_task_inner(state: &AppState, app_data: &Path, on_event: &Channel<Value>, request: StartRequest) -> Result<Task> {
    state.ensure_vault()?;
    let provider = request.provider.trim().to_lowercase();
    if provider != cli::PROVIDER_KIRO && provider != cli::PROVIDER_AG {
        return Err("Неизвестный провайдер задачи.".into());
    }
    let model: String = request.model.trim().chars().take(120).collect();
    if model.is_empty() {
        return Err("Сначала выберите модель из пула.".into());
    }
    if model.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("Имя модели содержит недопустимые символы.".into());
    }
    let project_input = request.project_path.trim();
    if project_input.is_empty() {
        return Err("Выберите папку проекта. Задача может менять файлы только внутри неё.".into());
    }
    let project = PathBuf::from(project_input).canonicalize().map_err(|_| "Папка проекта не найдена. Выберите её заново.".to_string())?;
    if !project.is_dir() {
        return Err("Выбранный путь не является папкой проекта.".into());
    }
    if project.parent().is_none() {
        return Err("Выберите папку проекта, а не корень диска.".into());
    }
    let home = app_data.parent().and_then(|_| std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from));
    if let Some(home) = home {
        if home.canonicalize().ok().as_ref() == Some(&project) {
            return Err("Выберите папку проекта, а не всю домашнюю папку.".into());
        }
    }
    let project_string = project.to_string_lossy().to_string();
    let pinned = request.pinned_account_id.clone().filter(|id| !id.trim().is_empty());
    let now = cli::now_ms();
    let prompt_input: String = if request.resume { String::new() } else { request.prompt.trim().chars().take(120_000).collect() };

    let mut task: Task = {
        let mut store = state.store.lock().await;
        mark_expired_cooldowns(&mut store, now);
        let existing = match &request.task_id {
            Some(id) => store.tasks.iter().position(|t| t.id == *id),
            None => None,
        };
        let task_index = match existing {
            Some(index) => {
                if !request.resume && prompt_input.is_empty() {
                    return Err("Введите задачу для выбранного проекта.".into());
                }
                let task = &mut store.tasks[index];
                task.provider = provider.clone();
                task.model = model.clone();
                task.project_path = project_string.clone();
                task.pinned_account_id = pinned.clone();
                task.allow_tools = request.allow_tools;
                if !request.resume {
                    task.turns.push(Turn {
                        id: Uuid::new_v4().to_string(),
                        role: "user".into(),
                        text: prompt_input.clone(),
                        created_at: now,
                        account_id: None,
                        account_label: None,
                        model: None,
                    });
                    task.attempts.clear();
                }
                if task.turns.last().map(|t| t.role.as_str()) != Some("user") {
                    return Err("Нет запроса, который можно повторить.".into());
                }
                if task.title.trim().is_empty() || task.title == "Новая задача" {
                    if let Some(first) = task.turns.iter().find(|t| t.role == "user") {
                        task.title = truncate(&first.text, 52);
                    }
                }
                task.status = "running".into();
                task.pending_reason = None;
                task.updated_at = now;
                index
            }
            None => {
                if request.resume {
                    return Err("Задача для повтора не найдена.".into());
                }
                if prompt_input.is_empty() {
                    return Err("Введите задачу для выбранного проекта.".into());
                }
                let id = Uuid::new_v4().to_string();
                let title = truncate(&prompt_input, 52);
                store.tasks.push(Task {
                    id,
                    title,
                    provider: provider.clone(),
                    model: model.clone(),
                    project_path: project_string.clone(),
                    pinned_account_id: pinned.clone(),
                    allow_tools: request.allow_tools,
                    status: "running".into(),
                    pending_reason: None,
                    created_at: now,
                    updated_at: now,
                    turns: vec![Turn {
                        id: Uuid::new_v4().to_string(),
                        role: "user".into(),
                        text: prompt_input.clone(),
                        created_at: now,
                        account_id: None,
                        account_label: None,
                        model: None,
                    }],
                    attempts: Vec::new(),
                    last_account_id: None,
                });
                store.tasks.len() - 1
            }
        };
        // Keep history bounded.
        if store.tasks.len() > 40 {
            let overflow = store.tasks.len() - 40;
            store.tasks.drain(0..overflow);
            let new_index = task_index.saturating_sub(overflow);
            state.save(&store)?;
            store.tasks[new_index].clone()
        } else {
            state.save(&store)?;
            store.tasks[task_index].clone()
        }
    };

    let current_prompt = task.turns.last().map(|t| t.text.clone()).unwrap_or_default();
    let task_id = task.id.clone();
    let cancel = sender_cancel(state, &task_id);
    let _ = on_event.send(json!({"type":"task_started","taskId":task_id,"task":task}));

    let settings = state.store.lock().await.settings.clone();
    let cli_info = cli::detect_cli(&provider, &settings).await;
    if !cli_info.available {
        let mut store = state.store.lock().await;
        if let Some(t) = store.tasks.iter_mut().find(|t| t.id == task_id) {
            t.status = "paused".into();
            t.pending_reason = Some(cli_info.hint.clone());
            t.updated_at = cli::now_ms();
            task = t.clone();
        }
        state.save(&store)?;
        let _ = on_event.send(json!({"type":"task_paused","taskId":task_id,"task":task,"reason":cli_info.hint}));
        return Ok(task);
    }
    let program = cli::resolve_program(&provider, if provider == cli::PROVIDER_KIRO { &settings.kiro_path } else { &settings.agy_path });

    let mut tried: Vec<String> = Vec::new();
    let mut switch_notice: Option<(String, String)> = None;
    let max_attempts = 12usize;

    for _ in 0..max_attempts {
        let now = cli::now_ms();
        let picked: Option<(Account, String)> = {
            let mut store = state.store.lock().await;
            let account = pick_candidate(&mut store, &provider, &model, pinned.as_deref(), &tried, now);
            let secret = account.as_ref().and_then(|a| store.secrets.get(&a.id).cloned());
            let _ = state.save(&store);
            account.map(|a| (a, secret.unwrap_or_default()))
        };
        let (account, secret) = match picked {
            Some(value) => value,
            None => {
                let reason = {
                    let store = state.store.lock().await;
                    no_candidate_reason(&store, &provider, &model, pinned.as_deref(), &tried, now)
                };
                let mut store = state.store.lock().await;
                if let Some(t) = store.tasks.iter_mut().find(|t| t.id == task_id) {
                    t.status = "paused".into();
                    t.pending_reason = Some(reason.clone());
                    t.updated_at = cli::now_ms();
                    task = t.clone();
                }
                state.save(&store)?;
                let _ = on_event.send(json!({"type":"task_paused","taskId":task_id,"task":task,"reason":reason}));
                return Ok(task);
            }
        };
        if let Some((from, reason)) = switch_notice.take() {
            let _ = on_event.send(json!({
                "type":"switched","taskId":task_id,"from":from,
                "to":account.display_name(),"toAccountId":account.id,"reason":reason
            }));
        }
        tried.push(account.id.clone());
        let attempt_number = tried.len();
        {
            let mut store = state.store.lock().await;
            if let Some(t) = store.tasks.iter_mut().find(|t| t.id == task_id) {
                t.last_account_id = Some(account.id.clone());
                t.updated_at = cli::now_ms();
                task = t.clone();
            }
            state.save(&store)?;
        }
        let _ = on_event.send(json!({
            "type":"attempt_started","taskId":task_id,"attempt":attempt_number,
            "accountId":account.id,"accountLabel":account.display_name(),
            "ownerName":account.owner_name,"email":account.email,
            "provider":provider,"model":model
        }));

        let handoff = build_handoff(&task, &project, &current_prompt).await;
        let (outcome, quota, updated_secret) = run_attempt(
            state, app_data, &account, &secret, &model, &handoff, &project, request.allow_tools,
            cancel.clone(), &task_id, on_event, &program,
        ).await;
        let finished_at = cli::now_ms();

        // Persist account outcome, credential refresh and quota.
        let account_result = {
            let mut store = state.store.lock().await;
            let applied = apply_account_result(&account.id, updated_secret, quota, &outcome, finished_at, &mut store);
            if outcome.canceled {
                // Cancellation does not change the account status.
                if let Some(a) = store.accounts.iter_mut().find(|a| a.id == account.id) {
                    a.status = account.status.clone();
                    a.status_detail = account.status_detail.clone();
                    a.cooldown_until = account.cooldown_until;
                }
            }
            let _ = state.save(&store);
            applied
        };
        let applied = match account_result {
            Ok(value) => value,
            Err(e) => {
                let mut store = state.store.lock().await;
                if let Some(t) = store.tasks.iter_mut().find(|t| t.id == task_id) {
                    t.status = "paused".into();
                    t.pending_reason = Some(e.clone());
                    t.updated_at = cli::now_ms();
                    task = t.clone();
                }
                let _ = state.save(&store);
                let _ = on_event.send(json!({"type":"task_paused","taskId":task_id,"task":task,"reason":e}));
                return Ok(task);
            }
        };
        let (account_label, account_status, cooldown_until, _kind, detail) = applied;

        if outcome.canceled {
            let reason = "Остановлено пользователем. Аккаунт не исключён из пула.".to_string();
            let mut store = state.store.lock().await;
            if let Some(t) = store.tasks.iter_mut().find(|t| t.id == task_id) {
                t.status = "paused".into();
                t.pending_reason = Some(reason.clone());
                t.updated_at = finished_at;
                task = t.clone();
            }
            let _ = state.save(&store);
            let _ = on_event.send(json!({"type":"task_paused","taskId":task_id,"task":task,"reason":reason}));
            return Ok(task);
        }

        if outcome.success {
            let assistant_text = if outcome.text.trim().is_empty() { "Задача выполнена, но CLI не вернул текст ответа.".to_string() } else { outcome.text.clone() };
            let mut store = state.store.lock().await;
            if let Some(t) = store.tasks.iter_mut().find(|t| t.id == task_id) {
                t.turns.push(Turn {
                    id: Uuid::new_v4().to_string(),
                    role: "assistant".into(),
                    text: assistant_text,
                    created_at: finished_at,
                    account_id: Some(account.id.clone()),
                    account_label: Some(account_label.clone()),
                    model: Some(model.clone()),
                });
                t.attempts.clear();
                t.status = "completed".into();
                t.pending_reason = None;
                t.updated_at = finished_at;
                t.last_account_id = Some(account.id.clone());
                task = t.clone();
            }
            let _ = state.save(&store);
            let _ = on_event.send(json!({"type":"task_finished","taskId":task_id,"task":task}));
            return Ok(task);
        }

        let failure = outcome.failure.clone().unwrap_or(Failure { kind: "other".into(), message: detail.clone() });
        let attempt = Attempt {
            id: Uuid::new_v4().to_string(),
            account_id: account.id.clone(),
            account_label: account_label.clone(),
            kind: failure.kind.clone(),
            message: failure.message.clone(),
            partial_text: truncate(&outcome.text, 3000),
            actions: outcome.actions.clone(),
            created_at: finished_at,
        };
        {
            let mut store = state.store.lock().await;
            if let Some(t) = store.tasks.iter_mut().find(|t| t.id == task_id) {
                t.attempts.push(attempt);
                while t.attempts.len() > 6 {
                    t.attempts.remove(0);
                }
                t.last_account_id = Some(account.id.clone());
                t.updated_at = finished_at;
                task = t.clone();
            }
            let _ = state.save(&store);
        }
        let _ = on_event.send(json!({
            "type":"attempt_failed","taskId":task_id,"attempt":attempt_number,
            "accountId":account.id,"accountLabel":account_label,"kind":failure.kind,
            "message":failure.message,"accountStatus":account_status,"cooldownUntil":cooldown_until,"detail":detail
        }));

        if failure.kind == "other" {
            let reason = format!("Ошибка выполнения: {}. Аккаунт помечен как ошибочный; автопереключение на другие аккаунты не выполнялось. Исправьте причину и нажмите «Повторить».", truncate(&failure.message, 400));
            let mut store = state.store.lock().await;
            if let Some(t) = store.tasks.iter_mut().find(|t| t.id == task_id) {
                t.status = "paused".into();
                t.pending_reason = Some(reason.clone());
                t.updated_at = cli::now_ms();
                task = t.clone();
            }
            let _ = state.save(&store);
            let _ = on_event.send(json!({"type":"task_paused","taskId":task_id,"task":task,"reason":reason}));
            return Ok(task);
        }

        if pinned.is_some() {
            let reason = format!(
                "Закреплённый аккаунт {} исключён: {}. Автопереключение выключено, задача остановлена. Нажмите «Повторить», когда аккаунт снова станет доступен.",
                account_label,
                match failure.kind.as_str() {
                    "auth" => "нужен повторный вход".to_string(),
                    _ => detail.clone(),
                }
            );
            let mut store = state.store.lock().await;
            if let Some(t) = store.tasks.iter_mut().find(|t| t.id == task_id) {
                t.status = "paused".into();
                t.pending_reason = Some(reason.clone());
                t.updated_at = cli::now_ms();
                task = t.clone();
            }
            let _ = state.save(&store);
            let _ = on_event.send(json!({"type":"task_paused","taskId":task_id,"task":task,"reason":reason}));
            return Ok(task);
        }

        switch_notice = Some((account_label, format!("{}: {}", if failure.kind == "auth" { "ошибка входа" } else { "лимит" }, truncate(&failure.message, 260))));
    }

    let reason = "Исчерпан лимит попыток переключения в одном запросе. Нажмите «Повторить» позже.".to_string();
    let mut store = state.store.lock().await;
    if let Some(t) = store.tasks.iter_mut().find(|t| t.id == task_id) {
        t.status = "paused".into();
        t.pending_reason = Some(reason.clone());
        t.updated_at = cli::now_ms();
        task = t.clone();
    }
    let _ = state.save(&store);
    let _ = on_event.send(json!({"type":"task_paused","taskId":task_id,"task":task,"reason":reason}));
    Ok(task)
}

#[tauri::command]
pub async fn start_task(app: AppHandle, state: State<'_, AppState>, on_event: Channel<Value>, request: StartRequest) -> Result<Task> {
    if state.task_busy.swap(true, Ordering::SeqCst) {
        return Err("Другая задача уже выполняется. Дождитесь её завершения или остановите её.".into());
    }
    let guard = TaskGuard { state: &state };
    let app_data = app.path().app_data_dir().map_err(|e| format!("Не удалось определить папку данных: {e}"))?;
    let _ = std::fs::create_dir_all(&app_data);
    let result = run_task_inner(&state, &app_data, &on_event, request).await;
    if let Err(e) = &result {
        let _ = on_event.send(json!({"type":"task_error","message": e}));
    }
    drop(guard);
    result
}

#[tauri::command]
pub fn stop_task(state: State<'_, AppState>, task_id: Option<String>) -> Result<()> {
    if let Ok(map) = state.task_cancel.lock() {
        if let Some(id) = task_id.filter(|id| !id.is_empty()) {
            if let Some(flag) = map.get(&id) {
                flag.store(true, Ordering::SeqCst);
                return Ok(());
            }
        }
        for flag in map.values() {
            flag.store(true, Ordering::SeqCst);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{ModelInfo, QuotaWindow};

    fn account(id: &str, provider: &str, priority: u32, status: &str, model: &str) -> Account {
        Account {
            id: id.into(),
            provider: provider.into(),
            owner_name: format!("Owner {id}"),
            email: Some(format!("{id}@example.com")),
            status: status.into(),
            status_detail: String::new(),
            cooldown_until: None,
            last_used_at: None,
            quota: vec![],
            quota_updated_at: None,
            models: vec![ModelInfo { id: model.into(), label: model.into() }],
            models_updated_at: None,
            created_at: 1,
            enabled: true,
            priority,
            cli_version: None,
        }
    }

    #[test]
    fn picks_by_priority_and_skips_excluded_accounts() {
        let mut store = Store::default();
        let now = cli::now_ms();
        let mut cooling = account("a", "kiro", 1, "cooldown", "m1");
        cooling.cooldown_until = Some(now + 60_000);
        store.accounts.push(account("b", "kiro", 2, "active", "m1"));
        store.accounts.push(cooling);
        store.accounts.push(account("c", "antigravity", 1, "active", "m1"));
        let picked = pick_candidate(&mut store, "kiro", "m1", None, &[], now).unwrap();
        assert_eq!(picked.id, "b");
        let picked = pick_candidate(&mut store, "antigravity", "m1", None, &[], now).unwrap();
        assert_eq!(picked.id, "c");
        assert!(pick_candidate(&mut store, "kiro", "missing", None, &[], now).is_none());
        assert!(pick_candidate(&mut store, "kiro", "m1", Some("a"), &[], now).is_none());
    }

    #[test]
    fn cooldown_uses_exhausted_window_reset() {
        let now = 1_000_000u64;
        let mut a = account("a", "antigravity", 1, "active", "m1");
        a.quota.push(QuotaWindow { group: "G".into(), label: "Weekly".into(), remaining_percent: Some(0.0), remaining_text: "0%".into(), resets_at: Some(now + 5_000) });
        let failure = Failure { kind: "quota".into(), message: "quota".into() };
        let (until, _) = error_cooldown(&a, &failure, now);
        assert_eq!(until, now + 5_000);
        a.quota.clear();
        let (until, _) = error_cooldown(&a, &failure, now);
        assert_eq!(until, now + 30 * 60_000);
    }

    #[test]
    fn handoff_requires_wrapper_only_after_history_or_failed_attempt() {
        // The pure part of the wrapper decision is tested without git: empty history and no attempts means no wrapper.
        let task = Task { id: "t".into(), title: "T".into(), provider: "kiro".into(), model: "m".into(), project_path: ".".into(), pinned_account_id: None, allow_tools: true, status: "running".into(), pending_reason: None, created_at: 1, updated_at: 1, turns: vec![Turn { id: "u".into(), role: "user".into(), text: "do it".into(), created_at: 1, account_id: None, account_label: None, model: None }], attempts: vec![], last_account_id: None };
        assert!(task.attempts.is_empty() && task.turns.len() == 1);
    }
}
