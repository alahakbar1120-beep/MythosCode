import * as React from 'react';
import {useEffect,useRef,useState} from 'react';
import * as provider from './provider';
import {commitUsage,estimateTokens,modelById,releaseUsage} from './models';
import type {Provider} from './models';
import {ArrowUp,LoaderCircle,MessagesSquare,X} from 'lucide-react';

export type ChatLine={id:string;role:'user'|'assistant';text:string;error?:string;requests?:number;at:number};
const uid=()=>globalThis.crypto?.randomUUID?.()??Math.random().toString(36).slice(2);

/* Project chat is discussion only.
   It has no tools, no Runner access and no write path. The context it receives
   is read-only text: the project tree, the current task, finished actions and
   their real results. */

export function ProjectChat(props:{
 project:string;open:boolean;onClose:()=>void;
 messages:ChatLine[];onMessages:(next:ChatLine[])=>void;
 model:string;account:string;reasoning:string;
 context:string;busy:boolean;onBusy:(value:boolean)=>void;
 notify:(text:string)=>void;onOpenSettings?:()=>void;
}){
 const {project,open,messages,onMessages,model,account,reasoning,context,busy}=props;
 const [draft,setDraft]=useState('');
 const [error,setError]=useState('');
 const boxRef=useRef<HTMLDivElement>(null);
 const inputRef=useRef<HTMLTextAreaElement>(null);
 const providerId:Provider=modelById(model).provider;

 useEffect(()=>{
  if(open)requestAnimationFrame(()=>inputRef.current?.focus({preventScroll:true}));
 },[open]);
 useEffect(()=>{
  const node=boxRef.current;
  if(node&&open)node.scrollTop=node.scrollHeight;
 },[messages.length,open,busy]);

 async function send(event?:React.FormEvent){
  event?.preventDefault();
  const text=draft.trim();
  if(!text||busy)return;
  if(!account){setError('Add a key for '+modelById(model).name+' first.');props.onOpenSettings?.();return}
  setDraft('');setError('');props.onBusy(true);
  const user:ChatLine={id:uid(),role:'user',text,at:Date.now()};
  const next=[...messages,user];
  onMessages(next);
  const answer:ChatLine={id:uid(),role:'assistant',text:'',at:Date.now()};
  onMessages([...next,answer]);
  const system=[
   'You are the project discussion assistant inside Mythos Code.',
   'This chat is discussion only. You cannot run commands, edit files, start builds or launch agents. Never claim that you did.',
   'You can explain, review, discuss and advise about the project and about what the main agent is doing or has already done.',
   'Use only the project context below. If a fact is not in the context, say that it is not verified. Keep answers short and concrete.',
   '',
   'PROJECT CONTEXT:',
   context.slice(0,24000)
  ].join('\n');
  const history=next.slice(-14).map(line=>({role:line.role,content:line.text}));
  try{
   const result=await provider.chat(uid(),{
    provider:providerId,account,model,effort:reasoning||modelById(model).defaultReasoning,
    input:history,systemPrompt:system,
    settings:{temperature:0.5,maxOutputTokens:4096,contextWindow:modelById(model).context,tools:'off'}
   });
   const tokens=result.usage?.totalTokenCount??estimateTokens(result.text);
   commitUsage(providerId,account,model,tokens);
   onMessages([...next,{...answer,text:result.text,requests:1}]);
  }catch(failure){
   releaseUsage(providerId,account,model);
   const message=provider.friendlyError(failure);
   setError(message);
   onMessages([...next,{...answer,error:message}]);
   props.notify(message);
  }finally{props.onBusy(false)}
 }

 return <aside className={'project-chat'+(open?' open':'')} aria-label="Project chat" aria-hidden={!open} inert={!open}>
  <header className="project-chat-head">
   <MessagesSquare size={15}/>
   <div><strong>Project chat</strong><small>{project||'No project'} · discussion only</small></div>
   <button type="button" className="icon-sm" aria-label="Close project chat" title="Close" onClick={props.onClose}><X size={15}/></button>
  </header>
  <div className="project-chat-thread" ref={boxRef}>
   {!messages.length&&<div className="project-chat-empty">
    <p>Ask about this project, the current task, the agent actions or their results.</p>
    <p className="project-chat-note">This chat reads project context. It cannot change files or run commands.</p>
   </div>}
   {messages.map(line=>line.role==='user'
    ?<article className="pc-msg pc-user" key={line.id}>{line.text}</article>
    :<article className="pc-msg pc-ai" key={line.id}>
      {line.text?<div className="pc-body">{line.text}</div>:busy?<span className="dots"><i/><i/><i/></span>:null}
      {line.error&&<p className="msg-error" role="alert">{line.error}</p>}
      {line.requests?<div className="msg-meta"><span>{line.requests} request</span><span>{modelById(model).name}</span></div>:null}
     </article>)}
  </div>
  {error&&<p className="project-chat-error" role="alert">{error}</p>}
  <form className="project-chat-composer" onSubmit={send}>
   <textarea ref={inputRef} rows={1} value={draft} placeholder="Discuss this project" aria-label="Project chat message"
    onChange={event=>{setDraft(event.target.value);event.target.style.height='auto';event.target.style.height=Math.min(event.target.scrollHeight,120)+'px'}}
    onKeyDown={event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();void send()}}}/>
   <button type="submit" className="composer-send" aria-label="Send" disabled={busy||!draft.trim()}>{busy?<LoaderCircle size={14} className="loader"/>:<ArrowUp size={15}/>}</button>
  </form>
 </aside>;
}
export default ProjectChat;
