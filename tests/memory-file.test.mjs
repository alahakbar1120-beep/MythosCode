import test from 'node:test';
import assert from 'node:assert/strict';
import {extractMemoryUpdate,memoryInstruction,MEMORY_LIMIT} from '../src/memoryFile.ts';

test('a trailing MEMORY line is removed from the visible reply',()=>{
 const {text,memory}=extractMemoryUpdate('Here is the answer.\n\nMEMORY: Prefers short answers. Uses Tauri.', '');
 assert.equal(text,'Here is the answer.');
 assert.equal(memory,'Prefers short answers. Uses Tauri.');
});

test('a reply without a MEMORY line keeps its text',()=>{
 const raw='Just an answer.';
 assert.deepEqual(extractMemoryUpdate(raw,'old'),{text:raw});
});

test('an unchanged memory is not written again',()=>{
 const {text,memory}=extractMemoryUpdate('Answer.\nMEMORY: Same notes', 'Same notes');
 assert.equal(text,'Answer.');
 assert.equal(memory,undefined);
});

test('a MEMORY block in the middle of a reply is kept as plain answer text',()=>{
 const raw='First line.\nMEMORY: Not the trailing line.\nSecond line.';
 assert.deepEqual(extractMemoryUpdate(raw,''),{text:raw});
});

test('an oversized MEMORY block is clamped to the limit',()=>{
 const big='x'.repeat(MEMORY_LIMIT+500);
 const {memory}=extractMemoryUpdate('Ok.\nMEMORY: '+big,'');
 assert.equal(memory?.length,MEMORY_LIMIT);
});

test('a MEMORY block containing markup stays plain text',()=>{
 const {text,memory}=extractMemoryUpdate('Answer.\nMEMORY: use <b>bold</b> and </script> tags','');
 assert.equal(text,'Answer.');
 assert.match(memory||'',/<b>bold<\/b>/);
});

test('memory instruction is bounded and stays out of the user instruction field',()=>{
 const prompt=memoryInstruction('Notes');
 assert.match(prompt,/MEMORY/);
 assert.match(prompt,new RegExp(String(MEMORY_LIMIT)));
 assert.match(prompt,/Replace the notes instead of appending/);
});
