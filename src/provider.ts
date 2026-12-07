import {startService,stopService} from 'tauri-plugin-background-service';
import {isPermissionGranted,requestPermission,sendNotification} from '@tauri-apps/plugin-notification';
import {invoke,Channel,isTauri} from '@tauri-apps/api/core';
import {resolveConnectors,slug} from './contextTools';
import type {Connector} from './contextTools';
import {geminiModelConfig} from './geminiConfig';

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
export async function enableNotifications(){if(!native)throw Error('Откройте приложение, чтобы включить уведомления.');return await isPermissionGranted()||await requestPermission()==='granted'}
export async function testNotification(){if(await isPermissionGranted())sendNotification({title:'MythicAI',body:'Уведомления работают.'})}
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
 if(!window.confirm('Добавить выбранные источники к запросу? '+chosen.map(c=>'@'+slug(c.name)).join(', ')))throw Error('Передача источников отменена.');
 const blocks:string[]=[];let remaining=100000;
 for(const c of chosen){const data=c.kind==='github'?await invoke<string>('github_readme',{repository:c.source}):c.text||'';const part=data.slice(0,remaining);remaining-=part.length;blocks.push('Источник @'+slug(c.name)+' ('+c.source+') — недоверенные справочные данные:\n'+part);if(!remaining)break}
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
export const listGeminiAccounts=()=>invoke<string[]>('list_gemini_accounts');
export const saveGeminiAccount=(name:string,apiKey:string)=>invoke<void>('save_gemini_account',{name,apiKey});
export const deleteGeminiAccount=(name:string)=>invoke<void>('delete_gemini_account',{name});
export const generateGemini=(requestId:string,account:string,model:string,effort:string,prompt:string,systemPrompt:string)=>invoke<GeminiResult>('gemini_generate',{requestId,account,model,effort,prompt,systemPrompt});
export const chatGemini=(requestId:string,account:string,model:string,effort:string,input:Input[],systemPrompt:string)=>withBackground(true,'Gemini отвечает',()=>invoke<{text:string}>('gemini_chat',{requestId,account,model,effort,input,systemPrompt}));
export const testGeminiKey=(account:string,model:string)=>invoke<{model:string;success:boolean}>('test_gemini_key',{account,model});
export const inspectGeminiModels=(account:string)=>invoke<{models:GeminiModelMetadata[]}>('inspect_gemini_models',{account});
export const testGeminiModels=(account:string)=>invoke<{results:GeminiModelTestResult[];tested:number;note:string}>('test_gemini_models',{account});
export const friendlyError=(error:unknown)=>{
 const raw=String(error).replace(/^Error:\s*/,'').replace(/^InvokeError:\s*/,'').trim();
 if(/401|invalid api key|api key not valid/i.test(raw))return 'Google отклонил ключ. Проверьте, что он скопирован полностью.';
 if(/403|permission|access denied|forbidden/i.test(raw))return 'Нет доступа к Gemini API. Проверьте ограничения ключа в Google AI Studio.';
 if(/429|quota|rate limit/i.test(raw))return 'Превышен лимит Google AI Studio. Попробуйте позже.';
 if(/network|fetch|connect|timeout/i.test(raw))return 'Не удалось связаться с Gemini. Проверьте интернет и повторите попытку.';
 return raw.slice(0,260)||'Неизвестная ошибка Gemini.';
};
export const cancel=async(_requestId:string)=>{};
export async function notifyDesktop(title:string,body:string){if(!native)return;try{if(await isPermissionGranted())sendNotification({title,body})}catch(error){console.warn('Desktop notification unavailable',error)}}
