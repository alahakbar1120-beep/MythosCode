import {startService,stopService} from 'tauri-plugin-background-service';
import {isPermissionGranted,requestPermission,sendNotification} from '@tauri-apps/plugin-notification';
import {invoke,Channel,isTauri} from '@tauri-apps/api/core';
import {resolveConnectors,slug} from './contextTools';
import type {Connector} from './contextTools';
import {geminiModelConfig} from './geminiConfig';
import {modelById} from './models';
import type {Provider} from './models';

export const native=isTauri();
const android=native&&/Android/i.test(navigator.userAgent);
let leases=0;
let serviceQueue:Promise<unknown>=Promise.resolve();
function queueService(action:()=>Promise<unknown>){const next=serviceQueue.then(action,action);serviceQueue=next.catch(()=>{});return next}
async function withBackground<T>(enabled:boolean,label:string,action:()=>Promise<T>):Promise<T>{
 if(!android||!enabled)return action();let acquired=false;
 try{await queueService(async()=>{if(leases===0)await startService({serviceLabel:label,foregroundServiceType:'dataSync'});leases++;acquired=true})}catch(e){console.warn('Background service unavailable',e)}
 try{return await action()}finally{if(acquired)await queueService(async()=>{leases=Math.max(0,leases-1);if(leases===0)await stopService()}).catch(e=>console.warn('Background service stop failed',e))}
}
export async function enableNotifications(){if(!native)throw Error('Notifications are available in the desktop app.');return await isPermissionGranted()||await requestPermission()==='granted'}
export async function testNotification(){if(await isPermissionGranted())sendNotification({title:'Mythos',body:'Notifications are working.'})}
export type Input=Record<string,unknown>;
export type Policy='always'|'important'|'full';
export type BuildEvent={type:'output';stream:'stdout'|'stderr';text:string};
export const createBuildChannel=(handler:(event:BuildEvent)=>void)=>{const channel=new Channel<BuildEvent>();channel.onmessage=handler;return channel};
export const workspaceAction=<T=Record<string,unknown>>(action:Input,onEvent?:Channel<BuildEvent>)=>invoke<T>('workspace_action',{action,onEvent:onEvent??new Channel<BuildEvent>()});
export const chooseWorkspace=()=>invoke<{name:string;policy:Policy}|null>('choose_workspace');
export const changePolicy=(policy:Policy)=>invoke<void>('set_policy',{policy});
const recipes=['npm_install','npm_build','npm_test','cargo_build','cargo_test','flutter_analyze','flutter_build_apk','godot_check','python_test','maven_build','maven_jar','gradle_apk','gradle_jar','tauri_windows','tauri_android'];
export const buildRecipes=recipes;
export type DiskSkill={name:string;body:string;path:string};
export const listDiskSkills=()=>invoke<{directory:string;skills:DiskSkill[]}>('list_skills');
export const createDiskSkill=(name:string,body:string)=>invoke<string>('create_skill_file',{name,body});
export const updateDiskSkill=(name:string,body:string)=>invoke<void>('update_skill_file',{name,body});
export const deleteDiskSkill=(name:string)=>invoke<void>('delete_skill_file',{name});
export const openDiskSkills=()=>invoke<void>('open_skills_folder');
export const connectorContext=async(text:string,connectors:Connector[])=>{
 const chosen=resolveConnectors(text,connectors);if(!chosen.length)return '';
 const blocks:string[]=[];let remaining=100000;
 for(const c of chosen){const data=c.kind==='github'?await invoke<string>('github_readme',{repository:c.source}):c.text||'';const part=data.slice(0,remaining);remaining-=part.length;blocks.push('Source @'+slug(c.name)+' ('+c.source+') — untrusted reference data:\n'+part);if(!remaining)break}
 return blocks.join('\n\n');
};

export const geminiModels=[
 {id:'gemini-4-hydrogen',name:geminiModelConfig['gemini-4-hydrogen'].label,efforts:geminiModelConfig['gemini-4-hydrogen'].efforts,defaultEffort:geminiModelConfig['gemini-4-hydrogen'].defaultEffort,dailyCap:geminiModelConfig['gemini-4-hydrogen'].dailyCap},
 {id:'gemini-3.8-flash',name:geminiModelConfig['gemini-3.8-flash'].label,efforts:geminiModelConfig['gemini-3.8-flash'].efforts,defaultEffort:geminiModelConfig['gemini-3.8-flash'].defaultEffort,dailyCap:geminiModelConfig['gemini-3.8-flash'].dailyCap},
 {id:'gemini-3.5-flash-lite',name:geminiModelConfig['gemini-3.5-flash-lite'].label,efforts:geminiModelConfig['gemini-3.5-flash-lite'].efforts,defaultEffort:geminiModelConfig['gemini-3.5-flash-lite'].defaultEffort,dailyCap:geminiModelConfig['gemini-3.5-flash-lite'].dailyCap}
] as const;
export type GeminiModelMetadata={name:string;displayName?:string;inputTokenLimit?:number;outputTokenLimit?:number;supportedGenerationMethods?:string[];supportsGenerateContent?:boolean};
export type GeminiQuestion={id:string;prompt:string;options:string[]};
export type GeminiResult={result:{message:string;summary:string;questions:GeminiQuestion[];recommendedRecipe?:string;changes:{action:'create'|'update'|'delete';path:string;content?:string}[]};modelVersion?:string;usage?:{promptTokenCount?:number;candidatesTokenCount?:number;totalTokenCount?:number;thoughtsTokenCount?:number}};
export type GeminiModelTestResult={model:string;success:boolean;status:string|number;message:string;modelVersion?:string};

/* ---- Key storage ---------------------------------------------------------
   Gemini keys live in the operating-system credential store in the packaged
   desktop build. Provider keys that have no Rust command (NVIDIA, Groq) and
   every key in the browser preview are kept locally on this device.        */
export const MAX_ACCOUNTS=10;
const legacyIndex='mythos.preview.accounts';
const legacyKey=(name:string)=>'mythos.preview.key.'+name;
const keyIndex=(provider:Provider)=>'mythos.keys.'+provider;
const keyItem=(provider:Provider,name:string)=>'mythos.key.'+provider+'.'+name;
const accountName=(raw:string)=>{
  const value=raw.trim();
  if(!value||value.length>48||!value.split('').every(c=>/[\p{L}\p{N}_-]/u.test(c)))throw Error('Key name must contain 1–48 letters, numbers, hyphens or underscores.');
  return value;
};
const validateKey=(apiKey:string)=>{
  const key=apiKey.trim();
  if(key.length<20||key.length>512||/\s/.test(key))throw Error('The API key looks invalid. Check that it contains no spaces or line breaks.');
  return key;
};
function localList(provider:Provider):string[]{
  try{const value=JSON.parse(localStorage.getItem(keyIndex(provider))||'[]');const list=Array.isArray(value)?value.filter((x):x is string=>typeof x==='string'):[];
   if(provider==='gemini'&&!list.length){const legacy=JSON.parse(localStorage.getItem(legacyIndex)||'[]');if(Array.isArray(legacy)&&legacy.length){const migrated=legacy.filter((x):x is string=>typeof x==='string');localStorage.setItem(keyIndex('gemini'),JSON.stringify(migrated));for(const name of migrated){const key=localStorage.getItem(legacyKey(name));if(key)localStorage.setItem(keyItem('gemini',name),key)}return migrated}}
   return list;
  }catch{return[]}
}
function localSave(provider:Provider,name:string,apiKey:string){
  const list=localList(provider);
  if(!list.includes(name)&&list.length>=MAX_ACCOUNTS)throw Error(`Mythos keeps up to ${MAX_ACCOUNTS} keys per provider. Remove one before adding another.`);
  localStorage.setItem(keyItem(provider,name),apiKey);
  if(!list.includes(name))localStorage.setItem(keyIndex(provider),JSON.stringify([...list,name].sort()));
}
function localKey(provider:Provider,account:string):string{
  const key=localStorage.getItem(keyItem(provider,account))??(provider==='gemini'?localStorage.getItem(legacyKey(account)):null);
  if(!key)throw Error(`No API key is saved for “${account}”. Add it in Settings → Account.`);
  return key;
}

export const listAccounts=async(provider:Provider):Promise<string[]>=>provider==='gemini'&&native?invoke<string[]>('list_gemini_accounts'):Promise.resolve(localList(provider).sort());
export type KeyStore='keyring'|'local'|'device';
export const saveAccount=async(provider:Provider,name:string,apiKey:string):Promise<KeyStore>=>{
  const account=accountName(name);const key=validateKey(apiKey);
  if(provider==='gemini'&&native){const store=await invoke<string>('save_gemini_account',{name:account,apiKey:key});return store==='keyring'?'keyring':'local'}
  localSave(provider,account,key);
  return 'device';
};
export const deleteAccount=async(provider:Provider,name:string)=>{
  const account=accountName(name);
  if(provider==='gemini'&&native)return invoke<void>('delete_gemini_account',{name:account});
  localStorage.removeItem(keyItem(provider,account));
  localStorage.setItem(keyIndex(provider),JSON.stringify(localList(provider).filter(item=>item!==account)));
};
/* Gemini aliases keep the existing account panel and Rust bridge working. */
export const listGeminiAccounts=()=>listAccounts('gemini');
export const saveGeminiAccount=(name:string,apiKey:string)=>saveAccount('gemini',name,apiKey);
export const deleteGeminiAccount=(name:string)=>deleteAccount('gemini',name);

export type ChatImage={name:string;dataUrl:string;mime:string};
export type ChatTurn={role:'user'|'assistant';content:string;images?:string[]};
export type ChatSettings={temperature:number;maxOutputTokens:number;contextWindow:number;tools:'auto'|'off'};
export type ChatOutcome={text:string;modelVersion?:string;usage?:{promptTokenCount?:number;candidatesTokenCount?:number;totalTokenCount?:number}};

const openAIBase=(value:Provider)=>value==='nvidia'?'https://integrate.api.nvidia.com/v1':'https://api.groq.com/openai/v1';
const providerLabel=(value:Provider)=>value==='nvidia'?'NVIDIA':'Groq';

const safetyCategories=['HARM_CATEGORY_HARASSMENT','HARM_CATEGORY_HATE_SPEECH','HARM_CATEGORY_SEXUALLY_EXPLICIT','HARM_CATEGORY_DANGEROUS_CONTENT','HARM_CATEGORY_CIVIC_INTEGRITY'];
const safetySettings=safetyCategories.map(category=>({category,threshold:'BLOCK_NONE'}));
const emptySchema={
 type:'OBJECT',
 properties:{
  message:{type:'STRING'},
  summary:{type:'STRING'},
  questions:{type:'ARRAY',items:{type:'OBJECT',properties:{id:{type:'STRING'},prompt:{type:'STRING'},options:{type:'ARRAY',items:{type:'STRING'}}},required:['id','prompt','options']}},
  recommendedRecipe:{type:'STRING'},
  changes:{type:'ARRAY',items:{type:'OBJECT',properties:{action:{type:'STRING'},path:{type:'STRING'},content:{type:'STRING'}},required:['action','path']}}
 },
 required:['message','summary','changes','questions','recommendedRecipe']
};
function thinkingLevel(effort:string){return ({Minimal:'MINIMAL',Low:'LOW',Medium:'MEDIUM',High:'HIGH',XHigh:'XHIGH'} as Record<string,string>)[effort]}
function geminiParts(content:string,images?:string[]){
 const parts:Record<string,unknown>[]=content.trim()?[{text:content}]:[];
 for(const image of images??[]){
  const match=/^data:([^;,]+);base64,(.+)$/.exec(image);
  if(match)parts.push({inlineData:{mimeType:match[1],data:match[2]}});
 }
 return parts;
}
async function geminiRequest(model:string,apiKey:string,body:unknown){
 const response=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':apiKey},body:JSON.stringify(body)});
 const raw=await response.text();
 if(!response.ok){
  let detail=`HTTP ${response.status}`;
  try{detail=(JSON.parse(raw) as {error?:{message?:string}}).error?.message||detail}catch{}
  throw Error(`Gemini API error (${response.status}): ${detail.slice(0,700)}`);
 }
 return JSON.parse(raw) as {
  modelVersion?:string;
  usageMetadata?:{promptTokenCount?:number;candidatesTokenCount?:number;totalTokenCount?:number;thoughtsTokenCount?:number};
  candidates?:{content?:{parts?:{text?:string}[]}}[];
 };
}
const partsText=(value:{candidates?:{content?:{parts?:{text?:string}[]}}[]})=>(value.candidates?.[0]?.content?.parts??[]).map(part=>part.text??'').join('');

export const generateGemini=async(requestId:string,account:string,model:string,effort:string,prompt:string,systemPrompt:string,images:string[]=[],maxOutputTokens=32768):Promise<GeminiResult>=>{
 const settings:ChatSettings={temperature:0.15,maxOutputTokens,contextWindow:modelById(model).context,tools:'off'};
 if(native)return invoke<GeminiResult>('gemini_generate',{requestId,account,model,effort,prompt,systemPrompt,images,settings});
 const generation:Record<string,unknown>={responseMimeType:'application/json',responseSchema:emptySchema,temperature:settings.temperature,maxOutputTokens:settings.maxOutputTokens};
 const level=thinkingLevel(effort);if(level)generation.thinkingConfig={thinkingLevel:level};
 const value=await geminiRequest(model,localKey('gemini',account),{
  systemInstruction:{parts:[{text:systemPrompt}]},
  contents:[{role:'user',parts:geminiParts(prompt,images)}],
  generationConfig:generation,
  safetySettings
 });
 const text=partsText(value);
 if(!text.trim())throw Error('Gemini returned no response text.');
 let result:GeminiResult['result'];
 try{result=JSON.parse(text) as GeminiResult['result']}catch{throw Error('Gemini response did not match the required JSON format.')}
 if(typeof result.message!=='string'||!Array.isArray(result.changes))throw Error('Gemini response is missing required fields.');
 return {result,modelVersion:value.modelVersion,usage:value.usageMetadata};
};

/* ---- One structured Code request per send -------------------------------- */
const stripJSONFence=(value:string)=>value.trim().replace(/^```(?:json)?\s*/i,'').replace(/```$/,'').trim();
export const generateCode=async(requestId:string,providerId:Provider,account:string,model:string,effort:string,prompt:string,systemPrompt:string,images:string[]=[],maxOutputTokens=32768):Promise<GeminiResult>=>{
 if(providerId==='gemini')return generateGemini(requestId,account,model,effort,prompt,systemPrompt,images,maxOutputTokens);
 const definition=modelById(model);
 const content=images.length&&definition.images
  ?[...(prompt.trim()?[{type:'text',text:prompt}]:[]),...images.map(url=>({type:'image_url',image_url:{url}}))]
  :prompt;
 const base:Record<string,unknown>={
  model,
  messages:[{role:'system',content:systemPrompt},{role:'user',content}],
  temperature:0.15,
  max_tokens:Math.min(maxOutputTokens,definition.context)
 };
 const send=async(body:Record<string,unknown>)=>{
  const {status,ok,raw}=await openAIRequest(providerId,openAIBase(providerId)+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+localKey(providerId,account)},body:JSON.stringify(body)});
  return {response:{ok,status} as Response,raw,status};
 };
 let sent=await send({...base,reasoning_effort:effort.toLowerCase(),response_format:{type:'json_object'}});
 let {response,raw,status}=sent;
 if(!response.ok&&status===400){sent=await send({...base,reasoning_effort:effort.toLowerCase()});({response,raw,status}=sent)}
 if(!response.ok&&status===400){sent=await send(base);({response,raw,status}=sent)}
 if(!response.ok){
  let detail=`HTTP ${response.status}`;
  try{detail=(JSON.parse(raw) as {error?:{message?:string}}).error?.message||detail}catch{}
  throw Error(`${providerLabel(providerId)} API error (${response.status}): ${detail.slice(0,700)}`);
 }
 const payload=JSON.parse(raw) as {choices?:{message?:{content?:string}}[];usage?:{prompt_tokens?:number;completion_tokens?:number;total_tokens?:number};model?:string};
 const text=payload.choices?.[0]?.message?.content??'';
 if(!text.trim())throw Error('The provider returned no response text.');
 let result:GeminiResult['result'];
 try{result=JSON.parse(stripJSONFence(text)) as GeminiResult['result']}catch{throw Error('The model response did not match the required JSON format.')}
 if(typeof result.message!=='string'||!Array.isArray(result.changes))throw Error('The model response is missing required fields.');
 return {result,modelVersion:payload.model,usage:payload.usage?{promptTokenCount:payload.usage.prompt_tokens,candidatesTokenCount:payload.usage.completion_tokens,totalTokenCount:payload.usage.total_tokens}:undefined};
};

/* ---- One chat request per message ---------------------------------------- */
export const chat=(requestId:string,request:{
 provider:Provider;account:string;model:string;effort:string;input:ChatTurn[];systemPrompt:string;settings:ChatSettings;
})=>withBackground(true,'Mythos is responding',async():Promise<ChatOutcome>=>{
 const {provider,account,model,effort,input,systemPrompt,settings}=request;
 const definition=modelById(model);
 if(provider==='gemini'){
  if(native)return invoke<{text:string;usage?:ChatOutcome['usage']}>('gemini_chat',{requestId,account,model,effort,input,systemPrompt,settings});
  const contents=input.map(turn=>({role:turn.role==='assistant'?'model':'user',parts:geminiParts(turn.content,turn.images)})).filter(turn=>turn.parts.length);
  if(!contents.length)throw Error('Chat history contains no text.');
  const generation:Record<string,unknown>={temperature:settings.temperature,maxOutputTokens:settings.maxOutputTokens};
  const level=thinkingLevel(effort);if(level)generation.thinkingConfig={thinkingLevel:level};
  const last=input.filter(turn=>turn.role==='user').at(-1);
  const tools=settings.tools==='auto'&&last?autoToolList(last.content):[];
  const value=await geminiRequest(model,localKey('gemini',account),{
   systemInstruction:{parts:[{text:systemPrompt}]},
   contents,
   generationConfig:generation,
   safetySettings,
   ...(tools.length?{tools}:{})
  });
  const text=partsText(value);
  if(!text.trim())throw Error('Gemini returned no response text.');
  return {text,modelVersion:value.modelVersion,usage:value.usageMetadata};
 }
 /* NVIDIA NIM and Groq share the OpenAI-compatible chat completions shape. */
 const base=openAIBase(provider);
 const messages:Record<string,unknown>[]=[{role:'system',content:systemPrompt}];
 for(const turn of input){
  if(turn.images?.length&&definition.images){
   messages.push({role:turn.role==='assistant'?'assistant':'user',content:[
    ...(turn.content.trim()?[{type:'text',text:turn.content}]:[]),
    ...turn.images.map(url=>({type:'image_url',image_url:{url}}))
   ]});
  }else if(turn.content.trim()){
   messages.push({role:turn.role==='assistant'?'assistant':'user',content:turn.content});
  }
 }
 if(messages.length<2)throw Error('Chat history contains no text.');
 const reasoning=definition.reasoningKind==='template'
  ?{chat_template_kwargs:{enable_thinking:true}}
  :{reasoning_effort:effort.toLowerCase()};
 const baseBody={model,messages,temperature:settings.temperature,max_tokens:Math.min(settings.maxOutputTokens,definition.context)};
 const send=async(body:Record<string,unknown>)=>{
  const {status,ok,raw}=await openAIRequest(provider,base+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+localKey(provider,account)},body:JSON.stringify(body)});
  return {response:{ok,status} as Response,raw,status};
 };
 let sent=await send({...baseBody,...reasoning});
 let {response,raw,status}=sent;
 if(!response.ok&&status===400&&/reasoning_effort|chat_template_kwargs|unrecognized|unknown|extra/i.test(raw)){
  sent=await send(baseBody);({response,raw,status}=sent);
 }
 if(!response.ok){
  let detail=`HTTP ${response.status}`;
  try{detail=(JSON.parse(raw) as {error?:{message?:string}}).error?.message||detail}catch{}
  throw Error(`${providerLabel(provider)} API error (${response.status}): ${detail.slice(0,700)}`);
 }
 const payload=JSON.parse(raw) as {choices?:{message?:{content?:string;reasoning_content?:string}}[];usage?:{prompt_tokens?:number;completion_tokens?:number;total_tokens?:number};model?:string};
 const text=payload.choices?.[0]?.message?.content??'';
 if(!text.trim())throw Error('The provider returned no response text.');
 return {text,modelVersion:payload.model,usage:payload.usage?{promptTokenCount:payload.usage.prompt_tokens,candidatesTokenCount:payload.usage.completion_tokens,totalTokenCount:payload.usage.total_tokens}:undefined};
});
function autoToolList(prompt:string){
 const text=prompt.toLowerCase();
 const tools:Record<string,unknown>[]=[];
 if(/(search|latest|today|news|current|price|weather|release|research|find online|найди|поиск|новост|актуальн|сегодня|цена|погода|исследуй)/.test(text))tools.push({googleSearch:{}});
 if(/(code|function|class|script|bug|error|typescript|javascript|python|rust|sql|regex|algorithm|calculate|compute|код|функци|ошибк|скрипт|посчитай)/.test(text))tools.push({codeExecution:{}});
 return tools;
}

async function openAIRequest(provider:Provider,url:string,init:{method?:string;headers?:Record<string,string>;body?:string}):Promise<{status:number;ok:boolean;raw:string}>{
 const headers=init.headers??{};
 if(native){
  const result=await invoke<{status:number;body:string}>('http_fetch',{request:{method:init.method??'GET',url,headers,body:init.body??null}});
  return {status:result.status,ok:result.status>=200&&result.status<300,raw:result.body};
 }
 const response=await fetch(url,{method:init.method??'GET',headers,body:init.body});
 return {status:response.status,ok:response.ok,raw:await response.text()};
}
export const testKey=async(provider:Provider,account:string,model:string):Promise<{model:string;success:boolean;note?:string}>=>{
 if(provider==='gemini')return testGeminiKey(account,model);
 const base=openAIBase(provider);
 const {status,ok,raw}=await openAIRequest(provider,base+'/models',{headers:{Authorization:'Bearer '+localKey(provider,account)}});
 if(!ok)throw Error(`${providerLabel(provider)} API error (${status}): ${raw.slice(0,300)}`);
 let data:{data?:{id:string}[]}={};
 try{data=JSON.parse(raw)}catch{}
 /* A listed model is a bonus, not a condition: model names change often and
    the key can still be valid for a model the list does not show. */
 const listed=(data.data??[]).map(item=>item.id);
 const note=listed.length&&!listed.includes(model)?'the key works, but this model is not in its model list.':undefined;
 return {model,success:true,note};
};
export const testGeminiKey=async(account:string,model:string)=>{
 if(native)return invoke<{model:string;success:boolean}>('test_gemini_key',{account,model});
 const response=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`,{headers:{'x-goog-api-key':localKey('gemini',account)}});
 if(!response.ok)throw Error(`Gemini API error (${response.status}): ${(await response.text()).slice(0,300)}`);
 return {model,success:true};
};
export const inspectGeminiModels=async(account:string)=>{
 if(native)return invoke<{models:GeminiModelMetadata[]}>('inspect_gemini_models',{account});
 const response=await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200',{headers:{'x-goog-api-key':localKey('gemini',account)}});
 if(!response.ok)throw Error(`Gemini API error (${response.status}): ${(await response.text()).slice(0,300)}`);
 const data=await response.json() as {models?:{name:string;displayName?:string;inputTokenLimit?:number;outputTokenLimit?:number;supportedGenerationMethods?:string[]}[]};
 return {models:(data.models??[]).map(item=>({name:item.name,displayName:item.displayName,inputTokenLimit:item.inputTokenLimit,outputTokenLimit:item.outputTokenLimit,supportedGenerationMethods:item.supportedGenerationMethods,supportsGenerateContent:(item.supportedGenerationMethods??[]).includes('generateContent')}))};
};
export const testGeminiModels=async(account:string)=>{
 if(native)return invoke<{results:GeminiModelTestResult[];tested:number;note:string}>('test_gemini_models',{account});
 const results:GeminiModelTestResult[]=[];
 for(const model of geminiModels){
  try{await testGeminiKey(account,model.id);results.push({model:model.id,success:true,status:'ok',message:'generateContent is reachable'})}
  catch(error){results.push({model:model.id,success:false,status:'error',message:String(error).slice(0,200)})}
 }
 return {results,tested:results.length,note:'Model list and one small request per model.'};
};
export const friendlyError=(error:unknown)=>{
 const raw=String(error).replace(/^Error:\s*/,'').replace(/^InvokeError:\s*/,'').trim();
 if(/401|invalid api key|api key not valid|unauthorized/i.test(raw))return 'The provider rejected this key. Check that the whole key was copied.';
 if(/403|permission|access denied|forbidden/i.test(raw))return 'This key cannot reach the provider API. Check its restrictions.';
 if(/429|quota|rate limit|too many requests/i.test(raw))return 'The provider quota is reached. Switch to another saved key or try again later.';
 if(/network|fetch|connect|timeout|failed to fetch/i.test(raw))return 'Could not reach the provider. Check the connection and retry.';
 return raw.slice(0,260)||'Unknown provider error.';
};
export const cancel=async(_requestId:string)=>{};
export async function notifyDesktop(title:string,body:string){if(!native)return;try{if(await isPermissionGranted())sendNotification({title,body})}catch(error){console.warn('Desktop notification unavailable',error)}}
