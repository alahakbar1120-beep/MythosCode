import test from 'node:test';
import assert from 'node:assert/strict';
import {geminiModelConfig,buildCodeSystemPrompt,reserveGeminiRequest} from '../src/geminiConfig.ts';

test('reasoning menus are model-specific and use the documented levels',()=>{
 assert.deepEqual(geminiModelConfig['gemini-4-hydrogen'].efforts,['Default','Low','Medium','High','XHigh']);
 assert.deepEqual(geminiModelConfig['gemini-3.8-flash'].efforts,['Default','Low','Medium','High']);
 assert.deepEqual(geminiModelConfig['gemini-3.5-flash-lite'].efforts,['Default','Minimal','Low','Medium','High']);
});

test('local default daily caps are separate per model',()=>{
 assert.equal(geminiModelConfig['gemini-4-hydrogen'].dailyCap,20);
 assert.equal(geminiModelConfig['gemini-3.8-flash'].dailyCap,20);
 assert.equal(geminiModelConfig['gemini-3.5-flash-lite'].dailyCap,200);
});

test('a Code Send reserves one request and never exceeds its model daily cap',()=>{
 const first=reserveGeminiRequest({day:'2026-12-07',count:0,minutes:[]},{day:'2026-12-07',now:1000,dailyCap:2,rpmCap:0});
 assert.equal(first.count,1);
 const second=reserveGeminiRequest(first,{day:'2026-12-07',now:2000,dailyCap:2,rpmCap:0});
 assert.equal(second.count,2);
 assert.throws(()=>reserveGeminiRequest(second,{day:'2026-12-07',now:3000,dailyCap:2,rpmCap:0}),/daily cap/);
});

test('clarification Send uses the same request allowance and reset day',()=>{
 const previous={day:'2026-12-06',count:99,minutes:[100]};
 const next=reserveGeminiRequest(previous,{day:'2026-12-07',now:1000,dailyCap:1,rpmCap:1});
 assert.deepEqual(next,{day:'2026-12-07',count:1,minutes:[1000]});
});

test('RPM limit prevents a second call in its rolling window',()=>{
 const first=reserveGeminiRequest({day:'2026-12-07',count:0,minutes:[]},{day:'2026-12-07',now:1000,dailyCap:20,rpmCap:1});
 assert.throws(()=>reserveGeminiRequest(first,{day:'2026-12-07',now:2000,dailyCap:20,rpmCap:1}),/RPM cap/);
});

test('Full Access never asks questions and system prompt describes one-shot behavior',()=>{
 const prompt=buildCodeSystemPrompt('full',true,'Use concise answers.');
 assert.match(prompt,/one-shot text model/);
 assert.match(prompt,/exactly one Gemini generateContent request/);
 assert.match(prompt,/Clarification questions are disabled/);
 assert.match(prompt,/FULL ACCESS/);
 assert.match(prompt,/Use concise answers/);
 assert.doesNotMatch(prompt,/up to three concise questions only/i);
});


test('custom system prompt preferences cannot precede or override workspace invariants',()=>{
 const prompt=buildCodeSystemPrompt('full',true,'Please be concise.');
 assert.ok(prompt.indexOf('Please be concise.')<prompt.indexOf('You are Mythos Code'));
 assert.match(prompt,/Full Access does not start builds automatically/);
});

test('question preference changes the dynamic system prompt without an extra request',()=>{
 const enabled=buildCodeSystemPrompt('important',true);
 const disabled=buildCodeSystemPrompt('important',false);
 assert.match(enabled,/Clarification questions are enabled/);
 assert.match(enabled,/one additional Gemini request/);
 assert.match(disabled,/Clarification questions are disabled/);
});
