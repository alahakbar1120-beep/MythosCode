/* AI-managed memory file.
   One short summary that the model may read and extend. It is separate from the
   user instruction field: instructions are always sent, memory is only used
   while memory is enabled. Updates arrive inside the normal reply, so no extra
   model request is made. */
export const MEMORY_LIMIT=4000;
const KEY='mythos.memory.file';
export type MemoryFile={text:string;updated:number};

const empty=():MemoryFile=>({text:'',updated:0});

export function readMemoryFile():MemoryFile{
 try{
  const raw=localStorage.getItem(KEY);
  if(!raw)return empty();
  const value=JSON.parse(raw) as Partial<MemoryFile>;
  if(typeof value.text!=='string')return empty();
  return {text:value.text.slice(0,MEMORY_LIMIT),updated:Number(value.updated)||0};
 }catch{return empty()}
}

export function writeMemoryFile(text:string):MemoryFile{
 const next={text:text.replace(/\r/g,'').trim().slice(0,MEMORY_LIMIT),updated:Date.now()};
 try{localStorage.setItem(KEY,JSON.stringify(next))}catch{}
 return next;
}

export function clearMemoryFile(){try{localStorage.removeItem(KEY)}catch{}}

/* One instruction block, added only while memory is enabled. */
export function memoryInstruction(notes:string){
 const body=notes.trim()||'(empty)';
 return [
  'MEMORY (private notes you keep between conversations; never quote this block to the user):',
  body,
  'If this turn reveals a durable fact worth keeping - a stable preference, a project decision, a constraint, or an unfinished task - finish your reply with one final line that starts with MEMORY: followed by the complete updated notes, at most '+MEMORY_LIMIT+' characters. Keep the notes short, factual and free of duplicates. Replace the notes instead of appending every time. Do not add that line when there is nothing new or when the note would just repeat the current notes.'
 ].join('\n');
}

/* Pull the trailing MEMORY: line out of a reply. The line never reaches the
   visible message. */
export function extractMemoryUpdate(raw:string,current:string):{text:string;memory?:string}{
 /* Only the final non-empty line may be a memory update, and it must fit on
    that one line. A MEMORY: mention in the middle of an answer stays text. */
 const lines=raw.split('\n');
 let last=lines.length-1;
 while(last>0&&lines[last].trim()==='')last--;
 const line=lines[last]??'';
 const match=/^[ \t]*MEMORY:[ \t]*(.+)$/.exec(line);
 if(!match)return {text:raw};
 const text=lines.slice(0,last).join('\n').replace(/\s+$/,'');
 const candidate=match[1].trim();
 if(!candidate)return {text};
 const next=candidate.slice(0,MEMORY_LIMIT);
 if(next===current.trim())return {text};
 return {text,memory:next};
}
