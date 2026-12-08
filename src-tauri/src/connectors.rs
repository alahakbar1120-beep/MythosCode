use crate::{Result,err,http};
use futures_util::StreamExt;
#[tauri::command]
pub async fn github_readme(repository:String)->Result<String>{
    let parts:Vec<&str>=repository.split('/').collect();
    if parts.len()!=2||parts.iter().any(|s|s.is_empty()||s.len()>100||*s=="."||*s==".."||!s.bytes().all(|b|b.is_ascii_alphanumeric()||b"_.-".contains(&b))){return Err("Invalid public repository identifier.".into())}
    let url=format!("https://api.github.com/repos/{}/{}/readme",parts[0],parts[1]);
    let response=http()?.get(url).header("User-Agent","MythicAI").header("Accept","application/vnd.github.raw+json").send().await.map_err(err)?;
    if !response.status().is_success(){return Err(format!("GitHub README unavailable (HTTP {}). Public repositories only.",response.status().as_u16()))}
    let mut stream=response.bytes_stream();let mut data=Vec::new();
    while let Some(chunk)=stream.next().await{let chunk=chunk.map_err(err)?;if data.len()+chunk.len()>100_000{return Err("README exceeds 100 KB.".into())}data.extend_from_slice(&chunk)}
    String::from_utf8(data).map_err(err)
}
