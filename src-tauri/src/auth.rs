use crate::{AppState,Result,err,http,obj};
use std::{sync::{Arc,atomic::{AtomicBool,Ordering}},time::{Duration,SystemTime,UNIX_EPOCH}};
use tauri::{AppHandle,Manager,State,ipc::Channel};
use tauri_plugin_opener::OpenerExt;
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::{TcpListener, TcpStream}, sync::oneshot, time::timeout};
use serde::{Deserialize,Serialize};
use serde_json::{Value,json};
use base64::{Engine as _,engine::general_purpose::URL_SAFE_NO_PAD};
use sha2::{Sha256,Digest};
use uuid::Uuid;
use url::Url;
use futures_util::StreamExt;
use jsonwebtoken::{decode,decode_header,Algorithm,DecodingKey,Validation,jwk::JwkSet};

const RESOURCE:&str="https://api.openai.com/v1";
const ISSUER:&str="https://auth.openai.com";
const TOKEN_URL:&str="https://auth.openai.com/api/accounts/oauth/token";
const SCOPES:&str="openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const DIRECT:&str="chatgpt.tokens.use.direct";
const BROWSER_WAIT: Duration = Duration::from_secs(180);
const NETWORK_WAIT: Duration = Duration::from_secs(20);
const CALLBACK_WAIT: Duration = Duration::from_secs(5);
const AUTH_CANCELLED: &str = "AUTH_CANCELLED";
#[derive(Clone)]
pub struct Session {
    access:String,
    refresh:Option<String>,
    id_token:String,
    client_id:String,
    subject:String,
    email:String,
    direct:bool,
    expires:u64,
}
#[derive(Clone,Serialize,Deserialize)]
struct Registration {
    client_id:String,
    subject_hash:String,
    plan_usage:bool,
}
fn registration_path(app:&AppHandle)->Result<std::path::PathBuf>{
    let dir=app.path().app_local_data_dir().map_err(err)?;
    std::fs::create_dir_all(&dir).map_err(err)?;
    Ok(dir.join("chatgpt-registration.json"))
}
fn load_registration(app:&AppHandle)->Option<Registration>{
    let path=registration_path(app).ok()?;
    let raw=std::fs::read_to_string(path).ok()?;
    let saved=serde_json::from_str::<Registration>(&raw).ok()?;
    if !saved.client_id.starts_with("oaiapp_") || saved.subject_hash.trim().is_empty(){return None}
    Some(saved)
}
fn save_registration(app:&AppHandle,session:&Session)->Result<()>{
    let path=registration_path(app)?;
    let saved=Registration{client_id:session.client_id.clone(),subject_hash:subject_fingerprint(&session.subject),plan_usage:session.direct};
    let bytes=serde_json::to_vec(&saved).map_err(err)?;
    std::fs::write(path,bytes).map_err(err)
}
fn now()->u64{SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs()}
fn nonce()->String{format!("{}{}",Uuid::new_v4().simple(),Uuid::new_v4().simple())}
fn subject_fingerprint(subject:&str)->String{URL_SAFE_NO_PAD.encode(Sha256::digest(subject.as_bytes()))}
fn public_session(s:&Session)->Value{json!({"connected":true,"email":s.email,"planUsage":s.direct})}
struct Busy<'a>(&'a AtomicBool);
impl Drop for Busy<'_>{fn drop(&mut self){self.0.store(false,Ordering::SeqCst)}}
fn host_id(app:&AppHandle)->Result<String>{
    let dir=app.path().app_local_data_dir().map_err(err)?;
    std::fs::create_dir_all(&dir).map_err(err)?;
    let path=dir.join("host-id");
    if let Ok(s)=std::fs::read_to_string(&path){if s.starts_with("urn:uuid:")&&Uuid::parse_str(&s[9..]).is_ok(){return Ok(s)}}
    let id=format!("urn:uuid:{}",Uuid::new_v4());
    std::fs::write(path,&id).map_err(err)?;Ok(id)
}
type AuthorizationCode = (String, Option<String>);

fn callback_result(request: &str, expected: &str) -> Option<Result<AuthorizationCode>> {
    let mut parts = request.lines().next()?.split_ascii_whitespace();
    if parts.next()? != "GET" {
        return None;
    }
    let query = parts.next()?.strip_prefix("/auth/callback?")?;
    let url = Url::parse(&format!("http://127.0.0.1/auth/callback?{query}")).ok()?;
    let params: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
    if params.get("state").map(String::as_str) != Some(expected) {
        return Some(Err("AUTH_STATE_MISMATCH: The browser returned to MythicAI, but the OAuth state did not match this sign-in attempt. Start a fresh sign-in.".into()));
    }
    if let Some(error) = params.get("error") {
        return Some(Err(match error.as_str() {
            "subscription_sharing_user_not_eligible" =>
                "This account cannot use its ChatGPT plan in MythicAI. Check your ChatGPT plan access.",
            "access_denied" => "OpenAI did not grant access. You can retry.",
            _ => "OpenAI could not complete sign-in. Close the browser tab and try again.",
        }.into()));
    }
    Some(params.get("code").filter(|code| !code.is_empty())
        .map(|code| (code.clone(), params.get("client_id").cloned()))
        .ok_or_else(|| "OpenAI did not return an authorization code. Try signing in again.".into()))
}

async fn read_callback(stream: &mut TcpStream, expected: &str) -> Option<Result<AuthorizationCode>> {
    let mut headers = [0; 32768];
    let mut used = 0;
    while used < headers.len() {
        let read = stream.read(&mut headers[used..]).await.ok()?;
        if read == 0 {
            break;
        }
        used += read;
        if headers[..used].windows(4).any(|bytes| bytes == b"\r\n\r\n") {
            return callback_result(std::str::from_utf8(&headers[..used]).ok()?, expected);
        }
    }
    None
}

async fn callback(listener: TcpListener, expected: &str) -> Result<AuthorizationCode> {
    loop {
        let (mut stream, _) = listener.accept().await.map_err(err)?;
        let result = timeout(CALLBACK_WAIT, read_callback(&mut stream, expected)).await.ok().flatten();
        let (status, page) = match &result {
            Some(Ok(_)) => ("200 OK", "Return to MythicAI to finish signing in."),
            Some(Err(_)) => ("200 OK", "Sign-in could not complete. Return to MythicAI for details."),
            None => ("400 Bad Request", "This request does not match the active MythicAI sign-in."),
        };
        let reply = format!("HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}", page.len());
        let _ = timeout(CALLBACK_WAIT, stream.write_all(reply.as_bytes())).await;
        if let Some(result) = result {
            return result;
        }
    }
}
fn diagnostic_field(v: Option<&Value>) -> Option<String> {
    let s=v?.as_str()?;
    if s.is_empty() || s.len()>180 || !s.chars().all(|c| c.is_ascii_alphanumeric() || "_-.:[]".contains(c)) { return None }
    Some(s.to_owned())
}
fn describe_api_error(v: &Value) -> String {
    let error=v.get("error").filter(|e|e.is_object()).or_else(||v.pointer("/response/error")).unwrap_or(v);
    let code=diagnostic_field(error.get("code")).or_else(||diagnostic_field(v.get("error"))).unwrap_or_else(||"unknown_error".into());
    let param=diagnostic_field(error.get("param")).map(|p|format!("; parameter: {p}")).unwrap_or_default();
    let reason=diagnostic_field(v.pointer("/response/incomplete_details/reason")).map(|r|format!("; reason: {r}")).unwrap_or_default();
    let guidance=match code.as_str(){
        "subscription_sharing_user_not_eligible" => "Account or workspace not eligible for ChatGPT plan usage.",
        "subscription_sharing_usage_limit_exceeded" => "ChatGPT usage limit reached (this may be an app-specific or account-wide limit). Stop retrying and check ChatGPT Settings > Usage; this error does not reveal the reset time.",
        "subscription_sharing_unsupported_capability" | "unsupported_parameter" | "unsupported_value" => "Unsupported capability or setting. Select a supported model or Default reasoning.",
        "subscription_sharing_invalid_user" | "invalid_grant" | "invalid_refresh_token" => "Authorization rejected or expired. Check your account and sign in again if needed.",
        "chatpass_v2_scope_not_authorized" | "chatpass_v2_invalid_authorization_context" | "subscription_sharing_route_not_supported" => "The permission or route was rejected. No alternate billing or routing was attempted.",
        "model_not_found" | "model_not_available" => "This model is not available for this account or route. Refresh models and select another.",
        "subscription_sharing_usage_unavailable" | "subscription_sharing_user_unavailable" | "server_error" => "The service is temporarily unavailable.",
        _ => "OpenAI did not complete the request.",
    };
    let shape=if v.get("detail").is_some(){"; admission detail present"}else{""};
    format!("{guidance} [code: {code}{param}{reason}{shape}]")
}
fn listed_model(m:&Value)->bool{
    m.get("visibility").and_then(Value::as_str)==Some("list")
        && m.get("slug").and_then(Value::as_str).is_some_and(|s|!s.trim().is_empty())
        && !["available","is_available","enabled","is_enabled","allowed","has_access"].iter().any(|k|m.get(*k).and_then(Value::as_bool)==Some(false))
}
fn advertised_efforts(m:&Value)->Vec<String>{
    let mut efforts=Vec::new();
    for key in ["supported_reasoning_levels","supported_reasoning_efforts","reasoning_efforts","reasoning"]{
        if let Some(v)=m.get(key){
            if let Some(items)=v.as_array().or_else(||v.get("efforts").and_then(Value::as_array)).or_else(||v.get("supported_efforts").and_then(Value::as_array)){
                for item in items{
                    let name=item.as_str().or_else(||item.get("effort").and_then(Value::as_str)).or_else(||item.get("id").and_then(Value::as_str)).or_else(||item.get("reasoning_effort").and_then(Value::as_str));
                    if let Some(name)=name{
                        if ["none","minimal","low","medium","high","xhigh"].contains(&name) && !efforts.iter().any(|s|s==name) && item.get("available").and_then(Value::as_bool)!=Some(false) && item.get("enabled").and_then(Value::as_bool)!=Some(false){efforts.push(name.to_owned())}
                    }
                }
            }
        }
    }
    efforts
}
async fn response_json(r:reqwest::Response)->Result<Value>{
    let status=r.status();
    if !status.is_success(){
        let request_id = r.headers().get("x-request-id").and_then(|id| id.to_str().ok()).unwrap_or("").to_owned();
        let body = r.json::<Value>().await.unwrap_or_default();
        let code = body.pointer("/error/code").or_else(|| body.get("error")).and_then(Value::as_str);
        let message = match code {
            Some("subscription_sharing_user_not_eligible") => "This account cannot use its ChatGPT plan in MythicAI. Check your ChatGPT plan access.",
            Some("invalid_grant") => "The authorization expired. Start a new sign-in.",
            Some("subscription_sharing_usage_limit_exceeded") => "ChatGPT usage limit reached. Stop retrying and check ChatGPT Settings > Usage for the app-specific and account limits.",
            _ if status.is_server_error() => "OpenAI is temporarily unavailable. Try again later.",
            _ => "OpenAI declined the request. Check your account access.",
        };
        let reference = if request_id.is_empty() { String::new() } else { format!(" Request ID {request_id}.") };
        return Err(format!("{message} (HTTP {}). {}{reference}", status.as_u16(), describe_api_error(&body)));
    }
    r.json().await.map_err(err)
}
async fn verify_id(token:&str,client_id:&str,expected_nonce:&str)->Result<Value>{
    let client=http()?;
    let metadata=response_json(client.get(format!("{ISSUER}/.well-known/openid-configuration")).send().await.map_err(err)?).await?;
    if metadata.get("issuer").and_then(Value::as_str)!=Some(ISSUER){return Err("Unexpected identity issuer".into())}
    let jwks_url=Url::parse(&obj(&metadata,"jwks_uri")?).map_err(err)?;
    if jwks_url.scheme()!="https"||jwks_url.host_str()!=Some("auth.openai.com"){return Err("Unexpected identity key source".into())}
    let jwks:JwkSet=client.get(jwks_url).send().await.map_err(err)?.error_for_status().map_err(err)?.json().await.map_err(err)?;
    let header=decode_header(token).map_err(err)?;
    if header.alg!=Algorithm::RS256{return Err("Unsupported identity token signature".into())}
    let kid=header.kid.ok_or("Identity token has no key ID")?;
    let key=DecodingKey::from_jwk(jwks.find(&kid).ok_or("Unknown identity key")?).map_err(err)?;
    let mut validation=Validation::new(Algorithm::RS256);validation.set_issuer(&[ISSUER]);validation.set_audience(&[client_id]);validation.set_required_spec_claims(&["exp","iss","aud","sub"]);
    let claims=decode::<Value>(token,&key,&validation).map_err(|_|"Identity token validation failed".to_string())?.claims;
    if claims.get("nonce").and_then(Value::as_str)!=Some(expected_nonce){return Err("Identity nonce mismatch".into())}
    Ok(claims)
}
fn session_from(tokens:&Value,id_token:String,client_id:String,subject:String,email:String)->Result<Session>{
    let scope=tokens.get("scope").and_then(Value::as_str).unwrap_or("");
    let direct=scope.split_whitespace().any(|s|s==DIRECT);
    let access=if direct { obj(tokens,"access_token")? } else { String::new() };
    Ok(Session{access,refresh:tokens.get("refresh_token").and_then(Value::as_str).map(str::to_owned),id_token,client_id,subject,email,direct,expires:now()+tokens.get("expires_in").and_then(Value::as_u64).unwrap_or(3600)})
}
#[tauri::command]
pub async fn connect(app:AppHandle,state:State<'_,AppState>,on_stage:Channel<&'static str>)->Result<Value>{
    if state.auth_busy.swap(true,Ordering::SeqCst){return Err("An account operation is already running.".into())}
    let _guard=Busy(&state.auth_busy);
    let (cancel, cancelled) = oneshot::channel();
    *state.auth_cancel.lock().map_err(err)? = Some(cancel);
    let old=state.session.lock().map_err(err)?.clone();
    let result = tokio::select! {
        biased;
        _ = cancelled => Err(AUTH_CANCELLED.into()),
        result = authorize(&app, old.as_ref(), &on_stage) => result,
    };
    state.auth_cancel.lock().map_err(err)?.take();
    let session = result?;
    let result = public_session(&session);
    *state.session.lock().map_err(err)? = Some(session);
    Ok(result)
}

#[tauri::command]
pub fn cancel_sign_in(state: State<'_, AppState>) -> Result<()> {
    if let Some(cancel) = state.auth_cancel.lock().map_err(err)?.take() {
        let _ = cancel.send(());
    }
    Ok(())
}

async fn authorize(app: &AppHandle, old: Option<&Session>, on_stage: &Channel<&'static str>) -> Result<Session> {
    let host=host_id(app).map_err(|_|"Could not prepare sign-in on this device.")?;
    let saved=load_registration(app);
    let verifier=nonce();let oauth_state=nonce();let oidc_nonce=nonce();
    let mut auth=Url::parse(&format!("{ISSUER}/api/accounts/authorize")).map_err(err)?;
    let registered_client=old.map(|s|s.client_id.as_str()).or_else(||saved.as_ref().map(|s|s.client_id.as_str()));
    // OpenAI's SIWC registration flow uses the stable 1455 loopback port for
    // the first registration. Subsequent sign-ins may use an available port.
    let listener=if registered_client.is_none(){
        TcpListener::bind(("127.0.0.1",1455)).await
            .map_err(|e|format!("AUTH_CALLBACK_BIND: Could not reserve the initial OAuth callback port 1455 ({e}). Close any other sign-in attempt and retry."))?
    }else{
        TcpListener::bind(("127.0.0.1",0)).await
            .map_err(|_|"Could not start the local sign-in listener.")?
    };
    let redirect=format!("http://127.0.0.1:{}/auth/callback",listener.local_addr().map_err(err)?.port());
    let challenge=URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    {let mut q=auth.query_pairs_mut();q.append_pair("client_id",registered_client.unwrap_or("dynamic_agent_client")).append_pair("ext_agent_host_id",&host).append_pair("response_type","code").append_pair("redirect_uri",&redirect).append_pair("scope",SCOPES).append_pair("resource",RESOURCE).append_pair("state",&oauth_state).append_pair("nonce",&oidc_nonce).append_pair("code_challenge_method","S256").append_pair("code_challenge",&challenge);
    if let Some(s)=old{
        if s.direct { q.append_pair("id_token_hint",&s.id_token); }
        else { q.append_pair("prompt","consent"); }
    }else if let Some(s)=saved.as_ref(){
        if !s.plan_usage { q.append_pair("prompt","consent"); }
    }else{q.append_pair("agent_name_hint","MythicAI");}}
    let address=listener.local_addr().map_err(err)?;
    let probe=timeout(Duration::from_secs(3), TcpStream::connect(address)).await
        .map_err(|_|"AUTH_LOCAL_LISTENER: Local self-check timed out.")?.map_err(|_|"AUTH_LOCAL_LISTENER: Local self-check failed.")?;
    drop(probe);
    let _ = on_stage.send("browser");
    // Poll the callback future alongside browser launch; keep listener scoped to this attempt.
    let (code,issued) = timeout(BROWSER_WAIT, async {
        let launch=async {
            app.opener().open_url(auth.as_str(),None::<&str>)
                .map_err(|_|"AUTH_BROWSER: Could not open the system browser.".to_owned())
        };
        let (result, ())=tokio::try_join!(callback(listener, &oauth_state), launch)?;
        Ok::<AuthorizationCode,String>(result)
    }).await
        .map_err(|_| "AUTH_CALLBACK_TIMEOUT: The browser did not return within 3 minutes. Run Test browser connection. Check the browser loopback permission or try another browser.")??;
    let _ = on_stage.send("verify");
    let session=timeout(NETWORK_WAIT, exchange(old, saved.as_ref(), issued, &code, &verifier, &redirect, &oidc_nonce)).await
        .map_err(|_| "OpenAI did not finish verifying your sign-in. Check your internet connection and try again.")??;
    save_registration(app,&session).map_err(|_|"Could not save the ChatGPT app registration on this device. Check app storage permissions.")?;
    Ok(session)
}

async fn exchange(old: Option<&Session>, saved: Option<&Registration>, issued: Option<String>, code: &str, verifier: &str, redirect: &str, oidc_nonce: &str) -> Result<Session> {
    let expected=old.map(|s|s.client_id.as_str()).or_else(||saved.map(|s|s.client_id.as_str()));
    let client_id=if let Some(expected)=expected{
        if issued.as_ref().is_some_and(|id|id!=expected){
            return Err("OpenAI returned a different app registration. Reset the saved registration and sign in again.".into())
        }
        expected.to_owned()
    }else{
        issued.filter(|id|id.starts_with("oaiapp_")).ok_or("OpenAI did not complete app registration.")?
    };
    let tokens=response_json(http()?.post(TOKEN_URL).form(&[("grant_type","authorization_code"),("client_id",client_id.as_str()),("code",code),("code_verifier",verifier),("redirect_uri",redirect),("resource",RESOURCE)]).send().await.map_err(err)?).await?;
    let id_token=obj(&tokens,"id_token")?;
    let claims=verify_id(&id_token,&client_id,oidc_nonce).await.map_err(|e|format!("Could not verify the ChatGPT account. {e}"))?;
    let subject=obj(&claims,"sub")?;
    if old.as_ref().is_some_and(|s|s.subject!=subject) || saved.is_some_and(|s|s.subject_hash!=subject_fingerprint(&subject)){
        return Err("This saved MythicAI registration belongs to a different ChatGPT account. Reset the saved registration to switch accounts.".into())
    }
    let email=claims.get("email").and_then(Value::as_str).unwrap_or("ChatGPT account").to_owned();
    session_from(&tokens,id_token,client_id,subject,email)
}
#[tauri::command]
pub fn account(state:State<'_,AppState>)->Result<Value>{Ok(state.session.lock().map_err(err)?.as_ref().map(public_session).unwrap_or(json!({"connected":false,"planUsage":false})))}
#[tauri::command]
pub fn disconnect(state:State<'_,AppState>)->Result<()>{
    if state.auth_busy.swap(true,Ordering::SeqCst){return Err("Finish or cancel the current account operation first.".into())}
    let _guard = Busy(&state.auth_busy);
    for flag in state.streams.lock().map_err(err)?.values(){flag.store(true,Ordering::SeqCst)}
    *state.session.lock().map_err(err)?=None;Ok(())
}
#[tauri::command]
pub fn reset_registration(app:AppHandle,state:State<'_,AppState>)->Result<()>{
    if state.auth_busy.swap(true,Ordering::SeqCst){return Err("Finish or cancel the current account operation first.".into())}
    let _guard=Busy(&state.auth_busy);
    for flag in state.streams.lock().map_err(err)?.values(){flag.store(true,Ordering::SeqCst)}
    *state.session.lock().map_err(err)?=None;
    let path=registration_path(&app)?;
    match std::fs::remove_file(path){Ok(())=>Ok(()),Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(()),Err(e)=>Err(err(e))}
}
#[tauri::command]
pub fn open_usage(app:AppHandle)->Result<()>{
    app.opener().open_url("https://chatgpt.com/settings/usage",None::<&str>).map_err(err)
}
async fn access(state:&AppState)->Result<String>{
    let s=state.session.lock().map_err(err)?.clone().ok_or("Connect your ChatGPT account first.")?;
    if !s.direct{return Err("ChatGPT plan usage permission was not granted. Reconnect and approve the plan-usage permission. Account eligibility and usage limits are controlled by OpenAI.".into())}
    if now()+60<s.expires{return Ok(s.access)}
    if state.auth_busy.swap(true,Ordering::SeqCst){return Err("Account refresh or sign-in already running. Try again.".into())}
    let _guard=Busy(&state.auth_busy);
    let refresh=s.refresh.as_deref().ok_or("Session expired. Reconnect your account.")?;
    let tokens=response_json(http()?.post(TOKEN_URL).form(&[("grant_type","refresh_token"),("client_id",s.client_id.as_str()),("refresh_token",refresh),("resource",RESOURCE)]).send().await.map_err(err)?).await?;
    let scope=tokens.get("scope").and_then(Value::as_str);
    let direct=scope.map(|v|v.split_whitespace().any(|x|x==DIRECT)).unwrap_or(s.direct);
    let mut renewed=s.clone();
    renewed.access=if direct { obj(&tokens,"access_token")? } else { String::new() };
    renewed.refresh=tokens.get("refresh_token").and_then(Value::as_str).map(str::to_owned).or(s.refresh.clone());
    renewed.expires=now()+tokens.get("expires_in").and_then(Value::as_u64).unwrap_or(3600);
    renewed.direct=direct;
    let access=renewed.access.clone();
    *state.session.lock().map_err(err)?=Some(renewed);
    if !direct{return Err("ChatGPT plan permission is no longer granted.".into())}
    Ok(access)
}
#[tauri::command]
pub async fn test_browser(app:AppHandle,state:State<'_,AppState>)->Result<String>{
    if state.auth_busy.swap(true,Ordering::SeqCst){return Err("Finish or cancel the current account operation first.".into())}
    let _guard=Busy(&state.auth_busy);
    let listener=TcpListener::bind(("127.0.0.1",0)).await.map_err(|_|"TEST_BIND_FAILED")?;
    let addr=listener.local_addr().map_err(err)?;
    let key=nonce();
    let url=format!("http://127.0.0.1:{}/health/{key}",addr.port());
    app.opener().open_url(&url,None::<&str>).map_err(|_|"TEST_BROWSER_OPEN_FAILED")?;
    timeout(Duration::from_secs(35),async {
        loop{
            let (mut socket,_)=listener.accept().await.map_err(err)?;
            let mut buf=[0u8;4096];let mut used=0;
            let valid=timeout(Duration::from_secs(3),async{
                while used<buf.len(){let n=socket.read(&mut buf[used..]).await.ok()?;if n==0{break}used+=n;if buf[..used].windows(4).any(|b|b==b"\r\n\r\n"){break}}
                Some(String::from_utf8_lossy(&buf[..used]).lines().next().is_some_and(|line|line.starts_with(&format!("GET /health/{key} "))))
            }).await.ok().flatten().unwrap_or(false);
            if valid{
                let body="MythicAI browser connection works. Return to the app.";
                let response=format!("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len());
                socket.write_all(response.as_bytes()).await.map_err(err)?;
                return Ok::<String,String>("Browser reached the local listener successfully.".into())
            }
        }
    }).await.map_err(|_|"TEST_CALLBACK_TIMEOUT: Browser did not reach the local listener. Check browser permissions or try another browser.".to_owned())?
}
#[tauri::command]
pub async fn models(state:State<'_,AppState>)->Result<Value>{
    let data = timeout(NETWORK_WAIT, async {
        let token=access(&state).await?;
        response_json(http()?.get(format!("{RESOURCE}/models")).bearer_auth(token).send().await.map_err(err)?).await
    }).await.map_err(|_| "The ChatGPT model list timed out. Try loading models again.")??;
    let list=data.get("models").and_then(Value::as_array).ok_or("Model catalog unavailable")?;
    Ok(Value::Array(list.iter().filter(|m|listed_model(m)).map(|m|{let mut normalized=m.clone(); normalized["mythic_efforts"]=json!(advertised_efforts(m)); normalized}).collect()))
}
#[tauri::command]
pub fn cancel(state:State<'_,AppState>,request_id:String)->Result<()>{
    if let Some(flag)=state.streams.lock().map_err(err)?.get(&request_id){flag.store(true,Ordering::SeqCst)}Ok(())
}
struct StreamGuard<'a>{state:&'a AppState,id:String}
impl Drop for StreamGuard<'_>{fn drop(&mut self){if let Ok(mut m)=self.state.streams.lock(){m.remove(&self.id);}}}
#[tauri::command]
pub async fn respond(app:AppHandle,state:State<'_,AppState>,request_id:String,model:String,input:Vec<Value>,effort:Option<String>,tools:Option<Vec<Value>>,instructions:Option<String>,on_event:Channel<Value>,notify_completion:Option<bool>)->Result<Value>{
    if request_id.len()>100||input.len()>150||model.len()>150||serde_json::to_vec(&input).map_err(err)?.len()>2*1024*1024||instructions.as_ref().is_some_and(|s|s.len()>160_000){return Err("Request too large".into())}
    let flag=Arc::new(AtomicBool::new(false));
    {let mut streams=state.streams.lock().map_err(err)?;if streams.contains_key(&request_id)||!streams.is_empty(){return Err("Finish the active response before starting another".into())}streams.insert(request_id.clone(),flag.clone());}
    let _guard=StreamGuard{state:&state,id:request_id};
    let token=access(&state).await?;
    // The account-specific catalog determines admissible models; never route to an unlisted alias.
    let catalog=response_json(http()?.get(format!("{RESOURCE}/models")).bearer_auth(&token).send().await.map_err(err)?).await?;
    let entry=catalog.get("models").and_then(Value::as_array).and_then(|a|a.iter().find(|m|m.get("slug").and_then(Value::as_str)==Some(model.as_str())&&listed_model(m))).ok_or("Selected model is not available to this account")?;
    if flag.load(Ordering::SeqCst){return Err("Response stopped".into())}
    let mut payload=json!({"model":model,"input":input,"store":false,"stream":true});
    if let Some(e)=effort{
        if !advertised_efforts(entry).contains(&e){return Err("MODEL_REASONING_UNAVAILABLE: This effort is not advertised for the selected model. Choose Default.".into())}
        payload["reasoning"]=json!({"effort":e});
    }
    if let Some(t)=tools{payload["tools"]=json!(t)}
    if let Some(i)=instructions{payload["instructions"]=json!(i)}
    let send=http()?.post(format!("{RESOURCE}/responses")).bearer_auth(token).json(&payload).send();
    tokio::pin!(send);
    let response=loop{if flag.load(Ordering::SeqCst){return Err("Response stopped".into())}tokio::select!{result=&mut send=>break result.map_err(err)?,_=tokio::time::sleep(Duration::from_millis(120))=>{}}};
    if !response.status().is_success(){return response_json(response).await}
    let reference=response.headers().get("x-request-id").and_then(|v|v.to_str().ok()).unwrap_or("").to_owned();
    let mut stream=response.bytes_stream();let mut bytes:Vec<u8>=Vec::new();
    let mut received_text=false;
    let mut completed=None;
    loop{
        if flag.load(Ordering::SeqCst){return Err("Response stopped".into())}
        let next=tokio::select!{chunk=stream.next()=>chunk,_=tokio::time::sleep(Duration::from_millis(120))=>continue};
        let Some(chunk)=next else{break};bytes.extend_from_slice(&chunk.map_err(err)?);
        if bytes.len()>16*1024*1024{return Err("Stream event too large".into())}
        while let Some(pos)=bytes.iter().position(|b|*b==b'\n'){
            let raw:Vec<u8>=bytes.drain(..=pos).collect();
            let line=String::from_utf8_lossy(&raw);
            if let Some(data)=line.trim_end().strip_prefix("data:").map(str::trim_start){
                if data=="[DONE]"{continue}
                if let Ok(event)=serde_json::from_str::<Value>(data){
                    let typ=event.get("type").and_then(Value::as_str).unwrap_or("");
                    if typ=="response.output_text.delta" {if let Some(delta)=event.get("delta").and_then(Value::as_str){received_text|=!delta.is_empty();let _=on_event.send(json!({"type":"delta","text":delta}));}}
                    if typ=="response.completed"{completed=event.get("response").cloned();}
                    if ["response.failed","response.incomplete","error"].contains(&typ){return Err(format!("{typ}: {} Request ID: {}",describe_api_error(&event),if reference.is_empty(){"unavailable"}else{&reference}))}
                    if let Some(done)=completed.take(){
                        if !received_text { if let Some(output)=done.get("output").and_then(Value::as_array){for item in output{if let Some(content)=item.get("content").and_then(Value::as_array){for part in content{if part.get("type").and_then(Value::as_str)==Some("output_text"){if let Some(text)=part.get("text").and_then(Value::as_str){let _=on_event.send(json!({"type":"delta","text":text}));}}}}}}}
                        if notify_completion.unwrap_or(false) { use tauri_plugin_notification::NotificationExt; let _=app.notification().builder().title("MythicAI").body("Your response is ready.").show(); }
                        return Ok(done)
                    }
                }
            }
        }
    }
    Err(format!("STREAM_INCOMPLETE: No response.completed event. Request ID: {}. Use Continue only after checking the error.",if reference.is_empty(){"unavailable"}else{&reference}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_callback_for_the_current_attempt() {
        let wrong_state = "GET /auth/callback?state=old&code=expired HTTP/1.1";
        let wrong_path = "GET /other?state=pending&code=ignored HTTP/1.1";
        assert!(callback_result(wrong_state, "pending").unwrap().unwrap_err().contains("AUTH_STATE_MISMATCH"));
        assert!(callback_result(wrong_path, "pending").is_none());
        let request = "GET /auth/callback?state=pending&code=a%2Bb&client_id=oaiapp_test HTTP/1.1";
        let (code, client_id) = callback_result(request, "pending").unwrap().unwrap();
        assert_eq!(code, "a+b");
        assert_eq!(client_id.as_deref(), Some("oaiapp_test"));
    }

    #[test]
    fn reports_denial_and_missing_code() {
        let denial = "GET /auth/callback?state=pending&error=access_denied&code=ignored HTTP/1.1";
        let empty = "GET /auth/callback?state=pending&code= HTTP/1.1";
        assert!(callback_result(denial, "pending").unwrap().unwrap_err().contains("did not grant access"));
        assert!(callback_result(empty, "pending").unwrap().unwrap_err().contains("authorization code"));
    }

    #[test]
    fn verified_identity_does_not_require_a_plan_or_grant_inference() {
        let identity_only = json!({"scope":"openid profile email"});
        let session = session_from(&identity_only, "id".into(), "oaiapp_test".into(), "user".into(), "email".into()).unwrap();
        assert_eq!(public_session(&session)["connected"], true);
        assert_eq!(public_session(&session)["planUsage"], false);
        let missing_access = json!({"scope":DIRECT});
        assert!(session_from(&missing_access, "id".into(), "oaiapp_test".into(), "user".into(), "email".into()).is_err());
    }
}

#[cfg(test)]
mod diagnostic_tests {
 use super::*;
 #[test] fn registration_fingerprint_is_stable_and_not_the_raw_subject(){let hash=subject_fingerprint("opaque-user-id");assert_eq!(hash,subject_fingerprint("opaque-user-id"));assert_ne!(hash,"opaque-user-id");}
 #[test] fn filters_explicit_unavailability(){assert!(listed_model(&json!({"slug":"a","visibility":"list"})));assert!(!listed_model(&json!({"slug":"a","visibility":"list","available":false})));assert!(!listed_model(&json!({"slug":"a","visibility":"hide"})));}
 #[test] fn only_advertised_effort(){assert_eq!(advertised_efforts(&json!({"supported_reasoning_efforts":[{"reasoning_effort":"high"},{"effort":"low","enabled":false}]})),vec!["high".to_owned()]);assert!(advertised_efforts(&json!({})).is_empty());}
 #[test] fn error_details(){let e=describe_api_error(&json!({"response":{"error":{"code":"subscription_sharing_unsupported_capability","param":"reasoning.effort"}}}));assert!(e.contains("subscription_sharing_unsupported_capability"));assert!(e.contains("reasoning.effort"));}
}
