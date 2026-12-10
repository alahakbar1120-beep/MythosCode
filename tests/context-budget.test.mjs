import test from 'node:test';
import assert from 'node:assert/strict';
import {budgetTokens,effectiveWindow,meterLabel} from '../src/contextBudget.ts';

test('the effective window never exceeds the model limit',()=>{
 assert.deepEqual(effectiveWindow(1_000_000,1_000_000),{limit:1_000_000,clamped:false});
 assert.deepEqual(effectiveWindow(1_000_000,131_072),{limit:131_072,clamped:true});
 assert.deepEqual(effectiveWindow(128_000,1_000_000),{limit:128_000,clamped:false});
});

test('every part of the request counts towards the meter',()=>{
 const parts=[{text:'12345678'},{text:'',extraTokens:900},{text:'abcdefgh'}];
 assert.equal(budgetTokens(parts),2+900+2);
});

test('the meter label is honest about estimates and clamping',()=>{
 const label=meterLabel(50_000,100_000,256_000,true);
 assert.match(label,/About 50%/);
 assert.match(label,/Estimated/);
 assert.match(label,/above the model limit/);
});
