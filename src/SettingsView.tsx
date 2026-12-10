import * as React from 'react';
import {useState} from 'react';
import AccountPanel from './AccountPanel';
import {CommandSuggestions,MemorySettings,INSTRUCTION_LIMIT} from './ContextPanels';
import {builtinSkills} from './builtinSkills';
import {slug} from './contextTools';
import type {SkillRef as Skill} from './contextTools';
import type {MemoryFile} from './memoryFile';
import {MEMORY_LIMIT} from './memoryFile';
import {models,modelsOf,contextPresets,outputPresets,modelById} from './models';
import type {Provider} from './models';
import {themePalettes,uiScales} from './prefs';
import type {Prefs,Theme,Tone,FontChoice} from './prefs';
import {effectiveWindow} from './contextBudget';
import AgentsSettings from './AgentsSettings';
import {BookOpen,Bot,Check,Code2,Download,FileCode2,Folder,KeyRound,Maximize2,MessageSquare,Pencil,Play,Plus,Sparkles,Trash2,Bell,Sun} from 'lucide-react';

export type SettingsCat='account'|'appearance'|'conversation'|'personalization'|'code'|'agents'|'skills'|'memory'|'notifications'|'data';

export const settingsCategories:{id:SettingsCat;label:string;icon:React.ReactNode;terms:string}[]=[
 {id:'account',label:'Account',icon:<KeyRound size={15}/>,terms:'key gemini nvidia groq provider account'},
 {id:'appearance',label:'Appearance',icon:<Sun size={15}/>,terms:'theme color tone dark light font motion text size scale'},
 {id:'conversation',label:'Conversation',icon:<MessageSquare size={15}/>,terms:'enter send scroll output length context window'},
 {id:'personalization',label:'Personalization',icon:<Sparkles size={15}/>,terms:'style tone friendliness enthusiasm emoji visual headings lists'},
 {id:'code',label:'Code',icon:<Code2 size={15}/>,terms:'code project workspace permissions'},
 {id:'agents',label:'Agents',icon:<Bot size={15}/>,terms:'agents chains commands $ ! code agent text agent reasoning provider model'},
 {id:'skills',label:'Skills',icon:<BookOpen size={15}/>,terms:'skills markdown slash commands compact'},
 {id:'memory',label:'Memory',icon:<Sparkles size={15}/>,terms:'memory instructions notes'},
 {id:'notifications',label:'Notifications',icon:<Bell size={15}/>,terms:'notifications sounds response permission'},
 {id:'data',label:'Data',icon:<Download size={15}/>,terms:'export data artifacts backup'}
];

type ArtifactRow={id:string;label:string;detail:string;open:()=>void};
type SkillRow={name:string;detail:string;onEdit:()=>void;onDelete:()=>void;builtin?:boolean;enabled?:boolean;onToggle?:()=>void};

export type SettingsProps={
 cat:SettingsCat;prefs:Prefs;patch:(p:Partial<Prefs>)=>void;
 accounts:Record<Provider,string[]>;accountProvider:Provider;setAccountProvider:(p:Provider)=>void;accountSelected:string;
 setProviderAccount:(provider:Provider,name:string)=>void;setProviderAccounts:(provider:Provider,list:string[])=>void;
 skills:SkillRow[];builtins:{name:string;what:string}[];skillsPath:string;
 onNewSkill:()=>void;onOpenSkillsFolder:()=>void;
 memory:MemoryFile;onClearMemory:()=>void;onSaveMemory:(text:string)=>void;
 artifacts:ArtifactRow[];onRenameArtifact:(id:string,label:string)=>void;onDeleteArtifact:(id:string)=>void;
 desktopNav:boolean;setDesktopNav:(value:boolean)=>void;
 onOpenCode:()=>void;onTestNotification:()=>void;onPreviewSound:(kind:'response'|'permission')=>void;
 onExport:()=>void;notify:(text:string)=>void;onOpenProvider:(provider?:Provider)=>void;
};

function Seg<T extends string>({value,options,onPick}:{value:T;options:readonly T[];onPick:(v:T)=>void}){
 return <div className="seg">{options.map(option=><button key={option} type="button" className={value===option?'picked':''} aria-pressed={value===option} onClick={()=>onPick(option)}>{option}</button>)}</div>
}
function Row({title,help,children}:{title:string;help?:string;children:React.ReactNode}){
 return <div className="setting-line"><div className="setting-line-text"><strong>{title}</strong>{help&&<small>{help}</small>}</div><div className="setting-line-control">{children}</div></div>
}
function Card({title,help,children,wide=false}:{title?:string;help?:string;children:React.ReactNode;wide?:boolean}){
 return <section className={'settings-card'+(wide?' wide':'')}>{title&&<header className="settings-card-head"><h3>{title}</h3>{help&&<p>{help}</p>}</header>}{children}</section>
}

function ArtifactLine({row,onRename,onDelete}:{row:{id:string;label:string;detail:string;open:()=>void};onRename:(id:string,label:string)=>void;onDelete:(id:string)=>void}){
 const [editing,setEditing]=useState(false);
 const [value,setValue]=useState(row.label);
 if(editing)return <div className="list-row">
  <FileCode2 size={16}/>
  <label className="artifact-name"><input autoFocus value={value} maxLength={80} aria-label="Artifact name" onChange={e=>setValue(e.target.value)} onKeyDown={event=>{if(event.key==='Enter'&&value.trim()){onRename(row.id,value.trim());setEditing(false)}if(event.key==='Escape')setEditing(false)}}/></label>
  <button className="btn primary" disabled={!value.trim()} onClick={()=>{onRename(row.id,value.trim());setEditing(false)}}>Save</button>
  <button className="btn" onClick={()=>setEditing(false)}>Cancel</button>
 </div>;
 return <div className="list-row">
  <FileCode2 size={16}/><span><strong>{row.label}</strong><small>{row.detail}</small></span>
  <button className="icon-sm" aria-label="Rename artifact" title="Rename" onClick={()=>{setValue(row.label);setEditing(true)}}><Pencil size={14}/></button>
  <button className="icon-sm" aria-label="Open artifact" title="Open" onClick={row.open}><Maximize2 size={14}/></button>
  <button className="icon-sm" aria-label="Delete artifact" title="Delete" onClick={()=>onDelete(row.id)}><Trash2 size={14}/></button>
 </div>;
}

const personalization:Record<string,{value:string;note:string}[]>={
 style:[{value:'Default',note:'Balanced: direct answers, plain wording.'},{value:'Professional',note:'Formal and task-focused. No small talk, no emoji unless asked, short status lines.'},{value:'Friendly',note:'Warm openings and encouraging wording, still concise.'},{value:'Concise',note:'Shortest useful answer: conclusions first, few examples.'},{value:'Detailed',note:'Longer answers with reasoning, examples and trade-offs.'}],
 friendliness:[{value:'Less',note:'Reserved tone, no pleasantries.'},{value:'Default',note:'Neutral and polite.'},{value:'More',note:'Warm wording and encouragement.'}],
 enthusiasm:[{value:'Less',note:'Calm, flat delivery.'},{value:'Default',note:'Measured energy.'},{value:'More',note:'Livelier phrasing, more emphasis.'}],
 emoji:[{value:'Never',note:'Plain text only.'},{value:'Sometimes',note:'Emoji only where they add meaning.'},{value:'Often',note:'Frequent emoji in replies.'}],
 visual:[{value:'Standard',note:'Text-first answers.'},{value:'Visual',note:'More tables, diagrams and small interactive blocks.'}],
 headings:[{value:'Less',note:'Short paragraphs, few headings.'},{value:'Default',note:'Headings when the answer has parts.'},{value:'More',note:'Clear sections and lists in most answers.'}]
};

export default function SettingsView(props:SettingsProps){
 const {cat,prefs,patch}=props;
 const [hover,setHover]=useState<Record<string,string>>({});
 const model=modelById(prefs.chatModel);
 const window=effectiveWindow(prefs.contextWindow,model.context);
 const hovered=(key:string,fallback:string)=>hover[key]??fallback;
 const noteFor=(key:string)=>(personalization[key]??[]).find(item=>item.value===hovered(key,String(prefs[('personal'+key[0].toUpperCase()+key.slice(1)) as keyof Prefs]))||'')?.note??'';
 const personalKey=(key:string)=>('personal'+key[0].toUpperCase()+key.slice(1)) as keyof Prefs;
 const renderPersonal=(key:string,label:string,help:string)=>{
  const current=String(prefs[personalKey(key)]??'Default');
  const shown=hovered(key,current);
  const note=(personalization[key]??[]).find(item=>item.value===shown)?.note??'';
  return <Row key={key} title={label} help={help}>
   <div className="personal-control">
    <div className="seg on-hover" onMouseLeave={()=>setHover(old=>{const next={...old};delete next[key];return next})}>
     {(personalization[key]??[]).map(item=><button key={item.value} type="button" className={current===item.value?'picked':''} aria-pressed={current===item.value}
      onMouseEnter={()=>setHover(old=>({...old,[key]:item.value}))} onFocus={()=>setHover(old=>({...old,[key]:item.value}))}
      onClick={()=>patch({[personalKey(key)]:item.value} as Partial<Prefs>)}>{item.value}</button>)}
    </div>
    <p className="personal-note" aria-live="polite">{note||noteFor(key)}</p>
   </div>
  </Row>
 };

 if(cat==='account')return <div className="settings-view">
  <h2 className="settings-title">Account</h2>
  <div className="settings-grid">
   <Card title="Providers" help="Each provider keeps its own keys on this device." wide>
    <AccountPanel providerId={props.accountProvider} accounts={props.accounts[props.accountProvider]} selected={props.accountSelected}
     model={modelsOf(props.accountProvider)[0]?.id??prefs.chatModel} onProvider={props.setAccountProvider}
     onSelect={name=>props.setProviderAccount(props.accountProvider,name)}
     onAccountsChange={list=>props.setProviderAccounts(props.accountProvider,list)}/>
   </Card>
   <Card title="How keys are used" help="Chat and Code share the same saved keys.">
    <p className="settings-note">Chat switches provider with the model. Code sends structured file changes, so it prefers Gemini but also works with NVIDIA and Groq.</p>
   </Card>
  </div>
 </div>;

 if(cat==='appearance')return <div className="settings-view">
  <h2 className="settings-title">Appearance</h2>
  <div className="settings-grid">
   <Card title="Theme" help="Three palettes with one neutral structure. The font is chosen separately below.">
    <div className="swatches">{(['Mythos','Claude','Codex'] as Theme[]).map(theme=>
     <button key={theme} className={'swatch'+(prefs.theme===theme?' picked':'')} onClick={()=>patch({theme})} aria-pressed={prefs.theme===theme}>
      <i aria-hidden>{themePalettes[theme].map(color=><b key={color} style={{background:color}}/>)}</i>{theme}{prefs.theme===theme&&<Check size={13}/>}
     </button>)}
    </div>
   </Card>
   <Card title="Type and size">
    <Row title="Tone" help="Dark, light, or follow the system"><Seg value={prefs.tone} options={['Dark','Light','System'] as Tone[]} onPick={tone=>patch({tone})}/></Row>
    <Row title="Font" help="Interface typeface"><Seg value={prefs.fontFamily} options={['System','Serif','Mono'] as FontChoice[]} onPick={fontFamily=>patch({fontFamily})}/></Row>
    <Row title="Text size" help="Message text"><div className="range"><input type="range" min={14} max={22} value={prefs.fontSize} aria-label="Text size" onChange={e=>patch({fontSize:Number(e.target.value)})}/><output>{prefs.fontSize}px</output></div></Row>
    <Row title="Interface scale" help="100% is the default"><div className="seg">{uiScales.map(value=><button key={value} type="button" className={prefs.uiScale===value?'picked':''} aria-pressed={prefs.uiScale===value} onClick={()=>patch({uiScale:value})}>{value}%</button>)}</div></Row>
   </Card>
   <Card title="Window">
    <Row title="Animations" help="Transitions and motion"><button type="button" role="switch" aria-checked={prefs.motion} aria-label="Animations" className={'toggle'+(prefs.motion?' on':'')} onClick={()=>patch({motion:!prefs.motion})}><i/></button></Row>
    <Row title="Sidebar" help="Show the navigation column"><button type="button" role="switch" aria-checked={props.desktopNav} aria-label="Sidebar" className={'toggle'+(props.desktopNav?' on':'')} onClick={()=>props.setDesktopNav(!props.desktopNav)}><i/></button></Row>
   </Card>
  </div>
 </div>;

 if(cat==='conversation')return <div className="settings-view">
  <h2 className="settings-title">Conversation</h2>
  <div className="settings-grid">
   <Card title="Response size">
    <Row title="Output length" help="Maximum tokens in one reply"><div className="seg">{outputPresets.map(value=><button key={value} type="button" className={prefs.outputLength===value?'picked':''} aria-pressed={prefs.outputLength===value} onClick={()=>patch({outputLength:value})}>{value/1024}K</button>)}</div></Row>
    <Row title="Context window" help={`History budget requested from the provider. ${model.name} accepts up to ${model.context.toLocaleString()} tokens.`}><div className="seg">{contextPresets.map(value=><button key={value} type="button" className={prefs.contextWindow===value?'picked':''} aria-pressed={prefs.contextWindow===value} onClick={()=>patch({contextWindow:value})}>{value>=1000000?'1M':value/1024+'K'}</button>)}</div></Row>
    {window.clamped&&<p className="settings-note">This model supports {window.limit.toLocaleString()} tokens, so the request uses that value instead of {prefs.contextWindow.toLocaleString()}.</p>}
   </Card>
   <Card title="Composer">
    <Row title="Enter to send" help={prefs.enterSend?'Shift + Enter adds a line':'Ctrl + Enter sends. Shift + Enter adds a line.'}><button type="button" role="switch" aria-checked={prefs.enterSend} aria-label="Enter to send" className={'toggle'+(prefs.enterSend?' on':'')} onClick={()=>patch({enterSend:!prefs.enterSend})}><i/></button></Row>
    <Row title="Follow response" help="Scroll while the answer arrives"><button type="button" role="switch" aria-checked={prefs.autoScroll} aria-label="Follow response" className={'toggle'+(prefs.autoScroll?' on':'')} onClick={()=>patch({autoScroll:!prefs.autoScroll})}><i/></button></Row>
   </Card>
   <Card title="Shortcuts" wide>
    <div className="settings-shortcuts"><span><kbd>Ctrl</kbd><kbd>K</kbd> Command palette</span><span><kbd>Ctrl</kbd><kbd>B</kbd> Sidebar</span><span><kbd>/</kbd> Skills</span><span><kbd>Esc</kbd> Close panel</span></div>
   </Card>
  </div>
 </div>;

 if(cat==='personalization')return <div className="settings-view">
  <h2 className="settings-title">Personalization</h2>
  <p className="settings-lead">Each option changes how replies are written. Hover or focus an option to see what it does.</p>
  <div className="settings-grid">
   <Card title="Voice">
    {renderPersonal('style','Base style','Overall tone of answers')}
    {renderPersonal('friendliness','Friendliness','How warm the wording is')}
    {renderPersonal('enthusiasm','Enthusiasm','How lively the wording is')}
   </Card>
   <Card title="Format">
    {renderPersonal('emoji','Emoji','How often emoji appear')}
    {renderPersonal('visual','Visual answers','Standard text or more visual structure')}
    {renderPersonal('headings','Headings and lists','How often answers are split into parts')}
   </Card>
  </div>
 </div>;

 if(cat==='code')return <div className="settings-view">
  <h2 className="settings-title">Code</h2>
  <div className="settings-grid">
   <Card title="Workspace" help="Code works inside the project folder that a chat belongs to.">
    <p className="settings-note">A chat created from a project stays in that project. A chat created outside projects has no folder and still answers questions.</p>
    <button className="btn" onClick={props.onOpenCode}><Code2 size={14}/>Open Code</button>
   </Card>
   <Card title="Shared instructions" help="Code uses the same instruction field as Chat.">
    <p className="settings-note">Instructions apply to both modes and stay active when memory is off.</p>
    <button className="btn" onClick={()=>props.notify('Open Settings → Memory to edit instructions.')}>Where to edit</button>
   </Card>
  </div>
 </div>;

 if(cat==='agents')return <AgentsSettings accounts={props.accounts} onOpenAccount={provider=>props.onOpenProvider(provider)} notify={props.notify}/>;

 if(cat==='skills')return <div className="settings-view">
  <h2 className="settings-title">Skills</h2>
  <p className="settings-lead">Skills are Markdown files. The folder is watched, so changes appear without a Refresh button.</p>
  <div className="settings-grid">
   <Card title="Built in" help="Always available in Chat and Code.">
    {props.builtins.map(item=><div className="list-row" key={item.name}><BookOpen size={16}/><span><strong>/{item.name}</strong><small>{item.what}</small></span><span className="badge">Built-in</span></div>)}
   </Card>
   <Card title="Your skills" help={props.skillsPath?props.skillsPath:'Local drafts and Markdown files'}>
    <div className="row-actions">
     <button className="btn" onClick={props.onOpenSkillsFolder}><Folder size={14}/>Open folder</button>
     <button className="btn" onClick={props.onNewSkill}><Plus size={14}/>New skill</button>
    </div>
    {props.skills.map(row=><div className="list-row" key={row.name}>
     <BookOpen size={16}/><span><strong>/{slug(row.name)}</strong><small>{row.detail}</small></span>
     {row.onToggle&&<button className="btn" onClick={row.onToggle}>{row.enabled===false?'Off':'On'}</button>}
     <button className="icon-sm" aria-label={'Edit /'+slug(row.name)} title="Edit" onClick={row.onEdit}><Pencil size={14}/></button>
     <button className="icon-sm" aria-label={'Delete /'+slug(row.name)} title="Delete" onClick={row.onDelete}><Trash2 size={14}/></button>
    </div>)}
    {!props.skills.length&&<p className="empty-note">No skill files yet. Create one, and its name becomes a slash command.</p>}
   </Card>
  </div>
 </div>;

 if(cat==='memory')return <div className="settings-view">
  <h2 className="settings-title">Memory</h2>
  <div className="settings-grid">
   <Card title="Instructions and memory" help={`Instructions always apply and stop at ${INSTRUCTION_LIMIT} characters. Memory notes stop at ${MEMORY_LIMIT}.`} wide>
    <MemorySettings instructions={prefs.instructions} onInstructions={value=>patch({instructions:value.slice(0,INSTRUCTION_LIMIT)})}
     enabled={prefs.memoryEnabled} onEnabled={()=>patch({memoryEnabled:!prefs.memoryEnabled})}
     notes={props.memory.text} onClear={props.onClearMemory}/>
   </Card>
  </div>
 </div>;

 if(cat==='notifications')return <div className="settings-view">
  <h2 className="settings-title">Notifications</h2>
  <div className="settings-grid">
   <Card title="System notifications" help="Shown when the app is in the background.">
    <Row title="Response notifications" help="Alert when a reply or a build finishes">
     <button type="button" role="switch" aria-checked={prefs.replyNotifications} aria-label="Response notifications" className={'toggle'+(prefs.replyNotifications?' on':'')} onClick={()=>{patch({replyNotifications:!prefs.replyNotifications});if(!prefs.replyNotifications)props.onTestNotification()}}><i/></button>
    </Row>
    <Row title="Test notification" help="Check the system permission"><button className="btn" onClick={props.onTestNotification}><Bell size={14}/>Send</button></Row>
   </Card>
   <Card title="Sounds" help="Two short sounds, played once per event.">
    <Row title="Response completed" help="Plays when a reply finishes"><div className="sound-row"><button className="icon-sm" aria-label="Preview response sound" title="Preview" onClick={()=>props.onPreviewSound('response')}><Play size={14}/></button><button type="button" role="switch" aria-checked={prefs.soundReply} aria-label="Response sound" className={'toggle'+(prefs.soundReply?' on':'')} onClick={()=>patch({soundReply:!prefs.soundReply})}><i/></button></div></Row>
    <Row title="Permission requested" help="Plays when the app waits for your approval"><div className="sound-row"><button className="icon-sm" aria-label="Preview permission sound" title="Preview" onClick={()=>props.onPreviewSound('permission')}><Play size={14}/></button><button type="button" role="switch" aria-checked={prefs.soundPermission} aria-label="Permission sound" className={'toggle'+(prefs.soundPermission?' on':'')} onClick={()=>patch({soundPermission:!prefs.soundPermission})}><i/></button></div></Row>
   </Card>
  </div>
 </div>;

 return <div className="settings-view">
  <h2 className="settings-title">Data</h2>
  <div className="settings-grid">
   <Card title="Export" help="Chats, preferences, skills and memory notes.">
    <button className="btn" onClick={props.onExport}><Download size={14}/>Export local data</button>
   </Card>
   <Card title="Artifacts" help="Generated outputs with real files behind them." wide>
    {props.artifacts.length?props.artifacts.map(row=><ArtifactLine key={row.id} row={row} onRename={props.onRenameArtifact} onDelete={props.onDeleteArtifact}/>):<p className="empty-note">Artifacts appear when a generated .html, .apk or .exe file really exists.</p>}
   </Card>
  </div>
 </div>;
}
