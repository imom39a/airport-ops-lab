import {test} from 'node:test';
import assert from 'node:assert/strict';
import {splitWorkArray,workRoundtripSafe} from '../../apps/service/src/work-ledger-json.js';

test('lossless array import preserves overflow, signed zero, strings, order and deep unknown fields',()=>{
 const deep='{"x":'.repeat(1100)+'1'+'}'.repeat(1100);
 const values=['1e400','-0','null','"comma,]"','{"z":2,"a":1,"nested":[-1e400,-0]}',deep];
 const source=' \n[ '+values.join(' , \t')+' ] ';
 assert.deepEqual(Array.from(splitWorkArray(source)),values);
 assert.equal(workRoundtripSafe(deep),1);
 for(const value of ['1e400','-1e400','-0','{"unknown":[-0]}'])assert.equal(workRoundtripSafe(value),0);
 for(const value of ['0','1','null','"UUID-0-1e400"','{"unknown":[1,2]}'])assert.equal(workRoundtripSafe(value),1);
});
test('standalone values cannot splice a stored record into additional array elements',()=>{
 for(const source of ['{},{}','null','{}','[1,]','["unterminated]'])assert.throws(()=>splitWorkArray(source));
 assert.equal(splitWorkArray(' [ ] ').length,0);
 assert.equal(workRoundtripSafe('{},{}'),0);
});

test('the lossless import adapter does not invoke replacement collection or string helpers',()=>{
 const saved=[Object.getOwnPropertyDescriptor(Array.prototype,'push')!,Object.getOwnPropertyDescriptor(Array.prototype,'pop')!,Object.getOwnPropertyDescriptor(String.prototype,'slice')!];
 let calls=0,result:string[]|undefined;
 try {
  Object.defineProperty(Array.prototype,'push',{...saved[0],value(){calls++;throw Error('unexpected push callback');}});
  Object.defineProperty(Array.prototype,'pop',{...saved[1],value(){calls++;throw Error('unexpected pop callback');}});
  Object.defineProperty(String.prototype,'slice',{...saved[2],value(){calls++;throw Error('unexpected slice callback');}});
  result=splitWorkArray('[{"unknown":[1,-0]},"x"]');
 } finally {
  Object.defineProperty(Array.prototype,'push',saved[0]!);Object.defineProperty(Array.prototype,'pop',saved[1]!);Object.defineProperty(String.prototype,'slice',saved[2]!);
 }
 assert.equal(calls,0);assert.deepEqual(Array.from(result!),['{"unknown":[1,-0]}','"x"']);
});

import {Store} from '../../apps/service/src/store.js';
import {Authority} from '../../apps/service/src/authority.js';
import {RunPersistence} from '../../apps/service/src/run-persistence.js';
test('native pending output retains raw JSON token forms',()=>{
 const store=new Store(':memory:');try{
  const authority=new Authority(store,()=>1),run=authority.create('normal','staff','owned-native-token-producer'),raw=Reflect.get(JSON,'rawJSON');assert.equal(typeof raw,'function');
  const pending=Object.assign([],{toJSON(){return [raw('1e400'),raw('-0'),raw('1.00'),raw('1e+3'),'comma,] quote" slash\\ \ud800 Ω',{unknown:{a:1,z:2}}];}});
  store.transaction(()=>new RunPersistence(store).write({kind:'pending',id:run.runId,pending}));
  const expected=['1e400','-0','1.00','1e+3','"comma,] quote\\" slash\\\\ \\ud800 Ω"','{"unknown":{"a":1,"z":2}}'];
  assert.deepEqual(store.all<{value:string}>('SELECT value FROM run_work_read WHERE run_id=? ORDER BY ordinal',run.runId).map(row=>row.value),expected);
  assert.equal(authority.record(run.runId).pending,'['+expected.join(',')+']');
  const decoded=authority.pending(run.runId);assert.equal(decoded[0],Infinity);assert.ok(Object.is(decoded[1],-0));assert.equal(decoded[2],1);assert.equal(decoded[3],1000);assert.equal(decoded[4],'comma,] quote" slash\\ \ud800 Ω');assert.deepEqual(decoded[5],{unknown:{a:1,z:2}});
 }finally{store.close();}
});
