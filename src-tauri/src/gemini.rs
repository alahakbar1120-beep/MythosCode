use crate::{err, http, AppState, Result};
use keyring::Entry;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{fs, path::PathBuf};
use tauri::{AppHandle, Manager, State};

const SERVICE: &str = "mythos-code-gemini";
const MAX_KEY_BYTES: usize = 512;
const MODELS: [&str; 3] = ["gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.5-flash-lite"];

#[derive(Default, Serialize, Deserialize)]
struct AccountIndex { accounts: Vec<String> }

fn account_name(raw: &str) -> Result<String> {
    let value = raw.trim();
    if value.is_empty() || value.len() > 48 || !value.chars().all(|c| c.is_alphanumeric() || c == '-' || c == '_') {
        return Err("Account name must contain 1–48 letters, numbers, hyphens or underscores.".into());
    }
    Ok(value.to_owned())
}
fn index_path(app: &AppHandle) -> Result<PathBuf> {
    let dir = app.path().app_data_dir().map_err(err)?;
    fs::create_dir_all(&dir).map_err(err)?;
    Ok(dir.join("gemini-accounts.json"))
}
fn read_index(app: &AppHandle) -> Result<AccountIndex> {
    let path = index_path(app)?;
    if !path.exists() { return Ok(AccountIndex::default()); }
    let raw = fs::read_to_string(path).map_err(err)?;
    serde_json::from_str(&raw).map_err(err)
}
fn write_index(app: &AppHandle, index: &AccountIndex) -> Result<()> {
    let path = index_path(app)?;
    let temp = path.with_extension("json.tmp");
    fs::write(&temp, serde_json::to_vec_pretty(index).map_err(err)?).map_err(err)?;
    { let _ = fs::remove_file(&path); fs::rename(temp, path).map_err(err) }
}
fn entry(name: &str) -> Result<Entry> {
    Entry::new(SERVICE, name).map_err(err)
}

#[tauri::command]
pub async fn list_gemini_accounts(app: AppHandle) -> Result<Vec<String>> {
    Ok(read_index(&app)?.accounts)
}
#[tauri::command]
pub async fn save_gemini_account(app: AppHandle, name: String, api_key: String) -> Result<()> {
    let name = account_name(&name)?;
    let key = api_key.trim();
    if key.len() < 20 || key.len() > MAX_KEY_BYTES || key.chars().any(char::is_whitespace) {
        return Err("The API key looks invalid. Check that it contains no spaces or line breaks.".into());
    }
    entry(&name)?.set_password(key).map_err(|_| "Could not save the key in the operating-system credential store. Check that the system keychain is available.".to_string())?;
    let mut index = read_index(&app)?;
    if !index.accounts.contains(&name) {
        if index.accounts.len() >= 10 { return Err("Mythos keeps up to 10 keys. Remove one before adding another.".into()); }
        index.accounts.push(name); index.accounts.sort();
    }
    write_index(&app, &index)
}
#[tauri::command]
pub async fn delete_gemini_account(app: AppHandle, name: String) -> Result<()> {
    let name = account_name(&name)?;
    let _ = entry(&name)?.delete_credential();
    let mut index = read_index(&app)?;
    index.accounts.retain(|item| item != &name);
    write_index(&app, &index)
}

#[tauri::command]
pub async fn gemini_generate(_app: AppHandle, state: State<'_,AppState>, request_id: String, account: String, model: String, effort: String, prompt: String, system_prompt: String, images: Option<Vec<String>>, settings: Option<Value>) -> Result<Value> {
    let account = account_name(&account)?;
    if !MODELS.contains(&model.as_str()) { return Err("Unsupported Gemini model.".into()); }
    if prompt.trim().is_empty() || prompt.len() > 900_000 { return Err("Prompt is empty or exceeds the 900 KB limit.".into()); }
    if system_prompt.trim().is_empty() || system_prompt.len() > 30_000 { return Err("System prompt is empty or exceeds the 30 KB limit.".into()); }
    let effort_allowed = match model.as_str() {
        "gemini-4-hydrogen" => ["Low", "Medium", "High", "XHigh"].contains(&effort.as_str()),
        "gemini-3.8-flash" => ["Low", "Medium", "High"].contains(&effort.as_str()),
        "gemini-3.5-flash-lite" => ["Minimal", "Low", "Medium", "High"].contains(&effort.as_str()),
        _ => false
    };
    if !effort_allowed { return Err(format!("Thinking level '{effort}' is not supported by {model}.")); }
    let api_key = entry(&account)?.get_password().map_err(|_| format!("No API key is saved for account '{account}'. Add it in Mythos Code settings."))?;
    let mut generation = json!({
        "responseMimeType": "application/json",
        "responseSchema": {
            "type": "OBJECT",
            "properties": {
                "message": {"type": "STRING"},
                "summary": {"type": "STRING"},
                "questions": {
                    "type": "ARRAY",
                    "items": {
                        "type": "OBJECT",
                        "properties": {
                            "id": {"type": "STRING"},
                            "prompt": {"type": "STRING"},
                            "options": {"type": "ARRAY", "items": {"type": "STRING"}}
                        },
                        "required": ["id", "prompt", "options"],
                        "propertyOrdering": ["id", "prompt", "options"]
                    }
                },
                "recommendedRecipe": {"type":"STRING","enum":["","npm_install","npm_build","npm_test","cargo_build","cargo_test","flutter_analyze","flutter_build_apk","godot_check","python_test","maven_build","maven_jar","gradle_apk","gradle_jar","tauri_windows","tauri_android"]},
                "changes": {
                    "type": "ARRAY",
                    "items": {
                        "type": "OBJECT",
                        "properties": {
                            "action": {"type": "STRING", "enum": ["create", "update", "delete"]},
                            "path": {"type": "STRING"},
                            "content": {"type": "STRING"}
                        },
                        "required": ["action", "path"],
                        "propertyOrdering": ["action", "path", "content"]
                    }
                }
            },
            "required": ["message", "summary", "changes", "questions", "recommendedRecipe"],
            "propertyOrdering": ["message", "summary", "questions", "changes", "recommendedRecipe"]
        }
    });
    let thinking = match effort.as_str() {
        "Minimal" => Some("MINIMAL"),
        "Low" => Some("LOW"),
        "Medium" => Some("MEDIUM"),
        "High" => Some("HIGH"),
        "XHigh" => Some("XHIGH"),
        _ => None
    };
    if let Some(level) = thinking {
        generation["thinkingConfig"] = json!({"thinkingLevel": level});
    }
    let temperature = settings.as_ref().and_then(|s| s.get("temperature")).and_then(Value::as_f64).unwrap_or(0.15);
    let max_output_tokens = settings.as_ref().and_then(|s| s.get("maxOutputTokens")).and_then(Value::as_u64).unwrap_or(32768);
    generation["temperature"] = json!(temperature);
    generation["maxOutputTokens"] = json!(max_output_tokens);
    let mut user_parts: Vec<Value> = Vec::new();
    if !prompt.trim().is_empty() { user_parts.push(json!({"text": prompt})); }
    if let Some(imgs) = &images {
        for img in imgs {
            if let Some(rest) = img.trim().strip_prefix("data:") {
                if let Some((mime, data)) = rest.split_once(";base64,") {
                    user_parts.push(json!({"inlineData": {"mimeType": mime, "data": data}}));
                }
            }
        }
    }
    if user_parts.is_empty() { user_parts.push(json!({"text": prompt})); }
    let safety_settings = json!([
        {"category":"HARM_CATEGORY_HARASSMENT","threshold":"BLOCK_NONE"},
        {"category":"HARM_CATEGORY_HATE_SPEECH","threshold":"BLOCK_NONE"},
        {"category":"HARM_CATEGORY_SEXUALLY_EXPLICIT","threshold":"BLOCK_NONE"},
        {"category":"HARM_CATEGORY_DANGEROUS_CONTENT","threshold":"BLOCK_NONE"},
        {"category":"HARM_CATEGORY_CIVIC_INTEGRITY","threshold":"BLOCK_NONE"}
    ]);
    let body = json!({
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": user_parts}],
        "generationConfig": generation,
        "safetySettings": safety_settings
    });
    if request_id.trim().is_empty() || request_id.len()>128 { return Err("Invalid Gemini request identifier.".into()); }
    {
        let mut consumed=state.gemini_requests.lock().map_err(err)?;
        if consumed.iter().any(|id|id==&request_id) { return Err("This Code Send has already consumed its Gemini request. Automatic retries are blocked.".into()); }
        consumed.push_back(request_id);
        while consumed.len()>10_000 { consumed.pop_front(); }
    }
    let response = http()?.post(format!("https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"))
        .header("x-goog-api-key", api_key)
        .json(&body).send().await.map_err(|e| format!("Gemini network request failed: {e}"))?;
    let status = response.status();
    let raw = response.text().await.map_err(err)?;
    if !status.is_success() {
        let detail = serde_json::from_str::<Value>(&raw).ok()
            .and_then(|v| v.pointer("/error/message").and_then(Value::as_str).map(str::to_owned))
            .unwrap_or_else(|| format!("HTTP {}", status.as_u16()));
        return Err(format!("Gemini API error ({}): {}", status.as_u16(), detail.chars().take(700).collect::<String>()));
    }
    let value: Value = serde_json::from_str(&raw).map_err(|_| "Gemini returned invalid JSON.")?;
    let text = value.pointer("/candidates/0/content/parts")
        .and_then(Value::as_array).map(|parts| parts.iter().filter_map(|p| p.get("text").and_then(Value::as_str)).collect::<String>())
        .filter(|s| !s.trim().is_empty()).ok_or("Gemini returned no response text.")?;
    let payload: Value = serde_json::from_str(&text).map_err(|_| "Gemini response did not match the required JSON format.")?;
    if !payload.get("message").and_then(Value::as_str).is_some() || !payload.get("changes").and_then(Value::as_array).is_some() {
        return Err("Gemini response is missing required fields.".into());
    }
    Ok(json!({
        "result": payload,
        "modelVersion": value.get("modelVersion"),
        "usage": value.get("usageMetadata")
    }))
}

#[tauri::command]
pub async fn gemini_chat(state: State<'_,AppState>, request_id: String, account: String, model: String, effort: String, input: Value, system_prompt: String, settings: Option<Value>) -> Result<Value> {
    let account = account_name(&account)?;
    if !MODELS.contains(&model.as_str()) { return Err("Unsupported Gemini model.".into()); }
    if request_id.trim().is_empty() || request_id.len()>128 { return Err("Invalid Gemini request identifier.".into()); }
    if system_prompt.trim().is_empty() || system_prompt.len()>30_000 { return Err("System instructions are empty or too long.".into()); }
    let entries=input.as_array().ok_or("Chat history is invalid.")?;
    if entries.is_empty() || entries.len()>100 { return Err("Chat history is empty or too long.".into()); }
    let mut contents=Vec::new();
    for item in entries {
        let role=match item.get("role").and_then(Value::as_str).unwrap_or("user") { "assistant"|"model"=>"model", _=>"user" };
        let text=if let Some(value)=item.get("content").and_then(Value::as_str) { value.to_owned() }
        else { item.get("content").and_then(Value::as_array).into_iter().flatten().filter_map(|part|part.get("text").and_then(Value::as_str)).collect::<Vec<_>>().join("\n") };
        let mut parts: Vec<Value> = Vec::new();
        if !text.trim().is_empty() { parts.push(json!({"text": text})); }
        if let Some(imgs)=item.get("images").and_then(Value::as_array) {
            for img in imgs {
                if let Some(s)=img.as_str() {
                    if let Some(rest)=s.trim().strip_prefix("data:") {
                        if let Some((mime,data))=rest.split_once(";base64,") {
                            parts.push(json!({"inlineData":{"mimeType":mime,"data":data}}));
                        }
                    }
                }
            }
        }
        if !parts.is_empty() { contents.push(json!({"role":role,"parts":parts})); }
    }
    if contents.is_empty() { return Err("Chat history contains no text.".into()); }
    let api_key=entry(&account)?.get_password().map_err(|_|format!("No Gemini API key is saved for '{account}'. Add it in Chat settings."))?;
    {
        let mut consumed=state.gemini_requests.lock().map_err(err)?;
        if consumed.iter().any(|id|id==&request_id) { return Err("This chat send has already used its Gemini request. Automatic retries are blocked.".into()); }
        consumed.push_back(request_id);
        while consumed.len()>10_000 { consumed.pop_front(); }
    }
    let temperature = settings.as_ref().and_then(|s| s.get("temperature")).and_then(Value::as_f64).unwrap_or(0.75);
    let max_output_tokens = settings.as_ref().and_then(|s| s.get("maxOutputTokens")).and_then(Value::as_u64).unwrap_or(8192);
    let mut generation=json!({"temperature":temperature,"maxOutputTokens":max_output_tokens});
    let level=match effort.as_str(){"Low"=>Some("LOW"),"Medium"=>Some("MEDIUM"),"High"=>Some("HIGH"),"XHigh"=>Some("HIGH"),_=>None};
    if let Some(level)=level { generation["thinkingConfig"]=json!({"thinkingLevel":level}); }
    // Auto tools based on last user prompt
    let last_user_text = entries.iter().rev().filter_map(|e| e.get("content").and_then(Value::as_str).map(str::to_owned)).next().unwrap_or_default();
    let lower = last_user_text.to_lowercase();
    let search_terms = ["search","latest","today","news","current","price","weather","release","research","find online","найди","поиск","новост","актуальн","сегодня","цена","погода","исследуй"];
    let code_terms = ["code","function","class","script","bug","error","typescript","javascript","python","rust","sql","regex","algorithm","calculate","compute","код","функци","ошибк","скрипт","посчитай"];
    let mut tools: Vec<Value> = Vec::new();
    if search_terms.iter().any(|term| lower.contains(term)) { tools.push(json!({"googleSearch":{}})); }
    if code_terms.iter().any(|term| lower.contains(term)) { tools.push(json!({"codeExecution":{}})); }
    let safety_settings = json!([
        {"category":"HARM_CATEGORY_HARASSMENT","threshold":"BLOCK_NONE"},
        {"category":"HARM_CATEGORY_HATE_SPEECH","threshold":"BLOCK_NONE"},
        {"category":"HARM_CATEGORY_SEXUALLY_EXPLICIT","threshold":"BLOCK_NONE"},
        {"category":"HARM_CATEGORY_DANGEROUS_CONTENT","threshold":"BLOCK_NONE"},
        {"category":"HARM_CATEGORY_CIVIC_INTEGRITY","threshold":"BLOCK_NONE"}
    ]);
    let mut body=json!({"systemInstruction":{"parts":[{"text":system_prompt}]},"contents":contents,"generationConfig":generation,"safetySettings":safety_settings});
    if !tools.is_empty() { body["tools"]=json!(tools); }
    let response=http()?.post(format!("https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"))
        .header("x-goog-api-key",api_key).json(&body).send().await.map_err(|e|format!("Gemini request failed: {e}"))?;
    let status=response.status();let raw=response.text().await.map_err(err)?;
    if !status.is_success(){let detail=serde_json::from_str::<Value>(&raw).ok().and_then(|v|v.pointer("/error/message").and_then(Value::as_str).map(str::to_owned)).unwrap_or_else(||format!("HTTP {}",status.as_u16()));return Err(format!("Gemini API error ({}): {}",status.as_u16(),detail.chars().take(700).collect::<String>()));}
    let value:Value=serde_json::from_str(&raw).map_err(|_|"Gemini returned invalid JSON.")?;
    let text=value.pointer("/candidates/0/content/parts").and_then(Value::as_array).map(|parts|parts.iter().filter_map(|p|p.get("text").and_then(Value::as_str)).collect::<String>()).filter(|s|!s.trim().is_empty()).ok_or("Gemini returned no response text.")?;
    Ok(json!({"text":text,"usage":value.get("usageMetadata")}))
}

#[tauri::command]
pub async fn test_gemini_key(account: String, model: String) -> Result<Value> {
    let account = account_name(&account)?;
    if !MODELS.contains(&model.as_str()) { return Err("Выбрана неподдерживаемая модель Gemini.".into()); }
    let api_key = entry(&account)?.get_password().map_err(|_| format!("Для профиля «{account}» не сохранён ключ Gemini."))?;
    let body = json!({"contents":[{"role":"user","parts":[{"text":"Reply with exactly OK."}]}],"generationConfig":{"maxOutputTokens":8,"temperature":0}});
    let response = http()?.post(format!("https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"))
        .header("x-goog-api-key", api_key).json(&body).send().await.map_err(|_| "Не удалось подключиться к Gemini. Проверьте интернет и повторите попытку.")?;
    let status = response.status();
    let raw = response.text().await.map_err(|_| "Gemini не вернул ответ. Попробуйте ещё раз.")?;
    if !status.is_success() {
        let detail = serde_json::from_str::<Value>(&raw).ok().and_then(|v|v.pointer("/error/message").and_then(Value::as_str).map(str::to_owned)).unwrap_or_default();
        let reason = match status.as_u16() {
            400 | 401 => "Google отклонил ключ. Проверьте, что скопирован полный API key.",
            403 => "У ключа нет доступа к Gemini API. Проверьте ограничения ключа в Google AI Studio.",
            404 => "Модель недоступна для этого ключа.",
            429 => "Превышен лимит запросов Google AI Studio. Попробуйте позже.",
            _ => "Gemini API вернул ошибку. Проверьте настройки ключа и повторите попытку.",
        };
        return Err(if detail.is_empty() { reason.to_owned() } else { format!("{reason} Причина: {}", detail.chars().take(180).collect::<String>()) });
    }
    let value: Value = serde_json::from_str(&raw).map_err(|_| "Gemini вернул некорректный ответ. Попробуйте ещё раз.")?;
    let text = value.pointer("/candidates/0/content/parts").and_then(Value::as_array).map(|parts|parts.iter().filter_map(|p|p.get("text").and_then(Value::as_str)).collect::<String>()).unwrap_or_default();
    if text.trim().is_empty() { return Err("Ключ принят, но Gemini не вернул тестовый ответ. Проверьте доступность модели.".into()); }
    Ok(json!({"model":model,"success":true}))
}


#[tauri::command]
pub async fn test_gemini_models(account: String) -> Result<Value> {
    let account = account_name(&account)?;
    let api_key = entry(&account)?.get_password()
        .map_err(|_| format!("No API key is saved for account '{account}'."))?;
    let listing = http()?.get("https://generativelanguage.googleapis.com/v1beta/models")
        .query(&[("pageSize", "100")])
        .header("x-goog-api-key", &api_key)
        .send().await.map_err(|e| format!("Gemini model-list request failed: {e}"))?;
    let status = listing.status();
    let raw = listing.text().await.map_err(err)?;
    if !status.is_success() {
        let detail = serde_json::from_str::<Value>(&raw).ok()
            .and_then(|v| v.pointer("/error/message").and_then(Value::as_str).map(str::to_owned))
            .unwrap_or_else(|| format!("HTTP {}", status.as_u16()));
        return Err(format!("Gemini model-list error ({}): {}", status.as_u16(), detail.chars().take(500).collect::<String>()));
    }
    let catalog: Value = serde_json::from_str(&raw).map_err(|_| "Gemini returned invalid model metadata.")?;
    let listed = catalog.get("models").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut results = Vec::new();
    for model in MODELS {
        let metadata = listed.iter().find(|item| item.get("name").and_then(Value::as_str).and_then(|name| name.strip_prefix("models/")) == Some(model));
        let methods = metadata.and_then(|item| item.get("supportedGenerationMethods")).and_then(Value::as_array);
        let can_generate = methods.map(|items| items.iter().any(|method| method.as_str() == Some("generateContent"))).unwrap_or(false);
        if !can_generate {
            results.push(json!({
                "model": model,
                "success": false,
                "status": "unavailable",
                "message": if metadata.is_some() { "The API key can see this model, but it does not list generateContent support." } else { "This model ID is not listed by the Gemini API for this key." }
            }));
            continue;
        }
        let body = json!({
            "contents": [{"role":"user","parts":[{"text":"Reply with exactly OK."}]}],
            "generationConfig": {"maxOutputTokens": 8, "temperature": 0}
        });
        let response = match http()?.post(format!("https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"))
            .header("x-goog-api-key", &api_key).json(&body).send().await {
                Ok(response) => response,
                Err(error) => {
                    results.push(json!({"model":model,"success":false,"status":"network_error","message":error.to_string()}));
                    continue;
                }
            };
        let status = response.status();
        let response_raw = response.text().await.map_err(err)?;
        if !status.is_success() {
            let detail = serde_json::from_str::<Value>(&response_raw).ok()
                .and_then(|v| v.pointer("/error/message").and_then(Value::as_str).map(str::to_owned))
                .unwrap_or_else(|| format!("HTTP {}", status.as_u16()));
            results.push(json!({
                "model": model,
                "success": false,
                "status": status.as_u16(),
                "message": detail.chars().take(500).collect::<String>()
            }));
            continue;
        }
        let value: Value = match serde_json::from_str(&response_raw) {
            Ok(value) => value,
            Err(_) => {
                results.push(json!({"model":model,"success":false,"status":"invalid_response","message":"The API returned invalid JSON."}));
                continue;
            }
        };
        let answer = value.pointer("/candidates/0/content/parts")
            .and_then(Value::as_array)
            .map(|parts| parts.iter().filter_map(|part| part.get("text").and_then(Value::as_str)).collect::<String>())
            .unwrap_or_default();
        let success = !answer.trim().is_empty();
        results.push(json!({
            "model": model,
            "success": success,
            "status": if success { "passed" } else { "empty_response" },
            "message": if success { "API request succeeded and returned text." } else { "API request succeeded but returned no text." },
            "modelVersion": value.get("modelVersion")
        }));
    }
    Ok(json!({"results": results, "tested": MODELS.len(), "note": "One model-list request plus up to three generateContent test requests."}))
}

#[tauri::command]
pub async fn inspect_gemini_models(account: String) -> Result<Value> {
    let account = account_name(&account)?;
    let api_key = entry(&account)?.get_password().map_err(|_| format!("No API key is saved for account '{account}'."))?;
    let response = http()?.get("https://generativelanguage.googleapis.com/v1beta/models")
        .query(&[("pageSize", "100")])
        .header("x-goog-api-key", api_key)
        .send().await.map_err(|e| format!("Gemini model-list request failed: {e}"))?;
    let status = response.status();
    let raw = response.text().await.map_err(err)?;
    if !status.is_success() {
        let detail = serde_json::from_str::<Value>(&raw).ok()
            .and_then(|v| v.pointer("/error/message").and_then(Value::as_str).map(str::to_owned))
            .unwrap_or_else(|| format!("HTTP {}", status.as_u16()));
        return Err(format!("Gemini model-list error ({}): {}", status.as_u16(), detail.chars().take(600).collect::<String>()));
    }
    let value: Value = serde_json::from_str(&raw).map_err(|_| "Gemini returned invalid model metadata.")?;
    let wanted: Vec<Value> = value.get("models").and_then(Value::as_array).into_iter().flatten()
        .filter(|item| {
            let name = item.get("name").and_then(Value::as_str).unwrap_or("");
            MODELS.iter().any(|id| name.strip_prefix("models/") == Some(*id))
        })
        .map(|item| json!({
            "name": item.get("name"),
            "displayName": item.get("displayName"),
            "inputTokenLimit": item.get("inputTokenLimit"),
            "outputTokenLimit": item.get("outputTokenLimit"),
            "supportedGenerationMethods": item.get("supportedGenerationMethods"),
            "supportsGenerateContent": item.get("supportedGenerationMethods").and_then(Value::as_array).map(|methods| methods.iter().any(|method| method.as_str()==Some("generateContent"))).unwrap_or(false)
        })).collect();
    Ok(json!({"models": wanted}))
}
