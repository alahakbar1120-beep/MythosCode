import type {AgentKind} from './agents.ts';

/* The action protocol between the model and the Runner.
   The model replies with one JSON object. Nothing runs before this parser has
   accepted the request, and unknown fields are ignored. */

export type ActionRequest={op:string;[key:string]:unknown};
export type Payload={message:string;title?:string;summary?:string;done?:boolean;actions:ActionRequest[]};

export function jsonBlock(raw:string){
 const text=raw.replace(/^\s*```(?:json)?/i,'').replace(/```\s*$/,'').trim();
 const start=text.indexOf('{');
 const end=text.lastIndexOf('}');
 if(start<0||end<=start)return null;
 return text.slice(start,end+1);
}

export function parseObject(raw:string):Record<string,unknown>|null{
 const block=jsonBlock(raw);
 if(!block)return null;
 try{
  const value=JSON.parse(block);
  return value&&typeof value==='object'?value as Record<string,unknown>:null;
 }catch{return null}
}

export function parsePayload(raw:string,kind:AgentKind):Payload{
 const block=jsonBlock(raw);
 if(block){
  try{
   const value=JSON.parse(block) as Record<string,unknown>;
   const message=typeof value.message==='string'?value.message:(typeof value.text==='string'?value.text:'');
   const actions=Array.isArray(value.actions)
    ?value.actions.filter((item):item is ActionRequest=>!!item&&typeof item==='object'&&typeof (item as {op?:unknown}).op==='string')
    :[];
   return {
    message:message||'',
    title:typeof value.title==='string'?value.title:undefined,
    summary:typeof value.summary==='string'?value.summary:undefined,
    done:value.done===true,
    actions
   };
  }catch{/* plain text below */}
 }
 const titleLine=/^\s*TITLE:\s*(.+?)\s*(?:\n|$)/i.exec(raw);
 const message=titleLine?raw.slice(titleLine[0].length).trim():raw;
 return {message:message.trim(),title:titleLine?.[1]?.slice(0,60),actions:[]};
}
