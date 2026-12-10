import * as React from 'react';
import {useRef,useState} from 'react';
import {BookOpen,Check,Trash2} from 'lucide-react';
import {activeToken,insertToken,slug} from './contextTools';
import type {SkillRef} from './contextTools';
import {MEMORY_LIMIT} from './memoryFile';
export const INSTRUCTION_LIMIT=1500;

/* Slash autocomplete for skills, including the built-in /compact. */
export function CommandSuggestions({value,onChange,skills,caret=value.length,onSelect}:{value:string;onChange:(v:string)=>void;skills:SkillRef[];caret?:number;onSelect?:()=>void}){
 const token=activeToken(value,caret);if(!token||token.prefix!=='/')return null;
 const choices=skills.filter(s=>s.enabled!==false).map(s=>({name:s.name,detail:s.name==='compact'?'Built-in · local compaction':'Skill · Markdown instructions'})).filter(x=>slug(x.name).startsWith(token.query)).slice(0,7);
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
 return <div className="command-suggestions" role="listbox" aria-label="Skills"><small>SKILLS</small>{choices.length?choices.map((x,i)=><button type="button" key={x.name} role="option" aria-selected={i===0} className="skill-suggestion" onMouseDown={e=>e.preventDefault()} onClick={()=>{onChange(insertToken(value,caret,slug(x.name)));onSelect?.()}}><BookOpen size={17}/><span><strong>/{slug(x.name)}</strong><small>{x.detail}</small></span></button>):<p>No matching skill. Add one in Settings → Skills.</p>}</div>
}

/* Global instructions are user text and always apply. Memory notes are written
   by the AI and are used only while memory is enabled. */
export function MemorySettings({instructions,onInstructions,enabled,onEnabled,notes,onClear}:{
 instructions:string;onInstructions:(value:string)=>void;enabled:boolean;onEnabled:()=>void;notes:string;onClear:()=>void;
}){
 const [confirming,setConfirming]=useState(false);
 const ref=useRef<HTMLTextAreaElement>(null);
 return <div className="memory-settings">
  <div className="set-block">
   <div className="set-block-head"><strong>Instructions</strong><small>{instructions.length} / {INSTRUCTION_LIMIT} characters</small></div>
   {instructions.length>INSTRUCTION_LIMIT&&<p className="set-hint warn">These saved instructions are longer than {INSTRUCTION_LIMIT} characters. Only the first {INSTRUCTION_LIMIT} are sent. Edit the text to shorten them permanently.</p>}
   <p className="set-hint">These instructions apply to Chat and Code. They stay active when memory is off.</p>
   <textarea ref={ref} rows={5} maxLength={INSTRUCTION_LIMIT} value={instructions} onChange={e=>onInstructions(e.target.value)} placeholder="How should Mythos answer? Language, tone, formats, rules." aria-label="Global instructions"/>
  </div>
  <div className="set-row"><span><strong>AI memory</strong><small>Let the AI keep a short summary between conversations. When memory is off, it is neither read nor written.</small></span>
   <button type="button" role="switch" aria-checked={enabled} aria-label="AI memory" className={'toggle'+(enabled?' on':'')} onClick={onEnabled}><i/></button>
  </div>
  <div className="set-block">
   <div className="set-block-head"><strong>Memory notes</strong><small>{notes.trim().length} / {MEMORY_LIMIT} characters</small></div>
   <p className="set-hint">{notes.trim()?'The AI updates these notes when a durable fact appears.':'No notes yet. The AI will start them when something worth keeping appears.'}</p>
   {notes.trim()?<pre className="memory-preview">{notes}</pre>:null}
   <div className="row-actions">
    {notes.trim()?(confirming?<><button className="btn danger" onClick={()=>{onClear();setConfirming(false)}}><Trash2 size={14}/>Confirm clear</button><button className="btn" onClick={()=>setConfirming(false)}>Cancel</button></>:<button className="btn" onClick={()=>setConfirming(true)}><Trash2 size={14}/>Clear memory</button>):<span className="badge"><Check size={11}/>Empty</span>}
   </div>
  </div>
 </div>
}
