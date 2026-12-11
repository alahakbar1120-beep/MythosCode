import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {readToolCall,readText,sumCredits,statusOf,meteringOf,configKind} from '../src/acp.ts';

const server=fileURLToPath(new URL('./mock-acp.mjs',import.meta.url));

/* A small ACP client: same framing the Rust bridge uses, so the test covers
   the real message shapes instead of a private shortcut. */
class Client{
 constructor(env={}){
  this.updates=[];
  this.rawUpdates=[];
  this.credits=[];
  this.requests=[];
  this.pending=new Map();
  this.next=0;
  this.permissionReply=null;
  this.child=spawn(process.execPath,[server],{env:{...process.env,...env},stdio:['pipe','pipe','pipe']});
  createInterface({input:this.child.stdout}).on('line',line=>this.read(line));
  this.child.stderr.on('data',()=>{});
 }
 read(line){
  const message=JSON.parse(line);
  if(message.method==='session/update'){this.updates.push(message.params.update);this.rawUpdates.push(message.params);return}
  if(message.method==='_kiro.dev/metadata'){this.credits.push(message.params);return}
  if(typeof message.method==='string'){
   this.requests.push(message);
   const reply=this.permissionReply??{outcome:{outcome:'selected',optionId:'allow_once'}};
   this.write({jsonrpc:'2.0',id:message.id,result:reply});
   return;
  }
  const resolve=this.pending.get(message.id);
  if(resolve){this.pending.delete(message.id);resolve(message)}
 }
 write(value){this.child.stdin.write(JSON.stringify(value)+'\n')}
 call(method,params={}){
  const id=++this.next;
  return new Promise(resolve=>{
   this.pending.set(id,resolve);
   this.write({jsonrpc:'2.0',id,method,params});
  });
 }
 notify(method,params={}){this.write({jsonrpc:'2.0',method,params})}
 close(){this.child.kill()}
}

test('initialize advertises the mock agent and no sign-in when signed in',async()=>{
 const client=new Client();
 try{
  const response=await client.call('initialize',{protocolVersion:1,clientCapabilities:{}});
  assert.equal(response.result.protocolVersion,1);
  assert.equal(response.result.agentInfo.name,'kiro-cli');
  assert.equal(response.result.agentCapabilities.loadSession,true);
  assert.equal(response.result.authMethods,undefined);
 }finally{client.close()}
});

test('a task streams text, tool calls, a diff and real credits',async()=>{
 const client=new Client({MOCK_CREDIT:'0.345'});
 try{
  await client.call('initialize',{protocolVersion:1});
  const session=await client.call('session/new',{cwd:'.'});
  assert.equal(session.result.sessionId,'mock-session-1');
  assert.equal(session.result.configOptions[0].id,'mode');
  assert.equal(session.result.configOptions[1].id,'model');
  assert.equal(session.result.configOptions[2].id,'autopilot');
  assert.equal(configKind(session.result.configOptions[1]),'model');
  assert.equal(configKind(session.result.configOptions[2]),'permission');
  assert.equal(session.result.modes.availableModes.length,2);

  const prompt=await client.call('session/prompt',{sessionId:'mock-session-1',prompt:[{type:'text',text:'Change one file'}]});
  assert.equal(prompt.result.stopReason,'end_turn');

  const kinds=client.updates.map(update=>update.sessionUpdate);
  assert.ok(kinds.includes('agent_message_chunk'));
  assert.ok(kinds.includes('tool_call'));

  const permission=client.requests.find(item=>item.method==='session/request_permission');
  assert.ok(permission,'Kiro must ask for permission before the tool call');
  assert.equal(permission.params.options.length,3);

  const completed=client.updates.find(update=>update.sessionUpdate==='tool_call_update');
  assert.equal(completed.status,'completed');

  const edited=readToolCall(client.updates.find(update=>update.sessionUpdate==='tool_call'&&update.toolCallId==='tool-2'));
  assert.deepEqual(edited.changed,['src/main.ts']);
  assert.equal(edited.kind,'edit');

  assert.equal(client.credits.length,0);
  const metering=client.rawUpdates.map(item=>meteringOf(item)).filter(Boolean);
  assert.ok(metering.length>=2,'credit and context frames must be readable');
  assert.equal(metering[0].turnCredits,0.345);
  assert.equal(metering[0].elapsedMs,1200);
  assert.deepEqual(metering[0].usedTools,['fs_write']);
  assert.equal(metering[1].contextPercentage,3.5);
  assert.equal(metering[2].sessionCredits,0.345);
  const presets=await client.call('_kiro/permissions/presets/list',{});
  assert.equal(presets.result.presets.length,2);
  assert.equal(presets.result.presets[0].id,'allow-all');
 }finally{client.close()}
});

test('a rejected permission is reported and blocks the change',async()=>{
 const client=new Client();
 client.permissionReply={outcome:{outcome:'selected',optionId:'reject_once'}};
 try{
  await client.call('initialize',{protocolVersion:1});
  await client.call('session/new',{cwd:'.'});
  const prompt=await client.call('session/prompt',{sessionId:'mock-session-1',prompt:[{type:'text',text:'Edit'}]});
  assert.equal(prompt.result.stopReason,'end_turn');
  const failed=client.updates.find(update=>update.sessionUpdate==='tool_call_update');
  assert.equal(failed.status,'failed');
  assert.equal(client.updates.some(update=>update.toolCallId==='tool-2'),false);
  assert.equal(statusOf(failed.status),'error');
 }finally{client.close()}
});

test('cancel ends the turn with the cancelled stop reason',async()=>{
 const client=new Client({MOCK_DELAY_MS:'250'});
 try{
  await client.call('initialize',{protocolVersion:1});
  await client.call('session/new',{cwd:'.'});
  const prompt=client.call('session/prompt',{sessionId:'mock-session-1',prompt:[{type:'text',text:'Long task'}]});
  await new Promise(resolve=>setTimeout(resolve,120));
  client.notify('session/cancel',{sessionId:'mock-session-1'});
  const result=await prompt;
  assert.equal(result.result.stopReason,'cancelled');
 }finally{client.close()}
});

test('a signed-out CLI offers a sign-in method and refuses a session',async()=>{
 const client=new Client({MOCK_AUTH:'required'});
 try{
  const init=await client.call('initialize',{protocolVersion:1});
  assert.equal(init.result.authMethods.length,1);
  assert.equal(init.result.authMethods[0].type,'terminal');
  const session=await client.call('session/new',{cwd:'.'});
  assert.ok(session.error);
  assert.match(session.error.message,/authentication_required/);
 }finally{client.close()}
});

test('tool call details and message text are read from the real shapes',()=>{
 const call=readToolCall({
  toolCallId:'tool-9',title:'Run npm test',kind:'execute',status:'in_progress',
  content:[{type:'content',content:{type:'text',text:'npm test'}},{type:'diff',path:'src/a.ts'}],
  locations:[{path:'src/a.ts',line:4}]
 });
 assert.equal(call.title,'Run npm test');
 assert.equal(call.detail,'npm test\nChanged src/a.ts');
 assert.deepEqual(call.changed,['src/a.ts']);
 assert.deepEqual(call.locations,['src/a.ts']);
 assert.equal(statusOf(call.status),'running');
 assert.equal(readText({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'hello'}}),'hello');
 assert.equal(sumCredits({meteringUsage:[{value:0.2,unit:'credit'},{value:9,unit:'token'},{value:0.3,unit:'credits'}]}),0.5);
 /* The real CLI 3.10.2 shapes, taken from a live trace. */
 const liveTurn=meteringOf({sessionId:'s',update:{sessionUpdate:'session_info_update',_meta:{kiro:{promptTurnSummaries:[{unit:'credit',unitPlural:'credits',usage:0.17968470812603649,usedTools:['fs_write']}],elapsedTime:10960,kind:'turn_completion'}}}});
 assert.equal(liveTurn.turnCredits,0.17968470812603649);
 assert.equal(liveTurn.elapsedMs,10960);
 assert.deepEqual(liveTurn.usedTools,['fs_write']);
 const liveCtx=meteringOf({sessionId:'s',update:{sessionUpdate:'session_info_update',_meta:{kiro:{contextUsage:{usagePercentage:3.797},kind:'context_usage'}}}});
 assert.equal(liveCtx.contextPercentage,3.797);
 const liveSession=meteringOf({sessionId:'s',update:{sessionUpdate:'session_info_update',_meta:{kiro:{credits:[{usage:0.17968470812603649,unit:'credit'}],kind:'session_usage'}}}});
 assert.equal(liveSession.sessionCredits,0.17968470812603649);
 assert.equal(meteringOf({sessionId:'s',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'hi'}}}),null);
 assert.equal(configKind({id:'model',category:'model'}),'model');
 assert.equal(configKind({id:'mode',category:'mode'}),'mode');
 assert.equal(configKind({id:'autopilot',name:'Autopilot'}),'permission');
 assert.equal(configKind({id:'memoryReflection',name:'Memory reflection'}),'other');
});
