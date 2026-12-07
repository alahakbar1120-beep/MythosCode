import type { CSSProperties } from 'react';

export default function RangeControl({
  label, min = 0, max, value, valueText, onChange, disabled = false,
}:{
  label:string; min?:number; max:number; value:number; valueText:string;
  onChange:(value:number)=>void; disabled?:boolean;
}) {
  const clamped = Math.min(max,Math.max(min,value));
  const fill = ((clamped-min)/(max-min))*100;
  return <input className="range-control" type="range" aria-label={label}
    aria-valuetext={valueText} min={min} max={max} value={clamped} disabled={disabled}
    style={{'--range-fill':fill+'%'} as CSSProperties}
    onChange={event=>onChange(event.currentTarget.valueAsNumber)}/>;
}
