import {Channel,invoke,isTauri} from '@tauri-apps/api/core';
import type {AgentCapabilities,AgentKind} from './agents.ts';

/* Typed bridge to the Rust Runner. Every result below comes from a real local
   operation; nothing in this file simulates work. */

export const runnerAvailable=isTauri();

export type RunnerEvent={
 type:'action'|'output'|'file'|'permission'|'permission-result'|'completed'|'error'|'cancelled'|'action-result';
 op?:string;path?:string;to?:string;dest?:string;stream?:'stdout'|'stderr';
 text?:string;command?:string;error?:string;granted?:boolean;action?:string;
 durationMs?:number;exitCode?:number|null;success?:boolean;result?:unknown;
};
export type RunnerResult={
 ok:boolean;op?:string;error?:string;durationMs?:number;cancelled?:boolean;
 [key:string]:unknown;
};

export async function runnerOp(request:Record<string,unknown>,onEvent?:(event:RunnerEvent)=>void):Promise<RunnerResult>{
 if(!runnerAvailable)return {ok:false,error:'The Runner works in the desktop app. This window has no local project access.'};
 const channel=new Channel<RunnerEvent>();
 if(onEvent)channel.onmessage=onEvent;
 try{
  return await invoke<RunnerResult>('runner_op',{request,onEvent:channel});
 }catch(error){
  return {ok:false,error:String(error).replace(/^Error:\s*/,'')};
 }
}
export const runnerCancel=(requestId:string)=>invoke<void>('runner_cancel',{requestId}).catch(()=>{});
export type EnvironmentInfo={tools:{name:string;path:string}[];execution:{shell:string;supports:string}};
export const runnerEnvironments=()=>invoke<EnvironmentInfo>('runner_environments');

export const runnerOps=[
 'read_file','list_dir','search_files','write_file','append_file','edit_file','delete_file','delete_dir','make_dir',
 'move_file','rename_file','run_command','install_dependencies','run_tests','build_app',
 'download_file','extract_archive'
] as const;
export type RunnerOpName=typeof runnerOps[number];

export const readOnlyOps:readonly string[]=['read_file','list_dir','search_files'];

const opCapability:Record<string,keyof AgentCapabilities>={
 read_file:'files',list_dir:'files',search_files:'files',write_file:'files',append_file:'files',edit_file:'files',
 delete_file:'files',delete_dir:'files',make_dir:'files',move_file:'files',rename_file:'files',
 run_command:'commands',install_dependencies:'dependencies',run_tests:'tests',build_app:'builds',
 download_file:'downloads',extract_archive:'downloads'
};

/* The same rule is checked in the UI and again in Rust. */
export function opAllowed(op:string,kind:AgentKind,capabilities:AgentCapabilities,extra:readonly string[]=[]){
 if(kind==='text')return false;
 if(extra.length&&!extra.includes(op))return false;
 if(!(runnerOps as readonly string[]).includes(op))return false;
 const capability=opCapability[op];
 return capability?capabilities[capability]:false;
}

const toolDocs=[
 ['list_dir','{"op":"list_dir","path":"src"}','List one project folder. An empty path lists the project root.'],
 ['read_file','{"op":"read_file","path":"src/App.tsx"}','Read a text file in the project.'],
 ['search_files','{"op":"search_files","query":"permission policy"}','Search project text files and return the best matches.'],
 ['write_file','{"op":"write_file","path":"src/new.ts","content":"..."}','Create or replace a file with the full content.'],
 ['append_file','{"op":"append_file","path":"notes.md","content":"..."}','Add text to the end of a file.'],
 ['edit_file','{"op":"edit_file","path":"src/App.tsx","search":"old text","replace":"new text"}','Replace one exact, unique text block in a file.'],
 ['delete_file','{"op":"delete_file","path":"src/old.ts"}','Delete one file. A backup is kept.'],
 ['delete_dir','{"op":"delete_dir","path":"src/legacy"}','Delete one folder inside the project. Backups are kept.'],
 ['make_dir','{"op":"make_dir","path":"src/lib"}','Create a folder.'],
 ['move_file','{"op":"move_file","from":"a.ts","to":"src/a.ts"}','Move or rename a file or folder.'],
 ['run_command','{"op":"run_command","command":"npm run build","timeoutMs":180000}','Run a real command from the project root.'],
 ['install_dependencies','{"op":"install_dependencies"}','Install project dependencies with the detected package manager.'],
 ['run_tests','{"op":"run_tests"}','Run the project test command.'],
 ['build_app','{"op":"build_app"}','Run the project build command.'],
 ['download_file','{"op":"download_file","url":"https://example.com/file.zip","path":"assets/file.zip"}','Download a file into the project.'],
 ['extract_archive','{"op":"extract_archive","path":"assets/file.zip","dest":"assets"}','Unpack .zip, .tar, .tar.gz or .tgz inside the project.']
] as const;

export function toolDocumentation(kind:AgentKind,capabilities:AgentCapabilities,allowed?:readonly string[]){
 if(kind==='text')return 'You have no tools. You cannot read, write, run or change anything.';
 const lines=toolDocs.filter(([op])=>opAllowed(op,kind,capabilities,allowed)).map(([,example,help])=>'- '+example+'\n  '+help);
 return lines.length?lines.join('\n'):'You have no tools for this task.';
}

/* One compact line per action for the model's next turn. Long output is cut,
   because the next request must stay small. */
export function resultForModel(op:string,result:RunnerResult){
 const limit=6000;
 if(!result.ok)return 'FAILED '+op+': '+(result.error??'Unknown error');
 const clone:Record<string,unknown>={...result};
 delete clone.op;
 delete clone.durationMs;
 if(typeof clone.text==='string'){
  const text=clone.text as string;
  clone.text=text.length>limit?text.slice(0,limit)+'\n…[cut]':text;
  clone.characters=text.length;
 }
 if(typeof clone.stdout==='string')clone.stdout=(clone.stdout as string).slice(-limit);
 if(typeof clone.stderr==='string')clone.stderr=(clone.stderr as string).slice(-limit);
 let raw=JSON.stringify(clone);
 if(raw.length>12000)raw=raw.slice(0,12000)+'…[cut]';
 return 'RESULT '+op+': '+raw;
}
