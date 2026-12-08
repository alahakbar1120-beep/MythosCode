export type MemoryEntry={id:string;title:string;text:string;scope:'chat'|'code';enabled:boolean;created:number};
const stopWords=new Set('the a an and or to of for in on at by with from is are was were be been being as it this that these those i me my mine we our you your he she they their them do does did can could should would will just about what when where why how please help want need tell remember use into after before over under по для это как что где когда почему мне меня мой моя мои у нас мы вы тебе твой тебя он она они их не но или и в на к от из за под над при чтобы как бы ли же уже ещё вот просто'.split(/\s+/));
function tokens(value:string){return value.toLocaleLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu,' ').split(/\s+/).filter(x=>x.length>2&&!stopWords.has(x))}
function explicitMemoryRequest(query:string){return /(^|\s)@memory(?=\s|$|[,.!?;])/i.test(query)}
export function memoryIndex(cards:MemoryEntry[],scope:MemoryEntry['scope'],maxChars=2200){
 const entries=cards.filter(c=>c.scope===scope&&c.enabled).slice(0,100);
 if(!entries.length)return 'No saved memory entries in this scope.';
 let remaining=maxChars;
 const lines:string[]=[];
 for(const card of entries){
  const excerpt=card.text.replace(/\s+/g,' ').trim().slice(0,115);
  const line='- '+card.title+': '+excerpt;
  if(line.length>remaining)break;
  lines.push(line);remaining-=line.length+1;
 }
 return lines.join('\n')||'Saved memory exists, but its index is too large to display.';
}
export function selectRelevantMemory(query:string,cards:MemoryEntry[],scope:MemoryEntry['scope'],maxEntries=3,maxChars=8000){
 const entries=cards.filter(c=>c.scope===scope&&c.enabled);
 if(!entries.length)return [];
 const forceAll=explicitMemoryRequest(query);
 const queryTokens=new Set(tokens(query));
 const scored=entries.map(card=>{
  const titleTokens=tokens(card.title);
  const bodyTokens=tokens(card.text);
  let score=0;let hits=0;
  const profileWords=['style','communication','tone','response','language','preferences','writing','стиль','общение','тон','язык','предпочтения','общения'];
  if(scope==='chat'&&titleTokens.some(token=>profileWords.includes(token))){score+=8;hits+=2}
  for(const token of queryTokens){
   const titleHit=titleTokens.includes(token);
   const bodyHit=bodyTokens.includes(token);
   if(titleHit){score+=4;hits++}
   else if(bodyHit){score+=1;hits++}
  }
  const norm=score/Math.max(1,queryTokens.size);
  return {card,score:norm,hits};
 }).filter(x=>forceAll||x.hits>0)
 .sort((a,b)=>b.score-a.score||b.hits-a.hits||b.card.created-a.card.created);
 const chosen=forceAll?scored.slice(0,Math.min(10,entries.length)):scored.filter(x=>x.hits>=2||x.score>=1.5||tokens(x.card.title).some(t=>queryTokens.has(t))).slice(0,maxEntries);
 let remaining=maxChars;
 const result:MemoryEntry[]=[];
 for(const item of chosen){
  const size=item.card.title.length+item.card.text.length;
  if(size>remaining)continue;
  result.push(item.card);remaining-=size;
 }
 return result;
}
export function buildMemoryContext(query:string,cards:MemoryEntry[],scope:MemoryEntry['scope']){
 const enabled=cards.filter(c=>c.scope===scope&&c.enabled);
 if(!enabled.length)return '';
 const index=memoryIndex(cards,scope);
 const selected=selectRelevantMemory(query,cards,scope);
 const full=selected.length?selected.map(c=>'## '+c.title+'\n'+c.text).join('\n\n'):'No full entries were loaded for this message.';
 return 'MEMORY CATALOG (short index only; full entries are not attached by default):\n'+index+'\n\nRETRIEVED MEMORY FOR THIS MESSAGE:\n'+full+'\n\nUse only retrieved entries as memory facts. The catalog tells you what exists; when a listed topic appears relevant but was not retrieved, ask the user to mention @memory or the exact memory title.';
}

export const memoryExportPrompt=`Create a portable memory profile for importing into another AI assistant.

Extract only information that is explicitly supported by our conversation or saved memory. Do not invent facts or infer sensitive personal attributes. Mark uncertain or outdated details as uncertain. Omit secrets, passwords, account identifiers, private contact details and other credentials.

Prioritize:
1. Communication style and response preferences, including language, tone, formatting and how feedback should be given.
2. Stable preferences, workflows, tools and constraints.
3. Active projects: purpose, current architecture, decisions, status and next steps.
4. Long-term goals and recurring topics that would materially improve future help.
5. Important corrections: things previous assistants repeatedly got wrong.

Do not copy the full conversation. Deduplicate, use concise factual statements, and distinguish user-confirmed facts from tentative inferences. Return Markdown with a short top-level "Memory index" followed by clearly titled sections. Make it useful as long-term reference data rather than a message to the user.`;
export const codeMemoryPrompt=`Create a portable engineering brief for a coding assistant, based only on our conversation and saved notes. Do not invent facts. Omit secrets, tokens, credentials and private data.

Focus on how code should be written and how the product should look, not on communication style:
1. Stack and versions: language, framework, package manager, build and test commands.
2. Architecture: folder layout, module boundaries, where state and data live, contracts between layers.
3. Code conventions: naming, error handling, typing strictness, formatting, dependency policy, what not to add.
4. Design system in code: colour tokens, spacing scale, radii, type scale, icon set, motion rules, component patterns, accessibility requirements.
5. Constraints and review rules: performance budgets, platform limits, things that must never break.
6. Open decisions and next steps.

Return Markdown with a short "Code index" followed by titled sections. Keep it factual and dense, suitable as long-term reference data for a coding agent.`;
export function parseImportedMemory(raw:string,scope:MemoryEntry['scope'],created=Date.now()):MemoryEntry[]{
 const text=raw.replace(/\r/g,'').trim().slice(0,40000);
 if(!text)return [];
 const sections:{title:string;parts:string[]}[]=[];
 let current:{title:string;parts:string[]}|null=null;
 for(const line of text.split('\n')){
  const heading=line.match(/^#{1,3}\s+(.{1,100})\s*$/);
  if(heading){current={title:heading[1].trim(),parts:[]};sections.push(current);continue}
  if(!current){current={title:'Imported memory',parts:[]};sections.push(current)}
  current.parts.push(line);
 }
 const output:MemoryEntry[]=[];
 for(const section of sections){
  const body=section.parts.join('\n').trim();
  if(!body)continue;
  const paragraphs=body.split(/\n\s*\n/);
  let chunk='';let part=1;
  const push=()=>{if(!chunk.trim())return;output.push({id:crypto.randomUUID(),title:(part===1?section.title:section.title+' · '+part).slice(0,100),text:chunk.trim().slice(0,4000),scope,enabled:true,created:created+output.length});chunk='';part++};
  for(const paragraph of paragraphs){
   if((chunk+'\n\n'+paragraph).length>4000)push();
   chunk=chunk?chunk+'\n\n'+paragraph:paragraph;
  }
  push();
  if(output.length>=100)break;
 }
 return output.slice(0,100);
}
