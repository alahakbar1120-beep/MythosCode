import {useState} from 'react';
import {Check,ChevronRight,X} from 'lucide-react';

/* Real actions only. Every entry comes from a step the application actually
   performs; nothing here is generated for display. */
export type ActivityEntry={
 id:string;label:string;at:number;status:'done'|'error'|'running';
 command?:string;files?:string[];output?:string;error?:string;durationMs?:number;
};

export function ActivityLog({entries,onClear}:{entries:ActivityEntry[];onClear:()=>void}){
 const [open,setOpen]=useState(false);
 if(!entries.length)return null;
 const current=entries[0];
 const statusText=current.status==='running'?'Working':current.status==='error'?'Failed':'Completed';
 return <section className={'activity-log'+(open?' open':'')} aria-label="Activity log">
  <button type="button" className="activity-head" aria-expanded={open} onClick={()=>setOpen(value=>!value)}>
   <i className={'activity-dot '+current.status} aria-hidden="true"/>
   <span className="activity-current"><strong>{current.label}</strong><small>{statusText}{current.durationMs?` · ${(current.durationMs/1000).toFixed(1)}s`:''}</small></span>
   {entries.length>1&&<span className="activity-count">{entries.length}</span>}
   <ChevronRight size={14} className="activity-chevron" aria-hidden="true"/>
  </button>
  <div className="activity-body" aria-hidden={!open}>
   <div className="activity-list">
    {entries.map(entry=><details className={'activity-item '+entry.status} key={entry.id}>
     <summary>
      <i className={'activity-dot '+entry.status} aria-hidden="true"/>
      <span>{entry.label}</span>
      <time dateTime={new Date(entry.at).toISOString()}>{new Date(entry.at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'})}</time>
      {entry.status==='done'?<Check size={12}/>:entry.status==='error'?<X size={12}/>:null}
     </summary>
     <div className="activity-detail">
      {entry.command&&<p><span>Command</span><code>{entry.command}</code></p>}
      {entry.files?.length?<p><span>Files</span><code>{entry.files.join('\n')}</code></p>:null}
      {entry.durationMs!==undefined&&<p><span>Duration</span><code>{(entry.durationMs/1000).toFixed(2)}s</code></p>}
      {entry.error&&<p><span>Error</span><code>{entry.error}</code></p>}
      {entry.output&&<p><span>Output</span><code>{entry.output.slice(-2000)}</code></p>}
     </div>
    </details>)}
   </div>
   <button type="button" className="activity-clear" onClick={onClear}>Clear history</button>
  </div>
 </section>
}
export default ActivityLog;
