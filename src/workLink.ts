import {useEffect,useRef,useState} from 'react';
export type Skill={name:string;body:string;enabled?:boolean};
export type WorkSession={id:string;title:string;tasks:string[];answer:string;memory:string;updated:number;project?:string;history?:{task:string;answer:string}[]};
export type WorkSnapshot={sessions:WorkSession[];active:string;busy:boolean;activity:string;project:string;skills:Skill[]};
export type WorkRequest={id:string;sessionId:string;task:string};
type Packet={type:'snapshot';data:WorkSnapshot}|{type:'task';data:WorkRequest}|{type:'skills';data:Skill[]}|{type:'status';text:string};
const MAX=1024*1024;
const CHUNK=6000;
const validString=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length<=max;
function validSkills(v:unknown):v is Skill[]{return Array.isArray(v)&&v.length<=30&&v.every(s=>s&&validString(s.name,100)&&validString(s.body,16000)&&(s.enabled===undefined||typeof s.enabled==='boolean'))}
function validSession(v:any):v is WorkSession{return !!v&&validString(v.id,100)&&validString(v.title,150)&&Array.isArray(v.tasks)&&v.tasks.length<=30&&v.tasks.every((x:unknown)=>validString(x,12000))&&validString(v.answer,64000)&&validString(v.memory,8000)&&typeof v.updated==='number'&&(v.project===undefined||validString(v.project,200))&&(v.history===undefined||Array.isArray(v.history)&&v.history.length<=12&&v.history.every((t:any)=>t&&validString(t.task,12000)&&validString(t.answer,64000)))}
export function parsePacket(raw:unknown):Packet|null{
 if(typeof raw!=='string'||raw.length>MAX)return null;
 try{const p=JSON.parse(raw);if(p?.type==='task'&&p.data&&validString(p.data.id,100)&&validString(p.data.sessionId,100)&&validString(p.data.task,12000)&&p.data.task.trim())return p;
 if(p?.type==='skills'&&validSkills(p.data))return p;
 if(p?.type==='status'&&validString(p.text,4000))return p;
 if(p?.type==='snapshot'&&p.data&&Array.isArray(p.data.sessions)&&p.data.sessions.length<=12&&p.data.sessions.every(validSession)&&validSkills(p.data.skills)&&validString(p.data.active,100)&&validString(p.data.activity,400)&&validString(p.data.project,200)&&typeof p.data.busy==='boolean')return p;
 }catch{}return null;
}
function iceComplete(pc:RTCPeerConnection){return new Promise<void>(resolve=>{if(pc.iceGatheringState==='complete'){resolve();return}const check=()=>{if(pc.iceGatheringState==='complete'){pc.removeEventListener('icegatheringstatechange',check);clearTimeout(timeout);resolve()}};const timeout=setTimeout(()=>{pc.removeEventListener('icegatheringstatechange',check);resolve()},7000);pc.addEventListener('icegatheringstatechange',check)})}
function readSignal(raw:string,type:'offer'|'answer'):RTCSessionDescriptionInit{if(raw.length>100000)throw Error('Pairing code is too large');const p=JSON.parse(raw);if(p?.type!==type||!validString(p.sdp,100000)||!p.sdp.includes('a=fingerprint:'))throw Error('Invalid '+type+' code');return {type,sdp:p.sdp}}
export function useWorkLink(host:boolean){
 const peer=useRef<RTCPeerConnection|null>(null),channel=useRef<RTCDataChannel|null>(null);
 const [status,setStatus]=useState<'offline'|'pairing'|'connected'>('offline');
 const [signal,setSignal]=useState('');const [error,setError]=useState('');
 const [snapshot,setSnapshot]=useState<WorkSnapshot|null>(null);
 const [task,setTask]=useState<WorkRequest|null>(null);
 const [incomingSkills,setIncomingSkills]=useState<Skill[]|null>(null);
 const [notice,setNotice]=useState('');
 const seen=useRef(new Set<string>());
 function disconnect(){const p=peer.current,c=channel.current;peer.current=null;channel.current=null;c?.close();p?.close();seen.current.clear();setStatus('offline');setSignal('');setSnapshot(null);setTask(null);setIncomingSkills(null)}
 useEffect(()=>()=>{channel.current?.close();peer.current?.close()},[]);
 function attach(c:RTCDataChannel,p:RTCPeerConnection){channel.current=c;let parts:string[]=[];let expected=0;let transfer='';c.onopen=()=>{if(peer.current===p)setStatus('connected')};c.onclose=()=>{if(peer.current===p)disconnect()};c.onmessage=e=>{if(peer.current!==p||channel.current!==c)return;if(typeof e.data!=='string'||e.data.length>40000)return;let raw='';try{const frame=JSON.parse(e.data);if(!frame||!validString(frame.id,100)||!Number.isInteger(frame.i)||!Number.isInteger(frame.n)||frame.n<1||frame.n>Math.ceil(MAX/CHUNK)||!validString(frame.chunk,CHUNK))return;if(frame.i===0){parts=[];expected=frame.n;transfer=frame.id}if(frame.id!==transfer||frame.n!==expected||frame.i!==parts.length)return;parts.push(frame.chunk);if(parts.length!==expected)return;raw=parts.join('');parts=[];expected=0;transfer=''}catch{return}const m=parsePacket(raw);if(!m)return;if(host&&m.type==='task'&&!seen.current.has(m.data.id)){seen.current.add(m.data.id);if(seen.current.size>200){disconnect();return}setTask(t=>t??m.data)}else if(host&&m.type==='skills')setIncomingSkills(m.data);else if(!host&&m.type==='snapshot')setSnapshot(m.data);else if(m.type==='status')setNotice(m.text)}}
 function createPeer(){disconnect();setError('');setNotice('');if(!globalThis.RTCPeerConnection)throw Error('WebRTC is unavailable in this WebView');const p=new RTCPeerConnection({iceServers:[]});peer.current=p;setStatus('pairing');p.onconnectionstatechange=()=>{if(peer.current!==p)return;if(['failed','closed','disconnected'].includes(p.connectionState)){disconnect();setError('Connection closed. Pair again.')}};return p}
 async function start(){try{if(!host)throw Error('Start pairing on the computer');const p=createPeer();attach(p.createDataChannel('mythic-work'),p);await p.setLocalDescription(await p.createOffer());await iceComplete(p);if(peer.current===p)setSignal(JSON.stringify(p.localDescription))}catch(e){disconnect();setError(String(e))}}
 async function accept(raw:string){try{setError('');if(host){const p=peer.current;if(!p||p.signalingState!=='have-local-offer')throw Error('Create a new offer first');await p.setRemoteDescription(readSignal(raw,'answer'));return}const p=createPeer();p.ondatachannel=e=>{if(peer.current===p&&e.channel.label==='mythic-work')attach(e.channel,p);else e.channel.close()};await p.setRemoteDescription(readSignal(raw,'offer'));await p.setLocalDescription(await p.createAnswer());await iceComplete(p);if(peer.current===p)setSignal(JSON.stringify(p.localDescription))}catch(e){setError(String(e))}}
 function send(p:Packet){const c=channel.current;const value=JSON.stringify(p);if(!c||c.readyState!=='open'||value.length>MAX||c.bufferedAmount>MAX)return false;try{const id=crypto.randomUUID(),n=Math.ceil(value.length/CHUNK);for(let i=0;i<n;i++)c.send(JSON.stringify({id,i,n,chunk:value.slice(i*CHUNK,(i+1)*CHUNK)}));return true}catch{return false}}
 return {status,signal,error,snapshot,task,incomingSkills,notice,start,accept,disconnect,send,clearTask:()=>setTask(null),clearSkills:()=>setIncomingSkills(null)};
}
export type WorkLink=ReturnType<typeof useWorkLink>;
