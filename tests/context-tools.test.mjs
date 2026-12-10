import test from 'node:test';
import assert from 'node:assert/strict';
import {slug,activeToken,insertToken,resolveSkills,instructionsFor} from '../src/contextTools.ts';
test('slash suggestions respect token boundaries and cursor',()=>{assert.equal(slug('Code Review'),'code-review');assert.equal(activeToken('please /co').query,'co');assert.equal(activeToken('https://example.org'),null);assert.equal(insertToken('please /co',10,'code-review'),'please /code-review ');assert.equal(activeToken('write /compact').query,'compact');});
test('only named enabled skills are supplied',()=>{const skills=[{name:'Code review',body:'review'},{name:'Disabled',body:'never',enabled:false},{name:'Other',body:'other'}];assert.deepEqual(resolveSkills('/code-review /disabled',skills).map(s=>s.name),['Code review']);assert.equal(resolveSkills('ordinary chat',skills).length,0);});
test('the built-in compact skill never injects its own body into a request',()=>{const skills=[{name:'compact',body:'internal'},{name:'deep',body:'deep body'}];assert.equal(instructionsFor('/compact /deep',skills),'User-selected skill /deep:\ndeep body');});
