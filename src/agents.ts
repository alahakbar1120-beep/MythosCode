import {useSyncExternalStore} from 'react';
import type {Provider} from './models.ts';

/* Agents and chains are user data. An agent name is its command, so there is
   no second command field. The same name space is shared with chains, which
   prevents "$review" from meaning two different things. */

export type AgentKind='code'|'text';
export type AgentCapabilities={
 files:boolean;commands:boolean;dependencies:boolean;tests:boolean;builds:boolean;downloads:boolean;
};
export type Agent={
 id:string;name:string;kind:AgentKind;enabled:boolean;instructions:string;
 provider:Provider;account:string;model:string;reasoning:string;agentMode:boolean;
 capabilities:AgentCapabilities;
};
export type AgentChain={id:string;name:string;enabled:boolean;agents:string[];instructions:string};
export type AgentBook={agents:Agent[];chains:AgentChain[]};

export const emptyCapabilities:AgentCapabilities={files:true,commands:true,dependencies:true,tests:true,builds:true,downloads:true};

export const uid=()=>globalThis.crypto?.randomUUID?.()??Math.random().toString(36).slice(2);

const storeKey='mythos.agents.v1';
const maxName=24;

export function agentName(raw:string){
 const value=raw.trim().toLowerCase().replace(/[^a-z0-9_-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,maxName);
 if(!value)throw Error('Use 1–24 letters, numbers, hyphens or underscores for the name.');
 if(!/^[a-z0-9]/.test(value))throw Error('A name starts with a letter or a number.');
 return value;
}

export function defaultAgents():AgentBook{
 return {agents:[],chains:[]};
}

function normalizeAgent(raw:unknown):Agent|null{
 if(!raw||typeof raw!=='object')return null;
 const value=raw as Record<string,unknown>;
 const name=typeof value.name==='string'?value.name.trim().toLowerCase():'';
 if(!name)return null;
 const provider=(value.provider==='nvidia'||value.provider==='groq')?value.provider:'gemini' as Provider;
 const capabilities={...emptyCapabilities,...(typeof value.capabilities==='object'&&value.capabilities?value.capabilities as Partial<AgentCapabilities>:{})};
 return {
  id:typeof value.id==='string'?value.id:uid(),
  name,
  kind:value.kind==='text'?'text':'code',
  enabled:value.enabled!==false,
  instructions:typeof value.instructions==='string'?value.instructions:'',
  provider,
  account:typeof value.account==='string'?value.account:'',
  model:typeof value.model==='string'?value.model:'',
  reasoning:typeof value.reasoning==='string'?value.reasoning:'',
  agentMode:value.agentMode===true,
  capabilities
 };
}
function normalizeChain(raw:unknown):AgentChain|null{
 if(!raw||typeof raw!=='object')return null;
 const value=raw as Record<string,unknown>;
 const name=typeof value.name==='string'?value.name.trim().toLowerCase():'';
 if(!name)return null;
 const agents=Array.isArray(value.agents)?value.agents.filter((item):item is string=>typeof item==='string').slice(0,5):[];
 return {id:typeof value.id==='string'?value.id:uid(),name,enabled:value.enabled!==false,agents,instructions:typeof value.instructions==='string'?value.instructions:''};
}

function load():AgentBook{
 try{
  const raw=JSON.parse(localStorage.getItem(storeKey)||'{}') as {agents?:unknown[];chains?:unknown[]};
  const agents=Array.isArray(raw.agents)?raw.agents.map(normalizeAgent).filter((item):item is Agent=>!!item):[];
  const chains=Array.isArray(raw.chains)?raw.chains.map(normalizeChain).filter((item):item is AgentChain=>!!item):[];
  return {agents,chains};
 }catch{return defaultAgents()}
}

let book:AgentBook=load();
const listeners=new Set<()=>void>();
const emit=()=>listeners.forEach(listener=>listener());
const subscribe=(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener)}};
export const getAgentBook=()=>book;
export function setAgentBook(next:AgentBook){
 book=next;
 try{localStorage.setItem(storeKey,JSON.stringify(next))}catch{}
 emit();
}
export const useAgentBook=()=>useSyncExternalStore(subscribe,getAgentBook,getAgentBook);

/* All names, agents and chains, in one lower-case space. */
export function nameTaken(source:AgentBook,name:string,ignoreId?:string){
 return source.agents.some(agent=>agent.name===name&&agent.id!==ignoreId)||source.chains.some(chain=>chain.name===name&&chain.id!==ignoreId);
}
export function validateName(source:AgentBook,raw:string,ignoreId?:string){
 const name=agentName(raw);
 if(nameTaken(source,name,ignoreId))throw Error('"'+name+'" is already used by another agent or chain.');
 return name;
}

export type Participant={id:string;name:string;agent?:Agent;chain?:AgentChain};
export type Invocation={task:string;role:AgentKind|null;roleToken:string;participants:Participant[]};

const roleWords:Record<string,AgentKind>={code:'code',prompt:'text',text:'text'};

/* "!code", "!prompt" and "$agent" are removed from the task text. The order of
   "$" tokens is the execution order. Unknown, disabled or missing entries stop
   the run with an exact message; nothing is skipped silently. */
export function parseInvocation(text:string,source:AgentBook):Invocation{
 const rolePattern=/(^|\s)!([a-z0-9_-]+)(?=\s|$)/gi;
 const participantPattern=/(^|\s)\$([a-z0-9_-]+)(?=\s|$)/gi;
 let role:AgentKind|null=null;
 let roleToken='';
 const participants:Participant[]=[];
 let task=text.replace(rolePattern,(match,_space,word:string)=>{
  const mapped=roleWords[word.toLowerCase()];
  if(!mapped)return match;
  if(!role){role=mapped;roleToken='!'+word.toLowerCase()}
  return ' ';
 });
 task=task.replace(participantPattern,(match,_space,word:string)=>{
  const name=word.toLowerCase();
  const chain=source.chains.find(item=>item.name===name);
  const agent=source.agents.find(item=>item.name===name);
  if(chain){
   if(!chain.enabled)throw Error('"$'+name+'" is a disabled chain. Enable it in Settings → Agents.');
   if(!chain.agents.length)throw Error('The chain "$'+name+'" has no agents.');
   participants.push({id:uid(),name,chain});
   return ' ';
  }
  if(agent){
   if(!agent.enabled)throw Error('"$'+name+'" is a disabled agent. Enable it in Settings → Agents.');
   participants.push({id:uid(),name,agent});
   return ' ';
  }
  throw Error('Unknown agent or chain: $'+name);
 });
 return {task:task.replace(/[ \t]{2,}/g,' ').replace(/\s+\n/g,'\n').trim(),role,roleToken,participants};
}

/* A chain is expanded to its agents in order. A chain inside the invocation
   keeps its own order; the user order between tokens is preserved. */
export function expandChain(chain:AgentChain,source:AgentBook){
 return chain.agents.map(id=>{
  const agent=source.agents.find(item=>item.id===id);
  if(!agent)throw Error('The chain "'+chain.name+'" points at a missing agent.');
  if(!agent.enabled)throw Error('The agent "'+agent.name+'" in the chain "'+chain.name+'" is disabled.');
  return agent;
 });
}

/* Discussion-only chat never enters the agent pipeline. */
export const textAgents=(source:AgentBook)=>source.agents.filter(agent=>agent.kind==='text');

/* Agent Mode is a property of one saved provider key, not of a provider. Each
   key keeps its own value, and the default is Single Request. */
export type KeyModes=Record<string,boolean>;
const keyModeStore='mythos.keymodes.v1';
export const keyModeId=(provider:Provider,account:string)=>provider+'|'+account;
function loadKeyModes():KeyModes{
 try{
  const raw=JSON.parse(localStorage.getItem(keyModeStore)||'{}');
  if(!raw||typeof raw!=='object')return {};
  const next:KeyModes={};
  for(const [key,value] of Object.entries(raw as Record<string,unknown>))if(value===true)next[key]=true;
  return next;
 }catch{return{}}
}
let keyModes:KeyModes=loadKeyModes();
const keyListeners=new Set<()=>void>();
export const useKeyModes=()=>useSyncExternalStore(
 listener=>{keyListeners.add(listener);return()=>{keyListeners.delete(listener)}},
 ()=>keyModes,()=>keyModes
);
export function setKeyMode(id:string,enabled:boolean){
 keyModes={...keyModes,[id]:enabled};
 try{localStorage.setItem(keyModeStore,JSON.stringify(keyModes))}catch{}
 keyListeners.forEach(listener=>listener());
}
export const agentModeForKey=(provider:Provider,account:string)=>account?keyModes[keyModeId(provider,account)]===true:false;
