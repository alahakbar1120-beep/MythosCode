import * as React from 'react';
import {useState} from 'react';
import {ArrowDown,ArrowUp,Check,FileCode2,ListPlus,Plus,Trash2,X} from 'lucide-react';
import {uid} from './agents';
import type {Plan,PlanTask} from './plan';

/* The plan lives in the right sidebar. Every control below changes the saved
   plan object. Approve starts the Code agent with this exact plan; Reject
   closes the plan and sends nothing. */

export function PlanPanel({plan,onChange,onApprove,onReject,onClose,busy}:{
 plan:Plan;onChange:(next:Plan)=>void;
 onApprove:(plan:Plan)=>void;onReject:(plan:Plan)=>void;onClose:()=>void;busy:boolean;
}){
 const [confirmReject,setConfirmReject]=useState(false);
 const patch=(value:Partial<Plan>)=>onChange({...plan,...value});
 const patchStage=(stageId:string,value:Partial<Plan['stages'][number]>)=>patch({stages:plan.stages.map(stage=>stage.id===stageId?{...stage,...value}:stage)});
 const moveTask=(stageId:string,index:number,delta:number)=>{
  patch({stages:plan.stages.map(stage=>{
   if(stage.id!==stageId)return stage;
   const next=[...stage.tasks];
   const target=index+delta;
   if(target<0||target>=next.length)return stage;
   const [item]=next.splice(index,1);
   next.splice(target,0,item);
   return {...stage,tasks:next};
  })});
 };
 const tasks=plan.stages.reduce((total,stage)=>total+stage.tasks.length,0);

 return <aside className="plan-panel" aria-label="Plan">
  <header className="plan-head">
   <div><small>Implementation plan</small><strong>{plan.title}</strong></div>
   <button type="button" className="icon-sm" aria-label="Close plan" title="Close" onClick={onClose}><X size={15}/></button>
  </header>
  <div className="plan-body">
   <section className="plan-block">
    <label className="plan-field"><span>Title</span>
     <input value={plan.title} maxLength={90} onChange={event=>patch({title:event.target.value})}/>
    </label>
    <label className="plan-field"><span>Objective</span>
     <textarea rows={2} value={plan.objective} onChange={event=>patch({objective:event.target.value})}/>
    </label>
    {plan.message&&<p className="plan-message">{plan.message}</p>}
   </section>

   <section className="plan-block">
    <div className="plan-block-head"><strong>Stages and tasks</strong><small>{tasks} task{tasks===1?'':'s'}</small></div>
    {plan.stages.map((stage,stageIndex)=><div className="plan-stage" key={stage.id}>
     <div className="plan-stage-head">
      <span className="plan-index">{stageIndex+1}</span>
      <input value={stage.title} aria-label="Stage title" onChange={event=>patchStage(stage.id,{title:event.target.value})}/>
      {plan.stages.length>1&&<button type="button" className="icon-sm" aria-label="Remove stage" title="Remove stage"
       onClick={()=>patch({stages:plan.stages.filter(item=>item.id!==stage.id)})}><Trash2 size={13}/></button>}
     </div>
     {stage.tasks.map((task,index)=><div className="plan-task" key={task.id}>
      <input value={task.text} aria-label={'Task '+(index+1)}
       onChange={event=>patchStage(stage.id,{tasks:stage.tasks.map(item=>item.id===task.id?{...item,text:event.target.value}:item)})}/>
      <span className="plan-task-actions">
       <button type="button" className="icon-sm" aria-label="Move task up" title="Up" disabled={index===0} onClick={()=>moveTask(stage.id,index,-1)}><ArrowUp size={12}/></button>
       <button type="button" className="icon-sm" aria-label="Move task down" title="Down" disabled={index===stage.tasks.length-1} onClick={()=>moveTask(stage.id,index,1)}><ArrowDown size={12}/></button>
       <button type="button" className="icon-sm" aria-label="Remove task" title="Remove"
        onClick={()=>patchStage(stage.id,{tasks:stage.tasks.filter(item=>item.id!==task.id)})}><Trash2 size={12}/></button>
      </span>
      {task.files.length>0&&<small className="plan-task-files">{task.files.join(' · ')}</small>}
     </div>)}
     <button type="button" className="plan-add" onClick={()=>{
      const task:PlanTask={id:uid(),text:'',files:[]};
      patchStage(stage.id,{tasks:[...stage.tasks,task]});
     }}><Plus size={12}/>Add task</button>
    </div>)}
    <button type="button" className="plan-add" onClick={()=>patch({stages:[...plan.stages,{id:uid(),title:'New stage',tasks:[{id:uid(),text:'',files:[]}]}]})}>
     <ListPlus size={13}/>Add stage
    </button>
   </section>

   {plan.files.length>0&&<section className="plan-block">
    <div className="plan-block-head"><strong>Proposed file changes</strong><small>{plan.files.length}</small></div>
    {plan.files.map(file=><div className="plan-file" key={file.path}><FileCode2 size={13}/><span><strong>{file.path}</strong><small>{file.change}</small></span></div>)}
   </section>}

   {(plan.decisions.length>0||plan.constraints.length>0)&&<section className="plan-block">
    {plan.decisions.length>0&&<><div className="plan-block-head"><strong>Technical decisions</strong></div>
     <ul className="plan-list">{plan.decisions.map((item,index)=><li key={'d'+index}>{item}</li>)}</ul></>}
    {plan.constraints.length>0&&<><div className="plan-block-head"><strong>Constraints</strong></div>
     <ul className="plan-list">{plan.constraints.map((item,index)=><li key={'c'+index}>{item}</li>)}</ul></>}
   </section>}

   <section className="plan-block">
    <div className="plan-block-head"><strong>Additional instructions</strong><small>sent with the plan</small></div>
    <textarea rows={3} className="plan-extra" value={plan.extra} placeholder="Anything the Code agent must know or keep."
     onChange={event=>patch({extra:event.target.value})}/>
   </section>
  </div>
  <footer className="plan-foot">
   <button type="button" className="btn primary" disabled={busy} onClick={()=>onApprove(plan)}><Check size={14}/>Approve and run</button>
   {confirmReject
    ?<><button type="button" className="btn danger" onClick={()=>onReject(plan)}>Confirm reject</button>
      <button type="button" className="btn" onClick={()=>setConfirmReject(false)}>Cancel</button></>
    :<button type="button" className="btn" disabled={busy} onClick={()=>setConfirmReject(true)}>Reject</button>}
  </footer>
 </aside>;
}
export default PlanPanel;
