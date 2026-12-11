import * as React from 'react';
import {Check,Coins,Download,ExternalLink,FolderOpen,MessageSquare,PlugZap,RefreshCw,ShieldCheck,Sun,Bell} from 'lucide-react';
import type {KiroLink} from './KiroWorkspace';
import * as kiroApi from './kiro';
import {themePalettes,uiScales} from './prefs';
import type {Prefs,Theme,Tone,FontChoice} from './prefs';

export type SettingsCat='kiro'|'appearance'|'conversation'|'notifications'|'data';

export const settingsCategories:{id:SettingsCat;label:string;icon:React.ReactNode;terms:string}[]=[
 {id:'kiro',label:'Kiro',icon:<PlugZap size={15}/>,terms:'kiro cli acp connect path version sign in login credits agent'},
 {id:'appearance',label:'Appearance',icon:<Sun size={15}/>,terms:'theme color tone dark light font motion text size scale'},
 {id:'conversation',label:'Conversation',icon:<MessageSquare size={15}/>,terms:'enter send scroll activity activity log files'},
 {id:'notifications',label:'Notifications',icon:<Bell size={15}/>,terms:'notifications sounds response permission'},
 {id:'data',label:'Data',icon:<Download size={15}/>,terms:'export data backup trace log'}
];

export type SettingsProps={
 cat:SettingsCat;prefs:Prefs;patch:(patch:Partial<Prefs>)=>void;
 kiro:KiroLink;notify:(text:string)=>void;
};

function Seg<T extends string>({value,options,onPick}:{value:T;options:readonly T[];onPick:(value:T)=>void}){
 return <div className="seg">{options.map(option=><button key={option} type="button" className={value===option?'picked':''} aria-pressed={value===option} onClick={()=>onPick(option)}>{option}</button>)}</div>
}
function Row({title,help,children}:{title:string;help?:string;children:React.ReactNode}){
 return <div className="setting-line"><div className="setting-line-text"><strong>{title}</strong>{help&&<small>{help}</small>}</div><div className="setting-line-control">{children}</div></div>
}
function Card({title,help,children,wide=false}:{title?:string;help?:string;children:React.ReactNode;wide?:boolean}){
 return <section className={'settings-card'+(wide?' wide':'')}>{title&&<header className="settings-card-head"><h3>{title}</h3>{help&&<p>{help}</p>}</header>}{children}</section>
}
function Toggle({label,on,onChange}:{label:string;on:boolean;onChange:()=>void}){
 return <button type="button" role="switch" aria-checked={on} aria-label={label} className={'toggle'+(on?' on':'')} onClick={onChange}><i/></button>
}

export default function SettingsView({cat,prefs,patch,kiro,notify}:SettingsProps){
 const [path,setPath]=React.useState(prefs.kiroPath);
 const connection=kiro.connection;

 if(cat==='kiro')return <div className="settings-view">
  <h2 className="settings-title">Kiro</h2>
  <p className="settings-lead">Mythos Kiro is a client for the official Kiro CLI. The CLI keeps your sign-in and does the work; the app shows what it does.</p>
  <div className="settings-grid">
   <Card title="Connection" help="The app starts kiro-cli acp --agent-engine=v3 and speaks JSON-RPC 2.0 over stdio." wide>
    <div className="kiro-status">
     <i className={connection?.running?'dot on':'dot'}/>
     <div className="kiro-status-text">
      <strong>{connection?.running?'Connected':kiro.detected?.found?'Kiro CLI found, not connected':'Kiro CLI not found'}</strong>
      <small>{connection
       ?`${connection.path} · ${connection.version||'version unknown'} · ${connection.authenticated?'signed in':'signed out'}`
       :kiro.detected?.found?`${kiro.detected.path} · ${kiro.detected.version}`:'Install Kiro CLI, then connect it here.'}</small>
     </div>
     {connection?.running
      ?<button className="btn" onClick={()=>void kiro.disconnect()} disabled={kiro.busy}>Disconnect</button>
      :<button className="btn primary" onClick={()=>void kiro.connect(prefs.kiroPath||undefined)} disabled={kiro.busy}>{kiro.busy?'Connecting…':'Connect'}</button>}
     <button className="btn" onClick={()=>void kiro.refresh()} disabled={kiro.busy}><RefreshCw size={13}/>Find again</button>
    </div>
    {!kiroApi.kiroNative&&<p className="settings-note">The Kiro CLI bridge works in the desktop app. This browser window cannot start the CLI process.</p>}
    {!!kiro.error&&kiroApi.kiroNative&&<p className="msg-error" role="alert">{kiro.error}</p>}
    {!kiro.detected?.found&&<p className="settings-note">Install command and first steps: kiro.dev/docs/cli/setup. Then run <code>kiro-cli login</code> once.</p>}
    <Row title="Kiro CLI path" help="Leave empty to search PATH and the usual install folders.">
     <div className="kiro-path">
      <input value={path} onChange={event=>setPath(event.target.value)} placeholder="C:\\Users\\you\\.local\\bin\\kiro-cli.exe" aria-label="Kiro CLI path" spellCheck={false}/>
      <button className="btn" onClick={()=>{patch({kiroPath:path.trim()});notify(path.trim()?'Path saved. Press Connect.':'The app searches for Kiro CLI.')}}>Save</button>
     </div>
    </Row>
    <Row title="Sign in" help="Asks Kiro to run its own sign-in. The app never reads or stores your token.">
     <button className="btn" onClick={()=>void kiro.signIn()} disabled={kiro.busy}>Sign in to Kiro</button>
    </Row>
    {connection?.loadSession===false&&<p className="settings-note">This Kiro CLI version reports <code>loadSession: false</code>, so old tasks cannot be restored inside Kiro. Each new task after a restart starts a fresh Kiro session.</p>}
   </Card>
   <Card title="Credits" help="Reported by Kiro for each turn.">
    <p className="settings-note">Kiro reports spending in its turn summaries, in credits. The app adds it up per turn and per session, and shows the real number. It does not estimate credits from tokens. The credit rate of each model is next to its name in the model menu.</p>
    <div className="kiro-credit-row"><Coins size={14}/><span>{connection?.running?'Waiting for the next task':'Not connected'}</span></div>
   </Card>
   <Card title="What the app does not do">
    <p className="settings-note">The app does not read or copy Kiro credentials, does not guess model lists and does not invent permission options. Kiro sends those values, or they are absent.</p>
   </Card>
  </div>
 </div>;

 if(cat==='appearance')return <div className="settings-view">
  <h2 className="settings-title">Appearance</h2>
  <div className="settings-grid">
   <Card title="Theme" help="Three palettes with one neutral structure.">
    <div className="swatches">{(['Mythos','Claude','Codex'] as Theme[]).map(theme=>
     <button key={theme} className={'swatch'+(prefs.theme===theme?' picked':'')} onClick={()=>patch({theme})} aria-pressed={prefs.theme===theme}>
      <i aria-hidden>{themePalettes[theme].map(color=><b key={color} style={{background:color}}/>)}</i>{theme}{prefs.theme===theme&&<Check size={13}/>}
     </button>)}
    </div>
   </Card>
   <Card title="Type and size">
    <Row title="Tone" help="Dark, light, or follow the system"><Seg value={prefs.tone} options={['Dark','Light','System'] as Tone[]} onPick={tone=>patch({tone})}/></Row>
    <Row title="Font" help="Interface typeface"><Seg value={prefs.fontFamily} options={['System','Serif','Mono'] as FontChoice[]} onPick={fontFamily=>patch({fontFamily})}/></Row>
    <Row title="Text size" help="Message text"><div className="range"><input type="range" min={14} max={22} value={prefs.fontSize} aria-label="Text size" onChange={event=>patch({fontSize:Number(event.target.value)})}/><output>{prefs.fontSize}px</output></div></Row>
    <Row title="Interface scale" help="100% is the default"><div className="seg">{uiScales.map(value=><button key={value} type="button" className={prefs.uiScale===value?'picked':''} aria-pressed={prefs.uiScale===value} onClick={()=>patch({uiScale:value})}>{value}%</button>)}</div></Row>
   </Card>
   <Card title="Motion">
    <Row title="Animations" help="Transitions and motion"><Toggle label="Animations" on={prefs.motion} onChange={()=>patch({motion:!prefs.motion})}/></Row>
   </Card>
  </div>
 </div>;

 if(cat==='conversation')return <div className="settings-view">
  <h2 className="settings-title">Conversation</h2>
  <div className="settings-grid">
   <Card title="Composer">
    <Row title="Enter to send" help={prefs.enterSend?'Enter sends. Shift + Enter adds a line.':'Shift + Enter adds a line. Press the send button to start.'}><Toggle label="Enter to send" on={prefs.enterSend} onChange={()=>patch({enterSend:!prefs.enterSend})}/></Row>
    <Row title="Follow the answer" help="Scroll while Kiro works"><Toggle label="Follow the answer" on={prefs.autoScroll} onChange={()=>patch({autoScroll:!prefs.autoScroll})}/></Row>
   </Card>
   <Card title="Workspace">
    <Row title="Activity log" help="Show every tool call Kiro reports"><Toggle label="Activity log" on={prefs.showActivity} onChange={()=>patch({showActivity:!prefs.showActivity})}/></Row>
    <Row title="Changed files" help="Show the files Kiro changed in this task"><Toggle label="Changed files" on={prefs.showFiles} onChange={()=>patch({showFiles:!prefs.showFiles})}/></Row>
   </Card>
  </div>
 </div>;

 if(cat==='notifications')return <div className="settings-view">
  <h2 className="settings-title">Notifications</h2>
  <div className="settings-grid">
   <Card title="Sounds" help="Two short sounds, played once per event.">
    <Row title="Task finished" help="Plays when Kiro ends a task"><Toggle label="Task sound" on={prefs.soundReply} onChange={()=>patch({soundReply:!prefs.soundReply})}/></Row>
    <Row title="Permission requested" help="Plays when Kiro waits for your choice"><Toggle label="Permission sound" on={prefs.soundPermission} onChange={()=>patch({soundPermission:!prefs.soundPermission})}/></Row>
   </Card>
   <Card title="System notifications" help="Reserved for task completion alerts.">
    <Row title="Task notifications" help="Show a system alert when a task ends"><Toggle label="Task notifications" on={prefs.replyNotifications} onChange={()=>patch({replyNotifications:!prefs.replyNotifications})}/></Row>
   </Card>
  </div>
 </div>;

 return <div className="settings-view">
  <h2 className="settings-title">Data</h2>
  <div className="settings-grid">
   <Card title="Local data" help="Tasks, projects and preferences stay on this computer.">
    <div className="row-actions">
     <button className="btn" onClick={()=>{
      const data={prefs,tasks:localStorage.getItem('mythokiro.workspace.v1')};
      const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
      const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='mythos-kiro-export.json';a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);notify('Export saved.');
     }}><Download size={14}/>Export local data</button>
     <button className="btn" onClick={()=>{void kiroApi.tracePath().then((result:{path:string})=>notify('ACP trace: '+result.path)).catch(()=>notify('The ACP trace is available in the desktop app.'))}}><ExternalLink size={14}/>Show ACP trace path</button>
    </div>
    <p className="settings-note">The ACP trace holds every JSON-RPC frame the app sent and received. It has no credentials.</p>
   </Card>
   <Card title="Privacy">
    <div className="list-row"><ShieldCheck size={16}/><span><strong>Your Kiro account stays in the CLI</strong><small>Mythos Kiro never reads or copies the Kiro token.</small></span></div>
    <div className="list-row"><FolderOpen size={16}/><span><strong>Project files</strong><small>Kiro edits the folder you open, with the permissions the CLI asks you for.</small></span></div>
   </Card>
  </div>
 </div>;
}
