#!/usr/bin/env node
/* Mock Kiro ACP server. It speaks the same JSON-RPC 2.0 shape as
   `kiro-cli acp --agent-engine=v3` so the protocol can be tested without a
   Kiro account. It is a test double: it never touches the network. */
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';

const SESSION='mock-session-1';
const CREDIT=Number(process.env.MOCK_CREDIT??'0.12');
const AUTH_REQUIRED=process.env.MOCK_AUTH==='required';
const DELAY=Number(process.env.MOCK_DELAY_MS??'0');
const TREE=process.env.MOCK_TREE==='reject';

const rl=createInterface({input:process.stdin,crlfDelay:Infinity});
const waiting=new Map();
let cancelled=false;
let counter=500;

const send=value=>process.stdout.write(JSON.stringify(value)+'\n');
const reply=(id,result)=>send({jsonrpc:'2.0',id,result});
const fail=(id,code,message)=>send({jsonrpc:'2.0',id,error:{code,message}});
const notify=(method,params)=>send({jsonrpc:'2.0',method,params});
const ask=(method,params)=>new Promise(resolve=>{
 const id=++counter;
 waiting.set(id,resolve);
 send({jsonrpc:'2.0',id,method,params});
});

function update(payload){
 notify('session/update',{sessionId:SESSION,update:payload});
}

async function runPrompt(id){
 cancelled=false;
 update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'I will inspect the project. '}});
 update({sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'Reading the manifest first.'}});
 update({sessionUpdate:'tool_call',toolCallId:'tool-1',title:'Read package.json',kind:'read',status:'pending',locations:[{path:'package.json'}]});
 let answer={outcome:{outcome:'cancelled'}};
 try{
  answer=await ask('session/request_permission',{
   sessionId:SESSION,
   toolCall:{toolCallId:'tool-1',title:'Read package.json',kind:'read',rawInput:{path:'package.json'}},
   options:[
    {optionId:'allow_once',name:'Allow once',kind:'allow_once'},
    {optionId:'allow_always',name:'Always allow this tool',kind:'allow_always'},
    {optionId:'reject_once',name:'Reject',kind:'reject_once'}
   ]
  });
 }catch{/* the client went away */}
 const chosen=answer?.outcome?.outcome==='selected'?answer.outcome.optionId:'';
 const allowed=chosen.startsWith('allow');
 update({sessionUpdate:'tool_call_update',toolCallId:'tool-1',status:allowed?'completed':'failed',content:[{type:'content',content:{type:'text',text:allowed?'package.json has 24 lines':'The user rejected this action.'}}]});
 if(allowed){
  update({sessionUpdate:'tool_call',toolCallId:'tool-2',title:'Edit src/main.ts',kind:'edit',status:'completed',content:[{type:'diff',path:'src/main.ts',oldText:'old',newText:'new'}]});
  update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Done: one file changed.'}});
 }
 if(DELAY>0)await delay(DELAY);
 notify('_kiro.dev/metadata',{
  sessionId:SESSION,
  meteringUsage:[{value:CREDIT,unit:'credit',unitPlural:'credits'}],
  contextUsagePercentage:3.5,
  turnDurationMs:1200
 });
 if(cancelled)return reply(id,{stopReason:'cancelled'});
 if(TREE&&!allowed)return reply(id,{stopReason:'refusal'});
 reply(id,{stopReason:'end_turn'});
}

rl.on('line',async line=>{
 const text=line.trim();
 if(!text)return;
 let message;
 try{message=JSON.parse(text)}catch{return}
 if(typeof message.method!=='string'){
  const resolve=waiting.get(message.id);
  if(resolve){waiting.delete(message.id);resolve(message.result??{})}
  return;
 }
 if(message.id===undefined){
  if(message.method==='session/cancel')cancelled=true;
  return;
 }
 switch(message.method){
  case 'initialize':
   return reply(message.id,{
    protocolVersion:1,
    agentCapabilities:{loadSession:true,promptCapabilities:{image:true}},
    agentInfo:{name:'kiro-cli',version:'3.6.0-mock'},
    ...(AUTH_REQUIRED?{authMethods:[{id:'terminal',name:'Log in to Kiro',type:'terminal'}]}:{})
   });
  case 'session/new':
   if(AUTH_REQUIRED)return fail(message.id,-32000,'authentication_required: sign in to Kiro first');
   return reply(message.id,{
    sessionId:SESSION,
    modes:{currentModeId:'default',availableModes:[{id:'default',name:'Default'},{id:'plan',name:'Plan'}]},
    configOptions:[{id:'model',name:'Model',currentValue:'auto',options:[{value:'auto',name:'Auto'},{value:'claude-sonnet',name:'Claude Sonnet'}]}]
   });
  case 'session/load':
   if(AUTH_REQUIRED)return fail(message.id,-32000,'authentication_required: sign in to Kiro first');
   return reply(message.id,{sessionId:message.params?.sessionId??SESSION,modes:{currentModeId:'default',availableModes:[{id:'default',name:'Default'}]}});
  case 'session/list':
   return reply(message.id,{sessions:[{sessionId:SESSION,cwd:message.params?.cwd??''}]});
  case 'session/set_mode':
   return reply(message.id,{modeId:message.params?.modeId});
  case 'session/set_config_option':
   return reply(message.id,{configId:message.params?.configId,value:message.params?.value});
  case 'session/prompt':
   return void runPrompt(message.id);
  default:
   return fail(message.id,-32601,'Method not found: '+message.method);
 }
});

process.on('SIGTERM',()=>process.exit(0));
