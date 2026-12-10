/* Local conversation compaction.
   This runs inside the application and never calls a model. It keeps the
   decisions, requirements and open work, drops repeated text and old code
   blocks, and leaves the recent turns untouched. */
export type CompactMessage={role:'user'|'assistant';text:string};
export type CompactResult={summary:string;kept:CompactMessage[];dropped:number;summaryChars:number};

const decisionWords=/\b(decided|decision|must|required|requirement|constraint|rule|use |uses |instead|switch(ed)? to|fix(ed)?|cause|root cause|because|api|endpoint|schema|migration|rename[ds]?|version|limit|config|todo|open|remaining|next step|unfinished)\b|реш(ено|или)|требу(ется|ется)|нужно|нельзя|причина|исправ(ил|лено)|решение|ограничен|далее|осталось/gi;
const noiseWords=/^(ok|okay|thanks|thank you|спасибо|понял|да|yes|no|нет|хорошо|продолжай|continue)[.!]?$/i;

function normalize(text:string){
 return text.toLowerCase().replace(/\s+/g,' ').replace(/[^\p{L}\p{N} ]/gu,'').trim();
}
function clip(text:string,limit:number){
 const clean=text.replace(/\r/g,'').replace(/\n{3,}/g,'\n\n').trim();
 return clean.length>limit?clean.slice(0,limit).trimEnd()+'…':clean;
}
function codeStripped(text:string){
 return text.replace(/```[\s\S]*?```/g,'[code omitted]');
}

export function summarizeLocally(messages:CompactMessage[],options:{keepRecent?:number;maxChars?:number}={}):CompactResult{
 const keepRecent=Math.max(2,options.keepRecent??4);
 const maxChars=Math.max(600,options.maxChars??4000);
 const kept=messages.slice(-keepRecent);
 const older=messages.slice(0,Math.max(0,messages.length-keepRecent));
 const requirements:string[]=[];
 const decisions:string[]=[];
 const openWork:string[]=[];
 const seen=new Set<string>();
 const push=(list:string[],line:string)=>{
  const key=normalize(line);
  if(!key||key.length<12||seen.has(key))return;
  seen.add(key);list.push(line);
 };
 for(const message of older){
  const plain=codeStripped(message.text).replace(/\n{2,}/g,'\n');
  const sentences=plain.split(/(?<=[.!?])\s+|\n+/).map(item=>item.trim()).filter(Boolean);
  for(const sentence of sentences){
   if(noiseWords.test(sentence))continue;
   if(sentence.length<12)continue;
   const entry=clip(sentence,220);
   if(message.role==='user'){push(requirements,entry);continue}
   if(decisionWords.test(sentence))push(decisions,entry);
   decisionWords.lastIndex=0;
   if(/\b(todo|open|remaining|next step|unfinished|not done|pending)\b|осталось|не готово|далее/i.test(sentence))push(openWork,entry);
  }
 }
 const sections:string[]=[];
 const build=(title:string,items:string[],limit:number)=>{
  if(!items.length)return;
  const lines:string[]=[];
  let size=title.length;
  for(const item of items.slice(-limit)){if(size+item.length>maxChars/2)break;lines.push('- '+item);size+=item.length+3}
  if(lines.length)sections.push(title+'\n'+lines.join('\n'));
 };
 build('Earlier requirements',requirements,14);
 build('Decisions and technical details',decisions,16);
 build('Open work',openWork,8);
 let summary=sections.join('\n\n');
 if(!summary)summary='Earlier messages contained no durable requirements; only the recent turns are kept.';
 if(summary.length>maxChars)summary=summary.slice(0,maxChars-1)+'…';
 return {summary,kept,dropped:older.length,summaryChars:summary.length};
}

export const COMPACT_NOTICE=(kept:number,dropped:number)=>`Compacted locally: ${dropped} earlier ${dropped===1?'message':'messages'} summarised, last ${kept} kept. No model request was sent.`;
