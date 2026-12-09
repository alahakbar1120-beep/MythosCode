import * as React from 'react';
import {useEffect,useMemo,useRef,useState} from 'react';
import * as provider from './provider';
import {resolveFileReferences,resolveTaskFileReference} from './taskRunner';
import {buildCodeSystemPrompt} from './geminiConfig';
import {models,modelsOf,modelById,providerName,commitUsage,releaseUsage,remainingToday,estimateTokens,chatTokens} from './models';
import type {Provider} from './models';
import RichMessage from './RichMessage';
import {CommandSuggestions} from './ContextPanels';
import {instructionsFor} from './contextTools';
import type {Connector,MemoryCard} from './contextTools';
import type {SkillRef as Skill} from './contextTools';
import {readPicked,droppedFiles} from './archive';
import type {PickedFile} from './archive';
import type {FormEvent} from 'react';
import AccountPanel from './AccountPanel';
import ModelMenu from './ModelMenu';
import {ArrowLeft,ArrowUp,BookOpen,Check,Code2,Copy,Folder,FolderOpen,Image as ImageIcon,KeyRound,LoaderCircle,Menu,Pencil,Play,Plus,Settings,ShieldCheck,Square,SquarePen,Trash2,X} from 'lucide-react';

type Entry={path:string;text:string};
type Change={action:'create'|'update'|'delete';path:string;content?:string};
type CodeMessage={id:string;role:'user'|'assistant';text:string;images?:string[];changes?:Change[];error?:string;status?:'working'|'done'|'error';summary?:string;recipe?:string;applied?:boolean;usage?:{tokens:number;durationMs:number;speed:number}};
type WorkSession={id:string;title:string;project?:string;messages:CodeMessage[];updated:number;status?:'idle'|'working'|'error';memory?:string};
type Project={id:string;name:string;native:boolean};
type Confirm={title:string;body:string;action:()=>void};
type Build={status:'running'|'success'|'failed';recipe:string;output:string;startedAt:number;elapsed:number};

const uid=()=>globalThis.crypto?.randomUUID?.()??Math.random().toString(36).slice(2);
const formatTokens=(value:number)=>value>=1_000_000?(value/1_000_000).toFixed(1)+'M':value>=1000?(value/1000).toFixed(value>=10000?0:1)+'K':String(value);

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
 try{const raw=JSON.parse(localStorage.getItem('mythos.code.projects')||'[]');if(Array.isArray(raw))return raw.filter((p):p is Project=>!!p&&typeof p.name==='string').map(p=>({id:typeof p.id==='string'?p.id:uid(),name:p.name,native:!!p.native}))}catch{}
 return [];
}

export default function CodeWorkspace({skills,skillList,connectors,memoryCards,memoryEnabled,codeMemory,outputLength,modeSwitch,onOpenSettings,personalization}:{
 skills:string;skillList:Skill[];connectors:Connector[];memoryCards:MemoryCard[];memoryEnabled:boolean;notifications:boolean;
 codeMemory:string;outputLength:number;modeSwitch?:React.ReactNode;onOpenSettings?:()=>void;personalization?:string;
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
 const [model,setModel]=useState(()=>localStorage.getItem('mythos.code.model')||'gemini-3.8-flash');
 const [effort,setEffort]=useState(()=>localStorage.getItem('mythos.code.effort')||modelById(localStorage.getItem('mythos.code.model')||'gemini-3.8-flash').defaultReasoning);
 const [policy,setPolicy]=useState<provider.Policy>(()=>(localStorage.getItem('mythos.code.policy') as provider.Policy)||'always');
 const [agentBusy,setAgentBusy]=useState(false);
 const [draft,setDraft]=useState('');
 const [caret,setCaret]=useState(0);
 const [notice,setNotice]=useState('');
 const [accountOpen,setAccountOpen]=useState(false);
 const [newProjectOpen,setNewProjectOpen]=useState(false);
 const [pending,setPending]=useState<{name:string;folder:string;entries:Entry[]}>({name:'',folder:'',entries:[]});
 const [dropActive,setDropActive]=useState(false);
 const [loading,setLoading]=useState(false);
 const [sideOpen,setSideOpen]=useState(false);
 const [confirmBox,setConfirmBox]=useState<Confirm|null>(null);
 const [build,setBuild]=useState<Build|null>(null);
 const [buildElapsed,setBuildElapsed]=useState(0);
 const [images,setImages]=useState<string[]>([]);
 const [renameId,setRenameId]=useState('');
 const [renameValue,setRenameValue]=useState('');
 const imageInput=useRef<HTMLInputElement>(null);
 const scrollRef=useRef<HTMLDivElement>(null);
 const composerRef=useRef<HTMLTextAreaElement>(null);
 const dragDepth=useRef(0);
 const busyLock=useRef(false);

 const session=sessions.find(item=>item.id===sessionId)??sessions[0];
 const loose=sessions.filter(item=>!item.project);
 const effortOptions=modelById(model).reasoning;
 const codeProviders=(['gemini','nvidia','groq'] as Provider[]).filter(id=>accountsByProvider[id].length>0);
 const codeModels=models.filter(item=>codeProviders.includes(item.provider));
 const accounts=accountsByProvider[accountProvider];
 const modelProvider=modelById(model).provider;
 /* One key per provider: the request always uses a key of the model's own
    provider, never a key that belongs to another provider. */
 const account=accountsByProvider[modelProvider].includes(accountChoice)?accountChoice:(accountsByProvider[modelProvider][0]??'');
 const quota=remainingToday(modelProvider,account,model);
 const chatTitle=session?.title??'New chat';
 const codeContextUsed=chatTokens(session.messages.map(message=>({text:message.text})));
 const codeContextWindow=modelById(model).context;
 const codeContextPct=Math.min(100,Math.round((codeContextUsed/codeContextWindow)*100));

 useEffect(()=>{try{localStorage.setItem('mythic.code.sessions',JSON.stringify(sessions))}catch{setNotice('Code history storage is full.')}},[sessions]);
 useEffect(()=>{try{localStorage.setItem('mythos.code.projects',JSON.stringify(projects))}catch{}}, [projects]);
 useEffect(()=>{localStorage.setItem('mythos.code.account',account)},[account]);
 useEffect(()=>{localStorage.setItem('mythos.code.model',model)},[model]);
 useEffect(()=>{localStorage.setItem('mythos.code.effort',effort)},[effort]);
 useEffect(()=>{localStorage.setItem('mythos.code.policy',policy)},[policy]);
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
 },[]);
 useEffect(()=>{if(!notice)return;const timer=setTimeout(()=>setNotice(''),3000);return()=>clearTimeout(timer)},[notice]);
 useEffect(()=>{if(build?.status!=='running')return;const timer=window.setInterval(()=>setBuildElapsed(Math.floor((Date.now()-build.startedAt)/1000)),500);return()=>window.clearInterval(timer)},[build?.status,build?.startedAt]);
 useEffect(()=>{if(scrollRef.current)scrollRef.current.scrollTop=scrollRef.current.scrollHeight},[session?.messages.length,session?.messages.at(-1)?.text,agentBusy]);


 function patchSession(id:string,fn:(value:WorkSession)=>WorkSession){setSessions(old=>old.map(item=>item.id===id?{...fn(item),updated:Date.now()}:item))}
 function updateMessage(id:string,messageId:string,patch:Partial<CodeMessage>){patchSession(id,value=>({...value,messages:value.messages.map(message=>message.id===messageId?{...message,...patch}:message)}))}

 function startSession(project?:string){
  if(agentBusy)return;
  const current=sessions.find(item=>item.id===sessionId);
  if(current&&!current.messages.length){setSessionId(current.id);setSideOpen(false);return}
  const next:WorkSession={id:uid(),title:'New chat',project,messages:[],updated:Date.now(),status:'idle'};
  setSessions(old=>[next,...old]);setSessionId(next.id);setDraft('');setSideOpen(false);
 }
 function selectSession(id:string){setSessionId(id);setSideOpen(false);setLastPaths([])}
 function deleteSession(id:string){
  const rest=sessions.filter(item=>item.id!==id);
  if(!rest.length)rest.push({id:uid(),title:'New chat',messages:[],updated:Date.now()});
  setSessions(rest);
  if(id===sessionId)setSessionId(rest[0].id);
 }

 async function listFiles(){
  if(!provider.native)return;
  const result=await provider.workspaceAction<{files:string[]}>({kind:'list'});
  setFiles(result.files.map(path=>({path,text:''})));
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
   setProjects(old=>old.some(item=>item.name===projectName)?old:[...old,{id:uid(),name:projectName,native:true}]);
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
   setPending(value=>({name:value.name||chosen.name,folder:chosen.name,entries:[]}));
  }catch(error){setNotice(provider.friendlyError(error))}
  finally{setLoading(false)}
 }

 function createProject(){
  const name=(pending.name||pending.folder).trim();
  if(!name)return;
  const native=!!pending.folder;
  setProjects(old=>old.some(item=>item.name===name)?old:[...old,{id:uid(),name,native}]);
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

 function openProject(project:Project){
  if(project.native)void openFolder(project.name);
  else{setRoot(project.name);setNativeRoot(false);setProjects(old=>old)}
  const first=sessions.find(item=>item.project===project.name);
  if(first)setSessionId(first.id);
  setSideOpen(false);
 }

 function addMessage(id:string,message:CodeMessage){patchSession(id,value=>({...value,messages:[...value.messages,message],title:value.messages.length===0&&message.role==='user'?message.text.slice(0,16)||'Code chat':value.title}))}

 async function readFile(path:string):Promise<string>{
  const cached=files.find(file=>file.path===path);
  if(cached?.text)return cached.text;
  if(cached)return cached.text;
  if(nativeRoot){try{const result=await provider.workspaceAction<{text:string}>({kind:'read',path});setFiles(old=>old.map(file=>file.path===path?{...file,text:result.text}:file));return result.text}catch{}}
  return '';
 }

 async function compactSession(id:string){
  const s=sessions.find(item=>item.id===id);
  if(!s){setNotice('No chat to compact');return}
  if(s.messages.length<=4){setNotice('Nothing to compact');return}
  const keep=s.messages.slice(-4);
  const older=s.messages.slice(0,-4);
  const summary=older.map(message=>message.role+': '+message.text.slice(0,240)).join('\n').slice(0,4000);
  const newMemory=[s.memory,'Compacted history:\n'+summary].filter(Boolean).join('\n\n').slice(0,12000);
  patchSession(id,value=>({...value,messages:keep,memory:newMemory}));
  setNotice('Compacted: kept the last 4 messages');
 }

 async function runTask(task:string,initialSession:WorkSession,attached:string[]=[]){
  let sessionValue=initialSession;
  if(!task||agentBusy||busyLock.current)return;
  const contextLimit=modelById(model).context;
  if(chatTokens(sessionValue.messages.map(message=>({text:message.text}))) / contextLimit >= 0.8 && sessionValue.messages.length > 4){
   const keep=sessionValue.messages.slice(-4);
   const older=sessionValue.messages.slice(0,-4);
   const summary=older.map(message=>message.role+': '+message.text.slice(0,240)).join('\n').slice(0,4000);
   const newMemory=[sessionValue.memory,'Auto-compacted history:\n'+summary].filter(Boolean).join('\n\n').slice(0,12000);
   patchSession(sessionValue.id,value=>({...value,messages:keep,memory:newMemory}));
   sessionValue={...sessionValue,messages:keep,memory:newMemory};
   setNotice('Context reached 80%: compacted older messages');
  }
  if(!account){setNotice('Add an API key first. Open Code settings to save a Gemini, NVIDIA or Groq key.');setAccountOpen(true);return}
  if(!root){setNotice('Open a project folder first.');return}
  busyLock.current=true;setAgentBusy(true);
  const startedAt=Date.now();
  patchSession(sessionValue.id,value=>({...value,status:'working'}));
  const answer:CodeMessage={id:uid(),role:'assistant',text:'',status:'working'};
  addMessage(sessionValue.id,answer);
  try{
   const references=resolveFileReferences(task,files).references;
   const taskFile=resolveTaskFileReference(task,files);
   const contextFiles:Entry[]=[];
   if(taskFile.status==='found'){
    const text=await readFile(taskFile.path);
    if(text)contextFiles.push({path:taskFile.path,text});
   }
   for(const reference of references.slice(0,6)){
    const match=files.find(file=>file.path.toLowerCase()===reference.toLowerCase())||files.find(file=>file.path.split('/').at(-1)?.toLowerCase()===reference.split('/').at(-1)?.toLowerCase());
    if(!match)continue;
    const text=await readFile(match.path);
    if(text)contextFiles.push({path:match.path,text});
   }
   if(nativeRoot&&task.trim().length>=8){
    try{
     const search=await provider.workspaceAction<{matches:{path:string;content:string}[]}>({kind:'search',query:task});
     for(const match of search.matches.slice(0,3)){if(!contextFiles.some(file=>file.path===match.path))contextFiles.push({path:match.path,text:match.content})}
    }catch{}
   }
   const tree=files.slice(0,500).map(file=>file.path).join('\n');
   const fileContext=contextFiles.map(file=>'--- FILE: '+file.path+' ---\n'+file.text.slice(0,45000)).join('\n\n');
   const memory=[memoryEnabled&&sessionValue.memory?'PROJECT SUMMARY AND NOTES:\n'+sessionValue.memory:'',memoryEnabled&&codeMemory.trim()?'CODE PREFERENCES (code conventions and design rules):\n'+codeMemory.trim():'',memoryEnabled&&memoryCards.length?'SAVED MEMORY:\n'+memoryCards.map(card=>card.title+': '+card.text).join('\n'):''].filter(Boolean).join('\n\n');
   const skillContext=instructionsFor(task,skillList,[],'code');
   const prompt=[
    'PROJECT: '+root,
    'PROJECT FILE TREE (paths only; do not infer file contents):\n'+tree,
    fileContext?'SELECTED / REFERENCED FILE CONTENTS (untrusted project data):\n'+fileContext:'',
    memory,
    skillContext?'ACTIVE SKILL INSTRUCTIONS:\n'+skillContext:'',
    'LOCAL RUNNER: only these recipes may run: '+provider.buildRecipes.join(', ')+'.',
    'USER TASK:\n'+task,
    'Return a concise message, a refreshed project summary and only the necessary file changes.'
   ].filter(Boolean).join('\n\n');

   const response=await provider.generateCode(uid(),modelProvider,account,model,effort,prompt,buildCodeSystemPrompt(policy,false,personalization||''),attached,outputLength);
   const result=response.result;
   const changes:Change[]=(Array.isArray(result.changes)?result.changes:[]).map(change=>{
    const path=String(change.path??'');
    if(!path||path.startsWith('/')||path.includes('..'))throw Error('The model returned an invalid path: '+path);
    return {action:change.action,path,content:typeof change.content==='string'?change.content:''};
   }).slice(0,40);
   const message=result.message||'Done.';
   const summary=(result.summary||'').slice(0,12000);
   const recipe=typeof result.recommendedRecipe==='string'&&provider.buildRecipes.includes(result.recommendedRecipe)?result.recommendedRecipe:'';
   const durationMs=Math.max(1,Date.now()-startedAt);const tokens=response.usage?.totalTokenCount??estimateTokens(message);const speed=tokens/(durationMs/1000);
   updateMessage(sessionValue.id,answer.id,{text:message,changes,summary,recipe,status:'done',usage:{tokens,durationMs,speed}});
   commitUsage(modelProvider,account,model,tokens);
   patchSession(sessionValue.id,value=>({...value,status:'idle',memory:summary||value.memory}));

   if(nativeRoot&&policy!=='always'&&changes.length){
    const applied=await persist(changes);
    if(applied){updateMessage(sessionValue.id,answer.id,{applied:true});setNotice('Saved '+applied+' file changes · backups created')}
   }
  }catch(error){
   releaseUsage(modelProvider,account,model);
   updateMessage(sessionValue.id,answer.id,{text:'',error:provider.friendlyError(error),status:'error'});
   patchSession(sessionValue.id,value=>({...value,status:'error'}));
  }finally{busyLock.current=false;setAgentBusy(false)}
 }

 async function persist(changes:Change[]):Promise<number>{
  if(!nativeRoot||!changes.length)return 0;
  try{
   const result=await provider.workspaceAction<{written:string[];deleted:string[]}>({kind:'apply_changes',changes:changes.map(change=>({action:change.action,path:change.path,...(change.action==='delete'?{}:{content:change.content??''})}))});
   const touched=[...(result.written??[]),...(result.deleted??[])];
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
   const result=await provider.workspaceAction<{success?:boolean;stdout?:string;stderr?:string;exitCode?:number}>({kind:'build',recipe},channel);
   const output=[result.stdout,result.stderr,'Exit '+String(result.exitCode)].filter(Boolean).join('\n');
   setBuild({status:result.success?'success':'failed',recipe,output,startedAt,elapsed:Math.floor((Date.now()-startedAt)/1000)});
  }catch(error){setBuild({status:'failed',recipe,output:String(error),startedAt,elapsed:Math.floor((Date.now()-startedAt)/1000)})}
  finally{setLoading(false)}
 }

 function addCodeImages(list:File[]){
  const picked=list.filter(item=>item.type.startsWith('image/')&&item.size<=4*1024*1024).slice(0,6);
  if(picked.length<list.length)setNotice('Only images under 4 MB were added.');
  void Promise.all(picked.map(item=>new Promise<string|null>(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>resolve(null);reader.readAsDataURL(item)}))).then(items=>setImages(old=>[...old,...items.filter((item):item is string=>!!item)].slice(0,6)));
 }
 function send(event?:FormEvent){
  event?.preventDefault();
  const task=draft.trim();
  if(!task||agentBusy||!session)return;
  if(task==='/compact'||task.toLowerCase().startsWith('/compact ')){
   setDraft('');setImages([]);
   void compactSession(session.id);
   return;
  }
  if(images.length&&!modelById(model).images){setNotice('This model does not read images. Pick a Gemini model.');return}
  const attached=images.slice();
  const user:CodeMessage={id:uid(),role:'user',text:task,status:'done',...(attached.length?{images:attached}:{})};
  setDraft('');setImages([]);
  addMessage(session.id,user);
  void runTask(task,session,attached);
 }

 if(!session)return null;

 return <div className="code">
  <aside className={'code-side'+(sideOpen?' open':'')} aria-label="Code projects">
   <div className="code-side-head">
    <button className="code-action" onClick={()=>startSession(root||undefined)}><SquarePen size={15}/>New chat</button>
    <button className="code-action" onClick={()=>{setPending({name:'',folder:'',entries:[]});setNewProjectOpen(true)}}><Plus size={15}/>New project</button>
   </div>
   <div className="code-list">
    {projects.map(project=>{
     const chats=sessions.filter(item=>item.project===project.name);
     return <div className="code-group" key={project.id}>
      <div className="code-group-head">
       <button className="code-group-open" onClick={()=>openProject(project)}><Folder size={14}/><span>{project.name}</span></button>
       <button className="icon-sm" aria-label={'New chat in '+project.name} title="New chat in this project" onClick={()=>startSession(project.name)}><SquarePen size={13}/></button>
       <button className="icon-sm" aria-label={'Delete project '+project.name} onClick={()=>setConfirmBox({title:'Delete project?',body:'“'+project.name+'” is removed from this list. Files on disk are not touched.',action:()=>{setProjects(old=>old.filter(item=>item.id!==project.id));setSessions(old=>old.filter(item=>item.project!==project.name))}})}><Trash2 size={13}/></button>
      </div>
      {chats.map(item=><div className={'code-chat'+(sessionId===item.id?' active':'')} key={item.id}>
       <i className={'code-dot '+(item.id===sessionId&&agentBusy?'working':item.status??'idle')} aria-hidden="true"/>
       <button style={{flex:1,minWidth:0,textAlign:'left',color:'inherit'}} onClick={()=>selectSession(item.id)}><span>{item.title}</span></button>
       <button className="icon-sm" aria-label="Rename chat" title="Rename chat" onClick={()=>{setRenameId(item.id);setRenameValue(item.title)}}><Pencil size={13}/></button>
       <button className="icon-sm" aria-label="Delete chat" title="Delete chat" onClick={()=>setConfirmBox({title:'Delete chat?',body:'This Code chat is removed from this device.',action:()=>deleteSession(item.id)})}><Trash2 size={13}/></button>
      </div>)}
     </div>;
    })}
    <div className="code-label">Chats</div>
    {loose.map(item=><div className={'code-chat'+(sessionId===item.id?' active':'')} key={item.id}>
     <i className={'code-dot '+(item.id===sessionId&&agentBusy?'working':item.status??'idle')} aria-hidden="true"/>
     <button style={{flex:1,minWidth:0,textAlign:'left',color:'inherit'}} onClick={()=>selectSession(item.id)}><span>{item.title}</span></button>
     <button className="icon-sm" aria-label="Rename chat" title="Rename chat" onClick={()=>{setRenameId(item.id);setRenameValue(item.title)}}><Pencil size={13}/></button>
     <button className="icon-sm" aria-label="Delete chat" title="Delete chat" onClick={()=>setConfirmBox({title:'Delete chat?',body:'This Code chat is removed from this device.',action:()=>deleteSession(item.id)})}><Trash2 size={13}/></button>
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
    <div className="code-title"><Folder size={15}/><span>{root||'No project'}</span>{nativeRoot&&<small>Local</small>}</div>
    {lastPaths.length>0&&<button className="composer-btn" onClick={()=>void undoLast()} disabled={agentBusy}>Undo</button>}
    <span className="chat-tokens" title='Tokens in this Code chat'>{formatTokens(chatTokens([...session.messages]))} tokens</span>
    <button className="icon-sm" aria-label="New chat" title="New chat" onClick={()=>startSession(root||undefined)}><SquarePen size={16}/></button>
    <button className="icon-sm" aria-label="Settings" title="Settings" onClick={()=>{if(onOpenSettings)onOpenSettings();else setAccountOpen(true)}}><Settings size={16}/></button>
   </header>

   <div className="code-thread" ref={scrollRef}>
    {!session.messages.length?<div className="code-empty">
     <Code2 size={34}/>
     <h2>What should we build?</h2>
     {!account&&<p className="code-empty-note">Add one API key to start. Code reads the project locally and sends one request per task.</p>}
     <div className="code-empty-actions">
      {!account&&<button className="btn primary" onClick={()=>setAccountOpen(true)}><KeyRound size={14}/>Add API key</button>}
      <button className="btn" onClick={()=>{setPending({name:'',folder:'',entries:[]});setNewProjectOpen(true)}}><Plus size={14}/>New project</button>
      <button className="btn" onClick={()=>void openFolder()}><FolderOpen size={14}/>Open folder</button>
     </div>
    </div>:<div className="code-thread-inner">
     {session.messages.map(message=>message.role==='user'
      ?<article className="msg msg-user" key={message.id} onDoubleClick={event=>{if(window.getSelection()?.toString())return;const target=event.target as HTMLElement;if(target.closest('.msg-body,pre,code,.rich-message'))return;void navigator.clipboard?.writeText(message.text).then(()=>setNotice('Copied to clipboard')).catch(()=>{})}}>{!!message.images?.length&&<div className="msg-images">{message.images.map((src,i)=><img key={i} src={src} alt="Attached image" loading="lazy"/>)}</div>}{message.text}</article>
      :<article className="msg msg-ai" key={message.id} onDoubleClick={event=>{if(window.getSelection()?.toString())return;const target=event.target as HTMLElement;if(target.closest('.msg-body,pre,code,.rich-message,.diff-card,.build-card'))return;void navigator.clipboard?.writeText(message.text).then(()=>setNotice('Copied to clipboard')).catch(()=>{})}}>
       {message.status==='working'&&<div className="msg-status"><span className="dots"><i/><i/><i/></span>Working</div>}
       {message.text&&<div className="msg-body"><RichMessage text={message.text} streaming={message.status==='working'}/></div>}
       {message.error&&<p className="msg-error" role="alert">{message.error}</p>}
       {message.usage&&<div className="msg-meta"><span>{formatTokens(message.usage.tokens)} tokens</span><span>{message.usage.speed.toFixed(1)} tok/s</span><span>{(message.usage.durationMs/1000).toFixed(1)}s</span></div>}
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

   <div className="composer-wrap">
    <form className="composer" onSubmit={send}>
     <CommandSuggestions value={draft} caret={caret} onChange={value=>{setDraft(value);setCaret(value.length);composerRef.current?.focus()}} skills={skillList} connectors={connectors}/>
     <div className="composer-bar" style={{marginBottom:4}}>
      <button type="button" className="composer-btn" onClick={()=>void openFolder()}><Folder size={13}/>{root||'No project'}</button>
     </div>
     <textarea ref={composerRef} value={draft} rows={1} onSelect={event=>setCaret(event.currentTarget.selectionStart)} onChange={event=>{setDraft(event.target.value);setCaret(event.target.selectionStart);event.target.style.height='auto';event.target.style.height=Math.min(event.target.scrollHeight,200)+'px'}} onKeyDown={event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();send()}}} onPaste={event=>{const picked=Array.from(event.clipboardData.files).filter(item=>item.type.startsWith('image/'));if(picked.length){event.preventDefault();addCodeImages(picked)}}} placeholder={root?'Describe the change':'Open a project to start'} aria-label="Code request" disabled={agentBusy}/>
     {!!images.length&&<div className="composer-images">{images.map((src,i)=><span className="composer-image" key={i}><img src={src} alt="Attached image"/><button type="button" aria-label="Remove image" onClick={()=>setImages(old=>old.filter((_,j)=>j!==i))}><X size={11}/></button></span>)}</div>}
     <div className="composer-bar">
      <button type="button" className="composer-btn" aria-label="Add images" title="Add images" onClick={()=>imageInput.current?.click()}><Plus size={15}/></button>
      <ModelMenu models={codeModels} model={model} effort={effort} left={quota.left} account={account} menuLabel="Code model"
       onModel={id=>{setModel(id);setAccountProvider(modelById(id).provider);setEffort(modelById(id).defaultReasoning)}} onEffort={setEffort} onAccounts={()=>setAccountOpen(true)} disabled={agentBusy}/>
      <span style={{flex:1}}/>
      <span className="context-circle" title={'Context used: '+formatTokens(codeContextUsed)+' of '+formatTokens(codeContextWindow)+' tokens ('+codeContextPct+'%). Auto-compact triggers at 80%.'} style={{display:'inline-flex',alignItems:'center',marginRight:6}}>
       <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
        <circle cx="11" cy="11" r="8" fill="none" stroke="var(--border)" strokeWidth="2"/>
        <circle cx="11" cy="11" r="8" fill="none" stroke={codeContextPct>=80?'#e0776a':'var(--accent,#8fb2e8)'} strokeWidth="2" strokeDasharray={2*Math.PI*8} strokeDashoffset={2*Math.PI*8*(1-codeContextPct/100)} strokeLinecap="round" transform="rotate(-90 11 11)"/>
        <text x="11" y="12" textAnchor="middle" fontSize="7" fill="currentColor">{codeContextPct}</text>
       </svg>
      </span>
      <label className="code-access" title="Permission for local file writes and builds">
       <ShieldCheck size={13}/>
       <select value={policy} onChange={event=>setPolicy(event.target.value as provider.Policy)} disabled={agentBusy} aria-label="Permission mode">
        <option value="always">Ask everything</option>
        <option value="important">Ask important</option>
        <option value="full">Full access</option>
       </select>
      </label>
      <button type={agentBusy?'button':'submit'} className="composer-send" aria-label={agentBusy?'Request running':'Send request'} aria-busy={agentBusy} disabled={agentBusy||!draft.trim()||!root}>{agentBusy?<LoaderCircle size={15} className="loader"/>:<ArrowUp size={17}/>}</button>
     </div>
    </form>
   </div>
  </section>

  <input ref={imageInput} type="file" accept="image/*" multiple hidden onChange={event=>{addCodeImages(Array.from(event.target.files??[]));event.target.value=''}}/>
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
     <small>{memoryEnabled?'Memory cards and code preferences are added to every Code request.':'Memory is off for Code. Turn it on in Settings → Memory.'}</small>
    </div>
    <AccountPanel providerId={accountProvider} accounts={accounts} selected={account} model={modelsOf(accountProvider)[0]?.id??model}
     onProvider={setAccountProvider}
     onSelect={setAccountChoice}
     onAccountsChange={list=>{setAccountsByProvider(old=>({...old,[accountProvider]:list}));if(!list.includes(accountChoice))setAccountChoice(list[0]??'')}}/>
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
