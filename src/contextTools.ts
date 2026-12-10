export type SkillRef={name:string;body:string;enabled?:boolean};
export function slug(s:string){return s.trim().toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,64)}
export function activeToken(text:string,caret=text.length){const head=text.slice(0,caret);const m=/(?:^|\s)([/@])([a-z0-9_-]*)$/i.exec(head);return m?{prefix:m[1],query:m[2].toLowerCase(),start:caret-m[2].length-1,end:caret}:null}
export function insertToken(text:string,caret:number,name:string){const t=activeToken(text,caret);if(!t)return text;return text.slice(0,t.start)+t.prefix+name+' '+text.slice(t.end)}
export function namedTokens(text:string,prefix:'/'|'@'){const pattern=prefix==='/'?/(?:^|\s)\/([a-z0-9_-]+)(?=\s|$|[,.!?;])/gi:/(?:^|\s)@([a-z0-9_-]+)(?=\s|$|[,.!?;])/gi;return new Set(Array.from(text.matchAll(pattern),m=>m[1].toLowerCase()))}
export function resolveSkills(text:string,skills:SkillRef[]){const tokens=namedTokens(text,'/');return skills.filter(s=>s.enabled!==false&&tokens.has(slug(s.name))).slice(0,8)}
/* Skill bodies only. Global instructions and AI memory are added separately, so
   a skill can never replace user instructions. */
export function instructionsFor(text:string,skills:SkillRef[]){return resolveSkills(text,skills).filter(s=>slug(s.name)!=='compact').map(s=>'User-selected skill /'+slug(s.name)+':\n'+s.body.slice(0,16000)).join('\n\n')}
