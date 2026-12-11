import * as React from 'react';
import {useEffect,useState} from 'react';
import {Copy,Maximize2,Minus,Search,Settings as SettingsIcon,X} from 'lucide-react';
import {getCurrentWindow} from '@tauri-apps/api/window';
import KiroWorkspace from './KiroWorkspace';
import type {KiroLink} from './KiroWorkspace';
import SettingsView,{settingsCategories} from './SettingsView';
import type {SettingsCat} from './SettingsView';
import Mark from './Mark';
import * as kiro from './kiro';
import {defaultPrefs,migrateTheme} from './prefs';
import type {Prefs} from './prefs';

function load<T,>(key:string,fallback:T):T{try{const value=localStorage.getItem(key);return value?JSON.parse(value) as T:fallback}catch{return fallback}}

function TitleBar(){
 const win=kiro.kiroNative?getCurrentWindow():null;
 const [maximized,setMaximized]=useState(false);
 useEffect(()=>{if(!win)return;let live=true;void win.isMaximized().then(value=>{if(live)setMaximized(value)});const un=win.onResized(()=>{void win.isMaximized().then(value=>{if(live)setMaximized(value)})});return()=>{live=false;void un.then(fn=>fn())}},[win]);
 return <div className="titlebar" data-tauri-drag-region><div className="titlebar-controls">
  <button aria-label="Minimize" title="Minimize" onClick={()=>void win?.minimize()}><Minus size={14}/></button>
  <button aria-label={maximized?'Restore':'Maximize'} title={maximized?'Restore':'Maximize'} onClick={()=>void win?.toggleMaximize()}>{maximized?<Copy size={11}/>:<Maximize2 size={11}/>}</button>
  <button aria-label="Close window" title="Close" className="close" onClick={()=>void win?.close()}><X size={14}/></button>
 </div></div>
}

export default function App(){
 const [prefs,setPrefs]=useState<Prefs>(()=>{
  const stored=load<Partial<Prefs>>('mythokiro.prefs',{});
  return {...defaultPrefs,...stored,theme:migrateTheme(stored.theme),tone:stored.tone??defaultPrefs.tone,uiScale:stored.uiScale??defaultPrefs.uiScale};
 });
 const [page,setPage]=useState<'workspace'|'settings'>('workspace');
 const [cat,setCat]=useState<SettingsCat>('kiro');
 const [search,setSearch]=useState('');
 const [toast,setToast]=useState('');
 const [reduceMotion,setReduceMotion]=useState(()=>matchMedia('(prefers-reduced-motion: reduce)').matches);
 const [systemDark,setSystemDark]=useState(()=>matchMedia('(prefers-color-scheme: dark)').matches);
 const [detected,setDetected]=useState<kiro.DetectResult|null>(null);
 const [connection,setConnection]=useState<kiro.Connection|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');

 const notify=(text:string)=>setToast(text);
 const tone=prefs.tone==='System'?(systemDark?'Dark':'Light'):prefs.tone;

 useEffect(()=>{localStorage.setItem('mythokiro.prefs',JSON.stringify(prefs))},[prefs]);
 useEffect(()=>{const media=matchMedia('(prefers-reduced-motion: reduce)');const change=()=>setReduceMotion(media.matches);media.addEventListener('change',change);return()=>media.removeEventListener('change',change)},[]);
 useEffect(()=>{const media=matchMedia('(prefers-color-scheme: dark)');const change=()=>setSystemDark(media.matches);media.addEventListener('change',change);return()=>media.removeEventListener('change',change)},[]);
 useEffect(()=>{document.documentElement.style.setProperty('--ui-scale',String((prefs.uiScale||100)/100))},[prefs.uiScale]);
 useEffect(()=>{document.documentElement.style.colorScheme=tone.toLowerCase()},[tone,prefs.theme]);
 useEffect(()=>{if(!toast)return;const timer=setTimeout(()=>setToast(''),2600);return()=>clearTimeout(timer)},[toast]);

 const refresh=async()=>{
  if(!kiro.kiroNative){setError('');return}
  try{
   const found=await kiro.detect();
   setDetected(found);
   const current=await kiro.status();
   if(current.running&&current.info)setConnection(current.info);
  }catch(e){setError(kiro.friendlyError(e))}
 };
 const connect=async(path?:string)=>{
  setBusy(true);setError('');
  try{
   const info=await kiro.connect(path??prefs.kiroPath??undefined);
   setConnection(info);
   setDetected(old=>old??{found:true,path:info.path,version:info.version});
   notify(info.authenticated?'Connected to Kiro CLI '+info.version:'Kiro is connected but needs a sign-in.');
  }catch(e){setError(kiro.friendlyError(e));setConnection(null)}
  finally{setBusy(false)}
 };
 const disconnect=async()=>{
  setBusy(true);
  try{await kiro.disconnect();setConnection(null);notify('Kiro CLI disconnected.')}catch(e){setError(kiro.friendlyError(e))}
  finally{setBusy(false)}
 };
 const signIn=async()=>{
  setBusy(true);setError('');
  try{
   let current=connection;
   if(!current){current=await kiro.connect(prefs.kiroPath||undefined);setConnection(current)}
   const methods=current.authMethods??[];
   const terminal=methods.find(item=>item.type==='terminal')??methods[0];
   if(terminal?.id){
    notify('Kiro is opening its sign-in. Finish it, then press Connect.');
    await kiro.authenticate(terminal.id);
    try{const again=await kiro.connect(prefs.kiroPath||current.path);setConnection(again);notify(again.authenticated?'Signed in to Kiro.':'Sign-in is still pending. Finish it and press Connect.')}catch{/* sign-in may still be running */}
   }else{
    const result=await kiro.login(prefs.kiroPath||undefined);
    notify(result.next);
   }
  }catch(e){
   try{const result=await kiro.login(prefs.kiroPath||undefined);notify(result.next)}
   catch{setError(kiro.friendlyError(e))}
  }finally{setBusy(false)}
 };

 useEffect(()=>{void refresh()},[]);
 useEffect(()=>{
  if(!kiro.kiroNative)return;
  let stop:(()=>void)|null=null;
  void kiro.onStatus(payload=>{
   if(payload.running===false)setConnection(null);
  }).then(fn=>{stop=fn});
  return ()=>{stop?.()};
 },[]);

 const link:KiroLink={connection,detected,busy,error,connect,disconnect,signIn,refresh};
 const visible=settingsCategories.filter(item=>!search.trim()||(item.label+' '+item.terms).toLowerCase().includes(search.trim().toLowerCase()));
 const activeCat:SettingsCat|undefined=visible.some(item=>item.id===cat)?cat:visible[0]?.id;

 const key=prefs.motion&&!reduceMotion?'':'';
 const closeOverlay=()=>{if(page==='settings'&&document.activeElement?.tagName!=='INPUT')setPage('workspace')};

 return <div className={'app '+key+(prefs.motion&&!reduceMotion?'':' no-motion')} data-theme={prefs.theme.toLowerCase()} data-tone={tone.toLowerCase()} data-font={prefs.fontFamily.toLowerCase()} style={{'--chat-font':prefs.fontSize+'px'} as React.CSSProperties}>
  {kiro.kiroNative&&<TitleBar/>}
  <div className="app-body">
   {page==='workspace'
    ?<main className="main"><KiroWorkspace prefs={prefs} notify={notify} kiro={link} onOpenSettings={()=>setPage('settings')}/></main>
    :<div className="settings">
     <nav className="settings-nav" aria-label="Settings">
      <div className="settings-nav-head"><button className="settings-back" onClick={()=>setPage('workspace')}><Mark size={20}/><span>Back to tasks</span></button></div>
      <label className="settings-search"><Search size={13}/><input value={search} onChange={event=>setSearch(event.target.value)} placeholder="Search" aria-label="Search settings"/></label>
      {visible.map(item=><button key={item.id} className={activeCat===item.id?'active':''} onClick={()=>setCat(item.id)}>{item.icon}{item.label}</button>)}
     </nav>
     <div className="settings-body" onKeyDown={event=>{if(event.key==='Escape')setPage('workspace')}}>
      <div className="settings-inner" key={activeCat}>
       {activeCat
        ?<SettingsView cat={activeCat} prefs={prefs} patch={patch=>setPrefs(old=>({...old,...patch}))} kiro={link} notify={notify}/>
        :<p className="empty-note">No settings match “{search}”.</p>}
      </div>
     </div>
    </div>}
  </div>
  {!!toast&&<div className="toast" role="status">{toast}</div>}
  <button className="sr-only" aria-hidden="true" tabIndex={-1} onClick={closeOverlay}><SettingsIcon size={1}/></button>
 </div>;
}
