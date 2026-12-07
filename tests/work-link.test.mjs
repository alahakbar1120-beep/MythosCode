import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePacket} from '../src/workLink.ts';
test('valid phone task requires session, id and bounded text',()=>{
 const task={type:'task',data:{id:'task-1',sessionId:'session-1',task:'Create a dashboard'}};
 assert.deepEqual(parsePacket(JSON.stringify(task)),task);
 for(const bad of [{...task,data:{...task.data,task:''}},{...task,data:{...task.data,task:'x'.repeat(12001)}},{type:'shell',command:'anything'},{type:'task',data:{task:'x'} }])assert.equal(parsePacket(JSON.stringify(bad)),null);
});
test('paired snapshots contain separate Code sessions and shared skills',()=>{
 const packet={type:'snapshot',data:{sessions:[{id:'s',title:'Build',tasks:['Hello'],answer:'Done',memory:'Use TypeScript',updated:1,project:'Demo',history:[{task:'a',answer:'b'}]}],active:'s',busy:false,activity:'Completed',project:'Demo',skills:[{name:'Review',body:'# Review',enabled:true}]}};
 assert.deepEqual(parsePacket(JSON.stringify(packet)),packet);
 packet.data.sessions[0].memory=42;
 assert.equal(parsePacket(JSON.stringify(packet)),null);
});
test('oversize and malformed packets are rejected',()=>{
 assert.equal(parsePacket('x'.repeat(1024*1024+1)),null);
 assert.equal(parsePacket('not json'),null);
 assert.equal(parsePacket(JSON.stringify({type:'skills',data:[{name:'Skill',body:4}]})),null);
});
