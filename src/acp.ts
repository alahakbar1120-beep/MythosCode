/* Pure ACP helpers. No Tauri and no DOM, so the tests can import this file
   directly and check the protocol mapping without a running app. */

export type ToolCall={toolCallId:string;title:string;kind?:string;status?:string;detail?:string;locations?:string[];changed?:string[]};

export function readToolCall(update:Record<string,unknown>):ToolCall{
 const content=Array.isArray(update.content)?update.content as Record<string,unknown>[]:[];
 const texts:string[]=[];
 const changed:string[]=[];
 for(const block of content){
  const inner=(block.type==='content'?block.content:block) as Record<string,unknown>|undefined;
  if(!inner)continue;
  if(inner.type==='text'&&typeof inner.text==='string')texts.push(inner.text);
  if(inner.type==='diff'&&typeof inner.path==='string'){changed.push(inner.path);texts.push('Changed '+inner.path)}
 }
 const locations=Array.isArray(update.locations)
  ?(update.locations as Record<string,unknown>[]).map(item=>String(item.path??'')).filter(Boolean)
  :[];
 const raw=update.rawInput??update.raw_input;
 if(raw&&!texts.length){
  try{texts.push(typeof raw==='string'?raw:JSON.stringify(raw,null,1).slice(0,800))}catch{/* not printable */}
 }
 return {
  toolCallId:String(update.toolCallId??update.tool_call_id??''),
  title:String(update.title??update.toolName??update.name??'Tool call'),
  kind:typeof update.kind==='string'?update.kind:undefined,
  status:typeof update.status==='string'?update.status:undefined,
  detail:texts.filter(Boolean).join('\n').slice(0,1200)||undefined,
  locations:locations.length?locations:undefined,
  changed:changed.length?changed:undefined
 };
}

export function readText(update:Record<string,unknown>):string{
 const content=(update.content as Record<string,unknown>|undefined)??update;
 return typeof content?.text==='string'?content.text:'';
}

/* Kiro reports spending only as credits in meteringUsage. Sum one turn. */
export function sumCredits(params:Record<string,unknown>):number{
 const list=Array.isArray(params.meteringUsage)?params.meteringUsage as Record<string,unknown>[]:[];
 let total=0;
 for(const item of list){
  const unit=String(item.unit??'');
  if(unit!=='credit'&&unit!=='credits')continue;
  const value=Number(item.value);
  if(Number.isFinite(value))total+=value;
 }
 return total;
}

export function friendlyError(error:unknown){
 const raw=String(error??'').replace(/^Error:\s*/,'').trim();
 if(/not connected/i.test(raw))return 'Kiro CLI is not connected. Open Settings → Kiro and press Connect.';
 if(/authentication|sign.?in|login/i.test(raw))return 'Kiro needs a sign-in. Open Settings → Kiro and press Sign in.';
 if(/ENOENT|not found|spawn/i.test(raw))return 'Kiro CLI was not found. Install it, then set its path in Settings → Kiro.';
 return raw||'Kiro returned an unknown error.';
}

export function statusOf(value:string|undefined):'running'|'done'|'error'{
 if(value==='completed'||value==='done')return 'done';
 if(value==='failed'||value==='error'||value==='rejected')return 'error';
 return 'running';
}
