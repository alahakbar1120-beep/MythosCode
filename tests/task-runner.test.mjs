import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveTaskFileReference,resolveFileReferences,localRunnerInstructions} from '../src/taskRunner.ts';

test('resolves a task file by exact relative path',()=>{
 const files=[{path:'attachments/specs/task1.md'},{path:'src/main.ts'}];
 assert.deepEqual(resolveTaskFileReference('выполни attachments/specs/task1.md',files),{
  status:'found',reference:'attachments/specs/task1.md',path:'attachments/specs/task1.md'
 });
});

test('resolves a unique task file by basename',()=>{
 const files=[{path:'tasks/task1.md'}];
 assert.equal(resolveTaskFileReference('выполни task1.md',files).path,'tasks/task1.md');
});

test('requires a full path when task file names are ambiguous',()=>{
 const files=[{path:'a/task1.md'},{path:'b/task1.md'}];
 assert.equal(resolveTaskFileReference('выполни task1.md',files).status,'ambiguous');
});

test('reports missing task files without guessing',()=>{
 assert.deepEqual(resolveTaskFileReference('выполни task1.md',[]),{status:'missing',reference:'task1.md'});
});

test('does not interpret arbitrary script names as task files',()=>{
 assert.deepEqual(resolveTaskFileReference('run build.ps1 now',[]),{status:'none'});
});


test('@ references resolve files by full path or unique basename',()=>{
 const files=[{path:'src/App.tsx'},{path:'docs/task1.md'}];
 assert.deepEqual(resolveFileReferences('read @src/App.tsx and @task1.md',files),{
  references:['src/App.tsx','task1.md'],ambiguous:[]
 });
});

test('@ references report ambiguous basenames',()=>{
 const files=[{path:'a/config.json'},{path:'b/config.json'}];
 assert.deepEqual(resolveFileReferences('inspect @config.json',files),{
  references:['config.json'],ambiguous:[{reference:'config.json',matches:['a/config.json','b/config.json']}]
 });
});

test('runner policy keeps scripts local and recipe-allowlisted',()=>{
 assert.match(localRunnerInstructions,/consumes zero Gemini requests/);
 assert.match(localRunnerInstructions,/Never execute arbitrary shell commands/);
 assert.match(localRunnerInstructions,/operating-system approval/);
});
