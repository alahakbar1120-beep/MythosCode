import {uid} from './agents.ts';

/* Plans are project data. A plan can be inspected, edited, approved or
   rejected. Only an approved plan can start the Code agent. */

export type PlanTask={id:string;text:string;files:string[]};
export type PlanStage={id:string;title:string;tasks:PlanTask[]};
export type PlanFile={path:string;change:string};
export type PlanStatus='draft'|'approved'|'rejected';
export type Plan={
 id:string;project:string;task:string;title:string;objective:string;message:string;
 stages:PlanStage[];files:PlanFile[];decisions:string[];constraints:string[];
 extra:string;status:PlanStatus;createdAt:number;
};

const key='mythos.plans.v1';

const text=(value:unknown,fallback='')=>typeof value==='string'?value:fallback;
const list=(value:unknown):string[]=>Array.isArray(value)?value.filter((item):item is string=>typeof item==='string'):[];

function normalize(raw:unknown):Plan|null{
 if(!raw||typeof raw!=='object')return null;
 const value=raw as Record<string,unknown>;
 const id=text(value.id,uid());
 const stages=Array.isArray(value.stages)?value.stages.flatMap(stage=>{
  if(!stage||typeof stage!=='object')return [];
  const item=stage as Record<string,unknown>;
  const tasks=Array.isArray(item.tasks)?item.tasks.flatMap(task=>{
   if(!task||typeof task!=='object')return [];
   const entry=task as Record<string,unknown>;
   const body=text(entry.text);
   return body?[{id:text(entry.id,uid()),text:body,files:list(entry.files)}]:[];
  }):[];
  return [{id:text(item.id,uid()),title:text(item.title,'Stage'),tasks}];
 }):[];
 return {
  id,project:text(value.project),task:text(value.task),title:text(value.title,'Plan'),
  objective:text(value.objective),message:text(value.message),
  stages,
  files:Array.isArray(value.files)?value.files.flatMap(file=>{
   if(!file||typeof file!=='object')return [];
   const entry=file as Record<string,unknown>;
   const path=text(entry.path);
   return path?[{path,change:text(entry.change)}]:[];
  }):[],
  decisions:list(value.decisions),constraints:list(value.constraints),
  extra:text(value.extra),
  status:value.status==='approved'?'approved':value.status==='rejected'?'rejected':'draft',
  createdAt:Number(value.createdAt)||Date.now()
 };
}

export function readPlans():Plan[]{
 try{
  const raw=JSON.parse(localStorage.getItem(key)||'[]');
  return Array.isArray(raw)?raw.map(normalize).filter((item):item is Plan=>!!item):[];
 }catch{return[]}
}
export function writePlans(list:Plan[]){
 try{localStorage.setItem(key,JSON.stringify(list.slice(-80)))}catch{}
}
export function savePlan(plan:Plan){
 const all=readPlans().filter(item=>item.id!==plan.id);
 writePlans([...all,plan]);
 return plan;
}
export function plansForProject(project:string){
 return readPlans().filter(item=>item.project===project).sort((a,b)=>b.createdAt-a.createdAt);
}

export function planFromPayload(payload:unknown,project:string,task:string):Plan{
 const value=(payload&&typeof payload==='object'?payload:{}) as Record<string,unknown>;
 const plan=normalize({
  ...value,
  id:uid(),
  project,
  task,
  title:text(value.title,'Plan').slice(0,90),
  objective:text(value.objective),
  message:text(value.message),
  stages:value.stages,
  files:value.files,
  decisions:value.decisions,
  constraints:value.constraints,
  status:'draft',
  createdAt:Date.now()
 });
 if(!plan)throw Error('The plan could not be read.');
 return plan;
}

export function planToText(plan:Plan){
 const stages=plan.stages.map((stage,index)=>{
  const tasks=stage.tasks.map(task=>'   - '+task.text+(task.files.length?' (files: '+task.files.join(', ')+')':'')).join('\n');
  return (index+1)+'. '+stage.title+'\n'+tasks;
 }).join('\n');
 const files=plan.files.map(file=>'- '+file.path+(file.change?': '+file.change:'')).join('\n');
 return [
  'APPROVED IMPLEMENTATION PLAN',
  'TASK: '+plan.task,
  'TITLE: '+plan.title,
  plan.objective?'OBJECTIVE:\n'+plan.objective:'',
  stages?'STAGES AND TASKS:\n'+stages:'',
  files?'PROPOSED FILE CHANGES:\n'+files:'',
  plan.decisions.length?'TECHNICAL DECISIONS:\n'+plan.decisions.map(item=>'- '+item).join('\n'):'',
  plan.constraints.length?'CONSTRAINTS:\n'+plan.constraints.map(item=>'- '+item).join('\n'):'',
  plan.extra.trim()?'ADDITIONAL INSTRUCTIONS:\n'+plan.extra.trim():'',
  'Work through the plan in order. Verify with the real project tools before you report completion.'
 ].filter(Boolean).join('\n\n');
}
