import {invoke,isTauri} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import type {UnlistenFn} from '@tauri-apps/api/event';
import {friendlyError as acpFriendly} from './acp.ts';
export const friendlyError=acpFriendly;

/* Typed bridge to the Rust ACP client. Every value below comes from the real
   kiro-cli process or from the protocol; nothing is simulated here. */

export const kiroNative=isTauri();

export type DetectResult={found:boolean;path:string;version:string;tried?:string[];hint?:string};
export type Connection={running:boolean;path:string;version:string;authenticated:boolean;loadSession?:boolean;authMethods?:{id?:string;name?:string;type?:string}[];agentCapabilities?:Record<string,unknown>;agentInfo?:Record<string,unknown>;protocolVersion?:unknown};
export type ConfigOption={id:string;name?:string;label?:string;description?:string;category?:string;currentValue?:unknown;options?:{value:string;name?:string;label?:string;description?:string}[]};
export type ModeInfo={id:string;name?:string;label?:string;description?:string};
export type NewSession={sessionId:string;modes?:{currentModeId?:string;availableModes?:ModeInfo[]};configOptions?:ConfigOption[];models?:{currentModelId?:string;availableModels?:{modelId:string;name?:string;description?:string}[]}};
export type CreditState={sessionId:string;turnCredits:number;sessionCredits:number;turns:number;contextUsagePercentage?:number|null;turnDurationMs?:number|null};
export type TurnResult={stopReason?:string;[key:string]:unknown};
export type CliModel={model_id:string;model_name?:string;name?:string;description?:string;context_window_tokens?:number;rate_multiplier?:number;rate_unit?:string};
export type PermissionPreset={id:string;name?:string;description?:string};

const call=<T,>(command:string,args:Record<string,unknown>={})=>invoke<T>(command,args);

export const detect=()=>call<DetectResult>('kiro_detect');
export const connect=(path?:string,cwd?:string)=>call<Connection>('kiro_connect',{path:path??null,cwd:cwd??null});
export const disconnect=()=>call<{running:boolean}>('kiro_disconnect');
export const status=()=>call<{running:boolean;info:Connection|null}>('kiro_status');
export const login=(path?:string)=>call<{started:boolean;path:string;next:string}>('kiro_login',{path:path??null});
export const authenticate=(methodId:string)=>call<unknown>('kiro_authenticate',{methodId});
export const models=()=>call<{models?:CliModel[];default_model?:string}>('kiro_models');
export const permissionPresets=(mode:'list'|'stores'|'add'|'remove'='list',id?:string)=>call<{presets?:PermissionPreset[];stores?:unknown[];ok?:boolean}>('kiro_permission_presets',{mode,sessionId:id??null});
export const newSession=(cwd:string,modeId?:string,modelId?:string,effortId?:string)=>call<NewSession>('kiro_new_session',{cwd,modeId:modeId??null,modelId:modelId??null,effortId:effortId??null});
export const loadSession=(sessionId:string,cwd:string)=>call<NewSession>('kiro_load_session',{sessionId,cwd});
export const listSessions=(cwd?:string)=>call<{sessions?:unknown[]}>('kiro_list_sessions',{cwd:cwd??null});
export const setConfigOption=(sessionId:string,configId:string,value:string)=>call<unknown>('kiro_set_config_option',{sessionId,configId,value});
export const setMode=(sessionId:string,modeId:string)=>call<unknown>('kiro_set_mode',{sessionId,modeId});
export const prompt=(sessionId:string,text:string,images?:{mimeType:string;data:string}[])=>call<TurnResult>('kiro_prompt',{sessionId,text,images:images??null});
export const cancel=(sessionId:string)=>call<{cancelled:boolean}>('kiro_cancel',{sessionId});
export const respond=(requestId:string,result:unknown)=>call<{answered:boolean}>('kiro_respond',{requestId,result});
export const credits=(sessionId?:string)=>call<CreditState|Record<string,number>>('kiro_credits',{sessionId:sessionId??null});
export const tracePath=()=>call<{path:string}>('kiro_open_trace');
export const listFiles=(root:string)=>call<{root:string;files:string[]}>('kiro_list_files',{root});

export type SessionUpdate={sessionId?:string;update?:Record<string,unknown>};

export function onUpdate(handler:(value:SessionUpdate)=>void):Promise<UnlistenFn>{
 return listen<SessionUpdate>('kiro://update',event=>handler(event.payload));
}
export function onCredits(handler:(value:CreditState)=>void):Promise<UnlistenFn>{
 return listen<CreditState>('kiro://credits',event=>handler(event.payload));
}
export function onStatus(handler:(value:Record<string,unknown>)=>void):Promise<UnlistenFn>{
 return listen<Record<string,unknown>>('kiro://status',event=>handler(event.payload));
}
export function onRequest(handler:(value:{requestId:string;method:string;params:Record<string,unknown>})=>void):Promise<UnlistenFn>{
 return listen<{requestId:string;method:string;params:Record<string,unknown>}>('kiro://request',event=>handler(event.payload));
}
export function onTurn(handler:(value:{state:string;sessionId?:string;result?:unknown})=>void):Promise<UnlistenFn>{
 return listen<{state:string;sessionId?:string;result?:unknown}>('kiro://turn',event=>handler(event.payload));
}
export function onNotice(handler:(value:{method:string;params:unknown})=>void):Promise<UnlistenFn>{
 return listen<{method:string;params:unknown}>('kiro://notice',event=>handler(event.payload));
}

export {readToolCall,readText,sumCredits,statusOf,meteringOf,configKind,EFFORT_LEVELS} from './acp.ts';
export type {ToolCall,SessionMetering,ConfigKind} from './acp.ts';
