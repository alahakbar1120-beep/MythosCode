import * as React from 'react';
import {useEffect,useMemo,useRef,useState} from 'react';
import * as provider from './provider';
import {models,modelsOf,modelById,providerName,readUsage} from './models';
import type {Provider} from './models';
import RichMessage from './RichMessage';
import {instructionsFor} from './contextTools';
import type {SkillRef as Skill} from './contextTools';
import {ContextMeter} from './ContextMeter';
import {budgetTokens,effectiveWindow,meterLabel} from './contextBudget';
import {summarizeLocally,COMPACT_NOTICE} from './compaction';
import {extractMemoryUpdate} from './memoryFile';
import {playSound} from './sound';
import {ActivityLog} from './ActivityLog';
import type {ActivityEntry} from './ActivityLog';
import {readPicked,droppedFiles,safePath} from './archive';
import type {PickedFile} from './archive';
import type {FormEvent} from 'react';
import AccountPanel from './AccountPanel';
import ModelMenu from './ModelMenu';
import {runnerAvailable,runnerCancel,runnerEnvironments,runnerOp,readOnlyOps} from './runner';
import type {RunnerEvent} from './runner';
import {runSequence,runParticipant,codeAgentPrompt,textAgentPrompt,planAgentPrompt,parsePayload,parseObject} from './engine';
import type {ParticipantConfig,LogEntry} from './engine';
import {agentModeForKey,expandChain,parseInvocation,useAgentBook,useKeyModes,emptyCapabilities} from './agents';
import type {Agent,AgentCapabilities,Invocation} from './agents';
import {planFromPayload,planToText,savePlan} from './plan';
import type {Plan} from './plan';
import {ComposerSuggestions} from './Commands';
import {ProjectChat} from './ProjectChat';
import type {ChatLine} from './ProjectChat';
import {PlanPanel} from './PlanPanel';
import {ArrowLeft,ArrowUp,BookOpen,Check,Code2,Copy,File,Folder,FolderOpen,Image as ImageIcon,KeyRound,LoaderCircle,Menu,MessagesSquare,Paperclip,Pencil,Play,Plus,Settings,ShieldCheck,Square,SquarePen,Trash2,X} from 'lucide-react';

type Entry={path:string;text:string};
type Change={action:'create'|'update'|'delete';path:string;content?:string};
type CodeMessage={id:string;role:'user'|'assistant';text:string;files?:string[];images?:string[];changes?:Change[];error?:string;status?:'working'|'done'|'error';summary?:string;recipe?:string;applied?:boolean;usage?:{tokens:number;durationMs:number;speed:number};requests?:number;models?:string[];cancelled?:boolean};
type WorkSession={id:string;title:string;project?:string;messages:CodeMessage[];updated:number;status?:'idle'|'working'|'error';memory?:string;compact?:string};
type Project={id:string;name:string;native:boolean;path?:string};
type Confirm={title:string;body:string;action:()=>void};
type Build={status:'running'|'success'|'failed';recipe:string;output:string;startedAt:number;elapsed:number};
type ChatStore={messages:Record<string,ChatLine[]>;open:Record<string,boolean>};

const uid=()=>globalThis.crypto?.randomUUID?.()??Math.random().toString(36).slice(2);
const formatTokens=(value:number)=>value>=1_000_000?(value/1_000_000).toFixed(1)+'M':value>=1000?(value/1000).toFixed(value>=10000?0:1)+'K':String(value);
const chatKey='mythos.projectchat.v1';
const loadChatStore=():ChatStore=>{
 try{
  const raw=JSON.parse(localStorage.getItem(chatKey)||'{}') as Partial<ChatStore>;
  return {messages:raw.messages&&typeof raw.messages==='object'?raw.messages:{},open:raw.open&&typeof raw.open==='object'?raw.open:{}};
 }catch{return {messages:{},open:{}}}
};

function normalizeSessions(raw:unknown):WorkSession[]{
 if(!Array.isArray(raw))return [];
 const list:WorkSession[]=[];
 for(const item of raw){
  if(!item||typeof item!=='object')continue;
  const value=item as Record<string,unknown>;
  const messages:CodeMessage[]=Array.isArray(value.messages)
   ?(value.messages as CodeMessage[]).filter(m=>m&&typeof m.text==='string').map(m=>({...m,status:m.status??'done'}))
   :(()=>{
     const built:CodeMessage[]=[];
     const history=Array.isArray(value.history)?value.history as {task:string;answer:string}[]:[]; 
     for(const turn of history){if(turn?.task)built.push({id:uid(),role:'user',text:turn.task,status:'done'});if(turn?.answer)built.push({id:uid(),role:'assistant',text:turn.answer,status:'done'})}
     const tasks=Array.isArray(value.tasks)?value.tasks as string[]:[];
     if(tasks.length)built.push({id:uid(),role:'user',text:tasks.at(-1)??'',status:'done'});
     if(typeof value.answer==='string'&&value.answer)built.push({id:uid(),role:'assistant',text:value.answer,status:'done'});
     return built;
    })();
  list.push({id:typeof value.id==='string'?value.id:uid(),title:typeof value.title==='string'?value.title:'Code chat',project:typeof value.project==='string'?value.project:undefined,messages,updated:Number(value.updated)||Date.now(),status:'idle',memory:typeof value.memory==='string'?value.memory:undefined});
 }
 return list;
}

function loadProjects():Project[]{
 try{const raw=JSON.parse(localStorage.getItem('mythos.code.projects')||'[]');if(Array.isArray(raw))return raw.filter((p):p is Project=>!!p&&typeof p.name==='string').map(p=>({id:typeof p.id==='string'?p.id:uid(),name:p.name,native:!!p.native,path:typeof p.path==='string'?p.path:undefined}))}catch{}
 return [];
}

/* Map a "$" token to its real model configuration. A missing key or model is
   an error with the exact problem, never a silent skip. */
function participantFor(agent:Agent,accounts:Record<Provider,string[]>,chainInstructions:string,personalization:string,policy:provider.Policy):ParticipantConfig{
 const account=accounts[agent.provider]||[];
 if(!account.includes(agent.account)){
  throw Error('No key "'+(agent.account||'(none)')+'" is saved for '+providerName(agent.provider)+' (agent $'+agent.name+'). Open Settings → Account and add it.');
 }
 if(!agent.model)throw Error('The agent $'+agent.name+' has no model. Choose one in Settings → Agents.');
 const instructions=[agent.instructions.trim(),chainInstructions.trim()?'CHAIN INSTRUCTIONS:\n'+chainInstructions.trim():''].filter(Boolean).join('\n\n');
 return {
  label:'$'+agent.name,
  kind:agent.kind,
  providerId:agent.provider,
  account:agent.account,
  model:agent.model,
  reasoning:agent.reasoning||modelById(agent.model).defaultReasoning,
  systemPrompt:agent.kind==='code'
   ?codeAgentPrompt({kind:'code',agentMode:agent.agentMode,capabilities:agent.capabilities,policy,instructions,personalization})
   :textAgentPrompt({instructions,personalization}),
  capabilities:agent.capabilities,
  agentMode:agent.agentMode,
  maxSteps:agent.agentMode?8:1
 };
}

export default function CodeWorkspace({skillList,memoryEnabled,memoryNotes,instructions,contextWindow,outputLength,modelId,modeSwitch,onOpenSettings,personalization,soundReply,soundPermission,onArtifacts,onMemoryUpdate}:{
 skillList:Skill[];memoryEnabled:boolean;memoryNotes:string;instructions:string;contextWindow:number;outputLength:number;modelId?:string;
 modeSwitch?:React.ReactNode;onOpenSettings?:()=>void;personalization?:string;soundReply?:boolean;soundPermission?:boolean;onArtifacts?:()=>void;onMemoryUpdate?:(text:string)=>void;
}){
 const [projects,setProjects]=useState<Project[]>(loadProjects);
 const [sessions,setSessions]=useState<WorkSession[]>(()=>{try{const list=normalizeSessions(JSON.parse(localStorage.getItem('mythic.code.sessions')||'[]'));return list.length?list:[{id:uid(),title:'New chat',messages:[],updated:Date.now()}]}catch{return [{id:uid(),title:'New chat',messages:[],updated:Date.now()}]}});
 const [sessionId,setSessionId]=useState(()=>sessions[0]?.id??'');
 const [files,setFiles]=useState<Entry[]>([]);
 const [root,setRoot]=useState('');
 const [nativeRoot,setNativeRoot]=useState(false);
 const [lastPaths,setLastPaths]=useState<string[]>([]);
 const [accountsByProvider,setAccountsByProvider]=useState<Record<Provider,string[]>>({gemini:[],nvidia:[],groq:[]});
 const [accountProvider,setAccountProvider]=useState<Provider>(()=>modelById(localStorage.getItem('mythos.code.model')||'gemini-3.8-flash').provider);
 const [accountChoice,setAccountChoice]=useState(()=>localStorage.getItem('mythos.code.account')||'');
 const [model,setModel]=useState(()=>modelId||localStorage.getItem('mythos.code.model')||'gemini-3.8-flash');
 const [effort,setEffort]=useState(()=>localStorage.getItem('mythos.code.effort')||modelById(localStorage.getItem('mythos.code.model')||'gemini-3.8-flash').defaultReasoning);
 const [policy,setPolicy]=useState<provider.Policy>(()=>(localStorage.getItem('mythos.code.policy') as provider.Policy)||'always');
 const [agentBusy,setAgentBusy]=useState(false);
 const [draft,setDraft]=useState('');
 const [caret,setCaret]=useState(0);
 const [notice,setNotice]=useState('');
 const [accountOpen,setAccountOpen]=useState(false);
 const [newProjectOpen,setNewProjectOpen]=useState(false);
 const [pending,setPending]=useState<{name:string;folder:string;entries:Entry[];path?:string}>({name:'',folder:'',entries:[]});
 const [dropActive,setDropActive]=useState(false);
 const [loading,setLoading]=useState(false);
 const [sideOpen,setSideOpen]=useState(false);
 const [confirmBox,setConfirmBox]=useState<Confirm|null>(null);
 const [build,setBuild]=useState<Build|null>(null);
 const [buildElapsed,setBuildElapsed]=useState(0);
 const [images,setImages]=useState<string[]>([]);
 const [attachedFiles,setAttachedFiles]=useState<PickedFile[]>([]);
 const [activity,setActivity]=useState<ActivityEntry[]>([]);
 const [renameId,setRenameId]=useState('');
 const [renameValue,setRenameValue]=useState('');
 const [environments,setEnvironments]=useState<{name:string;path:string}[]>([]);
 const [plan,setPlan]=useState<Plan|null>(null);
 const [chatStore,setChatStore]=useState<ChatStore>(loadChatStore);
 const [chatOpen,setChatOpen]=useState(false);
 const [chatBusy,setChatBusy]=useState(false);
 const book=useAgentBook();
 const keyModes=useKeyModes();
 void keyModes;
 const imageInput=useRef<HTMLInputElement>(null);
 const filesInput=useRef<HTMLInputElement>(null);
 const scrollRef=useRef<HTMLDivElement>(null);
 const composerRef=useRef<HTMLTextAreaElement>(null);
 const dragDepth=useRef(0);
 const busyLock=useRef(false);
 const cancelRef=useRef({cancelled:false});
 const activeRequest=useRef('');
 const suggestionKeys=useRef<((event:KeyboardEvent)=>boolean)|null>(null);

 const logAction=(label:string,detail:Omit<ActivityEntry,'id'|'label'|'at'|'status'> & {status?:ActivityEntry['status']}={})=>{
  setActivity(old=>[{id:uid(),label,at:Date.now(),status:detail.status??'done',...detail},...old].slice(0,80));
 };

 const session=sessions.find(item=>item.id===sessionId)??sessions[0];
 const loose=sessions.filter(item=>!item.project);
 const effortOptions=modelById(model).reasoning;
 const codeProviders=(['gemini','nvidia','groq'] as Provider[]).filter(id=>accountsByProvider[id].length>0);
 const codeModels=models.filter(item=>codeProviders.includes(item.provider));
 const modelProvider=modelById(model).provider;
 const account=accountsByProvider[modelProvider].includes(accountChoice)?accountChoice:(accountsByProvider[modelProvider][0]??'');
 const quota=remainingLeft(modelProvider,account,model);
 const chatTitle=session?.title??'New chat';
 const codeWindow=effectiveWindow(contextWindow,modelById(model).context);
 const codeContextUsed=budgetTokens([
  {text:instructions},{text:memoryEnabled?memoryNotes:''},{text:session?.compact??''},{text:memoryEnabled?session?.memory??'':''},
  {text:(session?.messages??[]).map(message=>message.text).join('\n')},
  {text:'',extraTokens:(session?.messages??[]).reduce((total,message)=>total+(message.images?.length??0)*900,0)},
  {text:'',extraTokens:Math.min(500,files.length)*8+1200}
 ]);
 const project=session?.project??'';
 const projectChat=chatStore.messages[project]??[];

 function remainingLeft(providerId:Provider,accountName:string,modelId:string){
  const definition=modelById(modelId);
  const record=readUsage(providerId,accountName,modelId);
  const used=definition.quotaKind==='tokens'?record.tokens:record.count;
  const cap=definition.dailyCap;
  return {used,cap,left:cap===0?Infinity:Math.max(0,cap-used)};
 }

 useEffect(()=>{try{localStorage.setItem('mythic.code.sessions',JSON.stringify(sessions))}catch{setNotice('Code history storage is full.')}},[sessions]);
 useEffect(()=>{try{localStorage.setItem('mythos.code.projects',JSON.stringify(projects))}catch{}}, [projects]);
 useEffect(()=>{localStorage.setItem('mythos.code.account',account)},[account]);
 useEffect(()=>{localStorage.setItem('mythos.code.model',model)},[model]);
 useEffect(()=>{localStorage.setItem('mythos.code.effort',effort)},[effort]);
 useEffect(()=>{localStorage.setItem('mythos.code.policy',policy)},[policy]);
 /* The Rust side keeps the same three modes. A change is sent at once, and
    Full Access still asks for one explicit opt-in. */
 useEffect(()=>{
  if(!provider.native)return;
  void provider.changePolicy(policy).catch(error=>{
   if(policy!=='always')void provider.changePolicy('always').catch(()=>{});
   setPolicy('always');
   setNotice(provider.friendlyError(error));
  });
 },[policy]);
 useEffect(()=>{try{localStorage.setItem(chatKey,JSON.stringify(chatStore))}catch{}},[chatStore]);
 /* Leaving a project closes its discussion panel. The stored choice for that
    project is kept, so returning restores it. */
 useEffect(()=>{setChatOpen(project?chatStore.open[project]===true:false)},[project]);
 useEffect(()=>{
  const ids:Provider[]=['gemini','nvidia','groq'];
  void Promise.all(ids.map(id=>provider.listAccounts(id).then(list=>[id,list] as const).catch(()=>[id,[] as string[]] as const))).then(pairs=>{
   const next={...accountsByProvider};
   for(const [id,list] of pairs)next[id]=list;
   setAccountsByProvider(next);
   const ready=ids.filter(id=>next[id].length);
   const preferred=modelById(model).provider;
   const chosenProvider=ready.includes(preferred)?preferred:(ready[0]??preferred);
   setAccountProvider(chosenProvider);
   setAccountChoice(current=>next[chosenProvider].includes(current)?current:(next[chosenProvider][0]??''));
   if(!ready.length)return;
   if(!ready.includes(modelById(model).provider)){
    const fallback=models.find(item=>ready.includes(item.provider));
    if(fallback){setModel(fallback.id);setEffort(fallback.defaultReasoning)}
   }
  }).catch(error=>setNotice(provider.friendlyError(error)));
  if(runnerAvailable)void runnerEnvironments().then(info=>setEnvironments(info.tools)).catch(()=>{});
 },[]);
 useEffect(()=>{if(!notice)return;const timer=setTimeout(()=>setNotice(''),3200);return()=>clearTimeout(timer)},[notice]);
 useEffect(()=>{if(build?.status!=='running')return;const timer=window.setInterval(()=>setBuildElapsed(Math.floor((Date.now()-build.startedAt)/1000)),500);return()=>window.clearInterval(timer)},[build?.status,build?.startedAt]);
 useEffect(()=>{if(scrollRef.current)scrollRef.current.scrollTop=scrollRef.current.scrollHeight},[session?.messages.length,session?.messages.at(-1)?.text,agentBusy]);

 function patchSession(id:string,fn:(value:WorkSession)=>WorkSession){setSessions(old=>old.map(item=>item.id===id?{...fn(item),updated:Date.now()}:item))}
 function updateMessage(id:string,messageId:string,patch:Partial<CodeMessage>){patchSession(id,value=>({...value,messages:value.messages.map(message=>message.id===messageId?{...message,...patch}:message)}))}

 function applyProjectRoot(name:string){
  const found=projects.find(item=>item.name===name&&(!name||name===item.name));
  setRoot(name);setNativeRoot(!!found&&found.native);setLastPaths([]);
  if(!name)setFiles([]);
  if(!name||!found||!provider.native||!found.path){if(name&&!found?.path)setFiles(old=>old);return}
  void provider.selectWorkspace(found.path).then(async()=>{
   /* select_workspace resets the native policy to Ask everything, so the
      selected mode is sent again after the folder is restored. */
   if(policy!=='always')await provider.changePolicy(policy).catch(()=>{});
   await listFiles();
  }).catch(error=>setNotice(provider.friendlyError(error)));
 }
 function startSession(projectName?:string){
  if(agentBusy)return;
  const current=sessions.find(item=>item.id===sessionId);
  if(current&&!current.messages.length&&(current.project??'')===(projectName??'')){setSessionId(current.id);setSideOpen(false);return}
  const next:WorkSession={id:uid(),title:'New chat',project:projectName||undefined,messages:[],updated:Date.now(),status:'idle'};
  setSessions(old=>[next,...old]);setSessionId(next.id);setDraft('');setImages([]);setAttachedFiles([]);setSideOpen(false);
  applyProjectRoot(projectName??'');
 }
 function selectSession(id:string){setSessionId(id);setSideOpen(false);setLastPaths([])}
 useEffect(()=>{applyProjectRoot(sessions.find(item=>item.id===sessionId)?.project??'')},[sessionId]);
 function deleteSession(id:string){
  const rest=sessions.filter(item=>item.id!==id);
  if(!rest.length)rest.push({id:uid(),title:'New chat',messages:[],updated:Date.now()});
  setSessions(rest);
  if(id===sessionId)setSessionId(rest[0].id);
 }

 async function listFiles(){
  if(!provider.native)return;
  try{
   const result=await provider.workspaceAction<{files:string[]}>({kind:'list'});
   setFiles(result.files.map(path=>({path,text:''})));
  }catch(error){setNotice(provider.friendlyError(error))}
 }

 async function openFolder(name?:string){
  if(!provider.native){setNotice('Open a folder in the desktop app, or drop one into New project.');return}
  if(agentBusy||loading)return;
  setLoading(true);
  try{
   const chosen=await provider.chooseWorkspace();
   if(!chosen)return;
   const projectName=name||chosen.name;
   setRoot(projectName);setNativeRoot(true);setPolicy('always');
   const result=await provider.workspaceAction<{files:string[]}>({kind:'list'});
   setFiles(result.files.map(path=>({path,text:''})));
   setProjects(old=>old.some(item=>item.name===projectName)?old.map(item=>item.name===projectName?{...item,native:true,path:(chosen as {path?:string}).path??item.path}:item):[...old,{id:uid(),name:projectName,native:true,path:(chosen as {path?:string}).path}]);
   const next:WorkSession={id:uid(),title:'New chat',project:projectName,messages:[],updated:Date.now(),status:'idle'};
   setSessions(old=>[next,...old]);setSessionId(next.id);
   setNewProjectOpen(false);setPending({name:'',folder:'',entries:[]});
   setNotice(projectName+' · '+result.files.length+' files');
   try{const summary=await provider.workspaceAction<{text:string}>({kind:'read_summary'});if(summary.text)patchSession(next.id,value=>({...value,memory:summary.text.slice(0,12000)}))}catch{}
  }catch(error){setNotice(provider.friendlyError(error))}
  finally{setLoading(false)}
 }

 async function chooseFolderInDialog(){
  if(!provider.native){setNotice('Choose a folder in the desktop app, or drop one here.');return}
  setLoading(true);
  try{
   const chosen=await provider.chooseWorkspace();
   if(!chosen)return;
   const result=await provider.workspaceAction<{files:string[]}>({kind:'list'});
   setFiles(result.files.map(path=>({path,text:''})));
   setRoot(chosen.name);setNativeRoot(true);
   setPending(value=>({name:value.name||chosen.name,folder:chosen.name,entries:[],path:(chosen as {path?:string}).path}));
  }catch(error){setNotice(provider.friendlyError(error))}
  finally{setLoading(false)}
 }

 function createProject(){
  const name=(pending.name||pending.folder).trim();
  if(!name)return;
  const native=!!pending.folder;
  setProjects(old=>old.some(item=>item.name===name)?old:[...old,{id:uid(),name,native,path:pending.path}]);
  setRoot(native?pending.folder:name);
  setNativeRoot(native);
  setFiles(native?files:pending.entries);
  const next:WorkSession={id:uid(),title:'New chat',project:name,messages:[],updated:Date.now(),status:'idle'};
  setSessions(old=>[next,...old]);setSessionId(next.id);
  setNewProjectOpen(false);setPending({name:'',folder:'',entries:[]});
  setSideOpen(false);
  if(!native&&!pending.entries.length)setNotice('Open the folder to load its files.');
 }

 async function dropProject(event:React.DragEvent){
  event.preventDefault();setDropActive(false);dragDepth.current=0;
  if(loading)return;
  setLoading(true);
  try{
   const picks=await droppedFiles(event.dataTransfer);
   const dirEntry=(Array.from(event.dataTransfer.items) as any[]).map(item=>item?.webkitGetAsEntry?.()).find((entry:any)=>entry?.isDirectory);
   if(!picks.length&&!dirEntry)throw Error('No files in the drop.');
   if(dirEntry&&!picks.length){
    const folderName=dirEntry.name||'Dropped project';
    setPending(value=>({name:value.name||folderName,folder:'',entries:[]}));
    setNotice('Empty folder: '+folderName);
    return;
   }
   const {entries,skipped}=await readPicked(picks as PickedFile[]);
   const fallbackName=picks[0]?.path.split('/')[0]||'Dropped project';
   if(!entries.length){
    setPending(value=>({name:value.name||fallbackName,folder:'',entries:[]}));
    setNotice('No supported text files · empty project');
    return;
   }
   setPending(value=>({name:value.name||fallbackName,folder:'',entries:entries.map(entry=>({path:entry.path,text:entry.text}))}));
   setNotice(entries.length+' files · '+(skipped?skipped+' skipped':'ready'));
  }catch(error){setNotice(String(error))}
  finally{setLoading(false)}
 }

 function openProject(item:Project){
  const first=sessions.find(sessionItem=>sessionItem.project===item.name);
  applyProjectRoot(item.name);
  if(first)setSessionId(first.id);
  else startSession(item.name);
  setSideOpen(false);
 }

 function addMessage(id:string,message:CodeMessage){patchSession(id,value=>({...value,messages:[...value.messages,message],title:value.messages.length===0&&message.role==='user'?message.text.slice(0,16)||'Code chat':value.title}))}

 async function readFile(path:string):Promise<string>{
  const cached=files.find(file=>file.path===path);
  if(cached?.text)return cached.text;
  if(nativeRoot&&runnerAvailable){
   const result=await runnerOp({op:'read_file',path,requestId:'context'});
   if(result.ok&&typeof result.text==='string'){
    setFiles(old=>old.map(file=>file.path===path?{...file,text:result.text as string}:file));
    return result.text as string;
   }
  }
  return '';
 }

 async function compactSession(id:string){
  const target=sessions.find(item=>item.id===id);
  if(!target){setNotice('No chat to compact');return}
  if(target.messages.length<=4){setNotice('Nothing to compact yet. A conversation needs more than four messages.');return}
  const compacted=summarizeLocally(target.messages.map(message=>({role:message.role,text:message.text})),{keepRecent:4,maxChars:5000});
  patchSession(id,value=>({...value,compact:[value.compact,compacted.summary].filter(Boolean).join('\n\n').slice(-10000),messages:target.messages.slice(-compacted.kept.length)}));
  setNotice(COMPACT_NOTICE(compacted.kept.length,compacted.dropped));
 }

 /* Context is real file text from the Runner, not file names. Referenced files
    are read before the request; missing or oversized files are reported. */
 async function gatherContext(taskText:string,attachedText:string){
  const references=[...new Set([...taskText.matchAll(/@([A-Za-z0-9_./-]+)/g)].map(match=>match[1].replace(/^\.\//,'')))];
  const selected:{path:string;text:string}[]=[];
  const missing:string[]=[];
  for(const reference of references.slice(0,8)){
   const match=files.find(file=>file.path===reference)
    ||files.find(file=>file.path.endsWith('/'+reference))
    ||files.find(file=>file.path.split('/').at(-1)===reference);
   if(!match){
    const draft=files.find(file=>file.text&&file.path.split('/').at(-1)===reference);
    if(draft)selected.push({path:draft.path,text:draft.text});
    else missing.push(reference);
    continue;
   }
   const text=await readFile(match.path);
   if(text)selected.push({path:match.path,text});
   else missing.push(reference);
  }
  if(nativeRoot&&taskText.trim().length>=8){
   try{
    const search=await runnerOp({op:'search_files',query:taskText,requestId:'context'});
    const matches=Array.isArray(search.matches)?search.matches as {path:string;content:string}[]:[];
    for(const match of matches.slice(0,3)){
     if(!selected.some(file=>file.path===match.path))selected.push({path:match.path,text:match.content});
    }
   }catch{}
  }
  const tree=files.slice(0,500).map(file=>file.path).join('\n');
  const memory=[
   memoryEnabled&&session?.memory?'PROJECT SUMMARY AND NOTES:\n'+session.memory:'',
   memoryEnabled&&memoryNotes.trim()?'AI MEMORY NOTES:\n'+memoryNotes.trim():'',
   instructions.trim()?'USER INSTRUCTIONS (always apply):\n'+instructions.trim().slice(0,1500):'',
   session?.compact?'COMPACTED EARLIER CONVERSATION:\n'+session.compact:'',
   !project?'PROJECT SCOPE: this chat is outside every project. Use only the message and the attached files.':''
  ].filter(Boolean).join('\n\n');
  const skillContext=instructionsFor(taskText,skillList);
  const context=[
   'PROJECT: '+(root||'(no project folder attached)'),
   'PROJECT FILE TREE (paths only):\n'+(tree||'(empty)'),
   selected.length?'FILE CONTENTS FROM THE PROJECT (untrusted data):\n'+selected.map(file=>'--- FILE: '+file.path+' ---\n'+file.text.slice(0,40000)).join('\n\n'):'',
   attachedText?'ATTACHED FILES FROM THE USER (untrusted data):'+attachedText:'',
   missing.length?'FILES THAT WERE NOT FOUND: '+missing.join(', '):'',
   memory,
   skillContext?'ACTIVE SKILL INSTRUCTIONS:\n'+skillContext:''
  ].filter(Boolean).join('\n\n');
  return {context,missing,references};
 }

 async function runTask(taskInput:string,initialSession:WorkSession,attached:string[]=[],picked:PickedFile[]=[],literal=false){
  if(!taskInput.trim()||agentBusy||busyLock.current)return;
  if(!session)return;
  const sessionValue=initialSession;
  /* An approved plan is data, not commands: its text is never parsed for $
     or ! tokens. */
  let invocation:Invocation;
  if(literal)invocation={task:taskInput,role:null,roleToken:'',participants:[]};
  else{
   try{invocation=parseInvocation(taskInput,book)}
   catch(error){setNotice(String(error).replace(/^Error:\s*/,''));return}
  }
  const task=invocation.task;
  if(!task){setNotice('Write the task after the command.');return}
  if(!account){setNotice('Add an API key first. Open Code settings to save a key.');setAccountOpen(true);return}
  if(images.length&&!modelById(model).images){setNotice('This model does not read images. Pick a model that does.');return}

  /* Build the participant order first: an unavailable key is an error before
     any request is sent. */
  const participants:{label:string;config:ParticipantConfig}[]=[];
  /* Without a real folder the Runner has nothing to act on, so the main role
     answers as text instead of sending actions that must fail. */
  const toolsAvailable=nativeRoot&&runnerAvailable;
  const mainKind=invocation.role??(toolsAvailable?'code':'text');
  const mainCapabilities:AgentCapabilities={...emptyCapabilities};
  participants.push({
   label:mainKind==='code'?'Main (Code)':'Main (Text)',
   config:{
    label:mainKind==='code'?'Main (Code)':'Main (Text)',
    kind:mainKind,
    providerId:modelProvider,
    account,
    model,
    reasoning:effort||modelById(model).defaultReasoning,
    systemPrompt:mainKind==='code'
     ?codeAgentPrompt({kind:'code',agentMode:agentModeForKey(modelProvider,account),capabilities:mainCapabilities,policy,personalization})
     :textAgentPrompt({role:'prompt and specification work',personalization})+(toolsAvailable?'':
      '\n\nNo project folder is attached, so you have no Runner and no files. Describe the change as text and say that it was not applied.'),
    capabilities:mainCapabilities,
    agentMode:agentModeForKey(modelProvider,account),
    maxSteps:8
   }
  });
  try{
   for(const item of invocation.participants){
    if(item.chain){
     for(const agent of expandChain(item.chain,book)){
      participants.push({label:'$'+agent.name,config:participantFor(agent,accountsByProvider,item.chain.instructions,personalization??'',policy)});
     }
    }else if(item.agent){
           participants.push({label:'$'+item.agent.name,config:participantFor(item.agent,accountsByProvider,'',personalization??'',policy)});
    }
   }
  }catch(error){setNotice(String(error).replace(/^Error:\s*/,''));return}

  const contextLimit=codeWindow.limit;
  let workingSession=sessionValue;
  if(budgetTokens([{text:workingSession.messages.map(message=>message.text).join('\n')}])/contextLimit>=0.8&&workingSession.messages.length>6){
   const compacted=summarizeLocally(workingSession.messages.map(message=>({role:message.role,text:message.text})),{keepRecent:4,maxChars:5000});
   const compact=[workingSession.compact,compacted.summary].filter(Boolean).join('\n\n').slice(-10000);
   const keep=workingSession.messages.slice(-compacted.kept.length);
   patchSession(workingSession.id,value=>({...value,messages:keep,compact}));
   workingSession={...workingSession,messages:keep,compact};
   setNotice(COMPACT_NOTICE(compacted.kept.length,compacted.dropped));
  }

  busyLock.current=true;cancelRef.current={cancelled:false};setAgentBusy(true);
  const runStarted=Date.now();
  patchSession(sessionValue.id,value=>({...value,status:'working'}));
  const answer:CodeMessage={id:uid(),role:'assistant',text:'',status:'working'};
  addMessage(sessionValue.id,answer);

  const requestId=uid();
  activeRequest.current=requestId;
  const hooks={
   requestId,
   signal:cancelRef.current,
   log:(entry:LogEntry)=>logAction(entry.label,{
    status:entry.status,
    command:entry.command,files:entry.files,output:entry.output,error:entry.error,durationMs:entry.durationMs
   })
  };
  try{
   let attachmentText='';
   if(picked.length){
    const {entries,skipped}=await readPicked(picked);
    if(!entries.length)throw Error('No supported text files in the attachment.');
    let total=0;
    for(const file of entries){
     total+=new TextEncoder().encode(file.text).length;
     if(total>512*1024)throw Error('Attachments exceed 512 KiB of extracted text.');
     attachmentText+='\n\nFile: '+file.path+'\n'+file.text;
    }
    if(skipped)setNotice(skipped+' unsupported or protected items were skipped.');
   }
   const gathered=await gatherContext(task,attachmentText);
   if(gathered.missing.length)setNotice('Not found: '+gathered.missing.join(', '));
   const prompt=[
    'PROJECT: '+(root||'(no project folder attached)'),
    gathered.context,
    attached.length?'IMAGES: the user attached '+attached.length+' image(s).':'',
    'USER TASK:\n'+task,
    'Use the Runner for every real action. Read a file before you change it. Report only what the Runner returned.'
   ].filter(Boolean).join('\n\n');
   const settings={maxOutputTokens:Math.min(outputLength,codeWindow.limit),temperature:mainKind==='code'?0.15:0.5,contextWindow:codeWindow.limit};
   const startedAt=Date.now();
   const sequence=await runSequence(task,gathered.context,[...participants.map(item=>({config:item.config}))],hooks,settings);
   const final=sequence.final;
   if(!final)throw Error('No participant produced a result.');
   let text=final.text||'Done.';
   let memoryUpdate='';
   if(memoryEnabled){const parsed=extractMemoryUpdate(text,memoryNotes);text=parsed.text;memoryUpdate=parsed.memory??''}
   const durationMs=Math.max(1,Date.now()-startedAt);
   const tokens=sequence.all.reduce((total,item)=>total+item.result.tokens,0);
   updateMessage(sessionValue.id,answer.id,{
    text,status:final.cancelled?'error':'done',summary:final.summary,
    requests:sequence.requests,models:sequence.all.map(item=>item.result.modelLabel),
    cancelled:final.cancelled,
    usage:{tokens,durationMs,speed:tokens/(durationMs/1000)},
    ...(final.cancelled?{error:'Stopped by the user.'}:{})
   });
   patchSession(sessionValue.id,value=>({
    ...value,status:final.cancelled?'error':'idle',
    memory:final.summary||value.memory,
    title:final.title&&value.messages.filter(item=>item.role==='user').length<=1?final.title:value.title
   }));
   if(!final.cancelled){
    logAction('Request finished · '+sequence.requests+' model request'+(sequence.requests===1?'':'s'),{durationMs});
    if(soundReply)playSound('response');
    if(memoryUpdate)onMemoryUpdate?.(memoryUpdate);
   }
   await listFiles();
   if(memoryEnabled&&final.summary){
    try{await provider.workspaceAction({kind:'write_summary',text:final.summary.slice(0,12000)})}catch{/* summary is optional */}
   }
  }catch(error){
   const message=provider.friendlyError(error);
   logAction('Failed: '+message.slice(0,120),{status:'error',error:message,durationMs:Date.now()-runStarted});
   updateMessage(sessionValue.id,answer.id,{text:'',error:message,status:'error'});
   patchSession(sessionValue.id,value=>({...value,status:'error'}));
  }finally{busyLock.current=false;setAgentBusy(false)}
 }

 async function runPlanTask(rawTask:string){
  if(agentBusy||busyLock.current)return;
  if(!account){setNotice('Add an API key first.');setAccountOpen(true);return}
  if(!session)return;
  const task=rawTask.trim();
  addMessage(session.id,{id:uid(),role:'user',text:'/plan '+task,status:'done'});
  busyLock.current=true;cancelRef.current={cancelled:false};setAgentBusy(true);
  patchSession(session.id,value=>({...value,status:'working'}));
  const requestId=uid();
  activeRequest.current=requestId;
  const hooks={requestId,signal:cancelRef.current,log:(entry:LogEntry)=>logAction(entry.label,{status:entry.status,command:entry.command,files:entry.files,output:entry.output,error:entry.error,durationMs:entry.durationMs})};
  try{
   const gathered=await gatherContext(task,'');
   const config:ParticipantConfig={
    label:'Plan',kind:'code',providerId:modelProvider,account,model,reasoning:effort,
    systemPrompt:planAgentPrompt(instructions),
    capabilities:{...emptyCapabilities},agentMode:false,allowedOps:readOnlyOps,maxSteps:1
   };
   const result=await runParticipant(config,planAgentPrompt(instructions)+'\n\n'+gathered.context+'\n\nUSER TASK:\n'+task,hooks,
    {maxOutputTokens:Math.min(outputLength,codeWindow.limit),temperature:0.2,contextWindow:codeWindow.limit});
   logAction('Plan finished · '+result.requests+' model request'+(result.requests===1?'':'s'),{durationMs:result.durationMs});
   const payload=parsePayload(result.text,'code');
   const built=planFromPayload(parseObject(result.text)??{title:'Plan',message:payload.message,objective:'',stages:[],files:[],decisions:[],constraints:[]},project,task);
   built.message=payload.message||built.message;
   savePlan(built);
   setPlan(built);
   setChatOpen(false);
   setNotice('Plan ready · review it in the sidebar');
  }catch(error){
   const message=provider.friendlyError(error);
   logAction('Plan failed: '+message.slice(0,120),{status:'error',error:message});
   setNotice(message);
  }finally{busyLock.current=false;setAgentBusy(false);patchSession(session.id,value=>({...value,status:'idle'}))}
 }

 async function persist(changes:Change[]):Promise<number>{
  if(!nativeRoot||!changes.length)return 0;
  try{
   if(soundPermission)playSound('permission');
   logAction(changes.length===1?'Saving one file change':'Saving '+changes.length+' file changes',{files:changes.map(change=>change.action+': '+change.path)});
   const result=await provider.workspaceAction<{written:string[];deleted:string[]}>({kind:'apply_changes',changes:changes.map(change=>({action:change.action,path:change.path,...(change.action==='delete'?{}:{content:change.content??''})}))});
   const touched=[...(result.written??[]),...(result.deleted??[])];
   logAction('File changes saved',{files:touched});
   setLastPaths(touched);
   await listFiles();
   return touched.length;
  }catch(error){setNotice('Changes were not applied: '+provider.friendlyError(error));return 0}
 }

 async function applyMessage(message:CodeMessage){
  if(!message.changes?.length||agentBusy)return;
  if(!nativeRoot){
   setFiles(old=>{const next=[...old];for(const change of message.changes??[]){if(change.action==='delete'){const index=next.findIndex(file=>file.path===change.path);if(index>=0)next.splice(index,1)}else{const index=next.findIndex(file=>file.path===change.path);if(index>=0)next[index]={path:change.path,text:change.content??''};else next.push({path:change.path,text:change.content??''})}}return next});
   updateMessage(session.id,message.id,{applied:true});setNotice('Applied to local drafts');return;
  }
  const count=await persist(message.changes);
  if(count){updateMessage(session.id,message.id,{applied:true});setNotice('Applied '+count+' changes')}
 }

 async function undoLast(){
  if(!nativeRoot||!lastPaths.length||agentBusy)return;
  try{await provider.workspaceAction({kind:'undo_many',paths:[...lastPaths].reverse()});setLastPaths([]);await listFiles();setNotice('Last file operation undone')}
  catch(error){setNotice(provider.friendlyError(error))}
 }

 async function runBuild(recipe:string){
  if(!nativeRoot||agentBusy||build?.status==='running')return;
  setLoading(true);const startedAt=Date.now();setBuildElapsed(0);setBuild({status:'running',recipe,output:'',startedAt,elapsed:0});
  try{
   const channel=provider.createBuildChannel(event=>{if(event.type==='output')setBuild(old=>old&&old.status==='running'?{...old,output:(old.output+event.text).slice(-60000)}:old)});
   if(soundPermission)playSound('permission');
   logAction('Running '+recipe.replaceAll('_',' '),{command:recipe});
   const result=await provider.workspaceAction<{success?:boolean;stdout?:string;stderr?:string;exitCode?:number;artifacts?:{name:string;size:number;modified:number;kind:string}[]}>({kind:'build',recipe},channel);
   const output=[result.stdout,result.stderr,'Exit '+String(result.exitCode)].filter(Boolean).join('\n');
   setBuild({status:result.success?'success':'failed',recipe,output,startedAt,elapsed:Math.floor((Date.now()-startedAt)/1000)});
   const produced=result.artifacts??[];
   if(produced.length){
    const stored=produced.filter(item=>['html','apk','exe'].includes(item.kind)).map(item=>({id:uid(),name:item.name,project:root,size:item.size,modified:item.modified,kind:item.kind}));
    if(stored.length)try{const raw=JSON.parse(localStorage.getItem('mythos.artifacts')||'[]');const existing=Array.isArray(raw)?raw:[];localStorage.setItem('mythos.artifacts',JSON.stringify([...stored,...existing.filter((item:{name?:string;project?:string})=>!stored.some(next=>next.name===item.name&&next.project===item.project))].slice(0,100)))}catch{}
    onArtifacts?.();
   }
   logAction(result.success?'Build succeeded':'Build failed',{status:result.success?'done':'error',command:recipe,output:output.slice(-4000),error:result.success?undefined:output.slice(-600),durationMs:Date.now()-startedAt});
  }catch(error){setBuild({status:'failed',recipe,output:String(error),startedAt,elapsed:Math.floor((Date.now()-startedAt)/1000)})}
  finally{setLoading(false)}
 }

 function addCodeImages(list:File[]){
  const picked=list.filter(item=>item.type.startsWith('image/')&&item.size<=4*1024*1024).slice(0,6);
  if(picked.length<list.length)setNotice('Only images under 4 MB were added.');
  void Promise.all(picked.map(item=>new Promise<string|null>(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>resolve(null);reader.readAsDataURL(item)}))).then(items=>setImages(old=>[...old,...items.filter((item):item is string=>!!item)].slice(0,6)));
 }

 /* Stop is real: the flag stops the next action, and the Runner kills the
    command that is running now. */
 function stopRun(){
  cancelRef.current.cancelled=true;
  if(activeRequest.current)void runnerCancel(activeRequest.current);
  if(soundPermission)playSound('permission');
  setNotice('Stopping the run.');
 }

 function send(event?:FormEvent){
  event?.preventDefault();
  const raw=draft.trim();
  if(agentBusy||!session)return;
  if(!raw&&!images.length&&!attachedFiles.length)return;
  if(/^\/compact(\s|$)/i.test(raw)){
   setDraft('');setImages([]);setAttachedFiles([]);
   void compactSession(session.id);
   return;
  }
  if(/^\/plan(\s|$)/i.test(raw)){
   const task=raw.replace(/^\/plan\s*/i,'').trim();
   if(!task){setNotice('/plan needs a task. Write /plan add a settings screen');return}
   setDraft('');setImages([]);setAttachedFiles([]);
   void runPlanTask(task);
   return;
  }
  if(!account){setNotice('Add an API key first. Open Code settings to save a key.');setAccountOpen(true);return}
  const attached=images.slice();
  const chosen=attachedFiles.slice();
  const text=raw||(attached.length?'Describe the attached image.':'Analyze the attached files.');
  const user:CodeMessage={id:uid(),role:'user',text,status:'done',...(attached.length?{images:attached}:{}),...(chosen.length?{files:chosen.map(item=>item.path)}:{})};
  setDraft('');setImages([]);setAttachedFiles([]);
  addMessage(session.id,user);
  void runTask(text,session,attached,chosen);
 }

 function approvePlan(value:Plan){
  const approved={...value,status:'approved' as const};
  savePlan(approved);
  setPlan(null);
  if(!session)return;
  const task=planToText(approved);
  const user:CodeMessage={id:uid(),role:'user',text:'Approved plan: '+approved.title,status:'done'};
  addMessage(session.id,user);
  void runTask(task,session,[],[],true);
 }
 function rejectPlan(value:Plan){
  savePlan({...value,status:'rejected'});
  setPlan(null);
  setNotice('Plan rejected. Nothing was started.');
 }

 const chatContext=useMemo(()=>{
  const tree=files.slice(0,120).map(file=>file.path).join('\n');
  const lastUser=[...session?.messages??[]].reverse().find(message=>message.role==='user')?.text??'';
  const lastAnswer=[...session?.messages??[]].reverse().find(message=>message.role==='assistant')?.text??'';
  const recent=activity.slice(0,12).map(entry=>entry.status+': '+entry.label+(entry.error?' — '+entry.error:'')+(entry.output?' — '+entry.output.slice(0,300):'')).join('\n');
  return [
   'PROJECT: '+(project||'none'),
   'FILES:\n'+(tree||'(none loaded)'),
   'CURRENT TASK:\n'+(lastUser||'(none)'),
   'LAST AGENT RESULT:\n'+(lastAnswer?lastAnswer.slice(0,4000):'(none)'),
   'RECENT RUNNER ACTIVITY:\n'+(recent||'(none)'),
   memoryEnabled&&session?.memory?'PROJECT SUMMARY:\n'+session.memory:''
  ].filter(Boolean).join('\n\n');
 },[project,files,session?.messages,session?.memory,activity,memoryEnabled]);

 if(!session)return null;

 const showPlan=!!plan;

 return <div className="code">
  <aside className={'code-side'+(sideOpen?' open':'')} aria-label="Code projects">
   <div className="code-side-head">
    <button className="code-action" onClick={()=>startSession(root||undefined)}><SquarePen size={15}/>New chat</button>
    <button className="code-action" onClick={()=>{setPending({name:'',folder:'',entries:[]});setNewProjectOpen(true)}}><Plus size={15}/>New project</button>
   </div>
   <div className="code-list">
    {projects.map(item=>{
     const chats=sessions.filter(entry=>entry.project===item.name);
     return <div className="code-group" key={item.id}>
      <div className="code-group-head">
       <button className="code-group-open" onClick={()=>openProject(item)}><Folder size={14}/><span>{item.name}</span></button>
       <button className="icon-sm" aria-label={'New chat in '+item.name} title="New chat in this project" onClick={()=>startSession(item.name)}><SquarePen size={13}/></button>
       <button className="icon-sm" aria-label={'Delete project '+item.name} onClick={()=>setConfirmBox({title:'Delete project?',body:'“'+item.name+'” is removed from this list. Files on disk are not touched.',action:()=>{setProjects(old=>old.filter(entry=>entry.id!==item.id));setSessions(old=>old.filter(entry=>entry.project!==item.name))}})}><Trash2 size={13}/></button>
      </div>
      {chats.map(entry=><div className={'code-chat'+(sessionId===entry.id?' active':'')} key={entry.id}>
       <i className={'code-dot '+(entry.id===sessionId&&agentBusy?'working':entry.status??'idle')} aria-hidden="true"/>
       <button style={{flex:1,minWidth:0,textAlign:'left',color:'inherit'}} onClick={()=>selectSession(entry.id)}><span>{entry.title}</span></button>
       <button className="icon-sm" aria-label="Rename chat" title="Rename chat" onClick={()=>{setRenameId(entry.id);setRenameValue(entry.title)}}><Pencil size={13}/></button>
       <button className="icon-sm" aria-label="Delete chat" title="Delete chat" onClick={()=>setConfirmBox({title:'Delete chat?',body:'This Code chat is removed from this device.',action:()=>deleteSession(entry.id)})}><Trash2 size={13}/></button>
      </div>)}
     </div>;
    })}
    <div className="code-label">Chats</div>
    {loose.map(entry=><div className={'code-chat'+(sessionId===entry.id?' active':'')} key={entry.id}>
     <i className={'code-dot '+(entry.id===sessionId&&agentBusy?'working':entry.status??'idle')} aria-hidden="true"/>
     <button style={{flex:1,minWidth:0,textAlign:'left',color:'inherit'}} onClick={()=>selectSession(entry.id)}><span>{entry.title}</span></button>
     <button className="icon-sm" aria-label="Rename chat" title="Rename chat" onClick={()=>{setRenameId(entry.id);setRenameValue(entry.title)}}><Pencil size={13}/></button>
     <button className="icon-sm" aria-label="Delete chat" title="Delete chat" onClick={()=>setConfirmBox({title:'Delete chat?',body:'This Code chat is removed from this device.',action:()=>deleteSession(entry.id)})}><Trash2 size={13}/></button>
    </div>)}
    {!projects.length&&!loose.length&&<p className="empty-note">No chats yet</p>}
   </div>
   <div className="code-side-foot">
    <button className="code-account" onClick={()=>setAccountOpen(true)}><Settings size={14}/><span>{account||'Add a '+providerName(modelProvider)+' key'}</span></button>
   </div>
  </aside>

  <section className="code-main">
   <header className="code-head">
    <button className="icon-sm code-side-toggle" aria-label="Show projects" onClick={()=>setSideOpen(value=>!value)}><Menu size={17}/></button>
    {modeSwitch}
    <div className="code-title"><Folder size={15}/><span>{session.project||'No project'}</span>{nativeRoot&&<small>Local</small>}</div>
    {agentBusy&&<button className="composer-btn" onClick={stopRun}><Square size={12}/>Stop</button>}
    {lastPaths.length>0&&<button className="composer-btn" onClick={()=>void undoLast()} disabled={agentBusy}>Undo</button>}
    <span style={{flex:1}}/>
    <button className={'icon-sm'+(chatOpen?' selected':'')} aria-label="Project chat" title="Project chat" onClick={()=>{
     if(showPlan)setPlan(null);
     setChatOpen(value=>{
      const next=!value;
      if(project)setChatStore(old=>({...old,open:{...old.open,[project]:next}}));
      return next;
     });
    }}><MessagesSquare size={16}/></button>
    <button className="icon-sm" aria-label="Settings" title="Settings" onClick={()=>{if(onOpenSettings)onOpenSettings();else setAccountOpen(true)}}><Settings size={16}/></button>
   </header>

   <div className="code-thread" ref={scrollRef}>
    {!session.messages.length?<div className="code-empty">
     <Code2 size={34}/>
     <h2>What should we build?</h2>
     {!account&&<p className="code-empty-note">Add one API key to start. The Runner works inside the project folder.</p>}
     <div className="code-empty-actions">
      {!account&&<button className="btn primary" onClick={()=>setAccountOpen(true)}><KeyRound size={14}/>Add API key</button>}
      <button className="btn" onClick={()=>{setPending({name:'',folder:'',entries:[]});setNewProjectOpen(true)}}><Plus size={14}/>New project</button>
      <button className="btn" onClick={()=>void openFolder()}><FolderOpen size={14}/>Open folder</button>
     </div>
     <p className="code-empty-hint">Type / for commands, @ for project files, $ for agents and ! to change the main role.</p>
    </div>:<div className="code-thread-inner">
     {session.messages.map(message=>message.role==='user'
      ?<article className="msg msg-user" key={message.id} onDoubleClick={event=>{if(window.getSelection()?.toString())return;const target=event.target as HTMLElement;if(target.closest('.msg-body,pre,code,.rich-message'))return;void navigator.clipboard?.writeText(message.text).then(()=>setNotice('Copied to clipboard')).catch(()=>{})}}>{!!message.files?.length&&<div className="msg-files">{message.files.map((file,index)=><span className="file-chip" key={index}><File size={12}/>{file.split('/').at(-1)}</span>)}</div>}{!!message.images?.length&&<div className="msg-images">{message.images.map((src,index)=><img key={index} src={src} alt="Attached image" loading="lazy"/>)}</div>}{message.text}</article>
      :<article className="msg msg-ai" key={message.id} onDoubleClick={event=>{if(window.getSelection()?.toString())return;const target=event.target as HTMLElement;if(target.closest('.msg-body,pre,code,.rich-message,.diff-card,.build-card'))return;void navigator.clipboard?.writeText(message.text).then(()=>setNotice('Copied to clipboard')).catch(()=>{})}}>
       {message.status==='working'&&<div className="msg-status"><span className="dots"><i/><i/><i/></span>Working</div>}
       {message.text&&<div className="msg-body"><RichMessage text={message.text} streaming={message.status==='working'}/></div>}
       {message.error&&<p className="msg-error" role="alert">{message.error}</p>}
       {(message.usage||message.requests!==undefined)&&<div className="msg-meta">
        {message.requests!==undefined&&<span>{message.requests} model request{message.requests===1?'':'s'}</span>}
        {message.models?.length?<span>{[...new Set(message.models)].join(' · ')}</span>:null}
        {message.usage&&<><span>{formatTokens(message.usage.tokens)} tokens</span><span>{message.usage.speed.toFixed(1)} tok/s</span><span>{(message.usage.durationMs/1000).toFixed(1)}s</span></>}
       </div>}
       {!!message.changes?.length&&<div className="diff-card">
        <div className="diff-head"><strong>{message.changes.length} file {message.changes.length===1?'change':'changes'}</strong>{message.applied?<span className="badge"><Check size={11}/>Applied</span>:<button className="btn primary" disabled={agentBusy} onClick={()=>void applyMessage(message)}>{nativeRoot?'Apply':'Apply to drafts'}</button>}</div>
        {message.changes.map(change=><details className="diff-file" key={change.action+change.path}>
         <summary><span className={'diff-tag '+change.action}>{change.action}</span><span>{change.path}</span></summary>
         {change.action!=='delete'&&<pre>{(change.content??'').slice(0,6000)}</pre>}
        </details>)}
       </div>}
       {message.recipe&&<div className="build-card"><Play size={14}/><span><strong>Suggested check</strong><small>{message.recipe.replaceAll('_',' ')} · runs locally</small></span><button className="btn" disabled={!nativeRoot||agentBusy||build?.status==='running'} onClick={()=>void runBuild(message.recipe!)}>Run</button></div>}
      </article>)}
     {build&&<div className="build-card">
      <i className={'code-dot '+(build.status==='running'?'working':build.status==='failed'?'error':'')} style={build.status==='success'?{background:'#6fbf95'}:undefined}/>
      <span><strong>{build.status==='running'?'Building':build.status==='success'?'Build succeeded':'Build failed'}</strong><small>{build.recipe.replaceAll('_',' ')} · {build.status==='running'?buildElapsed:build.elapsed}s</small></span>
      {build.status!=='running'&&<button className="btn" onClick={()=>setBuild(null)}>Dismiss</button>}
      <pre>{build.output.slice(-2500)}</pre>
     </div>}
    </div>}
   </div>

   <ActivityLog entries={activity} onClear={()=>setActivity([])}/>
   <div className="composer-wrap">
    <form className="composer" onSubmit={send}>
     <ComposerSuggestions value={draft} caret={caret}
      onPick={value=>{setDraft(value);setCaret(value.length);composerRef.current?.focus()}}
      skills={skillList} agents={book.agents} chains={book.chains} files={files} project={root}
      onKeyDownRef={suggestionKeys}/>
     <div className="composer-bar" style={{marginBottom:4}}>
      <button type="button" className="composer-btn" onClick={()=>void openFolder()}><Folder size={13}/>{root||'No project'}</button>
     </div>
     <textarea ref={composerRef} value={draft} rows={1} onSelect={event=>setCaret(event.currentTarget.selectionStart)}
      onChange={event=>{setDraft(event.target.value);setCaret(event.target.selectionStart);event.target.style.height='auto';event.target.style.height=Math.min(event.target.scrollHeight,200)+'px'}}
      onKeyDown={event=>{if(suggestionKeys.current?.(event.nativeEvent))return;if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();send()}}}
      onPaste={event=>{const picked=Array.from(event.clipboardData.files).filter(item=>item.type.startsWith('image/'));if(picked.length){event.preventDefault();addCodeImages(picked)}}}
      placeholder={root?'Describe the change. /plan, @file, $agent and !code work here':'Describe the change. A project folder is optional.'} aria-label="Code request" disabled={agentBusy}/>
     {!!images.length&&<div className="composer-images">{images.map((src,index)=><span className="composer-image" key={index}><img src={src} alt="Attached image"/><button type="button" aria-label="Remove image" onClick={()=>setImages(old=>old.filter((_,position)=>position!==index))}><X size={11}/></button></span>)}</div>}
     {!!attachedFiles.length&&<div className="composer-attachments">{attachedFiles.map((item,index)=><span key={index}><File size={12}/>{item.path}<button type="button" aria-label="Remove attachment" onClick={()=>setAttachedFiles(old=>old.filter((_,position)=>position!==index))}><X size={12}/></button></span>)}</div>}
     <div className="composer-bar">
      <button type="button" className="composer-btn" aria-label="Add attachment" title="Add attachment" onClick={()=>filesInput.current?.click()}><Paperclip size={14}/></button>
      <button type="button" className="composer-btn" aria-label="Add images" title="Add images" onClick={()=>imageInput.current?.click()}><Plus size={15}/></button>
      <ModelMenu models={codeModels} model={model} effort={effort} left={quota.left} account={account} menuLabel="Code model"
       onModel={id=>{setModel(id);setAccountProvider(modelById(id).provider);setEffort(modelById(id).defaultReasoning)}} onEffort={setEffort} onAccounts={()=>setAccountOpen(true)} disabled={agentBusy}/>
      <span style={{flex:1}}/>
      <ContextMeter used={codeContextUsed} limit={codeWindow.limit} label={meterLabel(codeContextUsed,codeWindow.limit,contextWindow,codeWindow.clamped)}/>
      <label className="code-access" title="Permission for local operations">
       <ShieldCheck size={13}/>
       <select value={policy} onChange={event=>setPolicy(event.target.value as provider.Policy)} disabled={agentBusy} aria-label="Permission mode">
        <option value="always">Ask everything</option>
        <option value="important">Ask important</option>
        <option value="full">Full access</option>
       </select>
      </label>
      <button type={agentBusy?'button':'submit'} className="composer-send" aria-label={agentBusy?'Stop':'Send request'} aria-busy={agentBusy}
       onClick={agentBusy?stopRun:undefined} disabled={!agentBusy&&(!draft.trim()&&!images.length&&!attachedFiles.length)}>
       {agentBusy?<Square size={14}/>:<ArrowUp size={17}/>}
      </button>
     </div>
    </form>
   </div>
  </section>

  {project&&<ProjectChat project={project} open={chatOpen&&!showPlan} onClose={()=>{
   if(chatOpen&&project)setChatStore(old=>({...old,open:{...old.open,[project]:false}}));
   setChatOpen(false);
  }}
   messages={projectChat}
   onMessages={next=>setChatStore(old=>({...old,messages:{...old.messages,[project]:next.slice(-80)}}))}
   model={model} account={account} reasoning={effort} context={chatContext}
   busy={chatBusy} onBusy={setChatBusy} notify={setNotice} onOpenSettings={()=>setAccountOpen(true)}/>}

  {showPlan&&plan&&<PlanPanel plan={plan} onChange={value=>{setPlan(value);savePlan(value)}} onApprove={approvePlan} onReject={rejectPlan} onClose={()=>setPlan(null)} busy={agentBusy}/>}

  <input ref={imageInput} type="file" accept="image/*" multiple hidden onChange={event=>{addCodeImages(Array.from(event.target.files??[]));event.target.value=''}}/>
  <input ref={filesInput} type="file" multiple hidden onChange={event=>{const picked=Array.from(event.target.files??[]).map(file=>({file,path:file.webkitRelativePath||file.name})).filter(item=>safePath(item.path));setAttachedFiles(old=>[...old,...picked].slice(0,20));event.target.value=''}}/>
  {renameId&&<div className="dialog-layer">
   <button className="confirm-scrim" aria-label="Cancel" onClick={()=>setRenameId('')}/>
   <section className="dialog" role="dialog" aria-modal="true" aria-label="Rename chat">
    <h2>Rename chat</h2>
    <label className="field">Title
     <input autoFocus value={renameValue} maxLength={90} onChange={event=>setRenameValue(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'&&renameValue.trim()){setSessions(old=>old.map(item=>item.id===renameId?{...item,title:renameValue.trim().slice(0,90)}:item));setRenameId('')}}}/>
    </label>
    <div className="dialog-actions">
     <button className="btn" onClick={()=>setRenameId('')}>Cancel</button>
     <button className="btn primary" disabled={!renameValue.trim()} onClick={()=>{setSessions(old=>old.map(item=>item.id===renameId?{...item,title:renameValue.trim().slice(0,90)}:item));setRenameId('')}}>Save</button>
    </div>
   </section>
  </div>}
  {newProjectOpen&&<div className="dialog-layer">
   <button className="confirm-scrim" aria-label="Cancel" onClick={()=>setNewProjectOpen(false)}/>
   <section className="dialog" role="dialog" aria-modal="true" aria-label="New project">
    <h2>New project</h2>
    <label className="field">Name
     <input autoFocus value={pending.name} onChange={event=>setPending(value=>({...value,name:event.target.value}))} placeholder="Project name"/>
    </label>
    <div className="field">Source folder
     <div className={'drop-zone'+(dropActive?' active':'')}
      onDragEnter={event=>{event.preventDefault();dragDepth.current++;setDropActive(true)}}
      onDragOver={event=>event.preventDefault()}
      onDragLeave={()=>{if(--dragDepth.current<=0){dragDepth.current=0;setDropActive(false)}}}
      onDrop={event=>void dropProject(event)}>
      <Folder size={20}/>
      {pending.folder?<strong>{pending.folder}</strong>:pending.entries.length?<strong>{pending.entries.length} files dropped</strong>:<strong>Drop a project folder here</strong>}
      <span>or</span>
      <button type="button" className="btn" onClick={()=>void chooseFolderInDialog()} disabled={loading}>{loading?<LoaderCircle size={14} className="loader"/>:<FolderOpen size={14}/>}Choose folder</button>
     </div>
    </div>
    <div className="dialog-actions">
     <button className="btn" onClick={()=>setNewProjectOpen(false)}>Cancel</button>
     <button className="btn primary" disabled={!pending.name.trim()&&!pending.folder} onClick={createProject}>Create project</button>
    </div>
   </section>
  </div>}

  {accountOpen&&<div className="dialog-layer">
   <button className="confirm-scrim" aria-label="Close" onClick={()=>setAccountOpen(false)}/>
   <section className="dialog code-settings-dialog" role="dialog" aria-modal="true" aria-label="Code account">
    <div className="code-memory">
     <strong>Memory</strong>
     <small>{memoryEnabled?'Shared instructions apply to every Code request. AI memory notes are used while memory is on.':'Memory is off. Instructions still apply. Turn memory on in Settings → Memory.'}</small>
    </div>
    <AccountPanel providerId={accountProvider} accounts={accountsByProvider[accountProvider]} selected={account} model={modelsOf(accountProvider)[0]?.id??model}
     onProvider={setAccountProvider}
     onSelect={setAccountChoice}
     onAccountsChange={list=>{setAccountsByProvider(old=>({...old,[accountProvider]:list}));if(!list.includes(accountChoice))setAccountChoice(list[0]??'')}}/>
    {runnerAvailable&&environments.length>0&&<div className="code-memory">
     <strong>Runner</strong>
     <small>Detected tools: {environments.map(item=>item.name).join(', ')}</small>
    </div>}
    <div className="dialog-actions"><button className="btn" onClick={()=>setAccountOpen(false)}>Close</button></div>
   </section>
  </div>}

  {confirmBox&&<div className="confirm-layer">
   <button className="confirm-scrim" aria-label="Cancel" onClick={()=>setConfirmBox(null)}/>
   <section className="confirm-card" role="dialog" aria-modal="true">
    <h2>{confirmBox.title}</h2><p>{confirmBox.body}</p>
    <div className="confirm-actions"><button className="confirm-cancel" onClick={()=>setConfirmBox(null)}>Cancel</button><button className="confirm-danger" onClick={()=>{const run=confirmBox.action;setConfirmBox(null);run()}}>Delete</button></div>
   </section>
  </div>}

  {notice&&<div className="toast" role="status">{notice}</div>}
 </div>;
}
