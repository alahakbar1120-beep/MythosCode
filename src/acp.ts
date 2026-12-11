/* Pure ACP helpers. No Tauri and no DOM, so the tests can import this file
   directly and check the protocol mapping without a running app. */

/* The reasoning levels of the old Mythos Code model menu, shown only when the
   CLI itself offers an effort setting (see the effort option below). */
export const EFFORT_LEVELS=['Low','Medium','High','XHigh','Max'] as const;

export type SessionMetering={
 turnCredits:number;
 sessionCredits?:number;
 contextPercentage?:number;
 elapsedMs?:number;
 usedTools?:string[];
};

/* Credits for CLI 3.10.2: inside session/update _meta.kiro. A turn summary
   carries usage in credits; a session_usage frame carries the session total.
   The older _kiro.dev/metadata shape is still accepted. Returns null when the
   update carries no metering. */
export function meteringOf(params:Record<string,unknown>):SessionMetering|null{
 const update=(params.update??{}) as Record<string,unknown>;
 const kiro=((update._meta??{}) as Record<string,unknown>).kiro as Record<string,unknown>|undefined;
 if(kiro){
  let turn=0;
  const summaries=Array.isArray(kiro.promptTurnSummaries)?kiro.promptTurnSummaries as Record<string,unknown>[]:[];
  const tools:string[]=[];
  for(const item of summaries){
   const unit=String(item.unit??'');
   if(unit!=='credit'&&unit!=='credits')continue;
   const value=Number(item.usage);
   if(Number.isFinite(value))turn+=value;
   if(Array.isArray(item.usedTools))tools.push(...item.usedTools.map(String));
  }
  let sessionCredits:number|undefined;
  const credits=Array.isArray(kiro.credits)?kiro.credits as Record<string,unknown>[]:[];
  for(const item of credits){
   const unit=String(item.unit??'');
   if(unit!=='credit'&&unit!=='credits')continue;
   const value=Number(item.usage);
   if(Number.isFinite(value))sessionCredits=value;
  }
  const context=(kiro.contextUsage as Record<string,unknown>|undefined)?.usagePercentage;
  const contextPercentage=typeof context==='number'?context:undefined;
  const elapsed=Number(kiro.elapsedTime);
  const elapsedMs=Number.isFinite(elapsed)&&elapsed>0?elapsed:undefined;
  if(turn>0||sessionCredits!==undefined||contextPercentage!==undefined){
   return {turnCredits:turn,...(sessionCredits!==undefined?{sessionCredits}:{}),...
    (contextPercentage!==undefined?{contextPercentage}:{}),...(elapsedMs!==undefined?{elapsedMs}:{}),...(tools.length?{usedTools:tools}:{})};
  }
  return null;
 }
 /* Fallback shape: a meteringUsage list with unit credit, plus a context
    percentage and a duration under any of the known names. */
 const turn=sumCredits(params);
 const contextRaw=params.contextUsagePercentage??(params.contextUsage as Record<string,unknown>|undefined)?.usagePercentage;
 const contextPercentage=typeof contextRaw==='number'?contextRaw:undefined;
 const durationRaw=params.turnDurationMs??params.elapsedTime;
 const elapsedMs=typeof durationRaw==='number'?durationRaw:undefined;
 if(turn>0||contextPercentage!==undefined||elapsedMs!==undefined){
  return {turnCredits:turn,...(contextPercentage!==undefined?{contextPercentage}:{}),...(elapsedMs!==undefined?{elapsedMs}:{})};
 }
 return null;
}

/* Options this CLI exposes as selects, split by the category the agent sends.
   The permission level is the autopilot toggle: on means the agent runs tools
   without asking, off means it asks before it changes files. */
export type ConfigKind='model'|'mode'|'permission'|'effort'|'other';

export function configKind(option:{id?:string;category?:string;name?:string}):ConfigKind{
 const id=String(option.id??'').toLowerCase();
 const category=String(option.category??'').toLowerCase();
 const name=String(option.name??'').toLowerCase();
 if(category==='model'||id==='model')return 'model';
 if(category==='mode'||id==='mode')return 'mode';
 if(id==='autopilot'||category==='permission'||name.includes('permission')||name.includes('autopilot'))return 'permission';
 if(id==='effort'||name.includes('effort')||name.includes('reasoning'))return 'effort';
 return 'other';
}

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
