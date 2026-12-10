import * as React from 'react';
import {useEffect,useMemo,useRef,useState} from 'react';
import {BookOpen,File,Folder,FolderTree,ListTree,Sparkles,Terminal,User,Users} from 'lucide-react';
import {modelById} from './models';
import type {SkillRef} from './contextTools';
import type {Agent,AgentChain} from './agents';

/* One autocomplete for "/", "@", "$" and "!". The same widget, the same
   keyboard model and the same descriptions for every prefix. */

export type SuggestionKind='skill'|'file'|'folder'|'project'|'agent'|'chain'|'role';
export type Suggestion={id:string;prefix:'/'|'@'|'$'|'!';value:string;label:string;detail:string;kind:SuggestionKind};

const prefixes:('@'|'/'|'$'|'!')[]=['@','/','$','!'];

export function activePrefix(text:string,caret:number){
 const head=text.slice(0,caret);
 const match=/(^|\s)([@/!$])([A-Za-z0-9_./-]*)$/.exec(head);
 if(!match)return null;
 return {prefix:match[2] as '@'|'/'|'$'|'!',query:match[3].toLowerCase(),start:caret-match[3].length-1,end:caret};
}

export function insertSuggestion(text:string,caret:number,prefix:string,value:string){
 const token=activePrefix(text,caret);
 if(!token)return text;
 return text.slice(0,token.start)+prefix+value+' '+text.slice(token.end);
}

export function buildSuggestions(options:{
 prefix:'@'|'/'|'$'|'!';query:string;
 skills:SkillRef[];agents:Agent[];chains:AgentChain[];
 files:{path:string}[];project:string;
}):Suggestion[]{
 const {prefix,query,skills,agents,chains,files,project}=options;
 if(prefix==='/'){
  const rows:Suggestion[]=[{id:'/plan',prefix:'/',value:'plan',label:'/plan',detail:'Built-in · build an implementation plan and open it',kind:'skill'}];
  for(const skill of skills){
   if(skill.enabled===false)continue;
   const name=skill.name.trim().toLowerCase().replace(/[^a-z0-9]+/g,'-');
   rows.push({id:'/'+name,prefix:'/',value:name,label:'/'+name,detail:name==='compact'?'Built-in · compact this chat locally':'Skill · Markdown instructions',kind:'skill'});
  }
  return dedupe(rows).filter(item=>item.value.startsWith(query)).slice(0,8);
 }
 if(prefix==='!'){
  const rows:Suggestion[]=[
   {id:'!code',prefix:'!',value:'code',label:'!code',detail:'Main AI acts as the Code executor for this task',kind:'role'},
   {id:'!prompt',prefix:'!',value:'prompt',label:'!prompt',detail:'Main AI acts as the Text and prompt specialist',kind:'role'}
  ];
  return rows.filter(item=>item.value.startsWith(query));
 }
 if(prefix==='$'){
  const rows:Suggestion[]=[
   ...chains.map(chain=>({id:'chain:'+chain.id,prefix:'$' as const,value:chain.name,label:'$'+chain.name,
    detail:'Chain · '+chain.agents.length+' agent'+(chain.agents.length===1?'':'s')+(chain.enabled?'':' · disabled'),kind:'chain' as const})),
   ...agents.map(agent=>({id:'agent:'+agent.id,prefix:'$' as const,value:agent.name,label:'$'+agent.name,
    detail:(agent.kind==='code'?'Code agent':'Text agent')+' · '+modelById(agent.model).name+(agent.agentMode?' · agent mode':'')+(agent.enabled?'':' · disabled'),kind:'agent' as const}))
  ];
  return rows.filter(item=>item.value.startsWith(query)).slice(0,10);
 }
 const rows:Suggestion[]=[];
 if(project&&project.toLowerCase().startsWith(query))rows.push({id:'@project',prefix:'@',value:project,label:'@'+project,detail:'Current project',kind:'project'});
 const folders=new Set<string>();
 for(const file of files){
  const parts=file.path.split('/');
  for(let index=1;index<parts.length;index+=1)folders.add(parts.slice(0,index).join('/')+'/');
 }
 for(const folder of [...folders].sort()){
  if(!folder.toLowerCase().startsWith(query))continue;
  rows.push({id:'folder:'+folder,prefix:'@',value:folder,label:'@'+folder,detail:'Folder in this project',kind:'folder'});
 }
 for(const file of files){
  if(!file.path.toLowerCase().startsWith(query)&&!query)continue;
  if(query&&!file.path.toLowerCase().startsWith(query)&&!file.path.toLowerCase().includes('/'+query))continue;
  rows.push({id:'file:'+file.path,prefix:'@',value:file.path,label:'@'+file.path,detail:'File · included as content when you send',kind:'file'});
 }
 return dedupe(rows).slice(0,10);
}

function dedupe(rows:Suggestion[]){
 const seen=new Set<string>();
 return rows.filter(row=>{if(seen.has(row.id))return false;seen.add(row.id);return true});
}

function Icon({kind}:{kind:SuggestionKind}){
 const size=14;
 if(kind==='file')return <File size={size}/>;
 if(kind==='folder')return <Folder size={size}/>;
 if(kind==='project')return <FolderTree size={size}/>;
 if(kind==='agent')return <User size={size}/>;
 if(kind==='chain')return <Users size={size}/>;
 if(kind==='role')return <Terminal size={size}/>;
 return <BookOpen size={size}/>;
}

export function ComposerSuggestions({value,caret,onPick,skills,agents,chains,files,project,onKeyDownRef}:{
 value:string;caret:number;onPick:(next:string)=>void;
 skills:SkillRef[];agents:Agent[];chains:AgentChain[];files:{path:string}[];project:string;
 onKeyDownRef?:React.MutableRefObject<((event:KeyboardEvent)=>boolean)|null>;
}){
 const [active,setActive]=useState(0);
 const [dismissed,setDismissed]=useState('');
 const token=activePrefix(value,caret);
 const tokenKey=token?token.prefix+token.query+':'+token.start:'none';
 const items=useMemo(()=>token?buildSuggestions({prefix:token.prefix,query:token.query,skills,agents,chains,files,project}):[],[token?.prefix,token?.query,skills,agents,chains,files,project]);
 const listRef=useRef<HTMLDivElement>(null);
 const note=token?.prefix==='$'&&items.length===0?'No agents or chains yet. Add one in Settings → Agents.':'';
 const open=!!token&&(items.length>0||!!note)&&dismissed!==tokenKey;

 useEffect(()=>{setActive(0)},[token?.prefix,token?.query]);

 const choose=(item?:Suggestion)=>{
  const pick=item??items[active];
  if(!pick||!token)return;
  onPick(insertSuggestion(value,caret,token.prefix,pick.value));
 };

 /* The composer owns Enter. This handler runs first, so an open list takes the
    key before the message is sent. */
 useEffect(()=>{
  if(!onKeyDownRef)return;
  onKeyDownRef.current=(event:KeyboardEvent)=>{
   if(!open)return false;
   if(event.key==='ArrowDown'){event.preventDefault();setActive(index=>(index+1)%items.length);return true}
   if(event.key==='ArrowUp'){event.preventDefault();setActive(index=>(index-1+items.length)%items.length);return true}
   if(event.key==='Enter'||event.key==='Tab'){event.preventDefault();choose();return true}
   if(event.key==='Escape'){event.preventDefault();setDismissed(tokenKey);return true}
   return false;
  };
  return()=>{onKeyDownRef.current=null};
 },[open,items,active,value,caret,tokenKey]);

 useEffect(()=>{
  const node=listRef.current?.querySelector<HTMLElement>('.suggest-row.active');
  node?.scrollIntoView({block:'nearest'});
 },[active]);

 if(!open)return null;
 const label=token?.prefix==='@'?'PROJECT FILES':token?.prefix==='$'?'AGENTS AND CHAINS':token?.prefix==='!'?'MAIN AI ROLE':'COMMANDS';
 return <div className="suggest-pop" role="listbox" aria-label={label} ref={listRef}>
  <small>{label}</small>
  {note&&<p className="suggest-note">{note}</p>}
  {items.map((item,index)=><button key={item.id} type="button" role="option" aria-selected={index===active}
   className={'suggest-row'+(index===active?' active':'')}
   onPointerDown={event=>{event.preventDefault();choose(item)}}
   onMouseEnter={()=>setActive(index)}>
   <span className="suggest-icon"><Icon kind={item.kind}/></span>
   <span className="suggest-text"><strong>{item.label}</strong><small>{item.detail}</small></span>
  </button>)}
 </div>;
}
