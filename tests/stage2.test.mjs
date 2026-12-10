import test from 'node:test';
import assert from 'node:assert/strict';
import {agentName,validateName,parseInvocation,expandChain} from '../src/agents.ts';
import {opAllowed,resultForModel} from '../src/runner.ts';
import {parsePayload,parseObject} from '../src/protocol.ts';
import {planFromPayload,planToText} from '../src/plan.ts';

const agent=(id,name,kind='code',enabled=true)=>({
 id,name,kind,enabled,instructions:'',provider:'gemini',account:'main',model:'gemini-3.8-flash',
 reasoning:'Medium',agentMode:false,capabilities:{files:true,commands:true,dependencies:true,tests:true,builds:true,downloads:true}
});
const book={agents:[agent('a1','code'),agent('a2','review'),agent('a3','sleepy','text',false)],chains:[
 {id:'c1',name:'ship',enabled:true,agents:['a1','a2'],instructions:'Ship it'},
 {id:'c2',name:'off',enabled:false,agents:['a1'],instructions:''}
]};

test('agent names are commands and are validated',()=>{
 assert.equal(agentName('  Review  '),'review');
 assert.throws(()=>agentName('!!!'),/letters, numbers/);
 assert.throws(()=>validateName(book,'code'),/already used/);
 assert.equal(validateName(book,'new-agent'),'new-agent');
});

test('! commands change the main role and are removed from the task',()=>{
 const parsed=parseInvocation('!prompt Improve this application specification. $code $review',book);
 assert.equal(parsed.role,'text');
 assert.equal(parsed.roleToken,'!prompt');
 assert.equal(parsed.task,'Improve this application specification.');
 assert.deepEqual(parsed.participants.map(item=>item.name),['code','review']);
});

test('!code stays the main participant and creates no extra agent',()=>{
 const parsed=parseInvocation('!code Build a desktop notes application $review',book);
 assert.equal(parsed.role,'code');
 assert.deepEqual(parsed.participants.map(item=>item.name),['review']);
});

test('participant order follows the written order',()=>{
 const parsed=parseInvocation('task $review $code $ship',book);
 assert.deepEqual(parsed.participants.map(item=>item.name),['review','code','ship']);
});

test('unknown or disabled participants stop the run instead of being skipped',()=>{
 assert.throws(()=>parseInvocation('task $ghost',book),/Unknown agent or chain/);
 assert.throws(()=>parseInvocation('task $sleepy',book),/disabled/);
 assert.throws(()=>parseInvocation('task $off',book),/disabled chain/);
});

test('a chain expands to its agents in order',()=>{
 const chain=book.chains[0];
 assert.deepEqual(expandChain(chain,book).map(item=>item.name),['code','review']);
});

test('tool permissions come from the agent type and its capabilities',()=>{
 const caps={files:true,commands:false,dependencies:false,tests:false,builds:false,downloads:false};
 assert.equal(opAllowed('read_file','code',caps),true);
 assert.equal(opAllowed('run_command','code',caps),false);
 assert.equal(opAllowed('write_file','text',caps),false);
 assert.equal(opAllowed('read_file','code',caps,['list_dir']),false);
 /* Every operation the Rust Runner implements must pass the frontend allowlist. */
 for(const op of ['append_file','delete_dir','make_dir','move_file','rename_file']){
  assert.equal(opAllowed(op,'code',caps),true,op+' is allowed with the files capability');
 }
 assert.equal(opAllowed('delete_dir','code',{...caps,files:false}),false);
});

test('runner results for the model are truncated and keep errors exact',()=>{
 const failed=resultForModel('run_tests',{ok:false,error:'Command declined by the user.'});
 assert.match(failed,/declined/);
 const long='x'.repeat(20000);
 const kept=resultForModel('read_file',{ok:true,path:'a.txt',text:long});
 assert.ok(kept.length<13000);
 assert.match(kept,/characters/);
});

test('the model JSON protocol accepts fenced objects and plain text',()=>{
 const fenced='```json\n{"title":"Fix build","message":"Done","done":true,"actions":[{"op":"read_file","path":"a.ts"}]}\n```';
 const parsed=parsePayload(fenced,'code');
 assert.equal(parsed.title,'Fix build');
 assert.equal(parsed.actions[0].op,'read_file');
 const plain=parsePayload('Just an explanation.','text');
 assert.equal(plain.message,'Just an explanation.');
 assert.equal(plain.actions.length,0);
 assert.deepEqual(parseObject('{"a":1}'),{a:1});
 assert.equal(parseObject('no json'),null);
});

test('a plan becomes an explicit task with its instructions',()=>{
 const plan=planFromPayload({title:'Add sidebar',objective:'Discuss the project',
  stages:[{title:'Build',tasks:[{text:'Create the panel',files:['src/ProjectChat.tsx']}]}],
  files:[{path:'src/ProjectChat.tsx',change:'new component'}],
  decisions:['keep it discussion only'],constraints:['no writes']},'Mythos','Add a sidebar');
 const text=planToText({...plan,extra:'Use the existing panel styles.'});
 assert.match(text,/Create the panel/);
 assert.match(text,/src\/ProjectChat.tsx/);
 assert.match(text,/keep it discussion only/);
 assert.match(text,/no writes/);
 assert.match(text,/Use the existing panel styles/);
 assert.equal(plan.status,'draft');
});
