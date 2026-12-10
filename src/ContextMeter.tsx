/* Circular context meter shared by Chat and Code.
   The arc starts at twelve o'clock and fills clockwise. There is no number in
   the circle: the exact figure is available in the tooltip, which also says
   whether the value comes from provider usage or from a local estimate. */
export function ContextMeter({used,limit,label,compactAt=0.8}:{used:number;limit:number;label:string;compactAt?:number}){
 const safeLimit=Math.max(1,Math.floor(limit));
 const ratio=Math.max(0,Math.min(1,used/safeLimit));
 const radius=8;
 const circumference=2*Math.PI*radius;
 const offset=circumference*(1-ratio);
 const critical=ratio>=compactAt;
 return <span className={'context-meter'+(critical?' critical':'')}>
  <svg width="22" height="22" viewBox="0 0 22 22" role="img" aria-label={label} focusable="false">
   <circle className="context-meter-track" cx="11" cy="11" r={radius} fill="none"/>
   <circle className="context-meter-arc" cx="11" cy="11" r={radius} fill="none"
    strokeDasharray={circumference} strokeDashoffset={offset} transform="rotate(-90 11 11)"/>
  </svg>
  <span className="context-meter-tip" role="tooltip">{label}</span>
 </span>
}
export default ContextMeter;
