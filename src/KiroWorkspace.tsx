import * as React from 'react';
import {useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {ArrowUp,Check,Folder,FolderOpen,LoaderCircle,Menu,Plus,Settings,ShieldAlert,ShieldCheck,Square,SquarePen,Trash2,X,FileCode2,Pencil,Coins,PlugZap,RefreshCw} from 'lucide-react';
import RichMessage from './RichMessage';
import ModelMenu from './ModelMenu';
import {ContextMeter} from './ContextMeter';
import Mark from './Mark';
import {ActivityLog} from './ActivityLog';
import type {ActivityEntry} from './ActivityLog';
import {playSound} from './sound';
import * as kiro from './kiro';
import type {ConfigOption,CreditState,CliModel,ModeInfo,PermissionPreset} from './kiro';
import type {ConfigKind} from './kiro';
import type {Prefs} from './prefs';

type Role='user'|'assistant';
type Message={id:string;role:Role;text:string;error?:string;status:'working'|'done'|'error';credits?:number;tools?:number;durationMs?:number;stopped?:boolean;at:number};
type Session={
 id:string;title:string;project?:string;cwd?:string;kiroSessionId?:string;
 messages:Message[];activity:ActivityEntry[];changed:string[];updated:number;
 credits:number;turns:number;modes?:ModeInfo[];modeId?:string;configOptions?:ConfigOption[];
 contextPct?:number;modelId?:string;effort?:string;permissionLevel?:string;permissionPresetId?:string;
};
type Project={id:string;name:string;path:string};
type PermissionOption={optionId:string;name?:string;kind?:string};
type PermissionRequest={requestId:string;title:string;detail?:string;options:PermissionOption[];sessionId?:string;toolCallId?:string};
type Confirm={title:string;body:string;label:string;action:()=>void};

export type KiroLink={
 connection:kiro.Connection|null;detected:kiro.DetectResult|null;busy:boolean;error:string;
 connect:(path?:string)=>Promise<void>;disconnect:()=>Promise<void>;signIn:()=>Promise<void>;refresh:()=>Promise<void>;
};

const uid=()=>globalThis.crypto?.randomUUID?.()??Math.random().toString(36).slice(2);
const STORE='mythokiro.workspace.v1';
const now=()=>Date.now();

function loadState():{projects:Project[];sessions:Session[]}{
 try{
  const raw=JSON.parse(localStorage.getItem(STORE)||'{}') as {projects?:Project[];sessions?:Session[]};
  const projects=Array.isArray(raw.projects)?raw.projects.filter(item=>item&&typeof item.path==='string'):[];
  const sessions=Array.isArray(raw.sessions)?raw.sessions.filter(item=>item&&Array.isArray(item.messages)).map(item=>({
   ...item,
   activity:Array.isArray(item.activity)?item.activity:[],
   changed:Array.isArray(item.changed)?item.changed:[],
       credits:Number(item.credits)||0,turns:Number(item.turns)||0,updated:Number(item.updated)||now(),
    /* Per-task defaults before any session exists, so the selectors are
       usable at once. The CLI answer may overwrite them later. */
    modelId:typeof item.modelId==='string'?item.modelId:undefined,
    effort:typeof item.effort==='string'?item.effort:undefined,
    permissionLevel:typeof item.permissionLevel==='string'?item.permissionLevel:undefined,
    permissionPresetId:typeof item.permissionPresetId==='string'?item.permissionPresetId:undefined,
    contextPct:typeof item.contextPct==='number'?item.contextPct:undefined,
   messages:item.messages.map(message=>({...message,status:message.status==='working'?'error':message.status,error:message.status==='working'?'The app closed during this task.':message.error}))
  })):[];
  return {projects,sessions};
 }catch{return {projects:[],sessions:[]}}
}

function statusOf(value:string|undefined):ActivityEntry['status']{
 if(value==='completed'||value==='done')return 'done';
 if(value==='failed'||value==='error'||value==='rejected')return 'error';
 return 'running';
}

/* Which selector a CLI option feeds. Model and effort are stored per task so
   they survive a restart and apply when the Kiro session is created. */
function configDefaults(options:ConfigOption[]|null|undefined,base:Session,only?:ConfigOption):Partial<Session>{
 const out:Partial<Session>={};
 const list=options??(only?[only]:[]);
 for(const option of list){
  const kind=kiro.configKind(option);
  const value=typeof option.currentValue==='string'?option.currentValue:undefined;
  if(!value)continue;
  if(kind==='model'&&!base.modelId)out.modelId=value;
  if(kind==='effort'&&!base.effort)out.effort=value;
  if(kind==='permission'&&!base.permissionLevel)out.permissionLevel=value;
 }
 return out;
}

export default function KiroWorkspace({prefs,notify,kiro:link,onOpenSettings}:{
 prefs:Prefs;notify:(text:string)=>void;kiro:KiroLink;onOpenSettings:()=>void;
}){
 const initial=useRef(loadState());
 const [projects,setProjects]=useState<Project[]>(initial.current.projects);
 const [sessions,setSessions]=useState<Session[]>(()=>initial.current.sessions.length?initial.current.sessions:[{id:uid(),title:'New task',messages:[],activity:[],changed:[],updated:now(),credits:0,turns:0}]);
 const [activeId,setActiveId]=useState(()=>initial.current.sessions[0]?.id??'');
 const [draft,setDraft]=useState('');
 const [busy,setBusy]=useState(false);
 const [permission,setPermission]=useState<PermissionRequest|null>(null);
 const [files,setFiles]=useState<string[]>([]);
 const [showFiles,setShowFiles]=useState(false);
 const [sideOpen,setSideOpen]=useState(false);
 const [confirm,setConfirm]=useState<Confirm|null>(null);
 const [renameId,setRenameId]=useState('');
 const [renameValue,setRenameValue]=useState('');
 const [notice,setNotice]=useState('');
 const [loading,setLoading]=useState(false);
 const [cliModels,setCliModels]=useState<CliModel[]>([]);
 const [presets,setPresets]=useState<PermissionPreset[]>([]);
 const [newProjectOpen,setNewProjectOpen]=useState(false);
 const [pendingName,setPendingName]=useState('');
 const [pendingFolder,setPendingFolder]=useState('');
 const [pendingPath,setPendingPath]=useState('');
 const [dropActive,setDropActive]=useState(false);
 const dropDepth=useRef(0);
 const scrollRef=useRef<HTMLDivElement>(null);
 const composerRef=useRef<HTMLTextAreaElement>(null);
 const working=useRef<{local:string;kiroSession:string;message:string;credits:number;tools:number;started:number}|null>(null);
 const loaded=useRef<Set<string>>(new Set());
 const alive=useRef(true);

 const session=sessions.find(item=>item.id===activeId)??sessions[0];
 const connected=!!link.connection?.running;
 const ready=connected&&link.connection?.authenticated!==false;

 /* The model list and the permission presets come from the CLI itself. They
    load once per connection and stay usable before any task exists. */
 useEffect(()=>{
  if(!kiro.kiroNative||!connected)return;
  let live=true;
  kiro.models().then(result=>{if(live&&Array.isArray(result.models))setCliModels(result.models)}).catch(()=>{if(live)setCliModels([])});
  kiro.permissionPresets('list').then(result=>{if(live&&Array.isArray(result.presets))setPresets(result.presets)}).catch(()=>{if(live)setPresets([])});
  return ()=>{live=false};
 },[connected,link.connection?.path,link.connection?.version]);

 useEffect(()=>{setNotice('')},[activeId]);
 useEffect(()=>{if(!notice)return;const timer=setTimeout(()=>setNotice(''),3200);return()=>clearTimeout(timer)},[notice]);
 useEffect(()=>{
  try{localStorage.setItem(STORE,JSON.stringify({projects,sessions:sessions.map(item=>({...item,activity:item.activity.slice(0,60)}))}))}
  catch{setNotice('Local storage is full. Old sessions were not saved.')}
 },[projects,sessions]);
 useEffect(()=>{if(!session)return;const el=scrollRef.current;if(el)el.scrollTop=el.scrollHeight},[session?.messages.length,session?.messages.at(-1)?.text.length,busy]);

 function patchSession(id:string,patch:(value:Session)=>Session){
  setSessions(old=>old.map(item=>item.id===id?{...patch(item),updated:now()}:item));
 }
 function patchMessage(id:string,messageId:string,patch:Partial<Message>){
  patchSession(id,value=>({...value,messages:value.messages.map(message=>message.id===messageId?{...message,...patch}:message)}));
 }
 function upsertActivity(id:string,entry:ActivityEntry){
  patchSession(id,value=>{
   const exists=value.activity.some(item=>item.id===entry.id);
   const activity=exists?value.activity.map(item=>item.id===entry.id?{...item,...entry}:item):[entry,...value.activity];
   return {...value,activity:activity.slice(0,60)};
  });
 }

 /* Every update below comes from kiro-cli. The client maps it, it never adds
    an action of its own. */
 useEffect(()=>{
  if(!kiro.kiroNative)return;
  alive.current=true;
  const stops:Promise<()=>void>[]=[];
  stops.push(kiro.onUpdate(payload=>{
   const target=sessions.find(item=>item.kiroSessionId&&item.kiroSessionId===payload.sessionId);
   if(!target)return;
   const update=(payload.update??{}) as Record<string,unknown>;
   const kind=String(update.sessionUpdate??update.type??'');
   if(kind==='agent_message_chunk'){
    const text=kiro.readText(update);
    if(!text)return;
    const work=working.current;
    if(!work||work.local!==target.id)return;
    patchSession(target.id,value=>({...value,messages:value.messages.map(message=>message.id===work.message?{...message,text:message.text+text}:message)}));
    return;
   }
   if(kind==='agent_thought_chunk')return;
   if(kind==='tool_call'||kind==='tool_call_update'){
    const call=kiro.readToolCall(update);
    if(!call.toolCallId&&!call.title)return;
    const work=working.current;
    if(work&&work.local===target.id&&call.toolCallId&&!target.activity.some(item=>item.id===call.toolCallId&&item.status!=='running'))work.tools+=1;
    upsertActivity(target.id,{
     id:call.toolCallId||uid(),label:call.title,at:now(),status:statusOf(call.status),
     command:call.kind==='execute'?call.detail:undefined,
     files:call.changed?.length?call.changed:call.locations,
     output:call.detail&&call.kind!=='execute'?call.detail:undefined
    });
    if(call.changed?.length)patchSession(target.id,value=>({...value,changed:[...new Set([...value.changed,...call.changed!])].slice(0,200)}));
    return;
   }
   if(kind==='plan'){
    const entries=Array.isArray(update.entries)?update.entries as Record<string,unknown>[]:[];
    for(const entry of entries){
     upsertActivity(target.id,{id:'plan-'+String(entry.id??entry.content??uid()),label:'Plan: '+String(entry.content??entry.title??'step'),at:now(),status:statusOf(String(entry.status??''))});
    }
    return;
   }
   if(kind==='session_info_update'){
    const meter=kiro.meteringOf(payload as unknown as Record<string,unknown>);
    if(meter){
     const work=working.current;
     if(work&&work.local===target.id&&meter.turnCredits>0)work.credits+=meter.turnCredits;
     patchSession(target.id,current=>({
      ...current,
      credits:meter.sessionCredits!==undefined?meter.sessionCredits:current.credits+(meter.turnCredits||0),
      turns:meter.turnCredits>0?current.turns+1:current.turns,
      contextPct:meter.contextPercentage!==undefined?meter.contextPercentage:current.contextPct
     }));
    }
    return;
   }
   if(kind==='current_mode_update'&&typeof update.currentModeId==='string'){
    patchSession(target.id,value=>({...value,modeId:update.currentModeId as string}));
    return;
   }
   if(kind==='config_option_update'&&update.configOptions){
    const next=update.configOptions as ConfigOption[];
    patchSession(target.id,value=>({...value,configOptions:next,...configDefaults(next,value)}));
    return;
   }
   upsertActivity(target.id,{id:uid(),label:'Agent event: '+kind,at:now(),status:'done'});
  }));
  stops.push(kiro.onCredits(value=>{
   const target=sessions.find(item=>item.kiroSessionId===value.sessionId);
   if(!target)return;
   const work=working.current;
   if(work&&work.local===target.id)work.credits+=Number(value.turnCredits)||0;
   patchSession(target.id,current=>({...current,credits:Number(value.sessionCredits)||current.credits,turns:Number(value.turns)||current.turns}));
  }));
  stops.push(kiro.onRequest(value=>{
   const params=(value.params??{}) as Record<string,unknown>;
   if(value.method!=='session/request_permission'){
    void kiro.respond(value.requestId,{}).catch(()=>{});
    return;
   }
   const toolCall=(params.toolCall??{}) as Record<string,unknown>;
   const options=Array.isArray(params.options)?(params.options as Record<string,unknown>[]).map(option=>({
    optionId:String(option.optionId??option.id??''),
    name:typeof option.name==='string'?option.name:undefined,
    kind:typeof option.kind==='string'?option.kind:undefined
   })).filter(option=>option.optionId):[];
   const call=kiro.readToolCall(toolCall);
   setPermission({
    requestId:value.requestId,
    title:call.title||'Permission request',
    detail:call.detail??(call.locations?.join('\n')),
    options,
    sessionId:typeof params.sessionId==='string'?params.sessionId:undefined,
    toolCallId:call.toolCallId
   });
   if(prefs.soundPermission)playSound('permission');
  }));
  return ()=>{
   alive.current=false;
   for(const stop of stops)void stop.then(fn=>fn()).catch(()=>{});
  };
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[]);


 useEffect(()=>{
  if(!kiro.kiroNative||!connected)return;
  const cwd=session?.cwd;
  if(!cwd){setFiles([]);return}
  let live=true;
  kiro.listFiles(cwd).then(result=>{if(live)setFiles(result.files)}).catch(()=>{if(live)setFiles([])});
  return ()=>{live=false};
 },[connected,session?.cwd]);

 function newSession(){
  if(busy)return;
  const next:Session={id:uid(),title:'New task',project:session?.project,cwd:session?.cwd,messages:[],activity:[],changed:[],updated:now(),credits:0,turns:0,modelId:session?.modelId,effort:session?.effort,permissionLevel:session?.permissionLevel,permissionPresetId:session?.permissionPresetId};
  setSessions(old=>[next,...old]);setActiveId(next.id);setDraft('');setSideOpen(false);
 }
 function removeSession(id:string){
  const rest=sessions.filter(item=>item.id!==id);
  if(!rest.length)rest.push({id:uid(),title:'New task',messages:[],activity:[],changed:[],updated:now(),credits:0,turns:0});
  setSessions(rest);
  if(id===activeId)setActiveId(rest[0].id);
 }

 async function chooseFolder(){
  if(loading||busy)return;
  if(!kiro.kiroNative){setNotice('Folder access works in the desktop app.');return}
  setLoading(true);
  try{
   const chosen=await invoke<{name:string;path:string}|null>('choose_workspace');
   if(!chosen)return;
   registerProject(chosen.name,chosen.path);
  }catch(error){setNotice(kiro.friendlyError(error))}
  finally{setLoading(false)}
 }

 /* One place creates the project and its first task. The dialog and the
    folder button both end here. */
 function registerProject(name:string,path:string){
  const existing=projects.find(item=>item.path===path);
  const project=existing??{id:uid(),name,path};
  if(!existing)setProjects(old=>[...old,project]);
  const next:Session={id:uid(),title:'New task',project:project.name,cwd:path,messages:[],activity:[],changed:[],updated:now(),credits:0,turns:0,modelId:session?.modelId,effort:session?.effort,permissionLevel:session?.permissionLevel,permissionPresetId:session?.permissionPresetId};
  setSessions(old=>[next,...old]);setActiveId(next.id);setSideOpen(false);
  setNotice(project.name+' is open');
 }

 function createProject(){
  const name=(pendingName||pendingFolder).trim();
  if(!name||!pendingPath)return;
  const path=pendingPath;
  setNewProjectOpen(false);setPendingName('');setPendingFolder('');setPendingPath('');dropDepth.current=0;setDropActive(false);
  registerProject(name,path);
 }

 /* Drop a folder on the dialog, like in Mythos Code. The path comes from the
    native drop event, so no file is read or uploaded. */
 async function acceptDroppedPath(full:string){
  const parts=full.split(/[\\/]+/).filter(Boolean);
  const folderName=parts.at(-1)||'Dropped project';
  setPendingFolder(folderName);
  setPendingPath(full);
  setPendingName(value=>value||folderName);
  setNotice('Folder ready: '+folderName);
 }

 useEffect(()=>{
  if(!kiro.kiroNative)return;
  let alive=true;
  let off:(()=>void)|undefined;
  void import('@tauri-apps/api/webview').then(({getCurrentWebview})=>getCurrentWebview()
   .onDragDropEvent(event=>{
    const p=event.payload;
    if(p.type==='drop'&&p.paths.length){
     setDropActive(false);
     if(newProjectOpenRef.current)void acceptDroppedPath(p.paths[0]);
     else void acceptDroppedPath(p.paths[0]).then(()=>setNewProjectOpen(true));
    }else if(p.type==='enter'||p.type==='over'){setDropActive(true)}
    else if(p.type==='leave'){setDropActive(false)}
   })
   .then(fn=>{if(alive)off=fn;else fn()})
   .catch(()=>{}));
  return ()=>{alive=false;off?.()};
 },[]);
 const newProjectOpenRef=useRef(false);
 useEffect(()=>{newProjectOpenRef.current=newProjectOpen},[newProjectOpen]);

 async function openProject(project:Project){
  if(busy)return;
  const first=sessions.find(item=>item.cwd===project.path);
  if(first){setActiveId(first.id);setSideOpen(false);return}
  const next:Session={id:uid(),title:'New task',project:project.name,cwd:project.path,messages:[],activity:[],changed:[],updated:now(),credits:0,turns:0};
  setSessions(old=>[next,...old]);setActiveId(next.id);setSideOpen(false);
 }

 async function openKiroSession(target:Session):Promise<string>{
  if(!target.cwd)throw new Error('Open a project folder first.');
  /* This CLI version may report loadSession: false. Then a saved task cannot be
     restored inside Kiro, so a fresh Kiro session starts. */
  if(target.kiroSessionId&&link.connection?.loadSession!==false){
   if(loaded.current.has(target.kiroSessionId))return target.kiroSessionId;
   try{
    const restored=await kiro.loadSession(target.kiroSessionId,target.cwd);
    loaded.current.add(target.kiroSessionId);
    if(restored?.modes||restored?.configOptions){
     patchSession(target.id,value=>({...value,modes:restored.modes?.availableModes??value.modes,modeId:restored.modes?.currentModeId??value.modeId,configOptions:restored.configOptions??value.configOptions,...configDefaults(restored.configOptions??[],value)}));
    }
    return target.kiroSessionId;
   }catch{
    setNotice('Kiro could not restore the earlier session, so a new one starts now.');
   }
  }
  const created=await kiro.newSession(target.cwd,target.modeId,target.modelId);
  loaded.current.add(created.sessionId);
  patchSession(target.id,value=>({
   ...value,kiroSessionId:created.sessionId,
   modes:created.modes?.availableModes??value.modes,
   modeId:created.modes?.currentModeId??value.modeId,
   configOptions:created.configOptions??value.configOptions,
   ...configDefaults(created.configOptions??[],value)
  }));
  /* Stored choices go to the fresh session right away: model, permission
     level and the mode from before the restart. */
  if(target.modelId||target.permissionLevel||target.modeId){
   for(const option of created.configOptions??[]){
    const kind=kiro.configKind(option);
    const wanted=kind==='model'?target.modelId:kind==='permission'?target.permissionLevel:kind==='mode'?target.modeId:undefined;
    if(wanted&&wanted!==option.currentValue){
     try{await kiro.setConfigOption(created.sessionId,option.id,wanted)}catch{/* the session default stays */}
    }
   }
  }
  return created.sessionId;
 }

 async function send(){
  const text=draft.trim();
  if(!text||busy||!session)return;
  if(!connected){setNotice('Kiro CLI is not connected. Open Settings → Kiro.');return}
  if(link.connection?.authenticated===false){setNotice('Kiro needs a sign-in. Open Settings → Kiro and press Sign in.');return}
  if(!session.cwd){setNotice('Open a project folder first. Kiro works inside one folder.');return}
  setDraft('');
  const user:Message={id:uid(),role:'user',text,status:'done',at:now()};
  const answer:Message={id:uid(),role:'assistant',text:'',status:'working',at:now()};
     patchSession(session.id,value=>({
    ...value,
    title:value.messages.filter(item=>item.role==='user').length===0?text.slice(0,60):value.title,
    messages:[...value.messages,user,answer],
    ...configDefaults(value.configOptions??[],value)
   }));
  setBusy(true);
  working.current={local:session.id,kiroSession:'',message:answer.id,credits:0,tools:0,started:now()};
  try{
   const sessionId=await openKiroSession(session);
   if(working.current)working.current.kiroSession=sessionId;
   const result=await kiro.prompt(sessionId,text);
   const work=working.current;
   const stopped=result?.stopReason==='cancelled';
   if(work){
    patchMessage(session.id,answer.id,{
     status:stopped?'error':'done',credits:Number(work.credits.toFixed(4)),tools:work.tools,
     durationMs:now()-work.started,...(stopped?{stopped:true,error:'Stopped by the user.'}:{})
    });
   }
   if(!stopped&&prefs.soundReply)playSound('response');
  }catch(error){
   const message=kiro.friendlyError(error);
   patchMessage(session.id,answer.id,{status:'error',error:message});
   setNotice(message);
  }finally{working.current=null;setBusy(false)}
 }

 async function stop(){
  const work=working.current;
  if(!work?.kiroSession)return;
  try{await kiro.cancel(work.kiroSession);setNotice('Cancel sent to Kiro.')}catch(error){setNotice(kiro.friendlyError(error))}
 }

 async function answerPermission(option:PermissionOption|null){
  const current=permission;
  if(!current)return;
  setPermission(null);
  const target=sessions.find(item=>item.kiroSessionId===current.sessionId);
  if(target){
   upsertActivity(target.id,{
    id:'permission-'+(current.toolCallId||uid()),
    label:(option?`Permission: ${option.name??option.optionId}`:'Permission cancelled')+' · '+current.title,
    at:now(),status:option?'done':'error'
   });
  }
  try{
   await kiro.respond(current.requestId,option?{outcome:{outcome:'selected',optionId:option.optionId}}:{outcome:{outcome:'cancelled'}});
  }catch(error){setNotice(kiro.friendlyError(error))}
 }

 async function pickModel(id:string){
  patchSession(session.id,value=>({...value,modelId:id}));
  if(!session?.kiroSessionId)return;
  const option=(session.configOptions??[]).find(item=>kiro.configKind(item)==='model');
  if(!option)return;
  try{await kiro.setConfigOption(session.kiroSessionId,option.id,id)}catch(error){setNotice(kiro.friendlyError(error))}
 }

 async function changePermissionPreset(presetId:string){
  patchSession(session.id,value=>({...value,permissionPresetId:presetId||undefined}));
  if(!presetId)return;
  try{
   await kiro.permissionPresets('add',presetId);
   setNotice('Permission preset applied: '+(presets.find(item=>item.id===presetId)?.name??presetId));
  }catch(error){setNotice(kiro.friendlyError(error))}
 }

 async function changeMode(modeId:string){
  if(!session?.kiroSessionId)return;
  try{
   await kiro.setMode(session.kiroSessionId,modeId);
   patchSession(session.id,value=>({...value,modeId}));
  }catch(error){setNotice(kiro.friendlyError(error))}
 }
 async function changeOption(option:ConfigOption,value:string){
  const apply=()=>patchSession(session.id,value=>({...value,configOptions:(value.configOptions??[]).map(item=>item.id===option.id?{...item,currentValue:value}:item),...configDefaults(null,value,option)}));
  if(!session?.kiroSessionId){apply();return}
  try{
   const result=await kiro.setConfigOption(session.kiroSessionId,option.id,value) as {configOptions?:ConfigOption[]} | undefined;
   apply();
   if(result?.configOptions)patchSession(session.id,value=>({...value,configOptions:result.configOptions,...configDefaults(result.configOptions,value)}));
  }catch(error){setNotice(kiro.friendlyError(error))}
 }

 if(!session)return null;
 const loose=sessions.filter(item=>!item.cwd);
 const grouped=projects.map(project=>({project,sessions:sessions.filter(item=>item.cwd===project.path)}));
 const creditLabel=session.credits>0?`${session.credits.toFixed(2)} cr`:'0 cr';

 /* Selectors the CLI offers, split by kind. Before a session exists the
    stored choice is shown; the CLI list takes over once it answers. */
 const clipOptions=(session.configOptions??[]).filter(option=>Array.isArray(option.options)&&option.options.length);
 const byKind=(kind:ConfigKind)=>clipOptions.filter(option=>kiro.configKind(option)===kind);
 const modelOption=byKind('model')[0];
 const permissionOption=byKind('permission')[0];
 const effortOption=byKind('effort')[0];
 const modeOption=byKind('mode')[0];
 const hasEffort=!!effortOption||!!session.effort;
 const ctxPct=typeof session.contextPct==='number'?session.contextPct:undefined;
 const activeModel=session.modelId??(typeof modelOption?.currentValue==='string'?modelOption.currentValue:undefined);
 const modelList:CliModel[]=(modelOption?.options??[]).map(choice=>({
  model_id:choice.value,
  model_name:choice.name??choice.label??choice.value,
  description:choice.description,
  rate_multiplier:cliModels.find(item=>item.model_id===choice.value)?.rate_multiplier,
  context_window_tokens:cliModels.find(item=>item.model_id===choice.value)?.context_window_tokens
 }));
 const visibleModels=modelList.length?modelList:cliModels;

 return <div className="code kiro">
  <aside className={'code-side'+(sideOpen?' open':'')} aria-label="Projects and tasks">
   <div className="side-head">
    <span className="side-mark"><Mark size={22}/></span>
    <strong className="side-brand-name">Mythos Kiro</strong>
   </div>
   <div className="code-side-head">
    <button className="code-action" onClick={newSession} disabled={busy}><SquarePen size={15}/>New task</button>
    <button className="code-action" onClick={()=>{setPendingName('');setPendingFolder('');setPendingPath('');setNewProjectOpen(true)}} disabled={busy}><Plus size={15}/>New project</button>
    <button className="code-action" onClick={()=>void chooseFolder()} disabled={loading||busy}><FolderOpen size={15}/>Open folder</button>
   </div>
   <div className="code-list">
    {grouped.map(({project,sessions:list})=><div className="code-group" key={project.id}>
     <div className="code-group-head">
      <button className="code-group-open" onClick={()=>void openProject(project)}><Folder size={14}/><span>{project.name}</span></button>
      <button className="icon-sm" aria-label={'Remove '+project.name} title="Remove from list" onClick={()=>setConfirm({title:'Remove project?',body:'“'+project.name+'” is removed from this list. Files on disk are not touched.',label:'Remove',action:()=>{setProjects(old=>old.filter(item=>item.id!==project.id));setSessions(old=>old.filter(item=>item.cwd!==project.path))}})}><Trash2 size={13}/></button>
     </div>
     {list.map(item=><div className={'code-chat'+(activeId===item.id?' active':'')} key={item.id}>
      <i className={'code-dot '+(item.id===activeId&&busy?'working':item.messages.some(message=>message.status==='error')?'error':'idle')} aria-hidden="true"/>
      <button style={{flex:1,minWidth:0,textAlign:'left',color:'inherit'}} onClick={()=>{setActiveId(item.id);setSideOpen(false)}}><span>{item.title}</span></button>
      <button className="icon-sm" aria-label="Rename task" title="Rename" onClick={()=>{setRenameId(item.id);setRenameValue(item.title)}}><Pencil size={13}/></button>
      <button className="icon-sm" aria-label="Delete task" title="Delete" onClick={()=>setConfirm({title:'Delete task?',body:'This task and its messages are removed from this device.',label:'Delete',action:()=>removeSession(item.id)})}><Trash2 size={13}/></button>
     </div>)}
    </div>)}
    {!!loose.length&&<div className="code-label">Without a folder</div>}
    {loose.map(item=><div className={'code-chat'+(activeId===item.id?' active':'')} key={item.id}>
     <i className="code-dot idle" aria-hidden="true"/>
     <button style={{flex:1,minWidth:0,textAlign:'left',color:'inherit'}} onClick={()=>{setActiveId(item.id);setSideOpen(false)}}><span>{item.title}</span></button>
     <button className="icon-sm" aria-label="Delete task" title="Delete" onClick={()=>setConfirm({title:'Delete task?',body:'This task is removed from this device.',label:'Delete',action:()=>removeSession(item.id)})}><Trash2 size={13}/></button>
    </div>)}
    {!projects.length&&!loose.length&&<p className="empty-note">No tasks yet</p>}
   </div>
   <div className="code-side-foot">
    <button className="code-account" onClick={onOpenSettings}>
     <PlugZap size={14}/><span>{connected?(link.connection?.authenticated===false?'Kiro needs a sign-in':'Kiro '+link.connection?.version):'Kiro is not connected'}</span>
    </button>
   </div>
  </aside>

  <section className="code-main">
   <header className="code-head">
    <button className="icon-sm code-side-toggle" aria-label="Show projects" onClick={()=>setSideOpen(value=>!value)}><Menu size={17}/></button>
    <div className="code-title"><Folder size={15}/><span>{session.project||'No project'}</span>{session.cwd&&<small>Kiro</small>}</div>
    {busy&&<button className="composer-btn" onClick={()=>void stop()}><Square size={12}/>Cancel</button>}
    <span style={{flex:1}}/>
    <span className={'kiro-credit'+(session.credits>0?' on':'')} title="Credits reported by Kiro for this session"><Coins size={13}/>{creditLabel}</span>
    {session.turns>0&&<span className="kiro-turns" title="Turns in this session">{session.turns} turn{session.turns===1?'':'s'}</span>}
    {!!session.changed.length&&<button className={'icon-sm'+(showFiles?' selected':'')} aria-label="Files changed" title={session.changed.length+' file(s) changed by Kiro'} onClick={()=>setShowFiles(value=>!value)}><FileCode2 size={16}/></button>}
    <button className="icon-sm" aria-label="Settings" title="Settings" onClick={onOpenSettings}><Settings size={16}/></button>
   </header>

   {showFiles&&!!session.changed.length&&<div className="kiro-files" aria-label="Files changed by the agent">
    <strong>Changed by Kiro</strong>
    {session.changed.map(path=><span key={path}><FileCode2 size={12}/>{path}</span>)}
   </div>}

   <div className="code-thread" ref={scrollRef}>
    {!session.messages.length?<div className="code-empty">
     <ShieldCheck size={34}/>
     <h2>What should Kiro do?</h2>
     <p className="code-empty-note">{connected
      ?(link.connection?.authenticated===false?'Kiro CLI is connected but signed out. Sign in to start a task.':'Write one task. Kiro reads the project, plans, edits files, runs commands and continues until the task is done.')
      :'Kiro CLI is not connected. Install it, sign in, then connect it in Settings → Kiro.'}</p>
     <div className="code-empty-actions">
      {!ready&&<button className="btn primary" onClick={onOpenSettings}><PlugZap size={14}/>Set up Kiro</button>}
      <button className="btn" onClick={()=>{setPendingName('');setPendingFolder('');setPendingPath('');setNewProjectOpen(true)}}><Plus size={14}/>New project</button>
      <button className="btn" onClick={()=>void chooseFolder()} disabled={loading}>{loading?<LoaderCircle size={14} className="loader"/>:<FolderOpen size={14}/>}Open folder</button>
     </div>
     <p className="code-empty-hint">Kiro asks for permission before it changes files or runs commands.</p>
    </div>:<div className="code-thread-inner">
     {session.messages.map(message=>message.role==='user'
      ?<article className="msg msg-user" key={message.id}>{message.text}</article>
      :<article className="msg msg-ai" key={message.id}>
       {message.status==='working'&&!message.text&&<div className="msg-status"><span className="dots"><i/><i/><i/></span>Kiro is working</div>}
       {!!message.text&&<div className="msg-body"><RichMessage text={message.text} streaming={message.status==='working'}/></div>}
       {message.error&&<p className="msg-error" role="alert">{message.error}</p>}
       {(message.credits!==undefined||message.tools!==undefined)&&<div className="msg-meta">
        {!!message.credits&&<span><Coins size={11}/>{message.credits.toFixed(2)} credits</span>}
        {!!message.tools&&<span>{message.tools} tool call{message.tools===1?'':'s'}</span>}
        {!!message.durationMs&&<span>{(message.durationMs/1000).toFixed(1)}s</span>}
       </div>}
      </article>)}
    </div>}
   </div>

   {prefs.showActivity&&<ActivityLog entries={session.activity} onClear={()=>patchSession(session.id,value=>({...value,activity:[]}))}/>}

   <div className="composer-wrap">
    <form className="composer" onSubmit={event=>{event.preventDefault();void send()}}>
     <div className="composer-bar" style={{marginBottom:4}}>
      <button type="button" className="composer-btn" onClick={()=>void chooseFolder()} disabled={busy}><Folder size={13}/>{session.project||'No project'}</button>
      <ModelMenu models={visibleModels} model={activeModel??cliModels.find(item=>item.model_id==='auto')?.model_id??''} effort={session.effort??'Medium'} hasEffort={hasEffort}
       onModel={id=>{void pickModel(id)}} onEffort={value=>{patchSession(session.id,current=>({...current,effort:value}));if(effortOption)void changeOption(effortOption,value)}} disabled={busy}/>
      {!!session.modes?.length&&<label className="kiro-select" title="Kiro mode from this session">
       <select value={session.modeId??''} onChange={event=>void changeMode(event.target.value)} disabled={busy}>
        {session.modes.map(mode=><option key={mode.id} value={mode.id}>{mode.name??mode.label??mode.id}</option>)}
       </select>
      </label>}
      {!session.modes?.length&&modeOption&&<label className="kiro-select" title={modeOption.description??modeOption.name??'Mode'}>
       <select value={String(modeOption.currentValue??session.modeId??'')} onChange={event=>void changeOption(modeOption,event.target.value)} disabled={busy}>
        {modeOption.options!.map(choice=><option key={choice.value} value={choice.value}>{choice.name??choice.label??choice.value}</option>)}
       </select>
      </label>}
     </div>
     <textarea ref={composerRef} value={draft} rows={1}
      onChange={event=>{setDraft(event.target.value);event.target.style.height='auto';event.target.style.height=Math.min(event.target.scrollHeight,200)+'px'}}
      onKeyDown={event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing&&!prefs.enterSend){return}if(event.key==='Enter'&&!event.shiftKey&&prefs.enterSend&&!event.nativeEvent.isComposing){event.preventDefault();void send()}}}
      placeholder={session.cwd?'Describe the task. Kiro continues on its own until it is done.':'Open a project folder first.'} aria-label="Task" disabled={busy}/>
     <div className="composer-bar">
      <span className="composer-hint">{connected?(link.connection?.authenticated===false?'Signed out of Kiro':'Connected to Kiro CLI'):'Kiro CLI is not connected'}</span>
      <span style={{flex:1}}/>
      {ctxPct!==undefined&&<ContextMeter used={ctxPct} limit={100} label={`Context ${ctxPct.toFixed(1)}% · reported by Kiro`}/>}
      {presets.length>0&&<label className="code-access" title="Permission preset from Kiro">
       <ShieldCheck size={13}/>
       <select value={session.permissionPresetId??''} onChange={event=>void changePermissionPreset(event.target.value)} disabled={busy} aria-label="Permission preset">
        <option value="">Permissions…</option>
        {presets.map(preset=><option key={preset.id} value={preset.id}>{preset.name??preset.id}</option>)}
       </select>
      </label>}
      {permissionOption&&<label className="code-access" title={permissionOption.description??permissionOption.name??'Permission level'}>
       <ShieldCheck size={13}/>
       <select value={String(permissionOption.currentValue??session.permissionLevel??'')} onChange={event=>void changeOption(permissionOption,event.target.value)} disabled={busy} aria-label="Permission level">
        {permissionOption.options!.map(choice=><option key={choice.value} value={choice.value}>{choice.name??choice.label??choice.value}</option>)}
       </select>
      </label>}
      <button type={busy?'button':'submit'} className="composer-send" aria-label={busy?'Cancel task':'Send task'} aria-busy={busy} onClick={busy?()=>void stop():undefined} disabled={!busy&&!draft.trim()}>
       {busy?<Square size={14}/>:<ArrowUp size={17}/>}
      </button>
     </div>
    </form>
   </div>
  </section>

  {newProjectOpen&&<div className="dialog-layer">
   <button className="confirm-scrim" aria-label="Cancel" onClick={()=>setNewProjectOpen(false)}/>
   <section className="dialog" role="dialog" aria-modal="true" aria-label="New project">
    <h2>New project</h2>
    <label className="field">Name
     <input autoFocus value={pendingName} onChange={event=>setPendingName(event.target.value)} placeholder="Project name"/>
    </label>
    <div className="field">Source folder
     <div className={'drop-zone'+(dropActive?' active':'')}
      onDragEnter={event=>{event.preventDefault();dropDepth.current++;setDropActive(true)}}
      onDragOver={event=>event.preventDefault()}
      onDragLeave={()=>{if(--dropDepth.current<=0){dropDepth.current=0;setDropActive(false)}}}
      onDrop={event=>{event.preventDefault();dropDepth.current=0;setDropActive(false);const f=event.dataTransfer.files?.[0] as (File&{path?:string})|undefined;if(f?.path)void acceptDroppedPath(f.path);else setNotice('Drop works in the desktop app. Use Choose folder here.')}}>
      <Folder size={20}/>
      {pendingFolder?<strong>{pendingFolder}</strong>:<strong>Drop a project folder here</strong>}
      <span>or</span>
      <button type="button" className="btn" onClick={()=>void chooseFolder()} disabled={loading}>{loading?<LoaderCircle size={14} className="loader"/>:<FolderOpen size={14}/>}Choose folder</button>
     </div>
    </div>
    <div className="dialog-actions">
     <button className="btn" onClick={()=>setNewProjectOpen(false)}>Cancel</button>
     <button className="btn primary" disabled={!pendingName.trim()} onClick={createProject}>Create project</button>
    </div>
   </section>
  </div>}

  {permission&&<div className="dialog-layer">
   <button className="confirm-scrim" aria-label="Cancel permission" onClick={()=>void answerPermission(null)}/>
   <section className="dialog kiro-permission" role="dialog" aria-modal="true" aria-label="Kiro permission request">
    <header className="kiro-permission-head"><ShieldAlert size={18}/><h2>Kiro asks for permission</h2></header>
    <p className="kiro-permission-title">{permission.title}</p>
    {permission.detail&&<pre className="kiro-permission-detail">{permission.detail}</pre>}
    {!permission.options.length&&<p className="settings-note">Kiro sent no options for this request. Cancel it to continue.</p>}
    <div className="kiro-permission-actions">
     {permission.options.map(option=><button key={option.optionId} className={'btn'+(option.kind?.startsWith('allow')?' primary':'')} onClick={()=>void answerPermission(option)}>{option.name??option.optionId}</button>)}
     <button className="btn" onClick={()=>void answerPermission(null)}><X size={13}/>Cancel</button>
    </div>
    <small className="settings-note">These are the real options Kiro sent. Nothing runs until you choose one.</small>
   </section>
  </div>}

  {renameId&&<div className="dialog-layer">
   <button className="confirm-scrim" aria-label="Cancel" onClick={()=>setRenameId('')}/>
   <section className="dialog" role="dialog" aria-modal="true" aria-label="Rename task">
    <h2>Rename task</h2>
    <label className="field">Title
     <input autoFocus value={renameValue} maxLength={90} onChange={event=>setRenameValue(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'&&renameValue.trim()){setSessions(old=>old.map(item=>item.id===renameId?{...item,title:renameValue.trim().slice(0,90)}:item));setRenameId('')}}}/>
    </label>
    <div className="dialog-actions">
     <button className="btn" onClick={()=>setRenameId('')}>Cancel</button>
     <button className="btn primary" disabled={!renameValue.trim()} onClick={()=>{setSessions(old=>old.map(item=>item.id===renameId?{...item,title:renameValue.trim().slice(0,90)}:item));setRenameId('')}}>Save</button>
    </div>
   </section>
  </div>}

  {confirm&&<div className="confirm-layer">
   <button className="confirm-scrim" aria-label="Cancel" onClick={()=>setConfirm(null)}/>
   <section className="confirm-card" role="dialog" aria-modal="true">
    <h2>{confirm.title}</h2><p>{confirm.body}</p>
    <div className="confirm-actions"><button className="confirm-cancel" onClick={()=>setConfirm(null)}>Cancel</button><button className="confirm-danger" onClick={()=>{const run=confirm.action;setConfirm(null);run()}}>{confirm.label}</button></div>
   </section>
  </div>}

  {!!notice&&<div className="toast" role="status">{notice}</div>}
 </div>;
}
