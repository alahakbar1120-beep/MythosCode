import {buildMemoryContext} from './memoryTools.ts';
export type SkillRef={name:string;body:string;enabled?:boolean};
export type Connector={id:string;name:string;kind:'documents'|'github';source:string;text?:string;enabled:boolean};
export type MemoryCard={id:string;title:string;text:string;scope:'chat'|'code';enabled:boolean;created:number};
export function slug(s:string){return s.trim().toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,64)}
export function activeToken(text:string,caret=text.length){const head=text.slice(0,caret);const m=/(?:^|\s)([/@])([a-z0-9_-]*)$/i.exec(head);return m?{prefix:m[1],query:m[2].toLowerCase(),start:caret-m[2].length-1,end:caret}:null}
export function insertToken(text:string,caret:number,name:string){const t=activeToken(text,caret);if(!t)return text;return text.slice(0,t.start)+t.prefix+name+' '+text.slice(t.end)}
export function namedTokens(text:string,prefix:'/'|'@'){const pattern=prefix==='/'?/(?:^|\s)\/([a-z0-9_-]+)(?=\s|$|[,.!?;])/gi:/(?:^|\s)@([a-z0-9_-]+)(?=\s|$|[,.!?;])/gi;return new Set(Array.from(text.matchAll(pattern),m=>m[1].toLowerCase()))}
export function resolveSkills(text:string,skills:SkillRef[]){const tokens=namedTokens(text,'/');return skills.filter(s=>s.enabled!==false&&tokens.has(slug(s.name))).slice(0,8)}
export function resolveConnectors(text:string,connectors:Connector[]){const tokens=namedTokens(text,'@');return connectors.filter(c=>c.enabled&&tokens.has(slug(c.name))).slice(0,4)}
export function scopedMemory(cards:MemoryCard[],scope:MemoryCard['scope'],query=''){return buildMemoryContext(query,cards,scope)}
export function safeRepo(s:string){return /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(s)&&!s.split('/').some(x=>x==='.'||x==='..')}
export function instructionsFor(text:string,skills:SkillRef[],cards:MemoryCard[],scope:MemoryCard['scope']){return [scopedMemory(cards,scope,text),...resolveSkills(text,skills).map(s=>'User-selected skill /'+slug(s.name)+':\n'+s.body.slice(0,16000))].filter(Boolean).join('\n\n')}
