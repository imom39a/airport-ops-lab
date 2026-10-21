import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../../apps/service/src/store.js';
import {Authority,type Work} from '../../apps/service/src/authority.js';
import {RunPersistence} from '../../apps/service/src/run-persistence.js';
import {WorkLedger} from '../../apps/service/src/work-ledger.js';
const target=Date.parse('2026-10-04T12:00:00.000Z');
function work(id:string,dueTime:string,timeBasis:'simulation'|'wall'='simulation'):Work{return {id,kind:'check-in',dueTime,timeBasis,order:1,status:'pending',attempt:0,operationId:'op-'+id,payload:{},workstationId:'simulator'};}
test('native settle capture retains every wall record and due ordinal while excluding only ordinary future simulation work',()=>{
 const store=new Store(':memory:');try {
  const authority=new Authority(store),run=authority.create('normal','staff','owned');
  const pending=[work('due','2026-10-04T11:59:00.000Z'),work('future','2026-10-04T12:30:00.000Z'),work('wall','2026-10-05T12:30:00.000Z','wall')];
  store.transaction(()=>new RunPersistence(store).write({kind:'pending',id:run.runId,pending}));
  const capture=new WorkLedger(store).capture({kind:'settle',runId:run.runId,target});
  assert.equal(capture?.mode,'cohort');assert.equal(capture.count,3);
  assert.deepEqual(JSON.parse(capture.raw),[pending[0],pending[2]]);
 }finally{store.close();}
});

test('custom wall callbacks and nonfinite targets retain the complete acquisition before callbacks',()=>{
 const store=new Store(':memory:');try{
  const authority=new Authority(store),run=authority.create('normal','staff','owned');
  const pending=[work('due','2026-10-04T11:59:00.000Z'),work('future','2026-10-04T12:30:00.000Z')];
  store.transaction(()=>new RunPersistence(store).write({kind:'pending',id:run.runId,pending}));
  let called=0;const ledger=new WorkLedger(store,()=>{called++;return 0;});
  const custom=ledger.capture({kind:'settle',runId:run.runId,target});
  assert.equal(called,0);assert.equal(custom?.mode,'legacy');assert.deepEqual(JSON.parse(custom!.raw),pending);
  for(const value of [NaN,Infinity,-Infinity,target+.5,-1]){
   const capture=new WorkLedger(store).capture({kind:'settle',runId:run.runId,target:value});
   assert.equal(capture?.mode,'legacy');assert.deepEqual(JSON.parse(capture!.raw),pending);
  }
 }finally{store.close();}
});
test('uncertain unselected work falls back and malformed standalone records cannot disappear behind the cohort',()=>{
 const store=new Store(':memory:');try{
  const authority=new Authority(store),run=authority.create('normal','staff','owned');
  const pending=[work('due','2026-10-04T11:59:00.000Z'),work('future','2026-10-04T12:30:00.000Z')];
  store.transaction(()=>new RunPersistence(store).write({kind:'pending',id:run.runId,pending}));
  store.run('UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=1','{"unknown":1e400}',run.runId);
  const capture=new WorkLedger(store).capture({kind:'settle',runId:run.runId,target});
  assert.equal(capture?.mode,'legacy');assert.equal(JSON.parse(capture!.raw)[1].unknown,Infinity);
  store.run('UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=1','{},{}',run.runId);
  assert.throws(()=>new WorkLedger(store).capture({kind:'settle',runId:run.runId,target}),SyntaxError);
 }finally{store.close();}
});

import {harness} from '../api/helpers.js';
import {randomUUID} from 'node:crypto';
test('configured wall callback can change parsing of later simulation work without losing its captured record',async t=>{
 const nativeParse=Date.parse,wall=Date.now(),future='2026-10-05T12:00:00.000Z';let armed=false,target=0,called=0;
 const lab=await harness({schedulerIntervalMs:100000,now:()=>{if(armed){called++;Date.parse=value=>value===future?target:nativeParse(value);}return wall;}});t.after(()=>lab.dispose());
 const client=await lab.client();await client.staff();await client.createRun('normal','staff');await client.register();
 const original=await client.seat('pax-001-leg-102','20A');assert.equal(original.body.outcome.status,'committed');
 const before=await client.snapshot();target=nativeParse(before.clock.simulationTime);
 const first:Work={id:randomUUID(),kind:'print',dueTime:new Date(wall-1).toISOString(),timeBasis:'wall',order:1,status:'pending',attempt:0,operationId:randomUUID(),payload:{printJobId:'owned-absent-first'},workstationId:'simulator'};
 const later:Work={...first,id:randomUUID(),operationId:randomUUID(),timeBasis:'simulation',dueTime:future,order:2,payload:{printJobId:'owned-absent-later'}};
 lab.store.transaction(()=>new RunPersistence(lab.store).write({kind:'pending',id:client.runId,pending:[first,later]}));
 let results;
 try{armed=true;results=await lab.authority.settle(client.runId,target);}finally{armed=false;Date.parse=nativeParse;}
 assert.ok(called>0);assert.deepEqual(results.map(row=>row.workId),[later.id,first.id]);
 const exported=await client.request(`/runs/${client.runId}/export`);assert.equal(exported.status,200);assert.deepEqual(exported.body.pendingWork.map((row:Work)=>[row.id,row.status]),[[first.id,'done'],[later.id,'done']]);
 assert.deepEqual((await client.request(`/runs/${client.runId}/operations/${original.body.operationId}`)).body,original.body);
});

test('finalization after selected work disappears retains the outer commit notification without resurrecting work',()=>{
 const store=new Store(':memory:');try{
  const authority=new Authority(store),run=authority.create('normal','staff','owned'),ledger=new WorkLedger(store);
  store.transaction(()=>new RunPersistence(store).write({kind:'pending',id:run.runId,pending:[work('due','2026-10-04T11:59:00.000Z')]}));
  const earlier=ledger.capture({kind:'settle',runId:run.runId,target})!.detached![0]!;
  store.transaction(()=>new RunPersistence(store).write({kind:'pending',id:run.runId,pending:[]}));
  const final=ledger.capture({kind:'final',runId:run.runId,earlier})!;assert.deepEqual(final.detached,[]);
  let notified=false;const release=store.onCommit(()=>{notified=true;});
  try{store.transaction(()=>ledger.publish({kind:'finish',runId:run.runId,earlier,pending:final.detached!}));}finally{release();}
  assert.equal(notified,true,'A successful outer pending publication must retain its commit notification.');
  assert.deepEqual(authority.pending(run.runId),[]);
 }finally{store.close();}
});


test('duplicate eligible future Work IDs retain the full public settle capture in ordinal order',()=>{
 const store=new Store(':memory:');try{
  const authority=new Authority(store),run=authority.create('normal','staff','owned-duplicate-capture');
  const pending=[work('due','2026-10-04T11:59:00.000Z'),work('duplicate','2026-10-04T12:30:00.000Z'),{...work('duplicate','2026-10-04T12:45:00.000Z'),operationId:'op-duplicate-later'}];
  store.transaction(()=>new RunPersistence(store).write({kind:'pending',id:run.runId,pending}));
  const captured=new WorkLedger(store).capture({kind:'settle',runId:run.runId,target});
  assert.equal(captured?.mode,'legacy');assert.equal(captured.count,3);assert.deepEqual(JSON.parse(captured.raw),pending);
 }finally{store.close();}
});

test('uncertain Work alongside duplicate eligible IDs retains standalone parsing before callbacks',()=>{
 const store=new Store(':memory:');try{
  const authority=new Authority(store),run=authority.create('normal','staff','owned-combined-capture');
  const pending=[work('due','2026-10-04T11:59:00.000Z'),work('duplicate','2026-10-04T12:30:00.000Z'),{...work('duplicate','2026-10-04T12:45:00.000Z'),operationId:'op-duplicate-later'},work('uncertain','2026-10-05T12:30:00.000Z')];
  store.transaction(()=>new RunPersistence(store).write({kind:'pending',id:run.runId,pending}));
  store.run('UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=3','{"unknown":1e400}',run.runId);
  const captured=new WorkLedger(store).capture({kind:'settle',runId:run.runId,target});
  assert.equal(captured?.mode,'legacy');assert.equal(captured.count,4);assert.deepEqual(JSON.parse(captured.raw),[...pending.slice(0,3),{unknown:Infinity}]);
  store.run('UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=3','{},{}',run.runId);
  let called=0;const configured=new WorkLedger(store,()=>{called++;return target;});
  assert.throws(()=>configured.capture({kind:'settle',runId:run.runId,target}),SyntaxError);assert.equal(called,0);
 }finally{store.close();}
});

test('empty public settle capture remains distinct from a missing parent',()=>{
 const store=new Store(':memory:');try{
  const authority=new Authority(store),run=authority.create('normal','staff','owned-empty-capture');
  store.transaction(()=>new RunPersistence(store).write({kind:'pending',id:run.runId,pending:[]}));
  const native=new WorkLedger(store),captured=native.capture({kind:'settle',runId:run.runId,target});
  assert.equal(captured?.mode,'cohort');assert.equal(captured.count,0);assert.equal(captured.raw,'[]');assert.deepEqual(captured.detached,[]);
  let called=0;const configured=new WorkLedger(store,()=>{called++;return target;});
  const legacy=configured.capture({kind:'settle',runId:run.runId,target});
  assert.equal(legacy?.mode,'legacy');assert.equal(legacy.count,0);assert.equal(legacy.raw,'[]');assert.equal(called,0);
  assert.equal(native.capture({kind:'settle',runId:'missing-owned-capture',target}),undefined);
 }finally{store.close();}
});

test('full raw capture retains whitespace Unicode and duplicate occurrence order before callbacks',()=>{
 const store=new Store(':memory:');try{
  const authority=new Authority(store),run=authority.create('normal','staff','owned-full-raw');
  const first={...work('duplicate','2026-10-04T11:59:00.000Z'),payload:{note:'comma,] quote" slash\\ Greek Ω emoji 🛫 é'}},second={...first,operationId:'second-original'};
  store.transaction(()=>new RunPersistence(store).write({kind:'pending',id:run.runId,pending:[first,second]}));
  const tokens=[' \t'+JSON.stringify(first)+'\r\n','\n'+JSON.stringify(second)+' \t'];
  for(let ordinal=0;ordinal<tokens.length;ordinal++)store.run('UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=?',tokens[ordinal],run.runId,ordinal);
  let called=0;const ledger=new WorkLedger(store,()=>{called++;return target;}),expected='['+tokens.join(',')+']';
  const demands=[{kind:'public-all',runId:run.runId},{kind:'pulse',runId:run.runId},{kind:'accepted',runId:run.runId},{kind:'archive',runId:run.runId},{kind:'settle',runId:run.runId,target},{kind:'final',runId:run.runId,earlier:first}] as const;
  const retained=ledger.capture(demands[0])!;
  for(const demand of demands){const captured=ledger.capture(demand)!;assert.equal(captured.mode,'legacy');assert.equal(captured.count,2);assert.equal(captured.raw,expected);assert.equal(captured.detached,undefined);}
  assert.equal(called,0);
  store.transaction(()=>new RunPersistence(store).write({kind:'pending',id:run.runId,pending:[]}));
  assert.equal(retained.raw,expected);assert.equal(ledger.capture(demands[0])!.raw,'[]');assert.deepEqual(authority.pending(run.runId),[]);
 }finally{store.close();}
});

test('full raw capture retains native standalone errors and uncertain numeric tokens before callbacks',()=>{
 const store=new Store(':memory:');try{
  const authority=new Authority(store),run=authority.create('normal','staff','owned-uncertain-raw'),first=work('first','2026-10-04T11:59:00.000Z');
  store.transaction(()=>new RunPersistence(store).write({kind:'pending',id:run.runId,pending:[first,work('second','2026-10-04T12:30:00.000Z')]}));
  let called=0;const ledger=new WorkLedger(store,()=>{called++;return target;});
  for(const token of [' \n{"unknown":1e400,"negative":-0,"nested":{"z":2,"a":1}} \t','{"x":'.repeat(1100)+'1'+'}'.repeat(1100),'null','"escaped\\u0000,]"']){
   store.run('UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=1',token,run.runId);
   assert.equal(ledger.capture({kind:'settle',runId:run.runId,target})!.raw,'['+JSON.stringify(first)+','+token+']');
  }
  for(const token of ['{},{}','{"text":"literal\0NUL"}','{"unterminated":']){
   store.run('UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=1',token,run.runId);
   let expected:unknown;try{JSON.parse(token);}catch(error){expected=error;}assert.ok(expected instanceof SyntaxError);const original=expected;
   assert.throws(()=>ledger.capture({kind:'settle',runId:run.runId,target}),error=>error instanceof SyntaxError&&error.constructor===original.constructor&&error.message===original.message);
  }
  assert.equal(called,0);
 }finally{store.close();}
});

test('full raw capture matches pinned SQLite TEXT decoding for malformed UTF8 without normalizing values',()=>{
 const store=new Store(':memory:');try{
  const authority=new Authority(store),run=authority.create('normal','staff','owned-text-raw'),entry={...work('text','2026-10-04T11:59:00.000Z'),payload:{note:'MARK'}};
  store.transaction(()=>new RunPersistence(store).write({kind:'pending',id:run.runId,pending:[entry]}));
  const [prefix,suffix]=JSON.stringify(entry).split('MARK');
  const encoded=Buffer.concat([Buffer.from(prefix!),Buffer.from([0xc3,0x28,0xff]),Buffer.from(suffix!)]);
  store.run('UPDATE run_work_order SET encoded_input=CAST(? AS TEXT) WHERE run_id=? AND ordinal=0',encoded,run.runId);
  const nativeText=store.get<{value:string}>('SELECT value FROM run_work_read WHERE run_id=? AND ordinal=0',run.runId)!.value;
  assert.equal(nativeText.includes('\ufffd(\ufffd'),true);
  const captured=new WorkLedger(store,()=>target).capture({kind:'public-all',runId:run.runId})!;
  assert.equal(captured.raw,'['+nativeText+']');assert.deepEqual(JSON.parse(captured.raw),[JSON.parse(nativeText)]);
 }finally{store.close();}
});

test('full raw capture preserves the native unsafe occurrence error',()=>{
 const store=new Store(':memory:');try{
  const authority=new Authority(store),run=authority.create('normal','staff','owned-large-occurrence'),entry=work('unsafe','2026-10-04T11:59:00.000Z');
  store.transaction(()=>new RunPersistence(store).write({kind:'pending',id:run.runId,pending:[entry]}));
  store.transaction(()=>{
   store.run('DELETE FROM run_work_order WHERE run_id=? AND ordinal=0',run.runId);
   const insert=store.db.prepare('INSERT INTO run_work_values(occurrence,run_id,value) VALUES(?,?,?)');insert.setReadBigInts(true);insert.run(9007199254740992n,run.runId,JSON.stringify(entry));
   const mapping=store.db.prepare('INSERT INTO run_work_order(run_id,ordinal,occurrence) VALUES(?,?,?)');mapping.setReadBigInts(true);mapping.run(run.runId,0,9007199254740992n);
  });
  let expected:unknown;try{store.all('SELECT occurrence FROM run_work_order WHERE run_id=? ORDER BY ordinal',run.runId);}catch(error){expected=error;}assert.ok(expected instanceof RangeError);const originalError=expected;
  assert.throws(()=>new WorkLedger(store,()=>target).capture({kind:'public-all',runId:run.runId}),error=>error instanceof RangeError&&error.constructor===originalError.constructor&&error.message===originalError.message);
 }finally{store.close();}
});

test('full raw capture retains large admitted TEXT beyond the conservative aggregate envelope',()=>{
 const store=new Store(':memory:');try{
  const authority=new Authority(store),run=authority.create('normal','staff','owned-large-raw'),entry={...work('large','2026-10-04T11:59:00.000Z'),payload:{note:'x'.repeat(6*1024*1024)}};
  store.transaction(()=>new RunPersistence(store).write({kind:'pending',id:run.runId,pending:[entry]}));
  const token=JSON.stringify(entry),captured=new WorkLedger(store,()=>target).capture({kind:'public-all',runId:run.runId})!;
  assert.equal(captured.count,1);assert.equal(captured.raw.length,token.length+2);assert.ok(captured.raw==='['+token+']','Large canonical bytes must remain admitted and exact.');
 }finally{store.close();}
});

function captureCensusFixture(){
 const store=new Store(':memory:'),authority=new Authority(store),run=authority.create('normal','staff','owned-capture-census');
 const pending=[work('census-first','2026-10-04T11:59:00.000Z'),work('census-second','2026-10-04T12:30:00.000Z')];
 store.transaction(()=>new RunPersistence(store).write({kind:'pending',id:run.runId,pending}));
 const callbacks={count:0},ledger=new WorkLedger(store,()=>{callbacks.count++;return target;});
 return {store,authority,run,pending,ledger,callbacks};
}
function capturePhysicalInventory(store:Store){
 return {runs:store.all('SELECT id,work_count FROM runs ORDER BY id'),orders:store.all('SELECT run_id,ordinal,CAST(occurrence AS TEXT) AS occurrence,typeof(occurrence) AS occurrence_type,encoded_input FROM run_work_order ORDER BY run_id,ordinal'),values:store.all('SELECT CAST(occurrence AS TEXT) AS occurrence,typeof(occurrence) AS occurrence_type,run_id,value FROM run_work_values ORDER BY occurrence')};
}
const exactCaptureRefusal=(error:unknown)=>error instanceof Error&&error.constructor===Error&&error.message==='Unsupported WorkLedger record.';

test('capture refuses complete physical census corruption without healing or callbacks',async t=>{
 for(const corrupt of ['extra-value','balanced-missing','wrong-run','value-type','missing-parent','zero-occurrence','dangling-occurrence','ordinal-type'] as const)await t.test(corrupt,()=>{
  const {store,run,ledger,callbacks}=captureCensusFixture();try{
   // The same sanctioned corruption setup used by physical persistence controls.
   // Identity triggers and the admitted schema remain intact.
   store.db.exec('PRAGMA foreign_keys=OFF;PRAGMA ignore_check_constraints=ON');
   if(corrupt==='extra-value')store.run("INSERT INTO run_work_values(run_id,value) VALUES(?,'{}')",run.runId);
   else if(corrupt==='balanced-missing'){
    store.run('DELETE FROM run_work_values WHERE occurrence=(SELECT occurrence FROM run_work_order WHERE run_id=? AND ordinal=1)',run.runId);
    store.run("INSERT INTO run_work_values(run_id,value) VALUES(?,'{}')",run.runId);
   }else if(corrupt==='wrong-run')store.run("UPDATE run_work_values SET run_id='unknown-parent' WHERE occurrence=(SELECT occurrence FROM run_work_order WHERE run_id=? AND ordinal=1)",run.runId);
   else if(corrupt==='value-type')store.run('UPDATE run_work_values SET value=? WHERE occurrence=(SELECT occurrence FROM run_work_order WHERE run_id=? AND ordinal=1)',Buffer.from('{}'),run.runId);
   else if(corrupt==='missing-parent')store.run('DELETE FROM runs WHERE id=?',run.runId);
   else if(corrupt==='zero-occurrence'){
    store.run("INSERT INTO run_work_values(occurrence,run_id,value) VALUES(0,?,'{}')",run.runId);
    store.run('INSERT INTO run_work_order(run_id,ordinal,occurrence) VALUES(?,2,0)',run.runId);
   }else if(corrupt==='dangling-occurrence')store.run('INSERT INTO run_work_order(run_id,ordinal,occurrence) VALUES(?,2,999999)',run.runId);
   else store.run("UPDATE run_work_order SET ordinal='unknown' WHERE run_id=? AND ordinal=1",run.runId);
   const before=capturePhysicalInventory(store);
   assert.throws(()=>ledger.capture({kind:'public-all',runId:run.runId}),exactCaptureRefusal);
   assert.deepEqual(capturePhysicalInventory(store),before);assert.equal(callbacks.count,0);
  }finally{store.close();}
 });
});

test('capture retains separate run bindings and observable demand accessor order',async t=>{
 for(const control of ['different','orphan-second','both-null','both-number','both-blob','undefined-second'] as const)await t.test(control,()=>{
  const {store,authority,run,pending,ledger,callbacks}=captureCensusFixture();try{
   const second=authority.create('normal','staff','owned-second-census');
   store.transaction(()=>new RunPersistence(store).write({kind:'pending',id:second.runId,pending:[]}));
   store.run("INSERT INTO run_work_values(run_id,value) VALUES(?,'{}')",control==='orphan-second'?second.runId:run.runId);
   let reads=0;const demand={kind:'public-all' as const,runId:run.runId};
   Object.defineProperty(demand,'runId',{get(){
    reads++;
    if(reads>2)return run.runId;
    if(control==='both-null')return null;
    if(control==='both-number')return 7;
    if(control==='both-blob')return Buffer.from('owned-binding');
    return reads===1?run.runId:control==='undefined-second'?undefined:second.runId;
   }});
   const before=capturePhysicalInventory(store);
   if(control==='orphan-second'){
    assert.throws(()=>ledger.capture(demand),exactCaptureRefusal);assert.equal(reads,2);
   }else if(control==='undefined-second'){
    let expected:unknown;try{store.get('SELECT ?,?',run.runId,undefined);}catch(error){expected=error;}
    assert.ok(expected instanceof Error);const native=expected;
    assert.throws(()=>ledger.capture(demand),error=>error instanceof Error&&error.constructor===native.constructor&&error.message===native.message);assert.equal(reads,2);
   }else{
    // Preserve the original forward-first/reverse-second binding behavior,
    // including its later fresh reads of the accessor-selected first run.
    const captured=ledger.capture(demand)!;
    assert.equal(captured.mode,'legacy');assert.equal(captured.count,2);assert.equal(captured.raw,JSON.stringify(pending));assert.equal(reads,8);
   }
   assert.deepEqual(capturePhysicalInventory(store),before);assert.equal(callbacks.count,0);
  }finally{store.close();}
 });
});

test('capture retains parent refusal before unsafe occurrence native conversion',()=>{
 const {store,run,ledger,callbacks}=captureCensusFixture();try{
  store.transaction(()=>{
   store.run('DELETE FROM run_work_order WHERE run_id=?',run.runId);
   const value=store.db.prepare('INSERT INTO run_work_values(occurrence,run_id,value) VALUES(?,?,?)');value.setReadBigInts(true);value.run(9007199254740992n,run.runId,JSON.stringify(work('priority','2026-10-04T11:59:00.000Z')));
   const mapping=store.db.prepare('INSERT INTO run_work_order(run_id,ordinal,occurrence) VALUES(?,?,?)');mapping.setReadBigInts(true);mapping.run(run.runId,0,9007199254740992n);
   store.run("UPDATE runs SET work_count='unknown' WHERE id=?",run.runId);
  });
  const before=capturePhysicalInventory(store);assert.throws(()=>ledger.capture({kind:'public-all',runId:run.runId}),exactCaptureRefusal);assert.deepEqual(capturePhysicalInventory(store),before);
  store.run('UPDATE runs SET work_count=1 WHERE id=?',run.runId);
  let expected:unknown;try{store.all('SELECT occurrence FROM run_work_order WHERE run_id=? ORDER BY ordinal',run.runId);}catch(error){expected=error;}
  assert.ok(expected instanceof RangeError);const native=expected;
  assert.throws(()=>ledger.capture({kind:'public-all',runId:run.runId}),error=>error instanceof RangeError&&error.constructor===native.constructor&&error.message===native.message);assert.equal(callbacks.count,0);
 }finally{store.close();}
});

test('initial custom simulation settlement retains full publication and callback outcomes',async t=>{
 for(const stopAfterFirst of [false,true])await t.test(stopAfterFirst?'committed callback failure':'complete settlement',async t=>{
  const wall=Date.parse('2026-10-04T12:00:00.000Z'),lab=await harness({schedulerIntervalMs:100000,now:()=>wall});t.after(()=>lab.dispose());
  const client=await lab.client();await client.staff();await client.createRun('normal','staff');await client.register();
  const original=await client.seat('pax-001-leg-102','20A');assert.equal(original.body.outcome.status,'committed');
  const id=client.runId,instant=Date.parse((await client.snapshot()).clock.simulationTime);
  const first:Work={...work('initial-first',new Date(instant-2000).toISOString()),kind:'print',payload:{printJobId:'absent-initial-first'},order:2};
  const second:Work={...work('initial-second',new Date(instant-1000).toISOString()),kind:'print',payload:{printJobId:'absent-initial-second'},order:1};
  const future=work('initial-future',new Date(instant+60000).toISOString());
  lab.store.transaction(()=>new RunPersistence(lab.store).write({kind:'pending',id,pending:[second,first,future]}));
  const token=' \n'+JSON.stringify(future).slice(0,-1)+',"unknown":1,"unknown":2,"numeric":1.00} \t';
  lab.store.run('UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=2',token,id);
  const callbacks:string[][]=[],sentinel=new Error('owned initial settlement callback refusal'),previous=lab.authority.onCommit;
  lab.authority.onCommit=runId=>{assert.equal(runId,id);const current=lab.authority.pending(id).map(w=>w.id+':'+w.status);callbacks.push(current);if(stopAfterFirst&&current.includes('initial-first:done'))throw sentinel;};
  try{
   if(stopAfterFirst)await assert.rejects(lab.authority.settle(id,instant),error=>error===sentinel);
   else assert.deepEqual((await lab.authority.settle(id,instant)).map(row=>[row.workId,row.status]),[['initial-first','skipped'],['initial-second','skipped']]);
  }finally{lab.authority.onCommit=previous;}
  const afterFirst=['initial-second:pending','initial-first:done','initial-future:pending'];
  const checkpoint=['initial-second:pending','initial-first:pending','initial-future:pending'];
  assert.deepEqual(callbacks,stopAfterFirst?[checkpoint,afterFirst]:[checkpoint,afterFirst,afterFirst,['initial-second:done','initial-first:done','initial-future:pending']]);
  const expected=[{...second,status:stopAfterFirst?'pending':'done'},{...first,status:'done'},{...future,unknown:2,numeric:1}];
  assert.deepEqual(JSON.parse(lab.authority.record(id).pending),expected);
  assert.equal(lab.store.get<{value:string}>('SELECT value FROM run_work_read WHERE run_id=? AND ordinal=2',id)!.value,JSON.stringify({...future,unknown:2,numeric:1}));
  const exported=await client.request(`/runs/${id}/export`);assert.equal(exported.status,200);assert.deepEqual(exported.body.pendingWork,expected);
  assert.deepEqual((await client.request(`/runs/${id}/operations/${original.body.operationId}`)).body,original.body);
 });
});

test('raw publication retains encoded getter and run selection order',()=>{
 const store=new Store(':memory:');try{
  const authority=new Authority(store),a=authority.create('normal','staff','owned-raw-getter-a'),b=authority.create('normal','staff','owned-raw-getter-b'),ledger=new WorkLedger(store);
  ledger.publish({kind:'import-all',runId:a.runId,encoded:'[{"marker":"original-A"}]'});ledger.publish({kind:'import-all',runId:b.runId,encoded:'[{"marker":"original-B"}]'});
  const edit={kind:'import-all' as const,runId:a.runId,encoded:''};Object.defineProperty(edit,'encoded',{get(){edit.runId=b.runId;return '[{"marker":"replacement-B"}]';}});
  ledger.publish(edit);assert.deepEqual(authority.pending(a.runId),[{marker:'original-A'}]);assert.deepEqual(authority.pending(b.runId),[{marker:'replacement-B'}]);
  const first=new Error('owned encoded getter refusal'),wrong=new Error('runId was read before encoded');
  const refused={kind:'import-all' as const,runId:a.runId,encoded:''};Object.defineProperty(refused,'runId',{get(){throw wrong;}});Object.defineProperty(refused,'encoded',{get(){throw first;}});
  assert.throws(()=>ledger.publish(refused),error=>error===first);assert.deepEqual(authority.pending(a.runId),[{marker:'original-A'}]);assert.deepEqual(authority.pending(b.runId),[{marker:'replacement-B'}]);
 }finally{store.close();}
});


test('closed pending publication refuses all escaped writes before Store access',async t=>{
 for(const method of ['publish','publishArchiveRetirement'] as const)for(const matched of [true,false])for(const closed of [false,true]){
  await t.test(`${method} ${matched?'matching':'mismatched'} ${closed?'closed':'open'}`,()=>{
   const store=new Store(':memory:');try{
    const authority=new Authority(store),run=authority.create('normal','staff','owned-publication-lifetime');
    const original=[work('original','2026-10-04T11:59:00.000Z')],next=[work('next','2026-10-04T12:30:00.000Z')],different=[work('different','2026-10-04T12:45:00.000Z')];
    store.transaction(()=>new RunPersistence(store).write({kind:'pending',id:run.runId,pending:original}));
    const before=authority.record(run.runId);
    type Publication=Parameters<Parameters<typeof WorkLedger.withPendingSerialization>[3]>[1];
    let escaped:Publication|undefined,actual:string|undefined;
    const readStore=()=>{store.run('UPDATE runs SET activity=activity+7 WHERE id=?',run.runId);return store;};
    WorkLedger.withPendingSerialization(readStore,run.runId,{pending:next},(encoded,publication)=>{
     actual=matched?encoded:JSON.stringify(different);
     if(closed)escaped=publication;else publication[method](actual!);
    });
    let failure:unknown;
    if(closed)try{escaped![method](actual!);}catch(error){failure=error;}
    assert.deepEqual({pending:authority.pending(run.runId),record:authority.record(run.runId),failure:failure instanceof Error?{name:failure.name,message:failure.message}:failure},
     {pending:closed?original:matched?next:different,record:closed?before:{...before,activity:before.activity+7,pending:JSON.stringify(matched?next:different)},failure:closed?{name:'Error',message:'Work array encoding scope closed.'}:undefined});
   }finally{store.close();}
  });
 }
});


test('capture preserves numeric binding affinity before later main-run demand reads',async t=>{
 for(const control of ['number-selects-decimal','bigint-selects-integer','number-ignores-integer','bigint-ignores-decimal'] as const)await t.test(control,()=>{
  const {store,run,pending,ledger,callbacks}=captureCensusFixture();try{
   for(const id of ['17.0','17'])store.run('INSERT INTO runs(id,preset,kind,status,replacement,created,activity,retained_until,sequence,clock,work_count) SELECT ?,preset,kind,status,replacement,created,activity,retained_until,sequence,clock,0 FROM runs WHERE id=?',id,run.runId);
   const binding=control.startsWith('number')?17:17n,orphanId=control.endsWith('decimal')?'17.0':'17';
   store.run("INSERT INTO run_work_values(run_id,value) VALUES(?,'{}')",orphanId);
   let reads=0;const demand={kind:'public-all' as const,runId:run.runId};Object.defineProperty(demand,'runId',{get(){reads++;return reads<=2?binding:run.runId;}});
   const before=capturePhysicalInventory(store);
   if(control==='number-selects-decimal'||control==='bigint-selects-integer'){
    assert.throws(()=>ledger.capture(demand),exactCaptureRefusal);assert.equal(reads,2);
   }else{
    const captured=ledger.capture(demand)!;assert.equal(captured.mode,'legacy');assert.equal(captured.count,2);assert.equal(captured.raw,JSON.stringify(pending));assert.equal(reads,8);
   }
   assert.deepEqual(capturePhysicalInventory(store),before);assert.equal(callbacks.count,0);
  }finally{store.close();}
 });
});

test('capture observes second demand getter DML and preserves same-error rollback',async t=>{
 for(const control of ['insert-orphan','remove-orphan','throw-after-write'] as const)await t.test(control,()=>{
  const {store,run,pending,ledger,callbacks}=captureCensusFixture();try{
   if(control==='remove-orphan')store.run("INSERT INTO run_work_values(run_id,value) VALUES(?,'{}')",run.runId);
   const before=capturePhysicalInventory(store),activity=store.get<{activity:number}>('SELECT activity FROM runs WHERE id=?',run.runId)!.activity;
   const sentinel=new Error('owned second demand getter failure');let reads=0,notifications=0;const stop=store.onCommit(()=>{notifications++;});
   const demand={kind:'public-all' as const,runId:run.runId};Object.defineProperty(demand,'runId',{get(){
    reads++;if(reads===2){
     if(control==='insert-orphan')store.run("INSERT INTO run_work_values(run_id,value) VALUES(?,'{}')",run.runId);
     else if(control==='remove-orphan')store.run('DELETE FROM run_work_values WHERE run_id=? AND occurrence NOT IN (SELECT occurrence FROM run_work_order WHERE run_id=?)',run.runId,run.runId);
     else{store.run('UPDATE runs SET activity=activity+1 WHERE id=?',run.runId);throw sentinel;}
    }return run.runId;
   }});
   try{
    if(control==='insert-orphan'){assert.throws(()=>ledger.capture(demand),exactCaptureRefusal);assert.equal(reads,2);assert.deepEqual(capturePhysicalInventory(store),before);}
    else if(control==='throw-after-write'){assert.throws(()=>ledger.capture(demand),error=>error===sentinel);assert.equal(reads,2);assert.deepEqual(capturePhysicalInventory(store),before);assert.equal(store.get<{activity:number}>('SELECT activity FROM runs WHERE id=?',run.runId)!.activity,activity);}
    else{const captured=ledger.capture(demand)!;assert.equal(captured.raw,JSON.stringify(pending));assert.equal(captured.count,2);assert.equal(captured.mode,'legacy');assert.equal(reads,8);assert.equal(store.get<{n:number}>('SELECT count(*) AS n FROM run_work_values WHERE run_id=?',run.runId)!.n,2);}
    assert.equal(notifications,1);assert.equal(callbacks.count,0);
   }finally{stop();}
  }finally{store.close();}
 });
});
