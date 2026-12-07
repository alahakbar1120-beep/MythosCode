import test from 'node:test';
import assert from 'node:assert/strict';
import {zipSync,strToU8} from 'fflate';
import {safePath,readPicked} from '../src/archive.ts';
test('rejects protected and traversal paths',()=>{
 for(const p of ['../a.txt','/a.txt','C:/a.txt','src/../a.txt','src\\a.txt','.env','src/.env.local','.git/config','a/private.pem','__proto__/file.txt','a/constructor/file.txt'])assert.equal(safePath(p),false,p);
 assert.equal(safePath('src/components/App.tsx'),true);
});
test('imports supported text preserving path',async()=>{
 const file=new File(['hello'],'hello.txt');
 const result=await readPicked([{file,path:'folder/hello.txt'}]);
 assert.deepEqual(result,{entries:[{path:'folder/hello.txt',text:'hello',original:'hello',loaded:true}],skipped:0});
});
test('extracts zip and skips unsafe or binary files',async()=>{
 const zip=zipSync({'src/index.html':strToU8('<h1>Hello</h1>'),'../escape.txt':strToU8('blocked'),'.env':strToU8('blocked'),'img.png':new Uint8Array([1,2,3]),'large.txt':new Uint8Array(512*1024+1)});
 const result=await readPicked([{file:new File([zip],'demo.zip'),path:'demo.zip'}]);
 assert.deepEqual(result.entries.map(x=>x.path),['src/index.html']);
 assert.equal(result.skipped,4);
});
test('skips duplicates and malformed UTF-8',async()=>{
 const result=await readPicked([{file:new File(['hello'],'a.txt'),path:'a.txt'},{file:new File(['second'],'A.txt'),path:'A.txt'},{file:new File([new Uint8Array([255])],'b.txt'),path:'b.txt'}]);
 assert.equal(result.entries.length,1);assert.equal(result.skipped,2);
});
