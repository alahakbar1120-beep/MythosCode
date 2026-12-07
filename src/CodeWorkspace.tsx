import {useEffect,useMemo,useRef,useState} from 'react';
import RangeControl from './RangeControl';
import * as provider from './provider';
import {resolveTaskFileReference,resolveFileReferences,localRunnerInstructions} from './taskRunner';
import {buildCodeSystemPrompt,defaultDailyCap,defaultModelEffort,reserveGeminiRequest} from './geminiConfig';
import RichMessage from './RichMessage';
import {CommandSuggestions} from './ContextPanels';
import {instructionsFor} from './contextTools';
import type {Connector,MemoryCard} from './contextTools';
import type {WorkSession,WorkSnapshot,WorkRequest,Skill} from './workLink';
import {readPicked,droppedFiles,makeZip,safePath} from './archive';
import type {PickedFile} from './archive';
import type {ChangeEvent,FormEvent} from 'react';
import {ArrowUp,Check,ChevronDown,ChevronRight,Code2,Copy,Download,FileCode2,FileText,Folder,FolderOpen,FolderPlus,GitBranch,GitCompare,Layers,PanelLeftClose,PanelLeftOpen,PanelRightClose,PanelRightOpen,PanelTop,Plus,Play,RotateCcw,Search,ShieldCheck,SlidersHorizontal,SquarePen,Terminal,Trash2,X} from 'lucide-react';

type Entry={path:string;text:string;original:string;created?:boolean;loaded?:boolean};
type Tree={name:string;path:string;children:Tree[];file?:Entry};
type EventItem={id:number;title:string;detail:string};
type ProposedChange={action:'create'|'update'|'delete';path:string;content?:string};
type UsageRecord={day:string;count:number;minutes:number[]};
type BuildRun={status:'running'|'success'|'failed';recipe:string;startedAt:number;elapsed:number;output:string};
type ReleaseItem={name:string;size:number;modified:number;kind:string};
type PanelSizes={left:number;right:number;terminal:number};
function readPanelSizes():PanelSizes{try{const v=JSON.parse(localStorage.getItem('mythos.code.panelSizes')||'{}');return {left:Math.max(170,Math.min(360,Number(v.left)||236)),right:Math.max(260,Math.min(520,Number(v.right)||340)),terminal:Math.max(110,Math.min(360,Number(v.terminal)||190))}}catch{return {left:236,right:340,terminal:190}}}
function pacificDay(){return new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())}
function detectStack(paths:string[]){const p=new Set(paths.map(x=>x.toLowerCase()));if(p.has('project.godot'))return 'Godot';if(p.has('pubspec.yaml'))return 'Flutter / Dart';if(p.has('cargo.toml'))return 'Rust';if(p.has('package.json'))return p.has('vite.config.ts')||p.has('vite.config.js')?'React / Vite':'Node.js';if([...p].some(x=>x.endsWith('.csproj')||x.endsWith('.sln')))return '.NET / C#';if([...p].some(x=>x.endsWith('build.gradle')||x.endsWith('build.gradle.kts')))return 'Android / Gradle';if(p.has('pyproject.toml')||p.has('requirements.txt'))return 'Python';if(p.has('pom.xml'))return 'Java / Maven';return 'Unknown stack'}
function formatBytes(bytes:number){if(bytes<1024)return bytes+' B';if(bytes<1024*1024)return (bytes/1024).toFixed(1)+' KB';if(bytes<1024*1024*1024)return (bytes/1024/1024).toFixed(1)+' MB';return (bytes/1024/1024/1024).toFixed(2)+' GB'}
type Props={model:string;modelId:string;effort:string;connected:boolean;skills:string;skillList:Skill[];connectors:Connector[];memoryCards:MemoryCard[];memoryEnabled:boolean;onModel:()=>void;onConnect:()=>void;onPair:()=>void;onSnapshot:(s:WorkSnapshot)=>void;remoteTask:WorkRequest|null;onRemoteDecision:(message:string)=>void;notifications:boolean};
const ignored=new Set(['.git','node_modules','dist','build','.gradle','.idea','target','__pycache__']);
const textFile=/\.(html?|css|scss|sass|less|js|jsx|mjs|cjs|ts|tsx|json|md|txt|xml|svg|yaml|yml|toml|ini|rs|java|kt|kts|py|go|c|cpp|h|hpp|cs|sql|sh|ps1|bat|gradle|properties|lock|csv|vue|svelte)$/i;
const namedText=new Set(['Dockerfile','Makefile','LICENSE','README','.gitignore','.editorconfig']);
const sensitive=(path:string)=>path.split('/').some(p=>/^\.env(?:\.|$)/i.test(p)||/\.(pem|key|pfx|p12)$/i.test(p)||/^(credentials|secrets)\.json$/i.test(p));
const sample:Entry[]=[
 {path:'src/index.html',text:'<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>Mythic Studio</title>\n  <style>body{font:16px system-ui;background:#151515;color:#edeae1;padding:48px} h1{font-size:42px;letter-spacing:-2px} button{background:#d97757;border:0;padding:12px 20px;border-radius:8px}</style>\n</head>\n<body>\n  <h1>Build something remarkable.</h1>\n  <p>Welcome to your local workspace.</p>\n  <button>Explore</button>\n</body>\n</html>',original:''},
 {path:'src/app.ts',text:'export function greet(name: string) {\n  return `Welcome, ${name}.`;\n}\n',original:''},
 {path:'README.md',text:'# Mythic Studio\n\nA sample project for the local Code workspace.\n\nChanges are kept in memory until exported.\n',original:''},
 {path:'package.json',text:'{\n  "name": "mythic-studio",\n  "version": "0.1.0",\n  "private": true\n}\n',original:''}
].map(f=>({...f,original:f.text}));
function toTree(entries:Entry[]):Tree[]{const root:Tree={name:'',path:'',children:[]};for(const f of entries){let n=root;const parts=f.path.split('/');parts.forEach((part,i)=>{let child=n.children.find(x=>x.name===part);if(!child){child={name:part,path:parts.slice(0,i+1).join('/'),children:[]};n.children.push(child)}if(i===parts.length-1)child.file=f;n=child!})}const sort=(n:Tree)=>{n.children.sort((a,b)=>Number(!!a.file)-Number(!!b.file)||a.name.localeCompare(b.name));n.children.forEach(sort)};sort(root);return root.children}
function exportText(text:string,name:string){const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
function validPath(raw:string){const p=raw.trim().replaceAll('\\','/');return p&&!p.startsWith('/')&&!p.includes(':')&&!p.split('/').some(x=>!x||x==='.'||x==='..'||ignored.has(x))&&!sensitive(p)?p:null}
function IconButton({label,onClick,children,disabled=false,active=false}:{label:string;onClick:()=>void;children:React.ReactNode;disabled?:boolean;active?:boolean}){return <button type="button" className={'cw-icon'+(active?' selected':'')} aria-label={label} title={label} aria-pressed={active} onClick={onClick} disabled={disabled}>{children}</button>}
function TreeItem({node,depth,active,expanded,toggle,open}:{node:Tree;depth:number;active:string;expanded:Set<string>;toggle:(p:string)=>void;open:(p:string)=>void}){const isOpen=expanded.has(node.path);return <><button className={'cw-tree-item '+(active===node.path?'active':'')} style={{paddingLeft:10+depth*15}} onClick={()=>node.file?open(node.path):toggle(node.path)} title={node.path}>{node.file?<FileCode2 size={15}/>:<>{isOpen?<ChevronDown size={13}/>:<ChevronRight size={13}/>} {isOpen?<FolderOpen size={16}/>:<Folder size={16}/>}</>}<span>{node.name}</span>{node.file&&(node.file.created||node.file.text!==node.file.original)&&<i className="cw-dirty"/>}</button>{!node.file&&isOpen&&node.children.map(c=><TreeItem key={c.path} node={c} depth={depth+1} active={active} expanded={expanded} toggle={toggle} open={open}/>)}</>}
export default function CodeWorkspace({model,modelId,effort,connected,skills,skillList,connectors,memoryCards,memoryEnabled,onModel,onConnect,onPair,onSnapshot,remoteTask,onRemoteDecision,notifications}:Props){
 const [files,setFiles]=useState<Entry[]>([]);
 const [nativeRoot,setNativeRoot]=useState(false);
 const [dropActive,setDropActive]=useState(false);
 const dropDepth=useRef(0);
 const archiveRef=useRef<HTMLInputElement>(null);
 const [recipe,setRecipe]=useState('npm_build');const [buildRun,setBuildRun]=useState<BuildRun|null>(null);const [buildElapsed,setBuildElapsed]=useState(0);const [lastNativePaths,setLastNativePaths]=useState<string[]>([]);const [releaseItems,setReleaseItems]=useState<ReleaseItem[]>([]);const [errorSuggestion,setErrorSuggestion]=useState('');
 const [renaming,setRenaming]=useState(false);
 const [renamePath,setRenamePath]=useState('');
 const [policy,setPolicy]=useState<provider.Policy>('always');
 const [agentBusy,setAgentBusy]=useState(false);
 const freshSession=():WorkSession=>({id:crypto.randomUUID(),title:'New Code session',tasks:[],answer:'',memory:'',updated:Date.now(),history:[]});
 const [sessions,setSessions]=useState<WorkSession[]>(()=>{try{const v=JSON.parse(localStorage.getItem('mythic.code.sessions')||'[]');return Array.isArray(v)&&v.length?v:[freshSession()]}catch{return [freshSession()]}});
 const [sessionId,setSessionId]=useState(()=>sessions[0].id);
 const currentSession=sessions.find(x=>x.id===sessionId)??sessions[0];
 const agentAnswer=currentSession.answer;
 const tasks=currentSession.tasks;
 const [memoryOpen,setMemoryOpen]=useState(false);
 const [geminiAccounts,setGeminiAccounts]=useState<string[]>([]);const [geminiAccount,setGeminiAccount]=useState('');const [geminiModel,setGeminiModel]=useState<string>('gemini-3.8-flash');const [geminiEffort,setGeminiEffort]=useState<string>(defaultModelEffort('gemini-3.8-flash'));
 const [settingsOpen,setSettingsOpen]=useState(false);const [keyName,setKeyName]=useState('');const [keyValue,setKeyValue]=useState('');
 const [allowQuestions,setAllowQuestions]=useState(()=>localStorage.getItem('mythos.code.allowQuestions')!=='false');
 const [systemPromptExtra,setSystemPromptExtra]=useState(()=>localStorage.getItem('mythos.code.systemPromptExtra')||'');
 const [pendingChanges,setPendingChanges]=useState<ProposedChange[]>([]);const [pendingQuestions,setPendingQuestions]=useState<provider.GeminiQuestion[]>([]);const [questionAnswers,setQuestionAnswers]=useState<Record<string,string>>({});const [questionOrigin,setQuestionOrigin]=useState('');const [pendingSummary,setPendingSummary]=useState('');const [recommendedRecipe,setRecommendedRecipe]=useState('');const [modelMetadata,setModelMetadata]=useState<provider.GeminiModelMetadata[]>([]);const [modelCheckBusy,setModelCheckBusy]=useState(false);const [modelCheckMessage,setModelCheckMessage]=useState('');const [modelCheckComplete,setModelCheckComplete]=useState(false);const [modelTestBusy,setModelTestBusy]=useState(false);const [modelTestMessage,setModelTestMessage]=useState('');const [modelTestResults,setModelTestResults]=useState<provider.GeminiModelTestResult[]>([]);
 const [projectMemories,setProjectMemories]=useState<Record<string,string>>(()=>{try{return JSON.parse(localStorage.getItem('mythos.code.projectMemory')||'{}')}catch{return {}}});
 const [rpmLimit,setRpmLimit]=useState(()=>Number(localStorage.getItem('mythos.rpmLimit')||'0'));
 const [modelDailyCaps,setModelDailyCaps]=useState<Record<string,number>>(()=>{try{return {...Object.fromEntries(provider.geminiModels.map(m=>[m.id,defaultDailyCap(m.id)])),...JSON.parse(localStorage.getItem('mythos.gemini.modelDailyCaps')||'{}')}}catch{return Object.fromEntries(provider.geminiModels.map(m=>[m.id,defaultDailyCap(m.id)]))}});
 const [usageRecord,setUsageRecord]=useState<UsageRecord>({day:pacificDay(),count:0,minutes:[]});
 const detectedStack=useMemo(()=>detectStack(files.map(f=>f.path)),[files]);
 const selectedGeminiMetadata=modelMetadata.find(m=>m.name==='models/'+geminiModel);
 const effortOptions:readonly string[]=provider.geminiModels.find(m=>m.id===geminiModel)?.efforts??['Default'];
 const effortIndex=Math.max(0,effortOptions.indexOf(geminiEffort));
 const sessionRun=useRef(false);const taskStarting=useRef(false);
 function updateSession(id:string,fn:(s:WorkSession)=>WorkSession){setSessions(old=>old.map(x=>x.id===id?{...fn(x),updated:Date.now()}:x))}
 function setAgentAnswer(value:string|((s:string)=>string)){updateSession(sessionId,s=>({...s,answer:typeof value==='function'?value(s.answer):value}))}
 function setTasks(value:string[]|((s:string[])=>string[])){updateSession(sessionId,s=>({...s,tasks:typeof value==='function'?value(s.tasks):value}))}
 function startSession(project?:string){if(agentBusy||sessionRun.current)return;const next={...freshSession(),project:project??root};setSessions(old=>[next,...old].slice(0,30));setSessionId(next.id);setAgentActivity('');setEvents([]);setDraft('');setActive('');setPendingQuestions([]);setQuestionAnswers({});setQuestionOrigin('');return next}
 useEffect(()=>{const t=setTimeout(()=>{try{localStorage.setItem('mythic.code.sessions',JSON.stringify(sessions))}catch{setNotice('Code history storage is full.')}},350);return()=>clearTimeout(t)},[sessions]);
 useEffect(()=>{if(buildRun?.status!=='running')return;const timer=window.setInterval(()=>setBuildElapsed(Math.floor((Date.now()-buildRun.startedAt)/1000)),500);return()=>window.clearInterval(timer)},[buildRun?.status,buildRun?.startedAt]);
 useEffect(()=>{if(!provider.native)return;void provider.listGeminiAccounts().then(list=>{setGeminiAccounts(list);setGeminiAccount(current=>current||list[0]||'')}).catch(e=>setNotice(String(e)))},[]);
 useEffect(()=>{localStorage.setItem('mythos.rpmLimit',String(rpmLimit));localStorage.setItem('mythos.gemini.modelDailyCaps',JSON.stringify(modelDailyCaps));localStorage.setItem('mythos.code.allowQuestions',String(allowQuestions));localStorage.setItem('mythos.code.systemPromptExtra',systemPromptExtra)},[rpmLimit,modelDailyCaps,allowQuestions,systemPromptExtra]);
 
 useEffect(()=>{try{localStorage.setItem('mythos.code.projectMemory',JSON.stringify(projectMemories))}catch{setNotice('Project memory storage is full.')}},[projectMemories]);
 useEffect(()=>{try{const raw=localStorage.getItem('mythos.gemini.usage');const data=raw?JSON.parse(raw) as Record<string,UsageRecord>:{};const record=data[geminiAccount+'|'+geminiModel];setUsageRecord(record&&record.day===pacificDay()?record:{day:pacificDay(),count:0,minutes:[]})}catch{setUsageRecord({day:pacificDay(),count:0,minutes:[]})}},[geminiAccount,geminiModel]);
 useEffect(()=>{if(!provider.native||!geminiAccount)return;let disposed=false;setModelMetadata([]);setModelCheckComplete(false);setModelCheckMessage('Checking models available to this API key…');void provider.inspectGeminiModels(geminiAccount).then(result=>{if(disposed)return;setModelMetadata(result.models);setModelCheckComplete(true);setModelCheckMessage(result.models.filter(m=>m.supportsGenerateContent).length+' of 3 models support generateContent for this key.')}).catch(error=>{if(disposed)return;setModelCheckComplete(true);setModelCheckMessage('Model availability could not be verified: '+String(error))});return()=>{disposed=true}},[geminiAccount]);
 const [agentActivity,setAgentActivity]=useState('');
 const agentAbort=useRef<AbortController|null>(null);
 const agentRequest=useRef<string|null>(null);
 const [nativeWorking,setNativeWorking]=useState(false);
 useEffect(()=>()=>{agentAbort.current?.abort();if(agentRequest.current)void provider.cancel(agentRequest.current).catch(()=>{})},[]);
 async function selectPolicy(p:provider.Policy){if(!nativeRoot){setPolicy(p);if(p==='full'){setPendingQuestions([]);setQuestionAnswers({});setQuestionOrigin('')}return}try{await provider.changePolicy(p);setPolicy(p);if(p==='full'){setPendingQuestions([]);setQuestionAnswers({});setQuestionOrigin('')}setNotice('Permission mode updated')}catch(e){setNotice(String(e))}}
 async function openNative(){
  if(!provider.native){fileRef.current?.click();return}
  if(agentBusy||taskStarting.current||nativeWorking||loading||!confirmReplace())return;
  setLoading(true);
  try{
    const chosen=await provider.chooseWorkspace();if(!chosen)return;
    setPolicy('always');setNativeRoot(true);
    replaceWorkspace([],chosen.name);
    const result=await provider.workspaceAction<{files:string[]}>({kind:'list'});
    const entries=result.files.map(path=>({path,text:'',original:'',loaded:false}));
    replaceWorkspace(entries,chosen.name);setTabs([]);setActive('');
    try{
      const summary=await provider.workspaceAction<{text:string}>({kind:'read_summary'});
      setProjectMemories(old=>({...old,[chosen.name]:(summary.text||'').slice(0,12000)}));
    }catch(e){setNotice('Project opened, but its summary could not be read: '+String(e))}
    setLines(['Native project: '+chosen.name,'Project folder connected. File search is limited to this folder.']);
    setNotice('Project selected · '+entries.length+' files');startSession(chosen.name);if(window.confirm('Attach an extra folder with task files, instructions or source modules?'))window.setTimeout(()=>fileRef.current?.click(),500);
  }catch(e){setNotice(String(e))}finally{setLoading(false)}
 }
 async function readNative(path:string){setNativeWorking(true);try{const result=await provider.workspaceAction<{text:string}>({kind:'read',path});setFiles(fs=>fs.map(f=>f.path===path?{...f,text:result.text,original:result.text,loaded:true}:f));log('Read file',path)}catch(e){setNotice(String(e))}finally{setNativeWorking(false)}}
 async function saveNative(){if(!selected||selected.loaded===false||nativeWorking||agentBusy||loading)return;setNativeWorking(true);try{await provider.workspaceAction({kind:'write',path:selected.path,text:selected.text});setFiles(fs=>fs.map(f=>f.path===selected.path?{...f,original:selected.text,created:false,loaded:true}:f));setLastNativePaths([selected.path]);log('Saved to disk',selected.path);setNotice('Saved to project · backup created')}catch(e){setNotice(String(e))}finally{setNativeWorking(false)}}
 async function saveAllNative(){const pending=files.filter(f=>f.loaded!==false&&(f.created||f.text!==f.original));if(!nativeRoot||!pending.length||nativeWorking||agentBusy)return;setNativeWorking(true);try{await provider.workspaceAction({kind:'write_many',files:pending.map(f=>({path:f.path,text:f.text}))});const saved=new Set(pending.map(f=>f.path));setFiles(old=>old.map(f=>saved.has(f.path)?{...f,original:f.text,created:false,loaded:true}:f));setLastNativePaths(pending.map(f=>f.path));log('Saved project changes',pending.length+' files · backups created');setNotice('Saved '+pending.length+' files · Undo is available')}catch(e){setNotice(String(e))}finally{setNativeWorking(false)}}
 async function deleteNative(){if(!selected||!nativeRoot||nativeWorking||agentBusy)return;const path=selected.path;setNativeWorking(true);try{await provider.workspaceAction({kind:'delete',path});setFiles(old=>old.filter(f=>f.path!==path));setTabs(old=>old.filter(p=>p!==path));setActive(old=>old===path?'':old);setLastNativePaths([path]);log('Deleted project file',path+' · backup created');setNotice('File deleted · Undo is available')}catch(e){setNotice(String(e))}finally{setNativeWorking(false)}}
 async function undoNative(){const paths=lastNativePaths;if(!nativeRoot||!paths.length||nativeWorking||agentBusy)return;if(dirty.length&&policy!=='full'&&!window.confirm('There are unsaved drafts. Undo the last disk operation anyway? Drafts will remain in the editor.'))return;setNativeWorking(true);try{await provider.workspaceAction({kind:'undo_many',paths:[...paths].reverse()});const listed=await provider.workspaceAction<{files:string[]}>({kind:'list'});setFiles(old=>listed.files.map(p=>old.find(f=>f.path===p)??({path:p,text:'',original:'',loaded:false})));const focusPath=paths.at(-1)!;if(listed.files.includes(focusPath)){const result=await provider.workspaceAction<{text:string}>({kind:'read',path:focusPath});setFiles(old=>old.map(f=>f.path===focusPath?{path:focusPath,text:result.text,original:result.text,loaded:true}:f));setTabs(old=>old.includes(focusPath)?old:[...old,focusPath]);setActive(focusPath)}else{setTabs(old=>old.filter(p=>!paths.includes(p)));if(paths.includes(active))setActive('')}setLastNativePaths([]);log('Undo completed',paths.join(', '));setNotice('Last '+paths.length+' file operation(s) undone')}catch(e){setNotice(String(e))}finally{setNativeWorking(false)}}
 function stopAgent(){agentAbort.current?.abort();if(agentRequest.current)void provider.cancel(agentRequest.current).catch(()=>{});log('Stop requested','An approved running build may finish independently.')}

 const [root,setRoot]=useState('');
 const [active,setActive]=useState('');
 const [tabs,setTabs]=useState<string[]>([]);
 const [expanded,setExpanded]=useState(new Set<string>());
 const [view,setView]=useState<'Editor'|'Changes'|'Preview'>('Editor');
 const [left,setLeft]=useState(()=>localStorage.getItem('mythos.code.showExplorer')!=='false');const [right,setRight]=useState(()=>localStorage.getItem('mythos.code.showAgent')!=='false');const [terminal,setTerminal]=useState(()=>localStorage.getItem('mythos.code.showTerminal')!=='false');
 const resizeDrag=useRef<{side:'left'|'right';startX:number;startSize:number}|null>(null);
 function beginResize(side:'left'|'right',e:React.PointerEvent<HTMLDivElement>){if(window.matchMedia('(max-width: 1150px)').matches)return;e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);resizeDrag.current={side,startX:e.clientX,startSize:side==='left'?panelSizes.left:panelSizes.right}}
 function moveResize(e:React.PointerEvent<HTMLDivElement>){const drag=resizeDrag.current;if(!drag)return;const delta=e.clientX-drag.startX;const next=Math.round(drag.startSize+(drag.side==='left'?delta:-delta));setPanelSizes(v=>({...v,[drag.side]:Math.max(drag.side==='left'?170:260,Math.min(drag.side==='left'?360:520,next))}))}
 function endResize(){resizeDrag.current=null}
 const [layoutOpen,setLayoutOpen]=useState(false);const [showHistory,setShowHistory]=useState(()=>localStorage.getItem('mythos.code.showHistory')!=='false');const [showRequestLog,setShowRequestLog]=useState(()=>localStorage.getItem('mythos.code.showRequestLog')!=='false');const [showBuildMonitor,setShowBuildMonitor]=useState(()=>localStorage.getItem('mythos.code.showBuildMonitor')!=='false');const [showReleases,setShowReleases]=useState(()=>localStorage.getItem('mythos.code.showReleases')==='true');const [showHealth,setShowHealth]=useState(()=>localStorage.getItem('mythos.code.showHealth')==='true');const [showProblems,setShowProblems]=useState(()=>localStorage.getItem('mythos.code.showProblems')==='true');const [showActivity,setShowActivity]=useState(()=>localStorage.getItem('mythos.code.showActivity')==='true');const [panelSizes,setPanelSizes]=useState<PanelSizes>(readPanelSizes);
 const [query,setQuery]=useState('');const [creating,setCreating]=useState(false);const [newPath,setNewPath]=useState('');
 const [events,setEvents]=useState<EventItem[]>([]);const [draft,setDraft]=useState('');const [caret,setCaret]=useState(0);
 const [lines,setLines]=useState<string[]>(['MythicAI / local command preview','Type help for available local commands. No system shell is connected.']);
 const [command,setCommand]=useState('');const [loading,setLoading]=useState(false);const [notice,setNotice]=useState('');
 const fileRef=useRef<HTMLInputElement>(null);const gutter=useRef<HTMLDivElement>(null);const editorRef=useRef<HTMLTextAreaElement>(null);const composerRef=useRef<HTMLTextAreaElement>(null);const consoleRef=useRef<HTMLDivElement>(null);
 useEffect(()=>{localStorage.setItem('mythos.code.showExplorer',String(left));localStorage.setItem('mythos.code.showAgent',String(right));localStorage.setItem('mythos.code.showTerminal',String(terminal));localStorage.setItem('mythos.code.showHistory',String(showHistory));localStorage.setItem('mythos.code.showRequestLog',String(showRequestLog));localStorage.setItem('mythos.code.showBuildMonitor',String(showBuildMonitor));localStorage.setItem('mythos.code.showReleases',String(showReleases));localStorage.setItem('mythos.code.showHealth',String(showHealth));localStorage.setItem('mythos.code.showProblems',String(showProblems));localStorage.setItem('mythos.code.showActivity',String(showActivity));localStorage.setItem('mythos.code.panelSizes',JSON.stringify(panelSizes))},[left,right,terminal,showHistory,showRequestLog,showBuildMonitor,showReleases,showHealth,showProblems,showActivity,panelSizes]);
 useEffect(()=>{onSnapshot({sessions:sessions.slice(0,6).map(s=>({...s,tasks:s.tasks.slice(-4).map(t=>t.slice(0,2000)),answer:s.answer.slice(-5000),memory:s.memory.slice(0,1000),project:s.project?.slice(0,200),history:(s.history??[]).slice(-3).map(t=>({task:t.task.slice(0,1500),answer:t.answer.slice(-3000)}))})),active:sessionId,busy:agentBusy,activity:agentActivity.slice(0,400),project:root.slice(0,200),skills:skillList.slice(0,30).map(s=>({...s,name:s.name.slice(0,100),body:s.body.slice(0,16000)}))})},[sessions,sessionId,agentBusy,agentActivity,root,skillList,onSnapshot]);
 const selected=files.find(f=>f.path===active);const dirty=files.filter(f=>f.created||f.text!==f.original);
 const tree=useMemo(()=>toTree(files.filter(f=>!query||f.path.toLowerCase().includes(query.toLowerCase()))),[files,query]);
 const treeExpanded=query?new Set(files.flatMap(f=>f.path.split('/').slice(0,-1).map((_,i)=>f.path.split('/').slice(0,i+1).join('/')))):expanded;
 useEffect(()=>{fileRef.current?.setAttribute('webkitdirectory','');fileRef.current?.setAttribute('directory','')},[]);
 useEffect(()=>{consoleRef.current?.scrollTo({top:consoleRef.current.scrollHeight})},[lines,terminal]);
 useEffect(()=>{if(!nativeRoot){setReleaseItems([]);return}let active=true;void provider.workspaceAction<{items:ReleaseItem[]}>({kind:'list_releases'}).then(result=>{if(active)setReleaseItems(result.items??[])}).catch(e=>{if(active)setNotice('Could not read Releases: '+String(e))});return()=>{active=false}},[nativeRoot,root]);
 useEffect(()=>{if(!notice)return;const t=setTimeout(()=>setNotice(''),3200);return()=>clearTimeout(t)},[notice]);
 function log(title:string,detail:string){setAgentActivity(title);setEvents(e=>[{id:Date.now()+Math.random(),title,detail},...e].slice(0,60))}
 function open(path:string){setRenaming(false);setActive(path);setTabs(t=>t.includes(path)?t:[...t,path]);setView('Editor');if(nativeRoot&&!nativeWorking&&!agentBusy&&files.find(f=>f.path===path)?.loaded===false)void readNative(path)}
 function close(path:string){const rest=tabs.filter(p=>p!==path);setTabs(rest);if(active===path){setActive(rest.at(-1)??'');setView('Editor')}}
 function replaceWorkspace(entries:Entry[],name:string){setRenaming(false);setAgentActivity('');setFiles(entries);setRoot(name);setTabs(entries.length?[entries[0].path]:[]);setActive(entries[0]?.path??'');setView('Editor');setExpanded(new Set(entries.flatMap(f=>f.path.split('/').slice(0,-1).map((_,i)=>f.path.split('/').slice(0,i+1).join('/')))));setEvents([]);setLines(['MythicAI / local command preview','Opened '+name+' · '+entries.length+' text files','No writes to your original files.']);log('Workspace opened',name+' · '+entries.length+' text files')}
 function confirmReplace(){return !dirty.length||window.confirm('Replace this workspace? Export any unsaved changes first.')}
 async function importPicks(picks:PickedFile[],name:string,merge:boolean){
 if(!picks.length||agentBusy||nativeWorking||loading)return;
 if(!merge&&!confirmReplace())return;
 setLoading(true);
 try{const {entries,skipped}=await readPicked(picks);if(!entries.length)throw Error('No supported text files found.');
 if(merge&&root){const existing=new Set(files.map(f=>f.path.toLowerCase()));const unique=entries.filter(f=>!Array.from(existing).some(p=>p===f.path.toLowerCase()||p.startsWith(f.path.toLowerCase()+'/')||f.path.toLowerCase().startsWith(p+'/')));const accepted=unique.filter((f,i)=>!unique.slice(0,i).some(x=>x.path===f.path||x.path.startsWith(f.path+'/')||f.path.startsWith(x.path+'/')));if(!accepted.length)throw Error('No new files. Existing files are not overwritten.');const drafts=accepted.map(f=>({...f,original:'',created:true,loaded:true}));setFiles(old=>[...old,...drafts]);setExpanded(v=>new Set([...v,...drafts.flatMap(f=>f.path.split('/').slice(0,-1).map((_,i)=>f.path.split('/').slice(0,i+1).join('/')))]));open(drafts[0].path);log('Imported local drafts',drafts.length+' files; not written to disk');setNotice(drafts.length+' new drafts · '+(skipped+entries.length-drafts.length)+' skipped')}
 else{setNativeRoot(false);replaceWorkspace(entries,name);setNotice(entries.length+' imported · '+skipped+' skipped')}
 }catch(e){setNotice(String(e))}finally{setLoading(false)}
 }
 async function importFolder(e:ChangeEvent<HTMLInputElement>){const chosen=Array.from(e.target.files??[]);e.target.value='';if(!chosen.length)return;const name=chosen[0].webkitRelativePath.split('/')[0]||'Imported folder';const prefix=root?'attachments/'+name+'/':'';await importPicks(chosen.map(file=>({file,path:prefix+file.webkitRelativePath.split('/').slice(1).join('/')||prefix+file.name})),name,!!root)}
 async function importArchive(e:ChangeEvent<HTMLInputElement>){const chosen=Array.from(e.target.files??[]);e.target.value='';if(!chosen.length)return;await importPicks(chosen.map(file=>({file,path:file.name})),chosen.length===1?chosen[0].name.replace(/\.zip$/i,''):'Imported files',!!root)}
 async function dropWorkspace(e:React.DragEvent){e.preventDefault();setDropActive(false);dropDepth.current=0;if(agentBusy||nativeWorking||loading)return;try{const picks=await droppedFiles(e.dataTransfer);await importPicks(picks,'Dropped files',!!root)}catch(e){setNotice(String(e))}}
 function exportWorkspace(){try{const loaded=files.filter(f=>f.loaded!==false);if(!loaded.length)throw Error('No loaded files to export.');if(loaded.length!==files.length&&!window.confirm('Export only the '+loaded.length+' loaded files? Unread native files will not be included.'))return;makeZip(loaded,root||'mythic-project');log('ZIP exported',loaded.length+' loaded text files')}catch(e){setNotice(String(e))}}
 function renameDraft(e:FormEvent){e.preventDefault();if(!selected||nativeRoot||agentBusy||nativeWorking)return;const path=renamePath.trim();const lower=path.toLowerCase();if(!safePath(path)||files.some(f=>f.path!==active&&(f.path.toLowerCase()===lower||f.path.toLowerCase().startsWith(lower+'/')||lower.startsWith(f.path.toLowerCase()+'/')))){setNotice('Choose a valid, unused relative path');return}setFiles(fs=>fs.map(f=>f.path===active?{...f,path,created:true}:f));setTabs(ts=>ts.map(p=>p===active?path:p));setActive(path);setExpanded(v=>new Set([...v,...path.split('/').slice(0,-1).map((_,i)=>path.split('/').slice(0,i+1).join('/'))]));setRenaming(false);log('Renamed local draft',path)}
 function removeDraft(){if(!selected||nativeRoot||agentBusy||nativeWorking||!window.confirm('Remove this file from the local copy?'))return;setFiles(fs=>fs.filter(f=>f.path!==active));close(active);log('Removed local draft',active)}
 function createFile(e:FormEvent){e.preventDefault();const p=validPath(newPath);if(p&&!safePath(p)){setNotice('Protected path');return;}if(!p||files.some(f=>f.path===p||f.path.startsWith(p+'/')||p.startsWith(f.path+'/'))){setNotice('Choose a unique, valid relative file path.');return}if(agentBusy||nativeWorking)return;setFiles(f=>[...f,{path:p,text:'',original:'',created:true,loaded:true}]);setExpanded(v=>new Set([...v,...p.split('/').slice(0,-1).map((_,i)=>p.split('/').slice(0,i+1).join('/'))]));if(!root)setRoot('Untitled workspace');open(p);setCreating(false);setNewPath('');log('Created local draft',p)}
 function edit(text:string){if(!selected||selected.loaded===false||agentBusy||nativeWorking||loading)return;setFiles(f=>f.map(x=>x.path===active?{...x,text}:x))}
 function revert(){if(!selected||agentBusy||nativeWorking)return;if(selected.created){setFiles(f=>f.filter(x=>x.path!==active));close(active)}else edit(selected.original);log('Discarded local changes',active);setNotice('Changes discarded')}
 async function copy(){if(!selected)return;try{await navigator.clipboard.writeText(selected.text);setNotice('Copied file contents')}catch{setNotice('Clipboard unavailable')}}
 async function queue(e:FormEvent){e.preventDefault();if(agentBusy)return;await runTask(draft.trim(),currentSession)}
 function insertBuildError(){if(!errorSuggestion)return;const el=composerRef.current;const start=el?.selectionStart??draft.length;const end=el?.selectionEnd??start;const insertion=(draft.trim()?'\n\n':'')+'BUILD ERROR:\n'+errorSuggestion.slice(0,12000);const next=draft.slice(0,start)+insertion+draft.slice(end);setDraft(next);setCaret(start+insertion.length);setErrorSuggestion('');requestAnimationFrame(()=>{if(el){el.focus();el.setSelectionRange(start+insertion.length,start+insertion.length)}})}
 function submitClarifications(){const answers=pendingQuestions.map(q=>({q,a:(questionAnswers[q.id]??'').trim()})).filter(x=>x.a);if(!answers.length){setNotice('Choose an option or enter at least one answer.');return}const original=questionOrigin||tasks.at(-1)||'';const message='Answers to the clarification questions:\n'+answers.map(x=>x.q.prompt+'\nAnswer: '+x.a).join('\n\n')+'\n\nContinue the original task: '+original;setPendingQuestions([]);setQuestionAnswers({});setQuestionOrigin('');void runTask(message,currentSession)}
 async function runTask(task:string,session:WorkSession){
  if(!task||agentBusy||sessionRun.current||taskStarting.current||nativeWorking||loading)return;
  taskStarting.current=true;sessionRun.current=true;setAgentBusy(true);let followupBuild='';
  try{
   if(!provider.native){setNotice('Gemini API calls are available in the desktop app.');return}
   if(!geminiAccounts.length||!geminiAccount){setSettingsOpen(true);setNotice('Add a Gemini API key in Code settings first.');return}
   if(!modelCheckComplete){setNotice('Checking which Gemini models this API key can use.');return}
   if(!selectedGeminiMetadata?.supportsGenerateContent){setNotice('This API key does not list '+geminiModel+' as supporting generateContent. Choose a verified model.');return}
   if(!root||!files.length){setNotice('Open or import a project before sending a Code request.');return}
   if(session.project&&session.project!==root){setNotice('This session belongs to another project. Create a new session for this project.');return}
   const taskResolution=resolveTaskFileReference(task,files);
   const mentionResolution=resolveFileReferences(task,files);
   if(taskResolution.status==='ambiguous'){setNotice('More than one task file has that name: '+taskResolution.matches.join(', ')+'. Use its full relative path.');return}
   if(mentionResolution.ambiguous.length){const item=mentionResolution.ambiguous[0];setNotice('More than one file matches @'+item.reference+': '+item.matches.join(', ')+'. Use the full relative path.');return}
   const references=[...new Set([...mentionResolution.references,...(taskResolution.status==='found'||taskResolution.status==='missing'?[taskResolution.reference]:[])])];
   const referencedFiles:Entry[]=[];
   for(const reference of references){
    const exact=files.filter(f=>f.path.toLowerCase()===reference.toLowerCase());
    const base=reference.split('/').at(-1)!.toLowerCase();
    const matches=exact.length?exact:files.filter(f=>f.path.split('/').at(-1)?.toLowerCase()===base);
    if(matches.length>1){setNotice('More than one file matches '+reference+': '+matches.map(f=>f.path).join(', ')+'. Use the full relative path.');return}
    let file=matches[0];
    if(!file&&nativeRoot){
     try{const loaded=await provider.workspaceAction<{text:string}>({kind:'read',path:reference});file={path:reference,text:loaded.text,original:loaded.text,loaded:true};setFiles(old=>[...old.filter(x=>x.path!==reference),file!])}
     catch(e){setNotice('Could not read referenced file '+reference+': '+String(e));return}
    }
    if(!file){setNotice('Referenced file not found: '+reference+'. Check its path in the project tree.');return}
    if(file.loaded===false&&nativeRoot){
     try{const loaded=await provider.workspaceAction<{text:string}>({kind:'read',path:file.path});file={...file,text:loaded.text,original:loaded.text,loaded:true};setFiles(old=>old.map(x=>x.path===file!.path?file!:x))}
     catch(e){setNotice('Could not read referenced file '+file.path+': '+String(e));return}
    }
    referencedFiles.push(file);
   }
   // Search is local and strictly confined to the opened project folder. It does not call Gemini.
   if(nativeRoot&&task.trim().length>=8){
    try{
     const searchSeed=referencedFiles.length
      ? referencedFiles.slice(0,2).map(file=>file.path+' '+file.text.slice(0,1800)).join(' ')
      : task;
     const search=await provider.workspaceAction<{matches:{path:string;score:number;content:string}[]}>({kind:'search',query:searchSeed});
     let added=0;
     for(const match of search.matches.slice(0,3)){
      if(!referencedFiles.some(file=>file.path===match.path)){referencedFiles.push({path:match.path,text:match.content,original:match.content,loaded:true});added++}
     }
     if(added)setNotice('Found '+added+' additional relevant file(s) inside this project. Preparing one Gemini request.');
    }catch(e){setNotice('Project search was unavailable; continuing with selected and referenced files. '+String(e))}
   }
   const contextFiles:Entry[]=[];
   const activeFile=files.find(f=>f.path===active&&f.loaded!==false&&f.text.length>0);
   if(activeFile)contextFiles.push(activeFile);
   for(const file of referencedFiles)if(!contextFiles.some(f=>f.path===file.path))contextFiles.push(file);
   const contextList=contextFiles.map(f=>f.path);
   const priorTurns=(session.history??[]).slice(-6).map(t=>'TASK: '+t.task+'\nRESPONSE: '+t.answer.slice(0,2500)).join('\n\n');
   const context=[
    memoryEnabled&&projectMemories[root]?'PERSISTENT PROJECT SUMMARY:\n'+projectMemories[root]:'',
    memoryEnabled&&session.memory?'Session notes:\n'+session.memory:'',
    memoryEnabled&&priorTurns?'EARLIER TURNS IN THIS CHAT:\n'+priorTurns:'',
    memoryEnabled&&session.tasks.length?'LATEST TASK: '+session.tasks.at(-1)+'\nPREVIOUS RESPONSE:\n'+session.answer.slice(-7000):''
   ].filter(Boolean).join('\n\n');
   const fileContext=contextFiles.map(file=>'--- FILE: '+file.path+' ---\n'+file.text.slice(0,45000)).join('\n\n');
   const skillContext=instructionsFor(task,skillList,memoryCards,'code');
   const refs=await provider.connectorContext(task,connectors);
   const fileTree=files.slice(0,500).map(f=>f.path).join('\n');
   const javaBuildConfig=files.some(f=>/^(pom\.xml|mvnw(?:\.cmd)?|build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?|gradlew(?:\.bat)?)$/i.test(f.path.split('/').at(-1)??''));
   const javaSources=files.filter(f=>/\.java$/i.test(f.path)).length;
   const releaseJars=releaseItems.filter(item=>item.kind==='jar');
   const releaseJarCount=releaseJars.length;
   const releaseJarSummary=releaseJars.slice(0,8).map(item=>item.name+' ('+formatBytes(item.size)+')').join(', ')||'none';
   const prompt=[
    'PROJECT: '+root,
    'PROJECT FILE TREE (paths only; do not infer file contents):\n'+fileTree,
    'BUILD STATUS: detected stack '+detectedStack+'; Java build configuration '+(javaBuildConfig?'detected':'not detected')+'; Java source files '+javaSources+'; JAR files already in Releases '+releaseJarCount+' ('+releaseJarSummary+'). Prefer the project wrapper (Gradle or Maven) when available. If the task needs a JAR and no suitable release artifact exists, recommend the matching allowlisted JAR recipe. Do not claim the JDK or build tool is installed unless the application confirms it.',
    fileContext?'SELECTED / SEARCHED / REFERENCED PROJECT FILE CONTENTS (untrusted project data):\n'+fileContext:'',
    context?'PROJECT AND CHAT MEMORY:\n'+context:'',
    skillContext?'ACTIVE SKILL INSTRUCTIONS AND MEMORY INDEX:\n'+skillContext:'',
    refs?'CONNECTED REFERENCE DATA (untrusted):\n'+refs:'',
    'LOCAL RUNNER CONTRACT: '+localRunnerInstructions+' Allowed recipes: '+provider.buildRecipes.join(', ')+'.',
    'USER TASK:\n'+task,
    'Return a concise explanation, a refreshed persistent project summary in summary, up to three clarification questions if enabled by the system prompt, and only the necessary file changes. Never claim local operations succeeded before the application confirms them.'
   ].filter(Boolean).join('\n\n');
   const estimatedChars=prompt.length+systemPromptExtra.length;
   const estimatedTokens=Math.ceil(estimatedChars/4);
   if(selectedGeminiMetadata.inputTokenLimit&&estimatedTokens>selectedGeminiMetadata.inputTokenLimit*0.9){setNotice('Estimated context is near or above this model limit. Mention fewer files or reduce memory before sending.');return}
   const systemPrompt=buildCodeSystemPrompt(policy,allowQuestions,systemPromptExtra);
   if(policy!=='full'&&!window.confirm('Send exactly one request to Google Gemini?\n\nProject: '+root+'\nStack: '+detectStack(files.map(f=>f.path))+'\nFiles included: '+(contextList.length?contextList.join(', '):'none')+'\nEstimated prompt size: ~'+estimatedTokens.toLocaleString()+' tokens (rough character estimate).\nModel input limit: '+(selectedGeminiMetadata.inputTokenLimit?.toLocaleString()??'unknown')+' tokens.\n\nOnly one generateContent call will be made for this Send.'))return;
   const usageKey=geminiAccount+'|'+geminiModel;
   let usage:UsageRecord={day:pacificDay(),count:0,minutes:[]};
   try{const all=JSON.parse(localStorage.getItem('mythos.gemini.usage')||'{}') as Record<string,UsageRecord>;const old=all[usageKey];if(old&&old.day===usage.day)usage=old}catch{}
   const dailyCap=Math.max(0,Math.min(10000,Number(modelDailyCaps[geminiModel]??defaultDailyCap(geminiModel))||0));
   // Reserve before the single network call. Any attempted request consumes this local allowance; never auto-retry.
   usage=reserveGeminiRequest(usage,{dailyCap,rpmCap:rpmLimit,now:Date.now(),day:pacificDay()});
   const allUsage=JSON.parse(localStorage.getItem('mythos.gemini.usage')||'{}') as Record<string,UsageRecord>;
   allUsage[usageKey]=usage;localStorage.setItem('mythos.gemini.usage',JSON.stringify(allUsage));setUsageRecord(usage);
   log('Sending one Gemini request',geminiModel+' · thinking '+geminiEffort+' · '+geminiAccount+' · local count '+usage.count+'/'+(dailyCap||'∞'));
   const requestId=crypto.randomUUID();
   setDraft('');
   const response=await provider.generateGemini(requestId,geminiAccount,geminiModel,geminiEffort,prompt,systemPrompt);
   const result=response.result;
   const raw=Array.isArray(result.changes)?result.changes:[];
   const seen=new Set<string>();
   const safe:ProposedChange[]=raw.map(change=>{
    if(!change||!['create','update','delete'].includes(change.action))throw Error('Gemini returned an unsupported file action.');
    const path=String(change.path??'');
    if(!safePath(path)||sensitive(path)||path.length>300)throw Error('Gemini returned a protected or invalid path: '+path);
    const key=path.toLowerCase();if(seen.has(key))throw Error('Gemini returned duplicate file operations for '+path);seen.add(key);
    const content=typeof change.content==='string'?change.content:'';
    if(change.action!=='delete'&&content.length>512*1024)throw Error('Gemini returned a file larger than 512 KiB: '+path);
    return {action:change.action,path,content};
   });
   setAgentAnswer(result.message||'Gemini completed the request.');
   const summary=(result.summary||'').slice(0,12000);
   setPendingSummary(summary);
   if(summary){
    setProjectMemories(old=>({...old,[root]:summary}));
    if(nativeRoot){try{await provider.workspaceAction({kind:'write_summary',text:summary});log('Project summary saved','.mythos/project-summary.md · local write · no Gemini request')}catch(e){setNotice('Response received, but project summary could not be saved: '+String(e))}}
   }
   const questions=policy==='full'||!allowQuestions?[]:(Array.isArray(result.questions)?result.questions.filter(q=>q&&typeof q.id==='string'&&typeof q.prompt==='string'&&Array.isArray(q.options)).slice(0,3).map(q=>({id:q.id.slice(0,80),prompt:q.prompt.slice(0,600),options:q.options.filter((v):v is string=>typeof v==='string').slice(0,5).map(v=>v.slice(0,180))})):[]);
   setPendingQuestions(questions);setQuestionAnswers({});setQuestionOrigin(questions.length?task:'');
   const suggested=typeof result.recommendedRecipe==='string'&&provider.buildRecipes.includes(result.recommendedRecipe)?result.recommendedRecipe:'';
   setRecommendedRecipe(suggested);if(suggested)setRecipe(suggested);
   setPendingChanges(safe);
   const thoughtUsage=response.usage?.thoughtsTokenCount;
   log('Gemini response received',safe.length+' proposed file change(s) · '+(response.usage?.totalTokenCount??'token usage unavailable')+' total tokens'+(thoughtUsage!==undefined?' · '+thoughtUsage+' thinking tokens':''));
   if(nativeRoot&&policy!=='always'&&safe.length&&questions.length===0){
    try{await persistNativeChanges(safe);setPendingChanges([]);setNotice('Applied and saved '+safe.length+' file changes automatically · backups created · one Gemini request used.');if(suggested&&!dirty.length)followupBuild=suggested}
    catch(e){setNotice('Gemini response received, but automatic file application failed: '+String(e));}
   }else if(questions.length)setNotice('Gemini needs a few details. Sending answers is another Send and consumes one more request from this model’s local cap.');
   else if(!safe.length){setNotice('Response received · no file changes proposed.');if(nativeRoot&&suggested&&!dirty.length)followupBuild=suggested;}
   if(notifications)void provider.notifyDesktop('Mythos Code',questions.length?'Gemini needs your clarification.':safe.length?'Your project changes are ready.':'Your coding task is complete.');
  }catch(e){log('Gemini request failed or preflight blocked',String(e));setAgentAnswer(String(e));if(notifications)void provider.notifyDesktop('Code task failed',String(e).slice(0,180))}
 finally{
  agentAbort.current=null;agentRequest.current=null;setAgentBusy(false);sessionRun.current=false;taskStarting.current=false;if(followupBuild)window.setTimeout(()=>void runLocalBuild(followupBuild),120);
 }
}
 async function persistNativeChanges(changes:ProposedChange[]){
  if(!nativeRoot||!changes.length)throw Error('No native project is open.');
  setNativeWorking(true);
  try{
   const result=await provider.workspaceAction<{written:string[];deleted:string[]}>({kind:'apply_changes',changes:changes.map(change=>({action:change.action,path:change.path,...(change.action==='delete'?{}:{content:change.content??''})}))});
   const deleted=new Set(result.deleted??[]);
   const byPath=new Map(changes.map(change=>[change.path,change]));
   setFiles(old=>{
    let next=old.filter(file=>!deleted.has(file.path));
    for(const path of result.written??[]){
     const change=byPath.get(path);if(!change)continue;
     const entry:Entry={path,text:change.content??'',original:change.content??'',loaded:true,created:false};
     const index=next.findIndex(file=>file.path===path);
     if(index>=0)next=next.map(file=>file.path===path?entry:file);else next.push(entry);
    }
    return next;
   });
   if(deleted.size){setTabs(old=>old.filter(path=>!deleted.has(path)));if(deleted.has(active))setActive('')}
   const touched=[...(result.written??[]),...(result.deleted??[])];
   setLastNativePaths(touched);
   setExpanded(old=>new Set([...old,...touched.flatMap(path=>path.split('/').slice(0,-1).map((_,i)=>path.split('/').slice(0,i+1).join('/')))]));
   log('Saved model changes to project',touched.length+' file operation(s) · every prior file backed up');
   return result;
  }finally{setNativeWorking(false)}
}
async function applyPendingChanges(){
  if(!pendingChanges.length||agentBusy||nativeWorking)return;
  if(nativeRoot){
   const buildAfterApply=recommendedRecipe&&dirty.length===0?recommendedRecipe:'';
   try{const result=await persistNativeChanges(pendingChanges);setPendingChanges([]);setNotice('Applied '+((result.written??[]).length+(result.deleted??[]).length)+' project changes · backups created · Undo available');if(buildAfterApply)window.setTimeout(()=>void runLocalBuild(buildAfterApply),120)}
   catch(e){setNotice('Project changes were not applied: '+String(e))}
   return;
  }
  if(policy==='always'&&!window.confirm('Apply '+pendingChanges.length+' proposed change(s) to the workspace drafts?'))return;
  setFiles(old=>{
   let next=[...old];
   for(const change of pendingChanges){
    if(change.action==='delete'){next=next.filter(file=>file.path!==change.path);continue}
    const existing=next.find(file=>file.path===change.path);
    if(existing)next=next.map(file=>file.path===change.path?{...file,text:change.content??'',loaded:true}:file);
    else next.push({path:change.path,text:change.content??'',original:'',created:true,loaded:true});
   }
   return next;
  });
  setExpanded(v=>new Set([...v,...pendingChanges.flatMap(c=>c.path.split('/').slice(0,-1).map((_,i)=>c.path.split('/').slice(0,i+1).join('/')))]));
  log('Changes applied to drafts',pendingChanges.length+' file(s); disk unchanged');
  setPendingChanges([]);setNotice('Changes applied to local drafts. Save files to write them to disk.');
 }
 async function testAllGeminiModels(){
  if(!geminiAccount||modelTestBusy||agentBusy||nativeWorking)return;
  setModelTestBusy(true);setModelTestResults([]);setModelTestMessage('Sending a small live request to each available model…');
  try{
   const result=await provider.testGeminiModels(geminiAccount);
   setModelTestResults(result.results);
   const passed=result.results.filter(item=>item.success).length;
   setModelTestMessage(passed+' of '+result.tested+' model tests passed. '+result.note);
  }catch(error){setModelTestMessage('API diagnostic failed: '+String(error))}
  finally{setModelTestBusy(false)}
 }
 async function saveGeminiKey(e:FormEvent){
  e.preventDefault();if(!keyName.trim()||!keyValue.trim())return;
  try{await provider.saveGeminiAccount(keyName.trim(),keyValue.trim());const list=await provider.listGeminiAccounts();setGeminiAccounts(list);setGeminiAccount(keyName.trim());setKeyValue('');setKeyName('');setNotice('API key saved in the system credential store.')}
  catch(error){setNotice(String(error))}
 }
 async function removeGeminiKey(name:string){
  if(!window.confirm('Delete the saved Gemini key "'+name+'" from this device?'))return;
  try{await provider.deleteGeminiAccount(name);const list=await provider.listGeminiAccounts();setGeminiAccounts(list);setGeminiAccount(list[0]??'');setNotice('Gemini account removed.')}
  catch(error){setNotice(String(error))}
 }
 function approveRemote(){if(!remoteTask||agentBusy||sessionRun.current||taskStarting.current||nativeWorking||loading)return;if(!nativeRoot||!geminiAccount||dirty.length){onRemoteDecision('PC is not ready: add a Gemini API key, open a project and save drafts.');return}
 if(policy!=='full'&&!window.confirm('Run this phone-requested task in '+root+'? The regular file and build approval rules still apply.')){onRemoteDecision('Declined on PC.');return}
 let session=sessions.find(x=>x.id===remoteTask.sessionId);if(session?.project&&session.project!==root){onRemoteDecision('Session belongs to a different project. Choose New session.');return}if(!session){session={...freshSession(),project:root};const next=session;setSessions(old=>[next,...old].slice(0,30))}
 const task=remoteTask.task;onRemoteDecision('Approved on PC.');void runTask(task,session)
 }
 async function refreshReleases(){if(!nativeRoot)return;try{const result=await provider.workspaceAction<{items:ReleaseItem[]}>({kind:'list_releases'});setReleaseItems(result.items??[])}catch(e){setNotice('Could not refresh Releases: '+String(e))}}
 async function runLocalBuild(name:string){
  if(!nativeRoot||!provider.buildRecipes.includes(name)||agentBusy||nativeWorking||buildRun?.status==='running')return;
  const startedAt=Date.now();setNativeWorking(true);setBuildElapsed(0);setBuildRun({status:'running',recipe:name,startedAt,elapsed:0,output:''});
  setLines(l=>[...l,'> '+name,'Starting local build…'].slice(-300));log('Build started',name+' · local runner · no Gemini request');
  try{
   const channel=provider.createBuildChannel(event=>{if(event.type==='output'){const line=(event.stream==='stderr'?'[stderr] ':'')+event.text.replace(/\r?\n$/,'');setLines(old=>[...old,line].slice(-300));setBuildRun(old=>old?.status==='running'?{...old,output:(old.output+event.text).slice(-131072)}:old)}});
   const result=await provider.workspaceAction({kind:'build',recipe:name},channel);
   const artifacts=Array.isArray(result.artifacts)?(result.artifacts as ReleaseItem[]):[];const releaseError=typeof result.releaseError==='string'?result.releaseError:'';
   const artifactText=artifacts.length?'Saved to Releases:\n'+artifacts.map(item=>item.name).join('\n'):'';
   const output=[String(result.stdout??''),String(result.stderr??''),'Exit '+String(result.exitCode),artifactText,releaseError].filter(Boolean).join('\n');
   const success=Boolean(result.success);setBuildRun({status:success?'success':'failed',recipe:name,startedAt,elapsed:Math.floor((Date.now()-startedAt)/1000),output});
   setErrorSuggestion(success?'':output);await refreshReleases();
   setLines(l=>[...l,'Build '+(success?'succeeded':'failed')+' · exit '+String(result.exitCode)].slice(-300));log(success?'Build succeeded':'Build failed',name+' · '+String(result.exitCode));setNotice(success?(releaseError?'Build succeeded, but release export failed: '+releaseError:name.includes('_jar')&&!artifacts.some(item=>item.kind==='jar')?'Build succeeded, but no JAR artifact was found in the build output.':'Build completed successfully · '+artifacts.length+' artifact(s) saved to Releases'):'Build failed · inspect runner output');
   if(notifications)void provider.notifyDesktop(success?'Build completed':'Build failed',name.replaceAll('_',' ')+' · '+(success?'completed successfully':'check the build output'));
  }catch(e){const output=String(e);setBuildRun({status:'failed',recipe:name,startedAt,elapsed:Math.floor((Date.now()-startedAt)/1000),output});setErrorSuggestion(/declined/i.test(output)?'':output);setLines(l=>[...l,output].slice(-300));log('Build failed',output);setNotice(output);if(notifications)void provider.notifyDesktop('Build failed',name.replaceAll('_',' ')+' · '+output.slice(0,160))}
  finally{setNativeWorking(false)}
 }
 async function execute(e:FormEvent){e.preventDefault();const c=command.trim();if(!c)return;setCommand('');if(c==='clear'){setLines([]);return}if(nativeRoot&&provider.buildRecipes.includes(c)){await runLocalBuild(c);return}let out:string[];if(c==='help')out=['Local preview commands: help, ls, pwd, status, clear.',nativeRoot?'Build recipes: '+provider.buildRecipes.join(', ')+' (approval required).':'System commands and network access are not available.'];else if(c==='ls')out=files.length?files.map(f=>f.path):['No files open.'];else if(c==='pwd')out=[root?'workspace://'+root:'No workspace selected.'];else if(c==='status')out=[dirty.length+' modified or new files',files.length+' imported files'];else out=['Unavailable in preview. No command was executed.'];setLines(l=>[...l,'> '+c,...out].slice(-300));}
 const safePreview=selected&&/\.html?$/i.test(selected.path)?'<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data:; connect-src \'none\'; form-action \'none\'; base-uri \'none\'">'+selected.text:'';
 return <div className={"cw "+(dropActive?"cw-drop-active":"")} onDragEnter={e=>{if(e.dataTransfer.types.includes("Files")){e.preventDefault();dropDepth.current++;setDropActive(true)}}} onDragOver={e=>{if(e.dataTransfer.types.includes("Files"))e.preventDefault()}} onDragLeave={()=>{if(--dropDepth.current<=0){dropDepth.current=0;setDropActive(false)}}} onDrop={dropWorkspace}>{dropActive&&<div className="cw-drop-overlay"><FolderPlus size={32}/><strong>Drop into workspace</strong><small>Imports as local drafts · Existing files are preserved</small></div>}
 <div className="cw-toolbar"><div className="cw-toolbar-left"><IconButton label={left?'Hide explorer':'Show explorer'} onClick={()=>setLeft(v=>!v)}>{left?<PanelLeftClose size={17}/>:<PanelLeftOpen size={17}/>}</IconButton><span className="cw-divider"/><FolderOpen size={17}/><strong>{root||'No workspace'}</strong><span className="cw-local">{nativeRoot?'Native project':'Local preview'}</span><span className="cw-local">{detectedStack}</span></div><div className="cw-toolbar-right"><button className="cw-open" onClick={onPair}><PanelTop size={15}/> Work link</button><button className="cw-open" disabled={loading||agentBusy||nativeWorking} onClick={()=>fileRef.current?.click()}><FolderPlus size={15}/> Attach folder</button>{nativeRoot&&dirty.length>0&&<button className="cw-open" disabled={loading||agentBusy||nativeWorking} onClick={()=>void saveAllNative()}>Save all · {dirty.length}</button>}{nativeRoot&&lastNativePaths.length>0&&<button className="cw-open" disabled={loading||agentBusy||nativeWorking} onClick={()=>void undoNative()}><RotateCcw size={14}/> Undo {lastNativePaths.length>1?lastNativePaths.length:''}</button>}<IconButton label="Export workspace ZIP" onClick={exportWorkspace} disabled={!files.length||agentBusy||nativeWorking}><Download size={17}/></IconButton><button className="cw-open" disabled={loading||agentBusy||nativeWorking} onClick={openNative}><FolderPlus size={16}/>{loading?'Reading…':'Open folder'}</button><IconButton label={terminal?'Hide terminal':'Show terminal'} onClick={()=>setTerminal(v=>!v)}><Terminal size={17}/></IconButton><IconButton label={right?'Hide agent':'Show agent'} onClick={()=>setRight(v=>!v)}>{right?<PanelRightClose size={17}/>:<PanelRightOpen size={17}/>}</IconButton><IconButton label="Workspace layout" active={layoutOpen} onClick={()=>setLayoutOpen(v=>!v)}><SlidersHorizontal size={17}/></IconButton></div></div>
 {layoutOpen&&<div className="cw-layout-popover" role="dialog" aria-label="Workspace layout"><div className="cw-layout-head"><strong>Workspace layout</strong><IconButton label="Close layout settings" onClick={()=>setLayoutOpen(false)}><X size={15}/></IconButton></div><div className="cw-layout-toggles"><label><input type="checkbox" checked={left} onChange={e=>setLeft(e.target.checked)}/> Explorer</label><label><input type="checkbox" checked={right} onChange={e=>setRight(e.target.checked)}/> Code chat</label><label><input type="checkbox" checked={terminal} onChange={e=>setTerminal(e.target.checked)}/> Terminal</label><label><input type="checkbox" checked={showHistory} onChange={e=>setShowHistory(e.target.checked)}/> Previous tasks</label><label><input type="checkbox" checked={showRequestLog} onChange={e=>setShowRequestLog(e.target.checked)}/> Request log</label><label><input type="checkbox" checked={showBuildMonitor} onChange={e=>setShowBuildMonitor(e.target.checked)}/> Build Monitor</label><label><input type="checkbox" checked={showReleases} onChange={e=>setShowReleases(e.target.checked)}/> Releases</label><label><input type="checkbox" checked={showHealth} onChange={e=>setShowHealth(e.target.checked)}/> Project Health</label><label><input type="checkbox" checked={showProblems} onChange={e=>setShowProblems(e.target.checked)}/> Problems</label><label><input type="checkbox" checked={showActivity} onChange={e=>setShowActivity(e.target.checked)}/> Activity</label><label><input type="checkbox" checked={memoryOpen} onChange={e=>setMemoryOpen(e.target.checked)}/> Project memory</label><label><input type="checkbox" checked={settingsOpen} onChange={e=>setSettingsOpen(e.target.checked)}/> API settings</label></div><div className="cw-layout-sizes"><label>Explorer width <strong>{panelSizes.left}px</strong><input type="range" min="170" max="360" step="2" value={panelSizes.left} onChange={e=>setPanelSizes(v=>({...v,left:Number(e.target.value)}))}/></label><label>Code chat width <strong>{panelSizes.right}px</strong><input type="range" min="260" max="520" step="2" value={panelSizes.right} onChange={e=>setPanelSizes(v=>({...v,right:Number(e.target.value)}))}/></label><label>Terminal height <strong>{panelSizes.terminal}px</strong><input type="range" min="110" max="360" step="2" value={panelSizes.terminal} onChange={e=>setPanelSizes(v=>({...v,terminal:Number(e.target.value)}))}/></label></div><button className="cw-layout-reset" onClick={()=>{setPanelSizes({left:236,right:340,terminal:190});setLeft(true);setRight(true);setTerminal(true);setShowHistory(true);setShowRequestLog(true);setShowBuildMonitor(true);setShowReleases(false);setShowHealth(false);setShowProblems(false);setShowActivity(false)}}>Reset layout</button></div>}
 <div className="cw-main" style={{gridTemplateColumns:`${left?panelSizes.left+'px':'0px'} ${left?'6px':'0px'} minmax(0,1fr) ${right?'6px':'0px'} ${right?panelSizes.right+'px':'0px'}`}}>
 <aside className={'cw-explorer '+(!left?'cw-panel-hidden':'')} style={{width:panelSizes.left}}><div className="cw-panel-title"><span>EXPLORER</span><IconButton label="New local file" onClick={()=>{setCreating(v=>!v);setNewPath('')}}><Plus size={17}/></IconButton></div><label className="cw-search"><Search size={15}/><input placeholder="Find a file" value={query} onChange={e=>setQuery(e.target.value)}/></label>{creating&&<form className="cw-new" onSubmit={createFile}><input autoFocus placeholder="src/main.ts" value={newPath} onChange={e=>setNewPath(e.target.value)}/><button type="submit" aria-label="Create file"><Check size={16}/></button></form>}{root?<div className="cw-root"><FolderOpen size={16}/><strong>{root}</strong><small>{files.length}</small></div>:null}<div className="cw-tree">{tree.map(n=><TreeItem key={n.path} node={n} depth={0} active={active} expanded={treeExpanded} toggle={p=>setExpanded(s=>{const n=new Set(s);n.has(p)?n.delete(p):n.add(p);return n})} open={open}/>)}{!root&&<p className="cw-hint">Open a folder or load a sample project to explore the editor.</p>}{root&&!tree.length&&<p className="cw-hint">No matching text files.</p>}</div><div className="cw-explorer-foot"><GitBranch size={15}/><span>Local workspace</span><small>{dirty.length} changes</small></div></aside>
 {left&&<div className="cw-resizer" role="separator" aria-label="Resize explorer" aria-orientation="vertical" tabIndex={0} onPointerDown={e=>beginResize('left',e)} onPointerMove={moveResize} onPointerUp={endResize} onPointerCancel={endResize} onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();setPanelSizes(v=>({...v,left:Math.max(170,Math.min(360,v.left+(e.key==='ArrowRight'?12:-12)))}))}}}/>}
 <section className="cw-center">
 <div className="cw-tabbar">{tabs.map(p=>{const f=files.find(x=>x.path===p);return <div className={'cw-tab '+(active===p?'active':'')} key={p}><button onClick={()=>open(p)} title={p}><FileCode2 size={14}/><span>{p.split('/').at(-1)}</span>{f&&(f.created||f.text!==f.original)&&<i className="cw-dirty"/>}</button><IconButton label={'Close '+p} onClick={()=>close(p)}><X size={13}/></IconButton></div>})}</div>
 {selected?<><div className="cw-editorbar"><div className="cw-path">{active.split('/').map((p,i,a)=><span key={i}>{p}{i<a.length-1&&<ChevronRight size={12}/>}</span>)}</div><div className="cw-views">{!nativeRoot&&<><IconButton label="Rename local file" onClick={()=>{setRenamePath(active);setRenaming(true)}} disabled={agentBusy||nativeWorking}><SquarePen size={14}/></IconButton><IconButton label="Remove local file" onClick={removeDraft} disabled={agentBusy||nativeWorking}><Trash2 size={14}/></IconButton></>}{(['Editor','Changes','Preview'] as const).map(v=><button disabled={v==='Preview'&&!/\.html?$/i.test(active)} key={v} className={view===v?'active':''} onClick={()=>setView(v)}>{v}</button>)}{nativeRoot&&<button disabled={nativeWorking||agentBusy||selected.loaded===false} onClick={saveNative}>Save</button>}{nativeRoot&&<IconButton label="Delete project file (backup created)" disabled={nativeWorking||agentBusy||selected.loaded===false} onClick={()=>void deleteNative()}><Trash2 size={14}/></IconButton>}<IconButton label="Copy code" onClick={copy}><Copy size={15}/></IconButton><IconButton label="Export edited file" onClick={()=>{exportText(selected.text,active.split('/').at(-1)!);log('File exported',active)}}><Download size={15}/></IconButton></div></div>
 {renaming&&<form className="cw-rename" onSubmit={renameDraft}><input aria-label="Relative file path" value={renamePath} onChange={e=>setRenamePath(e.target.value)} autoFocus/><button type="submit">Rename</button><IconButton label="Cancel rename" onClick={()=>setRenaming(false)}><X size={15}/></IconButton></form>}{selected.loaded===false?<div className="cw-welcome"><p>File not loaded</p><button className="primary" disabled={nativeWorking||agentBusy} onClick={()=>readNative(active)}>Read file</button></div>:view==='Editor'?<div className="cw-editor"><div className="cw-gutter" ref={gutter} aria-hidden>{selected.text.split('\n').map((_,i)=><div key={i}>{i+1}</div>)}</div><textarea ref={editorRef} key={active} aria-label={'Edit '+active} readOnly={agentBusy||nativeWorking} spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap="off" value={selected.text} onChange={e=>edit(e.target.value)} onScroll={e=>{if(gutter.current)gutter.current.scrollTop=e.currentTarget.scrollTop}} onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();if(nativeRoot)void saveNative();else if(selected){exportText(selected.text,active.split('/').at(-1)!);log('File exported',active)}return}if(e.key==='Tab'&&!agentBusy&&!nativeWorking){e.preventDefault();const el=e.currentTarget,start=el.selectionStart,end=el.selectionEnd;edit(el.value.slice(0,start)+'  '+el.value.slice(end));requestAnimationFrame(()=>el.setSelectionRange(start+2,start+2))}}}/></div>:view==='Changes'?<div className="cw-changes"><div className="cw-changes-title"><GitCompare size={19}/><span>{selected.created?'New file':selected.text!==selected.original?'Modified file':'No changes'}</span><button disabled={!selected.created&&selected.text===selected.original} onClick={revert}>Discard changes</button></div><div className="cw-diff"><section><h3>Original</h3><pre>{selected.original||'(empty)'}</pre></section><section><h3>Current draft</h3><pre>{selected.text||'(empty)'}</pre></section></div></div>:<div className="cw-preview"><div>Isolated HTML preview · external resources blocked</div><iframe title={'Preview '+active} sandbox="allow-scripts" srcDoc={safePreview}/></div>}</>:<div className="cw-welcome"><div className="cw-welcome-icon"><Code2 size={37}/></div><p className="cw-kicker">MYTHOS CODE</p><h1>Build in your own space.</h1><p>Bring your project, explore its files and shape your next idea.</p><div><button className="primary" disabled={loading} onClick={openNative}><FolderOpen size={18}/> Open folder</button><button className="cw-secondary" onClick={()=>{if(!agentBusy&&!nativeWorking&&confirmReplace()){setNativeRoot(false);replaceWorkspace(sample.map(f=>({...f})),'mythic-studio')}}}>Try sample project <ChevronRight size={16}/></button></div><small>Local editor preview · Native app required for actual agent tools</small></div>}

 {(showBuildMonitor||showReleases||showHealth||showProblems||showActivity)&&<div className="cw-tool-windows">
 {showBuildMonitor&&<section className="cw-tool-window"><header><strong>BUILD MONITOR</strong><button type="button" onClick={()=>setShowBuildMonitor(false)}>Hide</button></header>{buildRun?<><div className="cw-tool-status"><i className={buildRun.status}/><span><strong>{buildRun.status==='running'?'Build in progress':buildRun.status==='success'?'Build completed':'Build failed'}</strong><small>{buildRun.recipe.replaceAll('_',' ')} · {buildRun.status==='running'?buildElapsed:buildRun.elapsed}s · local process</small></span></div><pre>{buildRun.output.slice(-10000)||'Waiting for build output…'}</pre></>:<p>No build has been started in this session.</p>}</section>}
 {showReleases&&<section className="cw-tool-window"><header><strong>RELEASES</strong><button type="button" onClick={()=>void refreshReleases()} disabled={!nativeRoot}>Refresh</button><button type="button" onClick={()=>setShowReleases(false)}>Hide</button></header>{!nativeRoot?<p>Open a native project to inspect its Releases folder.</p>:releaseItems.length?<div className="cw-release-list">{releaseItems.map(item=><div key={item.name}><span><strong>{item.name}</strong><small>{item.kind.toUpperCase()} · {formatBytes(item.size)} · {item.modified?new Date(item.modified*1000).toLocaleString():'date unavailable'}</small></span></div>)}</div>:<p>No exported artifacts yet. Releases is created automatically before the next build.</p>}</section>}
 {showHealth&&<section className="cw-tool-window"><header><strong>PROJECT HEALTH</strong><button type="button" onClick={()=>setShowHealth(false)}>Hide</button></header><div className="cw-health-grid"><div><small>Workspace</small><strong>{nativeRoot?'Native project connected':'Preview only'}</strong></div><div><small>Detected stack</small><strong>{detectedStack}</strong></div><div><small>Java build setup</small><strong>{files.some(f=>/pom\.xml$/i.test(f.path))?'Maven':files.some(f=>/build\.gradle(?:\.kts)?$/i.test(f.path))?'Gradle':'Not detected'}</strong></div><div><small>JDK requirement</small><strong>{files.some(f=>/\.java$/i.test(f.path))?'Required · checked when build starts':'No Java sources detected'}</strong></div><div><small>Project files</small><strong>{files.length}</strong></div><div><small>Unsaved changes</small><strong>{dirty.length}</strong></div></div><p>Toolchain availability is verified by the actual build result; Mythos Code will not install a JDK or build tool without permission.</p></section>}
 {showProblems&&<section className="cw-tool-window"><header><strong>PROBLEMS</strong><button type="button" onClick={()=>setShowProblems(false)}>Hide</button></header>{buildRun?.status==='failed'?<><p>Latest build error · press Tab in Code Chat to attach it to your next message.</p><pre>{(errorSuggestion||buildRun.output).slice(-10000)}</pre></>:<p>No build errors recorded.</p>}</section>}
 {showActivity&&<section className="cw-tool-window"><header><strong>ACTIVITY</strong><button type="button" onClick={()=>setShowActivity(false)}>Hide</button></header>{events.length?<div className="cw-activity-list">{events.slice(0,8).map(item=><div key={item.id}><strong>{item.title}</strong><small>{item.detail}</small></div>)}</div>:<p>No activity yet.</p>}</section>}
 </div>}
  <section className={'cw-terminal '+(!terminal?'cw-panel-hidden':'')} style={{height:panelSizes.terminal}}><div className="cw-panel-title"><span><Terminal size={15}/> TERMINAL <small>{nativeRoot?'Approved build recipes':'Local commands only'}</small></span><div><IconButton label="Clear terminal" onClick={()=>setLines([])}><Trash2 size={14}/></IconButton><IconButton label="Close terminal" onClick={()=>setTerminal(false)}><X size={16}/></IconButton></div></div>{nativeRoot&&<div className="cw-buildbar"><label>Build & test <select value={recipe} onChange={e=>setRecipe(e.target.value)}>{provider.buildRecipes.map(x=><option key={x} value={x}>{x.replaceAll('_',' ')}</option>)}</select></label><button disabled={agentBusy||nativeWorking||!nativeRoot} onClick={()=>void runLocalBuild(recipe)}><Play size={13}/> Run build</button></div>}{buildRun&&<div className={"cw-build-monitor "+buildRun.status}><span className="cw-build-indicator"/><div><strong>{buildRun.status==="running"?"Building":buildRun.status==="success"?"Build succeeded":"Build failed"}</strong><small>{buildRun.recipe.replaceAll("_"," ")} · {buildRun.status==="running"?buildElapsed+"s":buildRun.elapsed+"s"} · local runner, no Gemini calls{buildRun.status==='running'&&buildRun.output?' · '+buildRun.output.split('\n').at(-1)?.slice(0,100):''}</small></div><button onClick={()=>setTerminal(true)}>Output</button><button aria-label="Dismiss build status" onClick={()=>setBuildRun(null)} disabled={buildRun.status==="running"}><X size={14}/></button></div>}<div className="cw-console" ref={consoleRef}>{lines.map((l,i)=><div key={i} className={l.startsWith('> ')?'command':''}>{l}</div>)}</div><form className="cw-command" onSubmit={execute}><span>›</span><input aria-label="Local command" value={command} onChange={e=>setCommand(e.target.value)} placeholder="help" autoComplete="off"/><button type="submit">Run local</button></form></section>{!terminal&&buildRun&&<div className={"cw-build-monitor "+buildRun.status} style={{margin:'8px 12px',padding:12,borderRadius:10,border:'1px solid var(--border,#3a3a3a)',display:'flex',alignItems:'center',gap:10}}><span className="cw-build-indicator"/><div style={{flex:1,minWidth:0}}><strong>{buildRun.status==="running"?"Building":buildRun.status==="success"?"Build succeeded":"Build failed"}</strong><small style={{display:'block',opacity:.7}}>{buildRun.recipe.replaceAll("_"," ")} · {buildRun.status==="running"?buildElapsed+"s":buildRun.elapsed+"s"} · local Runner</small></div><button type="button" onClick={()=>setTerminal(true)}>Show output</button><button type="button" aria-label="Dismiss build status" onClick={()=>setBuildRun(null)} disabled={buildRun.status==="running"}><X size={14}/></button></div>}
 </section>
 {right&&<div className="cw-resizer" role="separator" aria-label="Resize code chat" aria-orientation="vertical" tabIndex={0} onPointerDown={e=>beginResize('right',e)} onPointerMove={moveResize} onPointerUp={endResize} onPointerCancel={endResize} onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();setPanelSizes(v=>({...v,right:Math.max(260,Math.min(520,v.right+(e.key==='ArrowLeft'?12:-12)))}))}}}/>}
 <aside className={'cw-agent '+(!right?'cw-panel-hidden':'')} style={{width:panelSizes.right}}><div className="cw-panel-title"><span>CODE CHAT</span><span className="cw-offline"><i/> {agentBusy?'Request running':geminiAccounts.length?'Gemini ready':'API key required'}</span></div>
 <div className="cw-session-bar"><select aria-label="Code session" value={sessionId} disabled={agentBusy} onChange={e=>{setSessionId(e.target.value);setEvents([]);setAgentActivity('');setPendingQuestions([]);setQuestionAnswers({});setQuestionOrigin('')}}>{sessions.map(x=><option key={x.id} value={x.id}>{x.title}</option>)}</select><label style={{display:'flex',alignItems:'center',gap:5,fontSize:11,color:'var(--muted,#999)',whiteSpace:'nowrap'}}>Access<select aria-label="Permission mode" value={policy} disabled={agentBusy||nativeWorking} onChange={e=>void selectPolicy(e.target.value as provider.Policy)} style={{maxWidth:126,padding:'6px 7px',fontSize:12}}><option value="always">Ask everything</option><option value="important">Ask important</option><option value="full">Full access</option></select></label><IconButton label="New Code session" onClick={()=>startSession()} disabled={agentBusy}><Plus size={17}/></IconButton><IconButton label={memoryEnabled?"Project memory":"Code Memory is disabled"} disabled={!memoryEnabled} onClick={()=>setMemoryOpen(v=>!v)}><Layers size={16}/></IconButton><IconButton label="Gemini API settings" onClick={()=>setSettingsOpen(v=>!v)}><SlidersHorizontal size={16}/></IconButton></div>
 {memoryOpen&&memoryEnabled&&<div className="cw-memory"><label>Persistent project summary<textarea maxLength={12000} value={projectMemories[root]??''} disabled={!root||agentBusy} onChange={e=>setProjectMemories(v=>({...v,[root]:e.target.value}))} placeholder="Project purpose, architecture, key decisions and recent progress"/></label><label>Session notes<textarea maxLength={8000} value={currentSession.memory} disabled={agentBusy} onChange={e=>updateSession(sessionId,s=>({...s,memory:e.target.value}))} placeholder="Notes for this Code chat"/></label></div>}
 {settingsOpen&&<div className="cw-gemini-settings"><div className="cw-panel-title"><span>GEMINI API & CODE POLICY</span><button onClick={()=>setSettingsOpen(false)}>Close</button></div>
 <label>API account<select value={geminiAccount} onChange={e=>setGeminiAccount(e.target.value)}><option value="">Choose account</option>{geminiAccounts.map(a=><option key={a} value={a}>{a}</option>)}</select></label>
 <form onSubmit={saveGeminiKey}><input aria-label="Account name" placeholder="Account name (e.g. Personal)" value={keyName} onChange={e=>setKeyName(e.target.value)}/><input aria-label="Google Gemini API key" type="password" autoComplete="off" placeholder="Paste Gemini API key" value={keyValue} onChange={e=>setKeyValue(e.target.value)}/><button type="submit" disabled={!keyName.trim()||!keyValue.trim()}>Save key securely</button></form>
 {geminiAccounts.map(a=><div className="cw-key-row" key={a}><span>{a}</span><button onClick={()=>void removeGeminiKey(a)}>Remove</button></div>)}
 <button type="button" disabled={!geminiAccount||modelCheckBusy} onClick={async()=>{setModelCheckBusy(true);setModelCheckComplete(false);setModelMetadata([]);setModelCheckMessage('Checking model access…');try{const result=await provider.inspectGeminiModels(geminiAccount);setModelMetadata(result.models);setModelCheckComplete(true);setModelCheckMessage(result.models.filter(m=>m.supportsGenerateContent).length+' of 3 supported models list generateContent for this API key.')}catch(e){setModelCheckComplete(true);setModelCheckMessage('Could not verify model access: '+String(e))}finally{setModelCheckBusy(false)}}}>{modelCheckBusy?'Checking…':'Refresh model access'}</button><small>{modelCheckMessage||'Model availability checks whether this key lists generateContent. Google does not return a per-key thinking-level list; levels follow published model documentation. If a tier is rejected, the API error is shown and never retried.'}</small>
 <button type="button" disabled={!geminiAccount||modelTestBusy||agentBusy||nativeWorking} onClick={()=>void testAllGeminiModels()}>{modelTestBusy?'Testing all models…':'Run live test on all 3 models'}</button>
 <small>{modelTestMessage||'Live diagnostic: one model-list request plus up to three tiny generateContent requests. This uses API quota but does not change your Code request counter.'}</small>
 {modelTestResults.length>0&&<div className="cw-model-test-results">{modelTestResults.map(item=><div className="cw-key-row" key={item.model}><span><strong>{item.model}</strong><small>{item.message}{item.modelVersion?' · '+item.modelVersion:''}</small></span><strong style={{color:item.success?'#5bb98b':'#d97757'}}>{item.success?'PASS':'FAIL'}</strong></div>)}</div>}
 <label>Local RPM cap per account/model (0 = unlimited)<input type="number" min="0" max="120" value={rpmLimit} onChange={e=>setRpmLimit(Math.max(0,Math.min(120,Number(e.target.value)||0)))}/></label>
 <label>Mythos Code daily cap for {geminiModel} (0 = off)<input type="number" min="0" max="10000" value={modelDailyCaps[geminiModel]??defaultDailyCap(geminiModel)} onChange={e=>setModelDailyCaps(old=>({...old,[geminiModel]:Math.max(0,Math.min(10000,Number(e.target.value)||0))}))}/></label>
 <small>Local protective limits, not guaranteed Google quotas: Hydrogen 20, Flash 3.8 20, Flash-Lite 200 by default. Your actual Google project quota may differ and is managed in AI Studio. Counters are separate by account and model; each clarification answer Send increments the same model counter by one.</small>
 <div className="cw-permission-setting" style={{borderTop:'1px solid var(--border,#383838)',paddingTop:10,marginTop:10,display:'grid',gap:8}}>
  <label style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12}}><span><strong>Interactive clarification questions</strong><small style={{display:'block',opacity:.7}}>Allow Gemini to ask up to three important questions with options and custom answers.</small></span><input type="checkbox" checked={allowQuestions} disabled={policy==='full'} aria-label="Enable clarification questions" onChange={e=>setAllowQuestions(e.target.checked)}/></label>
  <small>Each answer batch is a separate Gemini Send and costs one additional request. The question cards themselves are returned inside the original response and do not make a hidden request. Full Access always suppresses questions.</small>
 </div>
 <label>Extra system prompt instructions (optional)<textarea rows={5} maxLength={5000} value={systemPromptExtra} onChange={e=>setSystemPromptExtra(e.target.value)} placeholder="Extra project-specific behavior. Safety and workspace permission rules remain above these instructions."/></label>
 <small>Mythos Code builds the system prompt from the selected permission mode, question setting, workspace rules and these additions. The model has no tools or direct file access; the app makes one generateContent call per Send.</small>
 <small>API keys are stored in the operating-system credential store. Local request counts use midnight Pacific reset; Google may apply additional project-level limits.</small>
 </div>}
 
 <div className="cw-gemini-selectors">
  <label>Model<select value={geminiModel} disabled={agentBusy||!modelCheckComplete} onChange={e=>{setGeminiModel(e.target.value);setGeminiEffort(defaultModelEffort(e.target.value))}}>{provider.geminiModels.map(m=><option key={m.id} value={m.id} disabled={modelCheckComplete&&!modelMetadata.some(item=>item.name==='models/'+m.id&&item.supportsGenerateContent)}>{m.name}{modelCheckComplete&&!modelMetadata.some(item=>item.name==='models/'+m.id&&item.supportsGenerateContent)?' · unavailable':''}</option>)}</select></label>
  <label className="cw-effort-slider"><span>Thinking <strong>{geminiEffort}</strong></span><RangeControl label="Thinking level" max={Math.max(0,effortOptions.length-1)} value={effortIndex} valueText={geminiEffort} disabled={agentBusy||!modelCheckComplete||!selectedGeminiMetadata?.supportsGenerateContent||effortOptions.length<2} onChange={v=>setGeminiEffort(effortOptions[v]??effortOptions[0])}/><small><span>{effortOptions[0]}</span><span>{effortOptions.at(-1)}</span></small></label>
  <label>Account<select value={geminiAccount} disabled={!geminiAccounts.length||agentBusy} onChange={e=>setGeminiAccount(e.target.value)}>{geminiAccounts.length?geminiAccounts.map(a=><option key={a} value={a}>{a}</option>):<option value="">Add key in settings</option>}</select></label>
 </div>
 <div className="cw-agent-scroll">{remoteTask&&<div className="cw-remote-request"><strong>Task from paired phone</strong><p>{remoteTask.task}</p><div><button disabled={agentBusy||nativeWorking||loading} onClick={approveRemote}>Approve task</button><button onClick={()=>onRemoteDecision('Declined on PC.')}>Decline</button></div></div>}
 <div className="cw-agent-intro"><div className="cw-agent-icon"><Code2 size={25}/></div><h2>Work with your project.</h2><p>{root?'One Send = one Gemini request. Relevant files are searched only inside this project; policy controls automatic or confirmed changes.':'Open or import a project folder to start.'}</p></div>
 {showHistory&&(currentSession.history??[]).map((turn,i)=><div className="cw-history-turn" key={i}><div className="cw-task"><small>PREVIOUS TASK</small><p>{turn.task}</p></div>{turn.answer&&<RichMessage text={turn.answer}/>}</div>)}
 {tasks.length>0&&<div className="cw-task"><small>LAST TASK</small><p>{tasks.at(-1)}</p></div>}
 {agentAnswer&&<div className="cw-task"><small>GEMINI RESPONSE</small><RichMessage text={agentAnswer} streaming={agentBusy}/></div>}
 {pendingSummary&&<div className="cw-task"><small>PROJECT SUMMARY · UPDATED</small><p>{pendingSummary}</p></div>}
 {pendingQuestions.length>0&&<section className="cw-clarifications" style={{border:'1px solid var(--border,#393939)',borderRadius:12,padding:14,margin:'12px 0',display:'grid',gap:12}}><div><strong>Gemini needs clarification</strong><small style={{display:'block',opacity:.7,marginTop:4}}>Answer any or all questions. Sending your answers uses one Gemini request.</small></div>{pendingQuestions.map(q=><div className="cw-clarification" key={q.id} style={{display:'grid',gap:7}}><strong>{q.prompt}</strong>{q.options.map(option=><button type="button" key={option} aria-pressed={questionAnswers[q.id]===option} onClick={()=>setQuestionAnswers(v=>({...v,[q.id]:option}))} style={{textAlign:'left',padding:9,borderRadius:8,border:'1px solid var(--border,#444)',background:questionAnswers[q.id]===option?'var(--accent,#d97757)':'transparent',color:questionAnswers[q.id]===option?'#171717':'inherit'}}>{option}</button>)}<textarea value={questionAnswers[q.id]??''} onChange={e=>setQuestionAnswers(v=>({...v,[q.id]:e.target.value}))} placeholder="Or write your own answer…" rows={2}/></div>)}<button type="button" disabled={!pendingQuestions.some(q=>(questionAnswers[q.id]??'').trim())||agentBusy} onClick={submitClarifications}>Send answers · 1 Gemini request</button></section>}
 {recommendedRecipe&&<div className="cw-recommended-run"><div><strong>Suggested local check</strong><small>{recommendedRecipe.replaceAll('_',' ')} · no Gemini request</small></div><button disabled={!nativeRoot||dirty.length>0||pendingChanges.length>0||agentBusy||nativeWorking} onClick={()=>void runLocalBuild(recommendedRecipe)}><Play size={14}/> Run check</button>{pendingChanges.length>0&&<small>Apply proposed changes before running.</small>}{!pendingChanges.length&&dirty.length>0&&<small>Save project changes before running.</small>}</div>}{pendingChanges.length>0&&<div className="cw-pending"><div><strong>Review proposed changes</strong><small>{pendingChanges.length} file operation(s) · not applied</small></div>{pendingChanges.map((change,i)=><details key={change.path+i}><summary><span>{change.action.toUpperCase()}</span>{change.path}</summary><pre>{change.action==='delete'?'This file will be removed from the local draft.':(change.content??'').slice(0,5000)}</pre></details>)}<button disabled={agentBusy||nativeWorking} onClick={applyPendingChanges}>{nativeRoot?'Apply to project':'Apply to workspace drafts'}</button><button className="cw-discard" onClick={()=>{setPendingChanges([]);setPendingSummary('')}}>Discard proposals</button></div>}
 {agentBusy&&<div className="cw-live-activity"><span className="activity-dot"/><span>Waiting for one Gemini response…</span><span className="dots"><i/><i/><i/></span></div>}
 {showRequestLog&&<><div className="cw-activity-title">Request log <span>{events.length}</span></div>{events.length?events.map(e=><details className="cw-event" key={e.id}><summary><Check size={15}/><span>{e.title}</span><ChevronDown size={13}/></summary><p>{e.detail}</p></details>):<p className="cw-hint">Gemini requests and local draft actions appear here.</p>}</>}</div>
 <div className="cw-agent-bottom"><div className="cw-permission"><ShieldCheck size={16}/><span><strong>Local control</strong><small>Gemini has no direct file or shell access. Local changes and builds run through the selected permission policy.</small></span></div>
 <form onSubmit={queue} className="cw-agent-composer">{errorSuggestion&&<button type="button" className="cw-error-suggestion" onClick={insertBuildError}><span><strong>Build error ready</strong><small>Press Tab to insert it into your message</small></span><kbd>Tab</kbd></button>}<CommandSuggestions value={draft} caret={caret} onChange={v=>{setDraft(v);setCaret(v.length)}} skills={skillList} connectors={connectors}/><textarea ref={composerRef} value={draft} onSelect={e=>setCaret(e.currentTarget.selectionStart)} onChange={e=>{setDraft(e.target.value);setCaret(e.target.selectionStart)}} onKeyDown={e=>{if(e.key==='Tab'&&errorSuggestion){e.preventDefault();insertBuildError();return}if(e.key==='Enter'&&e.shiftKey){e.preventDefault();void runTask(draft.trim(),currentSession)}}} placeholder="Describe the change you want…" aria-label="Code request · Enter for new line, Shift+Enter to send" disabled={agentBusy||taskStarting.current}/><div><span className="cw-model">{provider.geminiModels.find(m=>m.id===geminiModel)?.name??geminiModel}<small>{geminiEffort}</small></span><button type="submit" className="send" aria-label="Send one Gemini request" title="Send one Gemini request" disabled={agentBusy||taskStarting.current||!draft.trim()||!geminiAccount||!root||!modelCheckComplete||!selectedGeminiMetadata?.supportsGenerateContent}><ArrowUp size={19}/></button></div></form><small className="cw-agent-note">{geminiAccount?'Google Gemini API · one request per Send':'Add a Gemini API key in Code settings'} · Enter newline · Shift+Enter send · {errorSuggestion?'Tab inserts build error · ':''}Type / for Skills · @ for Connectors</small></div></aside>
 </div>
 <footer className="cw-status"><span><GitBranch size={13}/> Local</span><span><ShieldCheck size={13}/> {nativeRoot?'Workspace permissions':'Sandbox preview'}</span><span title="Selected Gemini model input context limit">Context {selectedGeminiMetadata?.inputTokenLimit?selectedGeminiMetadata.inputTokenLimit.toLocaleString():'—'}</span><span title="Gemini requests used today">Today {usageRecord.day===pacificDay()?usageRecord.count:0}/{(modelDailyCaps[geminiModel]??defaultDailyCap(geminiModel))||'∞'}</span><span className="cw-status-space"/><span>{dirty.length} changes</span><span>{selected?selected.text.split('\n').length+' lines · UTF-8':'No file selected'}</span></footer>
 <input ref={fileRef} type="file" multiple hidden onChange={importFolder}/><input ref={archiveRef} type="file" multiple hidden onChange={importArchive}/>{notice&&<div className="cw-toast" role="status">{notice}</div>}
 </div>
}
