import * as React from 'react';
import {useRef,useState} from 'react';
import {BookOpen,Database,Folder,Plus,Trash2,Check,Link2} from 'lucide-react';
import {activeToken,insertToken,slug,safeRepo} from './contextTools';
import type {SkillRef,Connector,MemoryCard} from './contextTools';
import {readPicked} from './archive';
import {memoryExportPrompt,parseImportedMemory} from './memoryTools';
export function CommandSuggestions({value,onChange,skills,connectors,caret=value.length,onSelect}:{value:string;onChange:(v:string)=>void;skills:SkillRef[];connectors:Connector[];caret?:number;onSelect?:()=>void}){
 const token=activeToken(value,caret);if(!token)return null;
 const items=token.prefix==='/'?skills.filter(s=>s.enabled!==false).map(s=>({name:s.name,detail:'Skill · SKILL.md'})):connectors.filter(c=>c.enabled).map(c=>({name:c.name,detail:c.kind==='github'?'GitHub · public README':'Local documents'}));
 const choices=items.filter(x=>slug(x.name).startsWith(token.query)).slice(0,7);
 const isSkill=token.prefix==='/';
 React.useEffect(()=>{
  if(!choices.length)return;
  const handler=(event:KeyboardEvent)=>{
   if(event.key!=='Tab')return;
   event.preventDefault();
   onChange(insertToken(value,caret,slug(choices[0].name)));
   onSelect?.();
  };
  window.addEventListener('keydown',handler,true);
  return()=>window.removeEventListener('keydown',handler,true);
 },[value,caret,choices,onChange,onSelect]);
 return <div className="command-suggestions" role="listbox" aria-label={token.prefix==='/'?'Skills':'Connectors'}><small>{token.prefix==='/'?'SKILLS':'CONNECTORS'}</small>{choices.length?choices.map((x,i)=><button type="button" key={x.name} role="option" aria-selected={i===0} className={isSkill?'skill-suggestion':''} onMouseDown={e=>e.preventDefault()} onClick={()=>{onChange(insertToken(value,caret,slug(x.name)));onSelect?.()}}>{token.prefix==='/'?<BookOpen size={17}/>:<Link2 size={17}/>}<span><strong>{token.prefix}{slug(x.name)}</strong><small>{x.detail}</small></span></button>):<p>No matching enabled {token.prefix==='/'?'skills':'connectors'}. Add one in the sidebar.</p>}</div>
}
export function ConnectorManager({items,onChange}:{items:Connector[];onChange:(c:Connector[])=>void}){
 const [name,setName]=useState('');const [repo,setRepo]=useState('');const [error,setError]=useState('');const [busy,setBusy]=useState(false);const [pending,setPending]=useState('');const file=useRef<HTMLInputElement>(null);
 function add(c:Connector){if(items.length>=20||!slug(c.name)||items.some(x=>slug(x.name)===slug(c.name))){setError('Choose a unique name (maximum 20 connectors).');return}onChange([...items,c]);setName('');setRepo('');setError('')}
 async function importDocs(files:File[]){setBusy(true);try{const result=await readPicked(files.map(file=>({file,path:file.name})));const text=result.entries.map(f=>'File: '+f.path+'\n'+f.text).join('\n\n');if(!text||text.length>100000)throw Error('Choose supported text files totaling at most 100,000 characters.');add({id:crypto.randomUUID(),name:name.trim()||'Documents',kind:'documents',source:result.entries.map(f=>f.path).join(', '),text,enabled:true})}catch(e){setError(String(e))}finally{setBusy(false)}}
 return <div className="context-manager"><div className="section-intro"><h1>Connectors</h1><p>Choose sources explicitly with @name. Only the selected source is included in a request.</p></div><div className="setting-card"><label className="field-label">Connector name<input value={name} maxLength={64} onChange={e=>setName(e.target.value)} placeholder="e.g. project-docs"/></label><label className="field-label">Public GitHub repository<input value={repo} onChange={e=>setRepo(e.target.value.trim())} placeholder="owner/repository"/></label><button className="primary wide" disabled={!safeRepo(repo)||!slug(name)} onClick={()=>add({id:crypto.randomUUID(),name:name.trim(),kind:'github',source:repo,enabled:true})}><Link2 size={16}/> Connect public GitHub README</button><button className="pair-copy wide" disabled={busy} onClick={()=>file.current?.click()}><Folder size={16}/> {busy?'Importing…':'Connect local documents'}</button><input hidden ref={file} type="file" multiple onChange={e=>{void importDocs(Array.from(e.target.files??[]));e.target.value=''}}/><p className="sheet-note">Read-only sources. No GitHub password or access token. Private account integrations are not available.</p></div>{error&&<p role="alert">{error}</p>}{items.map(c=><div className="library-item" key={c.id}><Database size={20}/><span><strong>@{slug(c.name)}</strong><small>{c.kind==='github'?'GitHub: ':''}{c.source}</small></span><button className="skill-toggle" onClick={()=>onChange(items.map(x=>x.id===c.id?{...x,enabled:!x.enabled}:x))}>{c.enabled?'On':'Off'}</button><button aria-label="Remove connector" title={pending===c.id?'Click again to remove':'Remove connector'} style={pending===c.id?{color:'#e0776a'}:undefined} onClick={()=>{if(pending!==c.id){setPending(c.id);return}setPending('');onChange(items.filter(x=>x.id!==c.id))}}><Trash2 size={17}/></button></div>)}</div>
}
export function MemoryManager({cards,onChange,chatEnabled,codeEnabled,onChatEnabled,onCodeEnabled}:{cards:MemoryCard[];onChange:(v:MemoryCard[])=>void;chatEnabled:boolean;codeEnabled:boolean;onChatEnabled:()=>void;onCodeEnabled:()=>void}){
 const [scope,setScope]=useState<'chat'|'code'>('chat');const [title,setTitle]=useState('');const [body,setBody]=useState('');const [editing,setEditing]=useState<string|null>(null);const [pendingRemove,setPendingRemove]=useState('');
 const [importText,setImportText]=useState('');const [importNotice,setImportNotice]=useState('');const [showExportPrompt,setShowExportPrompt]=useState(false);
 function save(){if(!title.trim()||!body.trim())return;const card={id:editing??crypto.randomUUID(),title:title.trim().slice(0,100),text:body.trim().slice(0,4000),scope,enabled:true,created:Date.now()};onChange(editing?cards.map(x=>x.id===editing?card:x):[card,...cards].slice(0,100));setEditing(null);setTitle('');setBody('')}
 async function copyExportPrompt(){try{await navigator.clipboard.writeText(memoryExportPrompt);setImportNotice('Extraction prompt copied. Paste it into the other AI, then paste its result below.')}catch{setShowExportPrompt(true);setImportNotice('Clipboard unavailable. Copy the prompt shown below manually.')}}
 function importMemory(){const parsed=parseImportedMemory(importText,scope);if(!parsed.length){setImportNotice('No memory text found.');return}const existing=cards.filter(c=>c.scope!==scope);const room=Math.max(0,100-existing.length);const added=parsed.slice(0,room);onChange([...added,...existing,...cards.filter(c=>c.scope===scope)].slice(0,100));setImportText('');setImportNotice('Imported '+added.length+' memory section(s). The full text stays in the local memory vault.')}
 const scoped=cards.filter(c=>c.scope===scope);
 return <div className="context-manager">
  <div className="section-intro"><h1>Memory vault</h1><p>One shared vault for Chat and Code. Saved information stays local. Each mode gets a short index and only the relevant full entries, never the whole archive.</p></div>
  <div className="setting-card">
   <div className="setting-row"><span><strong>Chat memory</strong><small>Use Chat memory cards in Chat replies</small></span><button role="switch" aria-checked={chatEnabled} aria-label="Chat memory" className={'toggle'+(chatEnabled?' on':'')} onClick={onChatEnabled}><i/></button></div>
   <div className="setting-row"><span><strong>Code memory</strong><small>Use Code memory cards in Code requests</small></span><button role="switch" aria-checked={codeEnabled} aria-label="Code memory" className={'toggle'+(codeEnabled?' on':'')} onClick={onCodeEnabled}><i/></button></div>
  </div>
  <div className="segments">{(['chat','code'] as const).map(s=><button key={s} className={scope===s?'picked':''} onClick={()=>{setScope(s);setEditing(null);setTitle('');setBody('')}}>{s==='chat'?'Chat':'Code'}</button>)}</div>
  <div className="setting-card">
   <h2>Import from another AI</h2>
   <p className="sheet-note">One prompt covers Chat and Code. Copy it, ask the other assistant to prepare your memory, then paste the answer below. Nothing is sent from Mythos during this process.</p>
   <button className="pair-copy wide" onClick={()=>void copyExportPrompt()}> <BookOpen size={16}/> Copy memory extraction prompt</button>
   {showExportPrompt&&<textarea readOnly rows={7} value={memoryExportPrompt} onFocus={e=>e.currentTarget.select()}/>}
   <label className="field-label">Paste the exported memory<textarea rows={8} maxLength={40000} value={importText} onChange={e=>setImportText(e.target.value)} placeholder="Paste Markdown or plain-text memory from your other AI…"/></label>
   <button className="primary wide" disabled={!importText.trim()||scoped.length>=100} onClick={importMemory}>Import into {scope==='chat'?'Chat':'Code'} memory</button>
   {importNotice&&<p className="sheet-note" role="status">{importNotice}</p>}
  </div>
  <div className="setting-card"><label className="field-label">Label<input value={title} onChange={e=>setTitle(e.target.value)} maxLength={100} placeholder="Communication style"/></label><label className="field-label">Remember<textarea rows={4} value={body} onChange={e=>setBody(e.target.value)} maxLength={4000} placeholder="Stable facts, preferences or project context"/></label><button className="primary wide" disabled={!title.trim()||!body.trim()} onClick={save}>{editing?<Check size={16}/>:<Plus size={16}/>} {editing?'Save edits':'Add memory'}</button></div>
  {scoped.map(c=><article className="memory-card" key={c.id}><div><strong>{c.title}</strong><button className="skill-toggle" onClick={()=>onChange(cards.map(x=>x.id===c.id?{...x,enabled:!x.enabled}:x))}>{c.enabled?'Active':'Paused'}</button></div><p>{c.text}</p><footer><button onClick={()=>{setEditing(c.id);setTitle(c.title);setBody(c.text)}}>Edit</button><button style={pendingRemove===c.id?{color:'#e0776a'}:undefined} onClick={()=>{if(pendingRemove!==c.id){setPendingRemove(c.id);return}setPendingRemove('');onChange(cards.filter(x=>x.id!==c.id))}}>{pendingRemove===c.id?'Confirm':'Remove'}</button></footer></article>)}
 </div>
}