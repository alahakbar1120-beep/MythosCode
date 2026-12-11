import * as React from 'react';
import {useEffect,useRef,useState} from 'react';
import {Check,ChevronDown} from 'lucide-react';
import type {CliModel} from './kiro';
import {EFFORT_LEVELS} from './kiro';

/* Model picker in the shape of the Mythos Code menu: trigger with the active
   model, credit rate and reasoning level, then a popover with every model the
   CLI reports. Values come from `kiro-cli chat --list-models` and from the
   session config options; nothing here is guessed. */

type EffortValue='Low'|'Medium'|'High'|'XHigh'|'Max';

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
 function key(event:React.KeyboardEvent<HTMLDivElement>){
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

export default function ModelMenu({models,model,effort,hasEffort,onModel,onEffort,disabled=false}:{models:CliModel[];model:string;effort:string;hasEffort:boolean;onModel:(id:string)=>void;onEffort:(value:string)=>void;disabled?:boolean}) {
 const [open,setOpen]=useState(false);
 const root=useRef<HTMLDivElement>(null);
 const active=models.find(item=>item.model_id===model)??models.find(item=>item.model_id==='auto')??models[0];
 useEffect(()=>{
  if(!open)return;
  const onDown=(event:MouseEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false)};
  const onKey=(event:KeyboardEvent)=>{if(event.key==='Escape')setOpen(false)};
  document.addEventListener('mousedown',onDown);
  document.addEventListener('keydown',onKey);
  return()=>{document.removeEventListener('mousedown',onDown);document.removeEventListener('keydown',onKey)}
 },[open]);
 useEffect(()=>{if(disabled)setOpen(false)},[disabled]);
 const rate=active?.rate_multiplier;
 return <div className="model-menu" ref={root}>
  <button type="button" className="model-trigger" aria-haspopup="menu" aria-expanded={open} disabled={disabled||!models.length}
   onClick={()=>setOpen(value=>!value)} title="Kiro model">
   <span>{active?.model_name??active?.name??model??'Model'}</span>
   {hasEffort&&<small className="model-reasoning">{effort}</small>}
   {typeof rate==='number'&&<small className="model-quota" title="Credit rate reported by the CLI">{rate.toFixed(2)}x credits</small>}
   <ChevronDown size={13}/>
  </button>
  {open&&<div className="model-pop" role="menu">
   <div className="model-pop-label">Kiro model</div>
   <div className="model-group">
    {models.map(item=>{
     const selected=item.model_id===(active?.model_id??model);
     const quota=typeof item.rate_multiplier==='number'?`${item.rate_multiplier.toFixed(2)}x credits`:'';
     return <button type="button" role="menuitemradio" aria-checked={selected} key={item.model_id}
      className={'model-option'+(selected?' picked':'')}
      title={item.description??''}
      onClick={()=>{onModel(item.model_id);setOpen(false)}}>
      <span>{item.model_name??item.name??item.model_id}</span>
      {quota&&<small className="model-option-quota">{quota}</small>}
      {selected&&<Check size={14}/>}
     </button>;
    })}
   </div>
   {hasEffort&&<ReasoningSlider options={EFFORT_LEVELS as readonly string[]} value={effort} onChange={onEffort}/>}
  </div>}
 </div>;
}
