use crate::{AppState,Result,err,obj};
use serde_json::{Value,json};
use std::{path::{Path,PathBuf,Component},sync::atomic::{AtomicBool,Ordering},time::{Duration,SystemTime,UNIX_EPOCH},collections::hash_map::DefaultHasher,hash::{Hash,Hasher},fs};
use tauri::{AppHandle,State,ipc::Channel};
use tauri_plugin_dialog::{DialogExt,MessageDialogButtons};
#[derive(Clone,Copy,Default,PartialEq)]
pub enum Policy {#[default] Always,Important,FullWorkspace}
struct Busy<'a>(&'a AtomicBool);
impl Drop for Busy<'_>{fn drop(&mut self){self.0.store(false,Ordering::SeqCst)}}
fn approved(app:&AppHandle,message:String)->bool{
    app.dialog().message(message).title("Mythos Code — permission required")
        .buttons(MessageDialogButtons::OkCancel).blocking_show()
}
fn blocked(s:&str)->bool{
    let l=s.to_ascii_lowercase();
    matches!(l.as_str(),".git"|"node_modules"|"target"|"dist"|"build"|".gradle"|".idea"|".ssh"|".aws"|".gnupg"|".config"|".npmrc"|".netrc"|".git-credentials"|"credentials.json"|"secrets.json")
    || l==".env" || l.starts_with(".env.") || l==".mythos" || l=="releases" || [".pem",".key",".p12",".pfx",".keystore",".jks"].iter().any(|x|l.ends_with(*x))
}
pub(crate) fn relative(root:&Path,input:&str,create:bool)->Result<PathBuf>{
    if input.len()>600||input.is_empty()||input.contains('\\')||input.contains(':'){return Err("Use a relative path with forward slashes.".into())}
    let mut current=root.to_path_buf();
    for component in Path::new(input).components(){
        let Component::Normal(part)=component else{return Err("Paths must stay inside the chosen workspace.".into())};
        let name=part.to_str().ok_or("Invalid path")?;
        if blocked(name)||name.ends_with('.')||name.ends_with(' ')||name.chars().any(|c|c.is_control()){return Err("Protected path.".into())}
        current.push(part);
        match std::fs::symlink_metadata(&current){
            Ok(m)=>{if m.file_type().is_symlink(){return Err("Symbolic links are not permitted.".into())}let p=current.canonicalize().map_err(err)?;if !p.starts_with(root){return Err("Path is outside the workspace.".into())}},
            Err(e) if e.kind()==std::io::ErrorKind::NotFound&&create=>{},
            Err(e)=>return Err(err(e))
        }
    }
    Ok(current)
}
fn enumerate(root:&Path,dir:&Path,out:&mut Vec<String>,depth:u8)->Result<()>{
    if depth>12||out.len()>=500{return Ok(())}
    for entry in std::fs::read_dir(dir).map_err(err)?{
        if out.len()>=500{break}
        let entry=entry.map_err(err)?;
        let name=entry.file_name().to_string_lossy().to_string();
        if blocked(&name){continue}
        let kind=entry.file_type().map_err(err)?;
        if kind.is_symlink(){continue}
        let path=entry.path();let canonical=match path.canonicalize(){Ok(p)=>p,Err(_)=>continue};
        if !canonical.starts_with(root){continue}
        if kind.is_dir(){let _=enumerate(root,&path,out,depth+1);}
        else if kind.is_file(){
            if entry.metadata().map(|m|m.len()).unwrap_or(u64::MAX)>512*1024{continue}
            if let Ok(p)=path.strip_prefix(root){out.push(p.to_string_lossy().replace('\\',"/"))}
        }
    }
    Ok(())
}

fn metadata_file(root:&Path,create:bool)->Result<PathBuf>{
    let dir=root.join(".mythos");
    match std::fs::symlink_metadata(&dir){
        Ok(meta)=>{if meta.file_type().is_symlink()||!meta.is_dir(){return Err("Project metadata path is not a regular directory.".into())}},
        Err(e) if e.kind()==std::io::ErrorKind::NotFound&&create=>{fs::create_dir(&dir).map_err(err)?;},
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>return Ok(dir.join("project-summary.md")),
        Err(e)=>return Err(err(e))
    }
    let canonical=dir.canonicalize().map_err(err)?;
    if !canonical.starts_with(root){return Err("Project metadata path escaped the selected workspace.".into())}
    let file=dir.join("project-summary.md");
    if let Ok(meta)=fs::symlink_metadata(&file){if meta.file_type().is_symlink()||!meta.is_file(){return Err("Project summary is not a regular file.".into())}}
    Ok(file)
}
pub(crate) fn search_project(root:&Path,query:&str)->Result<Value>{
    let terms:Vec<String>=query.to_lowercase().split_whitespace()
        .map(|s|s.trim_matches(|c:char|!c.is_alphanumeric()).to_owned())
        .filter(|s|s.chars().count()>2)
        .filter(|s|!["the","and","for","with","from","this","that","into","как","что","для","это","или","при","как"].contains(&s.as_str()))
        .take(16).collect();
    if terms.is_empty(){return Err("Enter at least one useful search term.".into())}
    let mut paths=Vec::new();enumerate(root,root,&mut paths,0)?;paths.sort();
    let mut matches:Vec<(usize,String,String)>=Vec::new();
    for path in paths.into_iter().take(500){
        let full=relative(root,&path,false)?;
        if !full.is_file(){continue}
        let ext=full.extension().and_then(|v|v.to_str()).unwrap_or("").to_ascii_lowercase();
        let name=full.file_name().and_then(|v|v.to_str()).unwrap_or("");
        let text_ext=["rs","ts","tsx","js","jsx","mjs","cjs","json","md","txt","toml","yaml","yml","xml","html","css","scss","py","go","java","kt","kts","cs","cpp","h","sql","sh","ps1","gradle"];
        if !text_ext.contains(&ext.as_str())&&!["README","Dockerfile","Makefile"].contains(&name){continue}
        let bytes=match fs::read(&full){Ok(v) if v.len()<=128*1024=>v,_=>continue};
        if bytes.contains(&0){continue}
        let text=String::from_utf8_lossy(&bytes).into_owned();
        let lower=text.to_lowercase();
        let path_lower=path.to_lowercase();
        let mut score=0usize;
        for term in &terms{
            let file_hits=lower.matches(term).count().min(8);
            let path_hit=path_lower.contains(term);
            score+=file_hits+if path_hit{5}else{0};
        }
        if score==0{continue}
        let excerpt=if text.len()<=24000{text}else{
            text.chars().take(24000).collect::<String>()
        };
        matches.push((score,path,excerpt));
    }
    matches.sort_by(|a,b|b.0.cmp(&a.0).then_with(||a.1.cmp(&b.1)));
    let result:Vec<Value>=matches.into_iter().take(5).map(|(score,path,content)|json!({"path":path,"score":score,"content":content})).collect();
    Ok(json!({"matches":result,"searchedProjectOnly":true,"filesScannedLimit":500}))
}
fn parent_canonical(root:&Path,path:&Path)->Result<PathBuf>{
    let parent=path.parent().ok_or("Invalid file parent")?;
    let mut current=root.to_path_buf();
    let rel=parent.strip_prefix(root).map_err(err)?;
    for component in rel.components(){
        let name=component.as_os_str().to_string_lossy();
        if name.is_empty(){continue}
        current.push(component);
        match fs::symlink_metadata(&current){
            Ok(meta)=>{if meta.file_type().is_symlink()||!meta.is_dir(){return Err("Unsafe parent path.".into())}},
            Err(e) if e.kind()==std::io::ErrorKind::NotFound=>{fs::create_dir(&current).map_err(err)?;},
            Err(e)=>return Err(err(e))
        }
    }
    current.canonicalize().map_err(err)
}
fn backup_dir(app:&AppHandle,root:&Path)->Result<PathBuf>{
    let mut h=DefaultHasher::new();root.to_string_lossy().hash(&mut h);
    let dir=app.path().app_data_dir().map_err(err)?.join("workspace-backups").join(format!("{:016x}",h.finish()));
    fs::create_dir_all(&dir).map_err(err)?;Ok(dir)
}
pub(crate) fn backup_change(app:&AppHandle,root:&Path,path:&Path,relative_path:&str,existed:bool)->Result<()>{
    let dir=backup_dir(app,root)?;
    let stamp=SystemTime::now().duration_since(UNIX_EPOCH).map_err(err)?.as_millis();
    let id=format!("{:020}-{}",stamp,uuid::Uuid::new_v4());
    let content_name=format!("{id}.content");
    if existed{fs::copy(path,dir.join(&content_name)).map_err(err)?;}
    let record=json!({"path":relative_path,"existed":existed,"content":if existed{Some(content_name)}else{None}});
    fs::write(dir.join(format!("{id}.json")),serde_json::to_vec(&record).map_err(err)?).map_err(err)?;
    Ok(())
}
fn undo_change(app:&AppHandle,root:&Path,relative_path:&str)->Result<Value>{
    let dir=backup_dir(app,root)?;
    let mut records=Vec::new();
    for entry in fs::read_dir(&dir).map_err(err)?{
        let entry=entry.map_err(err)?;let name=entry.file_name().to_string_lossy().to_string();
        if !name.ends_with(".json"){continue}
        let raw=match fs::read(entry.path()){Ok(v)=>v,Err(_)=>continue};
        let data:Value=match serde_json::from_slice(&raw){Ok(v)=>v,Err(_)=>continue};
        if data.get("path").and_then(Value::as_str)==Some(relative_path){records.push((name,entry.path(),data));}
    }
    records.sort_by(|a,b|a.0.cmp(&b.0));
    let Some((_,meta_path,data))=records.pop() else{return Err("No backup exists for this file.".into())};
    let destination=relative(root,relative_path,true)?;
    if data.get("existed").and_then(Value::as_bool).unwrap_or(false){
        let content=data.get("content").and_then(Value::as_str).ok_or("Backup content is missing")?;
        let source=dir.join(content);
        if !source.is_file(){return Err("Backup content is missing or damaged.".into())}
        if let Some(parent)=destination.parent(){fs::create_dir_all(parent).map_err(err)?;}
        fs::copy(&source,&destination).map_err(err)?;
        let _=fs::remove_file(source);
    }else if destination.exists(){fs::remove_file(&destination).map_err(err)?;}
    let _=fs::remove_file(meta_path);
    Ok(json!({"path":relative_path,"restored":true}))
}

#[tauri::command]
pub async fn choose_workspace(app:AppHandle,state:State<'_,AppState>)->Result<Value>{
    #[cfg(mobile)]
    {let _=(app,state);return Err("Native folder access is not implemented on Android yet.".into())}
    #[cfg(not(mobile))]
    {
        if state.action_busy.swap(true,Ordering::SeqCst){return Err("Finish the current workspace action.".into())}
        let _guard=Busy(&state.action_busy);
        let chosen=app.dialog().file().blocking_pick_folder();
        let Some(chosen)=chosen else{return Ok(Value::Null)};
        let root=chosen.into_path().map_err(err)?.canonicalize().map_err(err)?;
        if root.parent().is_none()||!root.is_dir(){return Err("Choose a specific project folder, not an entire drive.".into())}
        if app.path().home_dir().ok().and_then(|p|p.canonicalize().ok()).as_ref()==Some(&root){return Err("Choose a project folder rather than your entire home directory.".into())}
        let name=root.file_name().map(|s|s.to_string_lossy().to_string()).unwrap_or("Workspace".into());
        let path=root.to_string_lossy().to_string();
        *state.workspace.lock().map_err(err)?=Some(root);
        *state.policy.lock().map_err(err)?=Policy::Always;
        Ok(json!({"name":name,"policy":"always","path":path}))
    }
}
use tauri::Manager;
/* Restore a saved project folder without showing the folder dialog. The path
   is canonicalized and must be an existing directory that is not a drive
   root. No file is read or written here, so no approval is needed. */
#[tauri::command]
pub async fn select_workspace(state:State<'_,AppState>,path:String)->Result<Value>{
    #[cfg(mobile)]
    {let _=(state,path);return Err("Native folder access is not implemented on Android yet.".into())}
    #[cfg(not(mobile))]
    {
        let root=PathBuf::from(&path).canonicalize().map_err(|_|"This project folder is not available.".to_string())?;
        if !root.is_dir(){return Err("This project folder is not available.".into())}
        if root.parent().is_none(){return Err("Choose a specific project folder, not an entire drive.".into())}
        let name=root.file_name().map(|s|s.to_string_lossy().to_string()).unwrap_or("Workspace".into());
        let clean=root.to_string_lossy().to_string();
        *state.workspace.lock().map_err(err)?=Some(root);
        *state.policy.lock().map_err(err)?=Policy::Always;
        Ok(json!({"name":name,"path":clean,"policy":"always"}))
    }
}
#[tauri::command]
pub async fn set_policy(app:AppHandle,state:State<'_,AppState>,policy:String)->Result<()>{
    if state.action_busy.load(Ordering::SeqCst){return Err("Finish the active action before changing permissions.".into())}
    let p=match policy.as_str(){"always"=>Policy::Always,"important"=>Policy::Important,"full"=>Policy::FullWorkspace,_=>return Err("Unknown approval mode".into())};
    if p==Policy::FullWorkspace&&!approved(&app,"Enable Full Access for the selected project? File changes and predefined build/test recipes can run without further confirmation. Access remains limited to the selected workspace and allowlisted recipes; administrator privileges and arbitrary shell commands are not granted.".into()){return Err("Permission change declined".into())}
    *state.policy.lock().map_err(err)?=p;Ok(())
}
fn recipe(name:&str,root:&Path)->Result<(String,Vec<String>)>{
    let windows=cfg!(windows);
    let (program,args):(String,Vec<String>)=match name{
        "npm_install" if root.join("package.json").is_file()=>if windows{("cmd.exe".into(),vec!["/C","npm","install","--ignore-scripts","--no-audit","--no-fund"].into_iter().map(str::to_owned).collect())}else{("npm".into(),vec!["install","--ignore-scripts","--no-audit","--no-fund"].into_iter().map(str::to_owned).collect())},
        "npm_build" if root.join("package.json").is_file()=>if windows{("cmd.exe".into(),vec!["/C","npm","run","build"].into_iter().map(str::to_owned).collect())}else{("npm".into(),vec!["run","build"].into_iter().map(str::to_owned).collect())},
        "npm_test" if root.join("package.json").is_file()=>if windows{("cmd.exe".into(),vec!["/C","npm","test"].into_iter().map(str::to_owned).collect())}else{("npm".into(),vec!["test"].into_iter().map(str::to_owned).collect())},
        "cargo_build" if root.join("Cargo.toml").is_file()=>("cargo".into(),vec!["build","--release"].into_iter().map(str::to_owned).collect()),
        "cargo_test" if root.join("Cargo.toml").is_file()=>("cargo".into(),vec!["test"].into_iter().map(str::to_owned).collect()),
        "flutter_analyze" if root.join("pubspec.yaml").is_file()=>if windows{("cmd.exe".into(),vec!["/C","flutter","analyze"].into_iter().map(str::to_owned).collect())}else{("flutter".into(),vec!["analyze"].into_iter().map(str::to_owned).collect())},
        "flutter_build_apk" if root.join("pubspec.yaml").is_file()=>if windows{("cmd.exe".into(),vec!["/C","flutter","build","apk","--release"].into_iter().map(str::to_owned).collect())}else{("flutter".into(),vec!["build","apk","--release"].into_iter().map(str::to_owned).collect())},
        "godot_check" if root.join("project.godot").is_file()=>("godot".into(),vec!["--headless","--editor","--quit"].into_iter().map(str::to_owned).collect()),
        "python_test" if root.join("pyproject.toml").is_file()||root.join("pytest.ini").is_file()||root.join("tests").is_dir()=> ((if windows{"python"}else{"python3"}).into(),vec!["-m","pytest"].into_iter().map(str::to_owned).collect()),
        "maven_build" | "maven_jar" if root.join("pom.xml").is_file()=>if windows&&root.join("mvnw.cmd").is_file(){("cmd.exe".into(),vec!["/C","mvnw.cmd","-B","package"].into_iter().map(str::to_owned).collect())}else if !windows&&root.join("mvnw").is_file(){(root.join("mvnw").to_string_lossy().to_string(),vec!["-B".into(),"package".into()])}else if windows{("cmd.exe".into(),vec!["/C","mvn","-B","package"].into_iter().map(str::to_owned).collect())}else{("mvn".into(),vec!["-B".into(),"package".into()])},
        "gradle_apk" if (if windows{root.join("gradlew.bat")}else{root.join("gradlew")}).is_file()=>if windows{("cmd.exe".into(),vec!["/C","gradlew.bat","assembleDebug"].into_iter().map(str::to_owned).collect())}else{(root.join("gradlew").to_string_lossy().to_string(),vec!["assembleDebug".into()])},
        "gradle_jar" if (if windows{root.join("gradlew.bat")}else{root.join("gradlew")}).is_file()=>if windows{("cmd.exe".into(),vec!["/C","gradlew.bat","build"].into_iter().map(str::to_owned).collect())}else{(root.join("gradlew").to_string_lossy().to_string(),vec!["build".into()])},
        "tauri_windows" if windows&&root.join("src-tauri/Cargo.toml").is_file()=>("cmd.exe".into(),vec!["/C","npm","run","tauri","--","build"].into_iter().map(str::to_owned).collect()),
        "tauri_android" if root.join("src-tauri/Cargo.toml").is_file()=>if windows{("cmd.exe".into(),vec!["/C","npm","run","tauri","--","android","build","--apk"].into_iter().map(str::to_owned).collect())}else{("npm".into(),vec!["run","tauri","--","android","build","--apk"].into_iter().map(str::to_owned).collect())},
        _=>return Err("Build recipe unavailable for this project or platform.".into())
    };
    Ok((program,args))
}
#[cfg(not(mobile))]
async fn build(root:&Path,program:String,args:Vec<String>,on_event:Channel<Value>)->Result<Value>{
    use tokio::io::{AsyncBufReadExt,BufReader};
    use std::process::Stdio;
    let mut command=tokio::process::Command::new(program);
    command.args(args).current_dir(root).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    for name in ["OPENAI_API_KEY","OPENAI_ORG_ID","ACCESS_TOKEN","GITHUB_TOKEN","GH_TOKEN","AWS_SECRET_ACCESS_KEY","AWS_SESSION_TOKEN","ANTHROPIC_API_KEY","ANTHROPIC_AUTH_TOKEN","GOOGLE_API_KEY","GEMINI_API_KEY","GOOGLE_APPLICATION_CREDENTIALS"]{command.env_remove(name);}
    let mut child=command.spawn().map_err(|e|format!("Unable to start build. Check that the toolchain is installed: {e}"))?;
    let stdout=child.stdout.take().ok_or("Missing stdout")?;
    let stderr=child.stderr.take().ok_or("Missing stderr")?;
    async fn drain<R:tokio::io::AsyncRead+Unpin>(r:R,channel:Channel<Value>,stream:&'static str)->std::io::Result<Vec<u8>>{
        let mut reader=BufReader::new(r);let mut result=Vec::new();let mut line=String::new();
        loop{
            line.clear();let n=reader.read_line(&mut line).await?;if n==0{break}
            let bytes=line.as_bytes();let take=(128*1024usize).saturating_sub(result.len()).min(bytes.len());
            result.extend_from_slice(&bytes[..take]);
            let _=channel.send(json!({"type":"output","stream":stream,"text":line.clone()}));
        }
        Ok(result)
    }
    let output=tokio::time::timeout(Duration::from_secs(300),async{
        tokio::try_join!(child.wait(),drain(stdout,on_event.clone(),"stdout"),drain(stderr,on_event,"stderr"))
    }).await;
    match output{
        Ok(Ok((status,o,e)))=>Ok(json!({"success":status.success(),"exitCode":status.code(),"stdout":String::from_utf8_lossy(&o),"stderr":String::from_utf8_lossy(&e),"note":"Output capped at 128 KiB per stream. Build processes run as your normal OS user."})),
        Ok(Err(e))=>Err(err(e)),
        Err(_)=>{
            #[cfg(windows)]
            if let Some(pid)=child.id(){
                let pid=pid.to_string();
                let mut killer=tokio::process::Command::new("taskkill");
                killer.args(["/PID",pid.as_str(),"/T","/F"])
                    .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
                let _=tokio::time::timeout(Duration::from_secs(10),killer.status()).await;
            }
            let _=child.kill().await;
            Err("Build timed out. The process tree was stopped where supported.".into())
        }
    }
}
fn releases_path(root:&Path,create:bool)->Result<PathBuf>{
    let dir=root.join("Releases");
    match fs::symlink_metadata(&dir){
        Ok(meta)=>{if meta.file_type().is_symlink()||!meta.is_dir(){return Err("Releases must be a regular project directory, not a link or file.".into())}},
        Err(e) if e.kind()==std::io::ErrorKind::NotFound&&create=>{fs::create_dir(&dir).map_err(err)?;},
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>return Ok(dir),
        Err(e)=>return Err(err(e))
    }
    let canonical=dir.canonicalize().map_err(err)?;
    if !canonical.starts_with(root){return Err("Releases directory escaped the selected project.".into())}
    Ok(canonical)
}
fn collect_build_artifacts(root:&Path,dir:&Path,out:&mut Vec<PathBuf>,depth:u8,in_output:bool)->Result<()>{
    if depth>12||out.len()>=200{return Ok(())}
    for entry in fs::read_dir(dir).map_err(err)?{
        if out.len()>=200{break}
        let entry=entry.map_err(err)?;
        let name=entry.file_name().to_string_lossy().to_string();
        let lower=name.to_ascii_lowercase();
        let kind=entry.file_type().map_err(err)?;
        if kind.is_symlink(){continue}
        if kind.is_dir(){
            if [".git",".gradle","node_modules",".idea",".mythos","releases",".svn","vendor"].contains(&lower.as_str()){continue}
            let output=in_output||["build","target","out","dist"].contains(&lower.as_str());
            collect_build_artifacts(root,&entry.path(),out,depth+1,output)?;
        }else if kind.is_file()&&in_output{
            let ext=entry.path().extension().and_then(|x|x.to_str()).unwrap_or("").to_ascii_lowercase();
            if !["jar","apk","aab","exe","msi","zip"].contains(&ext.as_str()){continue}
            if lower=="gradle-wrapper.jar"||lower.ends_with("-sources.jar")||lower.ends_with("-javadoc.jar")||lower.ends_with("-tests.jar"){continue}
            let metadata=entry.metadata().map_err(err)?;
            if metadata.len()==0||metadata.len()>1024*1024*1024{continue}
            let path=entry.path();
            if !path.starts_with(root){continue}
            out.push(path);
        }
    }
    Ok(())
}
fn export_build_artifacts(root:&Path,releases:&Path)->Result<Vec<Value>>{
    let mut sources=Vec::new();
    collect_build_artifacts(root,root,&mut sources,0,false)?;
    sources.sort();
    let mut items=Vec::new();
    for source in sources{
        let name=source.file_name().and_then(|x|x.to_str()).ok_or("Invalid artifact filename")?;
        let ext=source.extension().and_then(|x|x.to_str()).unwrap_or("").to_ascii_lowercase();
        let stem=source.file_stem().and_then(|x|x.to_str()).unwrap_or("artifact");
        let mut destination=releases.join(name);
        if destination.exists(){
            let stamp=SystemTime::now().duration_since(UNIX_EPOCH).map_err(err)?.as_secs();
            let mut index=1u32;
            loop{
                let candidate=releases.join(format!("{stem}-{stamp}-{index}.{ext}"));
                if !candidate.exists(){destination=candidate;break}
                index=index.saturating_add(1);
            }
        }
        let temp=releases.join(format!(".mythos-{}.tmp",uuid::Uuid::new_v4()));
        fs::copy(&source,&temp).map_err(err)?;
        if let Err(e)=fs::rename(&temp,&destination){let _=fs::remove_file(&temp);return Err(err(e))}
        let metadata=destination.metadata().map_err(err)?;
        let modified=metadata.modified().ok().and_then(|t|t.duration_since(UNIX_EPOCH).ok()).map(|d|d.as_secs()).unwrap_or(0);
        let saved_name=destination.file_name().and_then(|x|x.to_str()).unwrap_or("artifact");
        items.push(json!({"name":saved_name,"size":metadata.len(),"modified":modified,"kind":ext}));
    }
    Ok(items)
}
fn list_release_artifacts(root:&Path)->Result<Value>{
    let dir=releases_path(root,false)?;
    if !dir.is_dir(){return Ok(json!({"items":[]}))}
    let mut items=Vec::new();
    for entry in fs::read_dir(&dir).map_err(err)?{
        let entry=entry.map_err(err)?;
        let kind=entry.file_type().map_err(err)?;
        if !kind.is_file(){continue}
        let ext=entry.path().extension().and_then(|x|x.to_str()).unwrap_or("").to_ascii_lowercase();
        if !["jar","apk","aab","exe","msi","zip"].contains(&ext.as_str()){continue}
        let metadata=entry.metadata().map_err(err)?;
        let modified=metadata.modified().ok().and_then(|t|t.duration_since(UNIX_EPOCH).ok()).map(|d|d.as_secs()).unwrap_or(0);
        items.push(json!({"name":entry.file_name().to_string_lossy(),"size":metadata.len(),"modified":modified,"kind":ext}));
    }
    items.sort_by(|a,b|b.get("modified").and_then(Value::as_u64).cmp(&a.get("modified").and_then(Value::as_u64)));
    Ok(json!({"items":items}))
}

/* Only real generated outputs are treated as artifacts. A file must sit in the
   Releases folder, have a supported extension and a plain file name. */
fn artifact_name(value:&str)->Result<String>{
    let trimmed=value.trim();
    if trimmed.is_empty()||trimmed.len()>160||trimmed.contains('/')||trimmed.contains('\\')||trimmed.contains(':')||trimmed.contains("..")||trimmed.starts_with('.')||trimmed.chars().any(|c|c.is_control()){
        return Err("Use a plain file name for an artifact.".into())
    }
    let ext=Path::new(trimmed).extension().and_then(|x|x.to_str()).unwrap_or("").to_ascii_lowercase();
    if !["html","apk","exe"].contains(&ext.as_str()){return Err("Artifacts are .html, .apk or .exe files.".into())}
    Ok(trimmed.to_owned())
}
#[tauri::command]
pub async fn rename_artifact(state:State<'_,AppState>,from:String,to:String)->Result<Value>{
    let root=state.workspace.lock().map_err(err)?.clone().ok_or("Choose a project folder first.")?;
    let source=artifact_name(&from)?;
    let target=artifact_name(&to)?;
    if Path::new(&source).extension().and_then(|x|x.to_str()).map(|x|x.to_ascii_lowercase())!=Path::new(&target).extension().and_then(|x|x.to_str()).map(|x|x.to_ascii_lowercase()){
        return Err("Keep the same file extension.".into())
    }
    let dir=releases_path(&root,false)?;
    let old=dir.join(&source);
    let new=dir.join(&target);
    if !old.is_file(){return Err("This artifact no longer exists in Releases.".into())}
    if new.exists(){return Err("An artifact with this name already exists.".into())}
    fs::rename(&old,&new).map_err(err)?;
    Ok(json!({"name":target,"renamedFrom":source}))
}
#[tauri::command]
pub async fn delete_artifact(state:State<'_,AppState>,name:String)->Result<Value>{
    let root=state.workspace.lock().map_err(err)?.clone().ok_or("Choose a project folder first.")?;
    let file=artifact_name(&name)?;
    let dir=releases_path(&root,false)?;
    let path=dir.join(&file);
    if !path.is_file(){return Err("This artifact no longer exists in Releases.".into())}
    fs::remove_file(path).map_err(err)?;
    Ok(json!({"deleted":file}))
}

#[tauri::command]
pub async fn workspace_action(app:AppHandle,state:State<'_,AppState>,action:Value,on_event:Channel<Value>)->Result<Value>{
    #[cfg(mobile)]
    {let _=(app,state,action,on_event);return Err("Desktop native workspace tools are unavailable on Android.".into())}
    #[cfg(not(mobile))]
    {
        if state.action_busy.swap(true,Ordering::SeqCst){return Err("Another workspace action is in progress.".into())}
        let _guard=Busy(&state.action_busy);
        let root=state.workspace.lock().map_err(err)?.clone().ok_or("Choose a project folder first.")?;
        let policy=*state.policy.lock().map_err(err)?;
        let kind=obj(&action,"kind")?;
        if kind=="list_releases"{return list_release_artifacts(&root)}
        if kind=="read_summary"{
            if policy==Policy::Always&&!approved(&app,format!("Read the persistent project summary in {}?",root.display())){return Err("Project summary read declined".into())}
            let file=metadata_file(&root,false)?;
            let text=if file.is_file(){fs::read_to_string(file).map_err(err)?}else{String::new()};
            return Ok(json!({"text":text,"path":".mythos/project-summary.md"}))
        }
        if kind=="write_summary"{
            let text=action.get("text").and_then(Value::as_str).ok_or("Missing project summary")?;
            if policy==Policy::Always&&!approved(&app,format!("Save the updated project summary to .mythos/project-summary.md in {}?",root.display())){return Err("Project summary save declined".into())}
            if text.len()>16000{return Err("Project summary exceeds 16 KiB.".into())}
            let file=metadata_file(&root,true)?;
            if file.is_file(){backup_change(&app,&root,&file,".mythos/project-summary.md",true)?;}
            fs::write(&file,text).map_err(err)?;
            return Ok(json!({"written":true,"path":".mythos/project-summary.md"}))
        }
        if kind=="search"{
            let query=obj(&action,"query")?;
            if policy==Policy::Always&&!approved(&app,format!("Search source files inside {} for this request?\n{}",root.display(),query)){return Err("Search declined".into())}
            return search_project(&root,&query)
        }
        let read=kind=="list"||kind=="read"||kind=="apply_changes";
        let write=kind=="write"||kind=="write_many"||kind=="delete"||kind=="undo"||kind=="undo_many"||kind=="apply_changes";
        if !read&&!write&&kind!="build"{return Err("Unsupported action".into())}
        if kind=="build"{
            let name=obj(&action,"recipe")?;let (program,args)=recipe(&name,&root)?;
            if policy!=Policy::FullWorkspace && !approved(&app,format!("Run {} {}\n\nFolder: {}\n\nThis can execute project code and may access files or the network as your OS user. Only approve trusted projects.\n\nSuccessful build artifacts will be copied to Releases/; existing releases are preserved.",program,args.join(" "),root.display())){return Err("Build declined".into())}
            releases_path(&root,true)?;
            let mut result=build(&root,program,args,on_event).await?;
            if result.get("success").and_then(Value::as_bool)==Some(true){
                match releases_path(&root,true).and_then(|dir|export_build_artifacts(&root,&dir)){
                    Ok(items)=>{if let Some(object)=result.as_object_mut(){object.insert("artifacts".into(),Value::Array(items));}},
                    Err(e)=>{if let Some(object)=result.as_object_mut(){object.insert("releaseError".into(),Value::String(e));}}
                }
            }
            if let Some(object)=result.as_object_mut(){object.insert("releaseDirectory".into(),Value::String("Releases".into()));}
            return Ok(result)
        }
        let path=if kind=="list"||kind=="write_many"||kind=="undo_many"||kind=="apply_changes"{None}else{Some(obj(&action,"path")?)};
        if kind!="apply_changes"&&(policy==Policy::Always||(policy==Policy::Important&&(kind=="delete"||kind=="undo"||kind=="undo_many"))){
            let detail=match kind.as_str(){
                "write_many"=>format!("Save {} file(s) with automatic backups",action.get("files").and_then(Value::as_array).map(|v|v.len()).unwrap_or(0)),
                "undo_many"=>format!("Restore {} file operation(s) from backups",action.get("paths").and_then(Value::as_array).map(|v|v.len()).unwrap_or(0)),
                _=>path.as_deref().unwrap_or("List project files").to_owned()
            };
            if !approved(&app,format!("Allow {} in {}?\n{}",kind,root.display(),detail)){return Err("Action declined".into())}
        }
        match kind.as_str(){
            "apply_changes"=>{
                let items=action.get("changes").and_then(Value::as_array).ok_or("Missing changes array")?;
                if items.is_empty()||items.len()>100{return Err("Apply between 1 and 100 file changes.".into())}
                let mut prepared:Vec<(String,String,PathBuf,Option<String>,bool)>=Vec::new();
                let mut seen=std::collections::HashSet::new();
                for item in items{
                    let action_name=item.get("action").and_then(Value::as_str).ok_or("Missing file action")?;
                    if !["create","update","delete"].contains(&action_name){return Err("Unsupported file action.".into())}
                    let rel=item.get("path").and_then(Value::as_str).ok_or("Missing file path")?;
                    if !seen.insert(rel.to_ascii_lowercase()){return Err(format!("Duplicate file path: {rel}"))}
                    let path=relative(&root,rel,true)?;
                    if path.is_dir(){return Err(format!("A directory cannot be replaced: {rel}"))}
                    if action_name=="delete"&&!path.is_file(){return Err(format!("Only existing regular files can be deleted: {rel}"))}
                    let content=if action_name=="delete"{None}else{
                        let value=item.get("content").and_then(Value::as_str).ok_or("Missing file content")?;
                        if value.len()>512*1024{return Err(format!("File exceeds 512 KiB: {rel}"))}
                        Some(value.to_owned())
                    };
                    let existed=path.is_file();
                    prepared.push((action_name.to_owned(),rel.to_owned(),path,content,existed));
                }
                if policy==Policy::Always||(policy==Policy::Important&&prepared.iter().any(|(a,_,_,_,_)|a=="delete")){
                    let summary=prepared.iter().map(|(a,p,_,_,_)|format!("{a}: {p}")).collect::<Vec<_>>().join("\n");
                    if !approved(&app,format!("Apply these project changes?\nFolder: {}\n\n{}",root.display(),summary)){return Err("Apply changes declined".into())}
                }
                for (_,rel,path,_,existed) in &prepared{backup_change(&app,&root,path,rel,*existed)?;}
                let mut written=Vec::new();let mut deleted=Vec::new();
                for (action_name,rel,path,content,_) in prepared{
                    match action_name.as_str(){
                        "delete"=>{fs::remove_file(&path).map_err(err)?;deleted.push(rel);}
                        _=>{
                            let canonical_parent=parent_canonical(&root,&path)?;
                            if !canonical_parent.starts_with(&root){return Err("Write path escaped the workspace.".into())}
                            fs::write(&path,content.unwrap_or_default()).map_err(err)?;
                            written.push(rel);
                        }
                    }
                }
                Ok(json!({"written":written,"deleted":deleted,"backup":true}))
            },
            "list"=>{let mut files=Vec::new();enumerate(&root,&root,&mut files,0)?;files.sort();Ok(json!({"files":files,"limit":500}))},
            "read"=>{let p=relative(&root,path.as_deref().unwrap_or(""),false)?;if !p.is_file()||std::fs::metadata(&p).map_err(err)?.len()>512*1024{return Err("File is not readable or exceeds 512 KiB.".into())}let text=std::fs::read_to_string(p).map_err(err)?;if text.contains('\0'){return Err("Binary file".into())}Ok(json!({"path":path,"text":text}))},
            "write"=>{let rel=path.as_deref().unwrap_or("");let p=relative(&root,rel,true)?;let text=action.get("text").and_then(Value::as_str).ok_or("Missing file contents")?;if text.len()>512*1024{return Err("File exceeds 512 KiB.".into())}if p.is_dir(){return Err("A directory cannot be replaced with a file.".into())}let existed=p.is_file();backup_change(&app,&root,&p,rel,existed)?;let parent=p.parent().ok_or("Invalid path")?;fs::create_dir_all(parent).map_err(err)?;let _=relative(&root,rel,true)?;fs::write(&p,text).map_err(err)?;Ok(json!({"path":path,"written":true,"backup":true}))},
            "write_many"=>{
                let items=action.get("files").and_then(Value::as_array).ok_or("Missing files array")?;
                if items.is_empty()||items.len()>100{return Err("Save between 1 and 100 files at a time.".into())}
                let mut prepared:Vec<(String,PathBuf,String,bool)>=Vec::new();
                let mut seen=std::collections::HashSet::new();
                for item in items{
                    let rel=item.get("path").and_then(Value::as_str).ok_or("Missing file path")?;
                    let text=item.get("text").and_then(Value::as_str).ok_or("Missing file contents")?;
                    if text.len()>512*1024{return Err(format!("File exceeds 512 KiB: {rel}"))}
                    if !seen.insert(rel.to_ascii_lowercase()){return Err(format!("Duplicate file path: {rel}"))}
                    let p=relative(&root,rel,true)?;
                    if p.is_dir(){return Err(format!("A directory cannot be replaced: {rel}"))}
                    prepared.push((rel.to_owned(),p.clone(),text.to_owned(),p.is_file()));
                }
                for (rel,p,_,existed) in &prepared{backup_change(&app,&root,p,rel,*existed)?;}
                let mut written=Vec::new();
                for (rel,p,text,_) in prepared{
                    if let Some(parent)=p.parent(){fs::create_dir_all(parent).map_err(err)?;}
                    let _=relative(&root,&rel,true)?;
                    fs::write(&p,text).map_err(err)?;
                    written.push(rel);
                }
                Ok(json!({"written":written,"backup":true}))
            },
            "delete"=>{let rel=path.as_deref().unwrap_or("");let p=relative(&root,rel,false)?;if !p.is_file(){return Err("Only regular files can be deleted.".into())}backup_change(&app,&root,&p,rel,true)?;fs::remove_file(&p).map_err(err)?;Ok(json!({"path":path,"deleted":true,"backup":true}))},
            "undo_many"=>{
                let paths=action.get("paths").and_then(Value::as_array).ok_or("Missing paths array")?;
                if paths.is_empty()||paths.len()>100{return Err("Undo between 1 and 100 files at a time.".into())}
                let mut restored=Vec::new();
                for item in paths{
                    let rel=item.as_str().ok_or("Invalid undo path")?;
                    undo_change(&app,&root,rel)?;
                    restored.push(rel.to_owned());
                }
                Ok(json!({"restored":restored}))
            },
            "undo"=>{let rel=path.as_deref().unwrap_or("");undo_change(&app,&root,rel)},
            _=>Err("Unsupported action".into())
        }
    }
}
