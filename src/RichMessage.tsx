import {memo,useState,isValidElement} from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import {Check,Copy,Download,Code2} from 'lucide-react';
import {downloadBlob} from './archive';
import 'katex/dist/katex.min.css';
function CodeBlock({code,lang}:{code:string;lang:string}){
 const [copied,setCopied]=useState(false);
 const extension:Record<string,string>={javascript:'js',typescript:'ts',python:'py',rust:'rs',kotlin:'kt',bash:'sh',text:'txt'};
 async function copy(){try{await navigator.clipboard.writeText(code);setCopied(true);setTimeout(()=>setCopied(false),1500)}catch{setCopied(false)}}
 return <section className="md-code"><header><Code2 size={15}/><span>{lang||'Code'}</span><button type="button" onClick={copy} aria-label="Copy code">{copied?<Check size={15}/>:<Copy size={15}/>} {copied?'Copied':'Copy'}</button><button type="button" aria-label="Download code" onClick={()=>downloadBlob(new Blob([code],{type:'text/plain'}),'snippet.'+(extension[lang]||(/^[a-z0-9]{1,12}$/i.test(lang)?lang:'txt')))}><Download size={15}/></button></header><pre><code>{code}</code></pre></section>
}
export default memo(function RichMessage({text,streaming=false}:{text:string;streaming?:boolean}){
 return <div className={'rich-message '+(streaming?'streaming':'')}><Markdown remarkPlugins={[remarkGfm,remarkMath]} rehypePlugins={[[rehypeKatex,{trust:false,strict:'ignore',throwOnError:false}]]} skipHtml components={{
  pre({children}){if(isValidElement<{className?:string;children?:React.ReactNode}>(children)){const lang=/language-([\w-]+)/.exec(children.props.className||'')?.[1]??'';return <CodeBlock lang={lang} code={String(children.props.children??'').replace(/\n$/,'')}/>}return <pre>{children}</pre>},
  code({className,children}){return <code className={className}>{children}</code>},
  table({children}){return <div className="md-table"><table>{children}</table></div>},
  a({href,children}){return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>},
  img({alt}){return <span className="md-image-placeholder">[Image: {alt||'External image'}]</span>}
 }}>{text}</Markdown>{streaming&&<span className="stream-cursor" aria-label="Receiving response"/>}</div>
});
