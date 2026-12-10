import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeLocally} from '../src/compaction.ts';

const messages=[
 {role:'user',text:'We must keep the Mistral provider and never send an unsupported context window.'},
 {role:'assistant',text:'Understood. The context window is clamped to the model limit.'},
 {role:'assistant',text:'```ts\nconst a = 1;\n```'},
 {role:'user',text:'thanks'},
 {role:'user',text:'Rename Solune to Mythos in every theme.'},
 {role:'assistant',text:'Decided to keep three themes: Mythos, Claude and Codex.'},
 {role:'user',text:'The remaining task is the activity log.'},
 {role:'user',text:'Latest question one'},
 {role:'assistant',text:'Latest answer one'},
 {role:'user',text:'Latest question two'},
 {role:'assistant',text:'Latest answer two'}
];

test('local compaction keeps decisions and drops code blocks and noise',()=>{
 const result=summarizeLocally(messages,{keepRecent:4,maxChars:2000});
 assert.match(result.summary,/Mistral provider/);
 assert.match(result.summary,/Rename Solune to Mythos/);
 assert.match(result.summary,/three themes/);
 assert.doesNotMatch(result.summary,/const a = 1/);
 assert.doesNotMatch(result.summary,/^thanks$/m);
});

test('local compaction keeps the recent turns untouched',()=>{
 const result=summarizeLocally(messages,{keepRecent:4});
 assert.equal(result.kept.length,4);
 assert.equal(result.kept[0].text,'Latest question one');
 assert.equal(result.dropped,7);
});

test('local compaction is bounded and makes no model call',()=>{
 const long=Array.from({length:200},(_,i)=>({role:'user',text:'Requirement number '+i+' must stay in the summary with enough words to matter.'}));
 const result=summarizeLocally(long,{keepRecent:4,maxChars:900});
 assert.ok(result.summary.length<=900);
 assert.equal(result.kept.length,4);
});
