import * as React from 'react';
import {useState} from 'react';
import {ArrowDown,ArrowUp,Bot,KeyRound,Pencil,Plus,Trash2,Users,X} from 'lucide-react';
import {emptyCapabilities,setAgentBook,useAgentBook,useKeyModes,setKeyMode,keyModeId,validateName,uid} from './agents';
import type {Agent,AgentCapabilities,AgentChain,AgentKind} from './agents';
import {modelById,modelsOf,providers} from './models';
import type {Provider} from './models';

/* Agents, chains and per-key Agent Mode. Every field here is real state that
   the Code runner reads when a "$" command is used. */

const capabilityLabels:{key:keyof AgentCapabilities;label:string;help:string}[]=[
 {key:'files',label:'Project files',help:'Read, create, edit, move and delete files'},
 {key:'commands',label:'Commands',help:'Run commands inside the project folder'},
 {key:'dependencies',label:'Dependencies',help:'Install project dependencies'},
 {key:'tests',label:'Tests',help:'Run the project test command'},
 {key:'builds',label:'Builds',help:'Run the project build command'},
 {key:'downloads',label:'Downloads and archives',help:'Download files and unpack archives inside the project'}
];

const templateFor=(kind:AgentKind,name:string)=>kind==='code'
 ?'You are "$'+name+'". You implement changes in the project. Read the relevant files first, keep the change small, then verify with a real build or test. Report exactly what the Runner returned.'
 :'You are "$'+name+'". You work with text only. Improve the specification, structure the instructions and prepare a clear input for the next agent. Do not write code changes.';

export function AgentsSettings({accounts,onOpenAccount,notify}:{
 accounts:Record<Provider,string[]>;onOpenAccount:(provider?:Provider)=>void;notify:(text:string)=>void;
}){
 const book=useAgentBook();
 const modes=useKeyModes();
 const [draft,setDraft]=useState<Agent|null>(null);
 const [isNew,setIsNew]=useState(false);
 const [error,setError]=useState('');
 const [chainDraft,setChainDraft]=useState<AgentChain|null>(null);
 const [chainError,setChainError]=useState('');
 const [pickAgent,setPickAgent]=useState('');
 const [confirmDelete,setConfirmDelete]=useState('');

 const connected=providers.filter(item=>(accounts[item.id]||[]).length>0);
 const defaultProvider:Provider=connected[0]?.id??'gemini';

 function openNewAgent(){
  const provider=defaultProvider;
  const model=modelsOf(provider)[0];
  setDraft({
   id:uid(),name:'',kind:'code',enabled:true,instructions:'',
   provider,account:accounts[provider][0]??'',model:model?.id??'',reasoning:model?.defaultReasoning??'',
   agentMode:false,capabilities:{...emptyCapabilities}
  });
  setIsNew(true);setError('');
 }
 function openAgent(agent:Agent){setDraft({...agent,capabilities:{...agent.capabilities}});setIsNew(false);setError('')}
 function saveAgent(){
  if(!draft)return;
  try{
   const name=validateName(book,draft.name,draft.id);
   const model=modelById(draft.model);
   const reasoning=model.reasoning.includes(draft.reasoning)?draft.reasoning:model.defaultReasoning;
   const next={...draft,name,model:model.id,reasoning,instructions:draft.instructions.slice(0,8000)};
   setAgentBook({...book,agents:isNew?[...book.agents,next]:book.agents.map(item=>item.id===next.id?next:item)});
   setDraft(null);setError('');
   notify('Saved agent $'+name);
  }catch(failure){setError(String(failure).replace(/^Error:\s*/,''))}
 }
 function removeAgent(agent:Agent){
  setAgentBook({
   agents:book.agents.filter(item=>item.id!==agent.id),
   chains:book.chains.map(chain=>({...chain,agents:chain.agents.filter(id=>id!==agent.id)}))
  });
  setConfirmDelete('');
  if(draft?.id===agent.id)setDraft(null);
  notify('Deleted $'+agent.name);
 }
 function toggleAgent(agent:Agent){
  setAgentBook({...book,agents:book.agents.map(item=>item.id===agent.id?{...item,enabled:!item.enabled}:item)});
 }

 function saveChain(){
  if(!chainDraft)return;
  try{
   const name=validateName(book,chainDraft.name,chainDraft.id);
   if(chainDraft.agents.length>5)throw Error('A chain holds up to five agents.');
   const next={...chainDraft,name,instructions:chainDraft.instructions.slice(0,6000)};
   setAgentBook({...book,chains:book.chains.some(item=>item.id===next.id)?book.chains.map(item=>item.id===next.id?next:item):[...book.chains,next]});
   setChainDraft(null);setChainError('');
   notify('Saved chain $'+name);
  }catch(failure){setChainError(String(failure).replace(/^Error:\s*/,''))}
 }

 const chainAgents=chainDraft?chainDraft.agents.map(id=>book.agents.find(agent=>agent.id===id)).filter((agent):agent is Agent=>!!agent):[];

 return <div className="settings-view">
  <h2 className="settings-title">Agents</h2>
  <p className="settings-lead">The agent name is its command. A Code agent works through the Runner and the permission system. A Text agent only prepares and improves text. A chain runs its agents in order.</p>
  <div className="settings-grid">
   <section className="settings-card wide">
    <header className="settings-card-head"><h3>Your agents</h3><p>Invoke an agent by typing its command, for example $review.</p></header>
    <div className="row-actions"><button className="btn primary" onClick={openNewAgent}><Plus size={14}/>New agent</button></div>
    {book.agents.map(agent=><div className="list-row" key={agent.id}>
     <Bot size={16}/>
     <span><strong>${agent.name}</strong><small>{agent.kind==='code'?'Code agent':'Text agent'} · {modelById(agent.model).name} · {agent.reasoning||modelById(agent.model).defaultReasoning}{agent.agentMode?' · agent mode':''}</small></span>
     <button className="btn" onClick={()=>toggleAgent(agent)}>{agent.enabled?'On':'Off'}</button>
     <button className="icon-sm" aria-label={'Edit $'+agent.name} title="Edit" onClick={()=>openAgent(agent)}><Pencil size={14}/></button>
     {confirmDelete===agent.id
      ?<><button className="btn danger" onClick={()=>removeAgent(agent)}>Confirm</button><button className="btn" onClick={()=>setConfirmDelete('')}>Cancel</button></>
      :<button className="icon-sm" aria-label={'Delete $'+agent.name} title="Delete" onClick={()=>setConfirmDelete(agent.id)}><Trash2 size={14}/></button>}
    </div>)}
    {!book.agents.length&&<p className="empty-note">No agents yet. Create one, then use $name in Code.</p>}
   </section>

   {draft&&<section className="settings-card wide agent-editor">
    <header className="settings-card-head"><h3>{isNew?'New agent':'Edit $'+draft.name}</h3><p>Command preview: <code>${draft.name||'name'}</code></p></header>
    <div className="agent-fields">
     <label className="field">Name (command)
      <input autoFocus value={draft.name} maxLength={24} placeholder="review"
       onChange={event=>setDraft({...draft,name:event.target.value.toLowerCase().replace(/[^a-z0-9_-]/g,'')})}/>
     </label>
     <div className="field">Type
      <div className="seg">
       <button type="button" className={draft.kind==='code'?'picked':''} onClick={()=>setDraft({...draft,kind:'code'})}>Code</button>
       <button type="button" className={draft.kind==='text'?'picked':''} onClick={()=>setDraft({...draft,kind:'text'})}>Text</button>
      </div>
     </div>
     <label className="field">Provider
      <select value={draft.provider} onChange={event=>{
       const provider=event.target.value as Provider;
       const model=modelsOf(provider)[0];
       setDraft({...draft,provider,account:accounts[provider][0]??'',model:model?.id??'',reasoning:model?.defaultReasoning??''});
      }}>
       {providers.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
     </label>
     <label className="field">API key
      <select value={draft.account} onChange={event=>setDraft({...draft,account:event.target.value})}>
       {(accounts[draft.provider]||[]).map(name=><option key={name} value={name}>{name}</option>)}
       {!(accounts[draft.provider]||[]).length&&<option value="">No key for this provider</option>}
      </select>
     </label>
     <label className="field">Model
      <select value={draft.model} onChange={event=>{
       const model=modelById(event.target.value);
       setDraft({...draft,model:model.id,reasoning:model.defaultReasoning});
      }}>
       {modelsOf(draft.provider).map(model=><option key={model.id} value={model.id}>{model.name}</option>)}
      </select>
     </label>
     <label className="field">Reasoning
      <select value={draft.reasoning} onChange={event=>setDraft({...draft,reasoning:event.target.value})}>
       {modelById(draft.model).reasoning.map(level=><option key={level} value={level}>{level}</option>)}
      </select>
     </label>
    </div>
    {!(accounts[draft.provider]||[]).length&&<p className="set-hint warn">This provider has no saved key. <button className="btn" onClick={()=>onOpenAccount(draft.provider)}><KeyRound size={13}/>Add a key</button></p>}
    <div className="set-row"><span><strong>Enabled</strong><small>A disabled agent cannot be invoked and stops a chain that contains it.</small></span>
     <button type="button" role="switch" aria-checked={draft.enabled} className={'toggle'+(draft.enabled?' on':'')} onClick={()=>setDraft({...draft,enabled:!draft.enabled})}><i/></button>
    </div>
    <div className="set-row"><span><strong>Agent Mode for this agent</strong><small>Off: one model request. On: an adaptive loop with one request per step.</small></span>
     <button type="button" role="switch" aria-checked={draft.agentMode} className={'toggle'+(draft.agentMode?' on':'')} onClick={()=>setDraft({...draft,agentMode:!draft.agentMode})}><i/></button>
    </div>
    <label className="field">System instructions
     <textarea rows={5} value={draft.instructions} maxLength={8000} placeholder={templateFor(draft.kind,draft.name||'agent')}
      onChange={event=>setDraft({...draft,instructions:event.target.value})}/>
    </label>
    <div className="row-actions">
     <button className="btn" onClick={()=>setDraft({...draft,instructions:templateFor(draft.kind,draft.name||'agent')})}>Use template</button>
    </div>
    <div className="field">Capabilities {draft.kind==='text'&&<small>Text agents never have tools.</small>}
     <div className="capability-grid">
      {capabilityLabels.map(item=><label key={item.key} className={'capability'+(draft.kind==='text'?' off':'')}>
       <input type="checkbox" checked={draft.kind==='code'&&draft.capabilities[item.key]} disabled={draft.kind==='text'}
        onChange={()=>setDraft({...draft,capabilities:{...draft.capabilities,[item.key]:!draft.capabilities[item.key]}})}/>
       <span><strong>{item.label}</strong><small>{item.help}</small></span>
      </label>)}
     </div>
    </div>
    {error&&<p className="msg-error" role="alert">{error}</p>}
    <div className="row-actions">
     <button className="btn primary" onClick={saveAgent}>Save agent</button>
     <button className="btn" onClick={()=>{setDraft(null);setError('')}}>Cancel</button>
    </div>
   </section>}

   <section className="settings-card wide">
    <header className="settings-card-head"><h3>Chains</h3><p>Up to five agents. They run in order and the last one finishes the task.</p></header>
    <div className="row-actions"><button className="btn" onClick={()=>{setChainDraft({id:uid(),name:'',enabled:true,agents:[],instructions:''});setChainError('')}}><Plus size={14}/>New chain</button></div>
    {book.chains.map(chain=><div className="list-row" key={chain.id}>
     <Users size={16}/>
     <span><strong>${chain.name}</strong><small>{chain.agents.map(id=>'$'+(book.agents.find(agent=>agent.id===id)?.name??'missing')).join(' → ')||'Empty chain'}</small></span>
     <button className="btn" onClick={()=>setAgentBook({...book,chains:book.chains.map(item=>item.id===chain.id?{...item,enabled:!item.enabled}:item)})}>{chain.enabled?'On':'Off'}</button>
     <button className="icon-sm" aria-label={'Edit $'+chain.name} title="Edit" onClick={()=>{setChainDraft({...chain});setChainError('')}}><Pencil size={14}/></button>
     <button className="icon-sm" aria-label={'Delete $'+chain.name} title="Delete" onClick={()=>setAgentBook({...book,chains:book.chains.filter(item=>item.id!==chain.id)})}><Trash2 size={14}/></button>
    </div>)}
    {!book.chains.length&&<p className="empty-note">No chains yet. A chain is a saved order of agents.</p>}
   </section>

   {chainDraft&&<section className="settings-card wide agent-editor">
    <header className="settings-card-head"><h3>{book.chains.some(item=>item.id===chainDraft.id)?'Edit chain':'New chain'}</h3><p>Command preview: <code>${chainDraft.name||'name'}</code></p></header>
    <label className="field">Name
     <input value={chainDraft.name} maxLength={24} placeholder="ship"
      onChange={event=>setChainDraft({...chainDraft,name:event.target.value.toLowerCase().replace(/[^a-z0-9_-]/g,'')})}/>
    </label>
    <div className="field">Agents in order
     {chainAgents.map((agent,index)=><div className="chain-row" key={agent.id}>
      <span className="plan-index">{index+1}</span>
      <span><strong>${agent.name}</strong><small>{agent.kind==='code'?'Code':'Text'} · {modelById(agent.model).name}</small></span>
      <button className="icon-sm" aria-label="Move up" disabled={index===0} onClick={()=>{
       const next=[...chainDraft.agents];[next[index-1],next[index]]=[next[index],next[index-1]];setChainDraft({...chainDraft,agents:next});
      }}><ArrowUp size={12}/></button>
      <button className="icon-sm" aria-label="Move down" disabled={index===chainDraft.agents.length-1} onClick={()=>{
       const next=[...chainDraft.agents];[next[index+1],next[index]]=[next[index],next[index+1]];setChainDraft({...chainDraft,agents:next});
      }}><ArrowDown size={12}/></button>
      <button className="icon-sm" aria-label="Remove from chain" onClick={()=>setChainDraft({...chainDraft,agents:chainDraft.agents.filter(id=>id!==agent.id)})}><X size={12}/></button>
     </div>)}
     {chainAgents.length<5
      ?<div className="row-actions">
        <select value={pickAgent} onChange={event=>setPickAgent(event.target.value)} aria-label="Agent to add">
         <option value="">Choose an agent</option>
         {book.agents.filter(agent=>!chainDraft.agents.includes(agent.id)).map(agent=><option key={agent.id} value={agent.id}>${agent.name}</option>)}
        </select>
        <button className="btn" disabled={!pickAgent} onClick={()=>{setChainDraft({...chainDraft,agents:[...chainDraft.agents,pickAgent]});setPickAgent('')}}><Plus size={13}/>Add</button>
       </div>
      :<p className="set-hint">A chain holds up to five agents.</p>}
    </div>
    <label className="field">Chain instructions
     <textarea rows={3} value={chainDraft.instructions} placeholder="What this chain must achieve, and what each step must hand over."
      onChange={event=>setChainDraft({...chainDraft,instructions:event.target.value})}/>
    </label>
    <div className="set-row"><span><strong>Enabled</strong><small>A disabled chain cannot be invoked.</small></span>
     <button type="button" role="switch" aria-checked={chainDraft.enabled} className={'toggle'+(chainDraft.enabled?' on':'')} onClick={()=>setChainDraft({...chainDraft,enabled:!chainDraft.enabled})}><i/></button>
    </div>
    {chainError&&<p className="msg-error" role="alert">{chainError}</p>}
    <div className="row-actions"><button className="btn primary" onClick={saveChain}>Save chain</button><button className="btn" onClick={()=>setChainDraft(null)}>Cancel</button></div>
   </section>}

   <section className="settings-card wide">
    <header className="settings-card-head"><h3>Agent Mode for each key</h3><p>Single Request is the default. Agent Mode is a separate choice for every saved key.</p></header>
    {providers.filter(item=>(accounts[item.id]||[]).length>0).map(item=>
     (accounts[item.id]||[]).map(name=>{
      const id=keyModeId(item.id,name);
      const on=modes[id]===true;
      return <div className="list-row" key={id}>
       <KeyRound size={15}/>
       <span><strong>{item.name} · {name}</strong><small>{on?'Agent Mode: several real requests, one per step.':'Single Request: one model request per task.'}</small></span>
       <button type="button" role="switch" aria-checked={on} aria-label={'Agent mode for '+name} className={'toggle'+(on?' on':'')} onClick={()=>setKeyMode(id,!on)}><i/></button>
      </div>;
     })
    )}
    {!connected.length&&<p className="empty-note">Add a provider key in Account settings first.</p>}
   </section>
  </div>
 </div>;
}
export default AgentsSettings;
