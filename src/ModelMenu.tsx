import {useEffect,useRef,useState,type KeyboardEvent as ReactKeyboardEvent} from 'react';
import {Check,ChevronDown,KeyRound} from 'lucide-react';
import {providers,remainingToday} from './models';
import type {ModelDef,Provider} from './models';

function ReasoningSlider({options,value,onChange}:{options:readonly string[];value:string;onChange:(value:string)=>void}){
  const track=useRef<HTMLDivElement>(null);
  const dragging=useRef(false);
  const [drag,setDrag]=useState<number|null>(null);
  const [held,setHeld]=useState(false);
  const index=Math.max(0,options.indexOf(value));
  const last=Math.max(1,options.length-1);
  const fraction=drag??index/last;
  const position=(step:number)=>`calc(13px + (100% - 26px) * ${step})`;
  function nearest(clientX:number){
    const element=track.current;
    if(!element||options.length<2)return null;
    const rect=element.getBoundingClientRect();
    const ratio=Math.min(1,Math.max(0,(clientX-rect.left-13)/Math.max(1,rect.width-26)));
    return {ratio,next:Math.round(ratio*last)};
  }
  function pick(clientX:number){
    const hit=nearest(clientX);
    if(!hit)return;
    setDrag(hit.ratio);
    if(options[hit.next]!==value)onChange(options[hit.next]);
  }
  function release(){
    if(!dragging.current)return;
    dragging.current=false;
    setHeld(false);
    setDrag(null);
  }
  useEffect(()=>{
    const stop=()=>release();
    window.addEventListener('pointerup',stop);
    window.addEventListener('pointercancel',stop);
    return()=>{window.removeEventListener('pointerup',stop);window.removeEventListener('pointercancel',stop)}
  },[]);
  function key(event:ReactKeyboardEvent<HTMLDivElement>){
    if(event.key==='ArrowLeft'||event.key==='ArrowDown'){event.preventDefault();onChange(options[Math.max(0,index-1)]??value)}
    else if(event.key==='ArrowRight'||event.key==='ArrowUp'){event.preventDefault();onChange(options[Math.min(last,index+1)]??value)}
    else if(event.key==='Home'){event.preventDefault();onChange(options[0]??value)}
    else if(event.key==='End'){event.preventDefault();onChange(options[last]??value)}
  }
  return <div className="reasoning">
    <div className="reasoning-head"><span>Reasoning</span><strong>{value}</strong></div>
    <div className={'reasoning-track'+(held?' held':'')} ref={track} role="slider" tabIndex={0}
      aria-label="Reasoning effort" aria-valuemin={0} aria-valuemax={last} aria-valuenow={index}
      aria-valuetext={value} aria-disabled={options.length<2}
      onKeyDown={key}
      onPointerDown={event=>{
        event.preventDefault();
        event.currentTarget.focus();
        dragging.current=true;
        setHeld(true);
        try{event.currentTarget.setPointerCapture(event.pointerId)}catch{}
        pick(event.clientX);
      }}
      onPointerMove={event=>{if(dragging.current)pick(event.clientX)}}
      onLostPointerCapture={()=>release()}>
      <div className="reasoning-fill" style={{width:position(fraction)}}/>
      {options.map((option,step)=><i key={option} className={'reasoning-tick'+(step<=index?' on':'')} style={{left:position(step/last)}}/>)}
      <span className="reasoning-knob" style={{left:position(fraction)}}/>
    </div>
  </div>;
}

const compact=(value:number)=>value>=1000?(value/1000>=10?Math.round(value/1000)+'K':(value/1000).toFixed(1)+'K'):String(value);

export default function ModelMenu({
  models,model,effort,left,account,onModel,onEffort,onAccounts,disabled=false,menuLabel='Model',
}:{
  models:readonly ModelDef[];model:string;effort:string;left:number;account:string;
  onModel:(id:string)=>void;onEffort:(value:string)=>void;onAccounts:()=>void;disabled?:boolean;menuLabel?:string;
}) {
  const [open,setOpen]=useState(false);
  const root=useRef<HTMLDivElement>(null);
  const active=models.find(item=>item.id===model)??models[0];
  useEffect(()=>{
    if(!open)return;
    const onDown=(event:MouseEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false)};
    const onKey=(event:KeyboardEvent)=>{if(event.key==='Escape')setOpen(false)};
    document.addEventListener('mousedown',onDown);
    document.addEventListener('keydown',onKey);
    return()=>{document.removeEventListener('mousedown',onDown);document.removeEventListener('keydown',onKey)}
  },[open]);
  useEffect(()=>{if(disabled)setOpen(false)},[disabled]);
  const grouped=providers.map(provider=>({provider,items:models.filter(item=>item.provider===provider.id)})).filter(group=>group.items.length);
  return <div className="model-menu" ref={root}>
    <button type="button" className="model-trigger" aria-haspopup="menu" aria-expanded={open} disabled={disabled}
      onClick={()=>setOpen(value=>!value)}>
      <span>{active?.name??'Model'}</span>
      <small className="model-reasoning">{effort}</small>
      {active&&active.provider!=='nvidia'&&<small className="model-quota" title={active.provider==='groq'?'Tokens left today for Groq':'Requests left today for this model and key'}>{left === Infinity ? '∞' : compact(left)} {active.provider==='groq'?'tokens':'left'}</small>}
      <ChevronDown size={13}/>
    </button>
    {open&&<div className="model-pop" role="menu">
      <div className="model-pop-label">{menuLabel}</div>
      {grouped.map(({provider,items})=><div className="model-group" key={provider.id}>
        <div className="model-group-label">
         <span>{provider.name}</span>
         {provider.id==='groq'&&<small title="Shared token budget for Groq">{compact(remainingToday('groq',account,items[0]?.id??'').left)} tokens left</small>}
        </div>
        {items.map(item=>{
          const selected=item.id===model;
          const quota=remainingToday(item.provider,account,item.id);
          return <button type="button" role="menuitemradio" aria-checked={selected} key={item.id}
            className={'model-option'+(selected?' picked':'')}
            onClick={()=>{onModel(item.id);if(!item.reasoning.includes(effort))onEffort(item.defaultReasoning)}}>
            <span>{item.name}</span>
            {item.provider==='gemini'&&<small className="model-option-quota">{quota.left===Infinity?'∞':quota.left} requests</small>}
            {selected&&<Check size={14}/>}
          </button>;
        })}
      </div>)}
      <ReasoningSlider options={active?.reasoning??['Medium']} value={effort} onChange={onEffort}/>
      <button type="button" className="model-account" onClick={()=>{setOpen(false);onAccounts()}}>
        <KeyRound size={14}/>
        <span>{account||'Add a provider key'}</span>
      </button>
    </div>}
  </div>;
}

export function ProviderBadge({provider}:{provider:Provider}){
  return <span className="provider-badge">{providers.find(item=>item.id===provider)?.name}</span>;
}
