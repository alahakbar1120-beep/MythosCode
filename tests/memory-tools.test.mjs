import test from 'node:test';
import assert from 'node:assert/strict';
import {buildMemoryContext,selectRelevantMemory,parseImportedMemory,memoryExportPrompt} from '../src/memoryTools.ts';

const cards=[
 {id:'1',title:'Communication style',text:'Prefers direct Russian responses, honest uncertainty and useful criticism.',scope:'chat',enabled:true,created:1},
 {id:'2',title:'Mythos Code',text:'A desktop coding workspace with a local runner, project context and Gemini one-shot requests.',scope:'chat',enabled:true,created:2},
 {id:'3',title:'Chess',text:'Studies chess openings and wants explanations with diagrams.',scope:'chat',enabled:true,created:3},
 {id:'4',title:'Code-only note',text:'Private code context.',scope:'code',enabled:true,created:4}
];

test('memory catalog is compact and never includes the complete archive',()=>{
 const context=buildMemoryContext('hello',cards,'chat');
 assert.match(context,/MEMORY CATALOG/);
 assert.match(context,/Communication style/);
 assert.match(context,/Prefers direct Russian responses/);
 const retrieved=context.split('RETRIEVED MEMORY FOR THIS MESSAGE:')[1]??'';
 assert.doesNotMatch(retrieved,/Studies chess openings/);
 assert.doesNotMatch(context,/Private code context/);
});

test('only relevant full memory entries are selected',()=>{
 const selected=selectRelevantMemory('Please respond in Russian and be direct',cards,'chat');
 assert.equal(selected.length,1);
 assert.equal(selected[0].id,'1');
});

test('@memory explicitly loads a bounded archive subset',()=>{
 const selected=selectRelevantMemory('Use @memory for this answer',cards,'chat');
 assert.equal(selected.length,3);
 assert.ok(selected.every(x=>x.scope==='chat'));
});

test('imported memory is separated into titled cards and bounded to 4k each',()=>{
 const imported=parseImportedMemory('# Style\nDirect and concise.\n\n# Projects\nMythos Code and chess.', 'chat', 10);
 assert.equal(imported.length,2);
 assert.equal(imported[0].title,'Style');
 assert.equal(imported[1].title,'Projects');
 assert.ok(imported.every(x=>x.scope==='chat'&&x.enabled));
});

test('memory export prompt requests factual style and project context without secrets',()=>{
 assert.match(memoryExportPrompt,/communication style/i);
 assert.match(memoryExportPrompt,/Do not invent facts/);
 assert.match(memoryExportPrompt,/secrets/i);
});
