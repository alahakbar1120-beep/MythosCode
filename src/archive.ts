import {unzipSync,zipSync,strToU8} from 'fflate';
export type TextEntry={path:string;text:string;original:string;loaded?:boolean;created?:boolean};
export type PickedFile={file:File;path:string};
const excluded=new Set(['.git','node_modules','dist','build','target','.gradle','.idea','.ssh','.aws','.gnupg','.npmrc','.netrc','.git-credentials','credentials.json','secrets.json']);
const textType=/\.(html?|css|scss|sass|less|js|jsx|mjs|cjs|ts|tsx|json|md|txt|xml|svg|yaml|yml|toml|ini|rs|java|kt|kts|py|go|c|cpp|h|hpp|cs|sql|sh|ps1|bat|gradle|properties|lock|csv|vue|svelte|log)$/i;
const special=new Set(['Dockerfile','Makefile','LICENSE','README','.gitignore','.editorconfig']);
export function safePath(p:string){
 const parts=p.split('/');
 return p.length<=600&&!p.includes('\\')&&!p.includes(':')&&!/[\u0000-\u001f]/.test(p)&&parts.every(x=>x&&x!=='.'&&x!=='..'&&!['__proto__','prototype','constructor'].includes(x.toLowerCase())&&!x.endsWith('.')&&!x.endsWith(' ')&&!excluded.has(x.toLowerCase())&&!/^\.env(?:\.|$)/i.test(x)&&!/\.(pem|key|pfx|p12|keystore|jks)$/i.test(x));
}
function isText(p:string){return textType.test(p)||special.has(p.split('/').at(-1)??'')}
const LIMIT=8*1024*1024, FILE_LIMIT=512*1024, COUNT=250;
const decode=new TextDecoder('utf-8',{fatal:true});
export function downloadBlob(data:Blob,name:string){const url=URL.createObjectURL(data);const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
export async function readPicked(picks:PickedFile[]):Promise<{entries:TextEntry[];skipped:number}>{
 const entries:TextEntry[]=[];let total=0,skipped=0;const names=new Set<string>();
 function accept(path:string,bytes:Uint8Array){
  if(!safePath(path)||!isText(path)||bytes.length>FILE_LIMIT||total+bytes.length>LIMIT||entries.length>=COUNT||names.has(path.toLowerCase())){skipped++;return}
  try{const text=decode.decode(bytes);if(text.includes('\0'))throw Error('Binary data');names.add(path.toLowerCase());total+=bytes.length;entries.push({path,text,original:text,loaded:true})}catch{skipped++}
 }
 for(const {file,path} of picks.slice(0,COUNT)){
  if(!safePath(path)){skipped++;continue}
  if(/\.zip$/i.test(path)){
   if(file.size>LIMIT)throw Error('ZIP exceeds 8 MiB compressed limit.');
   let budget=LIMIT-total,count=0;const allowed=new Set<string>();
   const result=unzipSync(new Uint8Array(await file.arrayBuffer()),{filter:f=>{
    if(f.name.endsWith('/'))return false;
    if(!safePath(f.name)||!isText(f.name)||f.originalSize>FILE_LIMIT||f.originalSize>budget||count>=COUNT-entries.length||allowed.has(f.name.toLowerCase())){skipped++;return false}
    budget-=f.originalSize;count++;allowed.add(f.name.toLowerCase());return true
   }});
   for(const [name,data] of Object.entries(result))accept(name,data);
  }else if(file.size<=FILE_LIMIT&&total+file.size<=LIMIT&&isText(path))accept(path,new Uint8Array(await file.arrayBuffer()));else skipped++;
 }
 skipped+=Math.max(0,picks.length-COUNT);
 return {entries,skipped};
}
export function makeZip(entries:TextEntry[],name:string){
 if(entries.some(f=>f.loaded===false))throw Error('Load all files before exporting an archive.');
 const out:Record<string,Uint8Array>=Object.create(null);let total=0;
 for(const f of entries){if(!safePath(f.path))throw Error('Protected path: '+f.path);const b=strToU8(f.text);total+=b.length;if(total>LIMIT||b.length>FILE_LIMIT)throw Error('Archive size limit exceeded.');out[f.path]=b}
 const data=zipSync(out,{level:3});downloadBlob(new Blob([new Uint8Array(data)],{type:'application/zip'}),name.replace(/[^a-zA-Z0-9._-]/g,'-')+'.zip')
}
type Entry={name:string;isFile:boolean;isDirectory:boolean;file:(ok:(f:File)=>void,fail:(e:unknown)=>void)=>void;createReader:()=>{readEntries:(ok:(e:Entry[])=>void,fail:(e:unknown)=>void)=>void}};
export async function droppedFiles(dt:DataTransfer):Promise<PickedFile[]>{
 const fallback=Array.from(dt.files).map(file=>({file,path:file.webkitRelativePath||file.name}));
 const roots=Array.from(dt.items).filter(x=>x.kind==='file').map(x=>(x as unknown as {webkitGetAsEntry?:()=>Entry|null}).webkitGetAsEntry?.()).filter((x):x is Entry=>!!x);
 if(!roots.length)return fallback;
 const result:PickedFile[]=[];let visited=0;
 async function visit(e:Entry,prefix:string,depth:number){
  if(depth>12||result.length>=COUNT||++visited>1000)return;
  const path=prefix+e.name;if(!safePath(path))return;
  if(e.isFile){const file=await new Promise<File>((ok,fail)=>e.file(ok,fail));result.push({file,path});return}
  if(e.isDirectory){const reader=e.createReader();while(result.length<COUNT&&visited<1000){const batch=await new Promise<Entry[]>((ok,fail)=>reader.readEntries(ok,fail));if(!batch.length)break;for(const child of batch)await visit(child,path+'/',depth+1)}}
 }
 for(const root of roots)await visit(root,'',0);
 return result;
}
