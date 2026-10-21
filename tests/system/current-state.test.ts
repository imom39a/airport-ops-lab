import type {Store} from '../../apps/service/src/store.js';
function rawClockState(store:Store,id:string,clock:string,state:string){store.transaction(()=>{store.run('UPDATE runs SET clock=? WHERE id=?',clock,id);store.run("UPDATE run_payloads SET value=? WHERE kind='state' AND run_id=?",state,id);});}
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {harness} from '../api/helpers.js';
import {CurrentState} from '../../apps/service/src/current-state.js';
import type {ScannerCommitDecisions} from '../../apps/service/src/current-state.js';

test('internal retained state rejects nested mutations while public snapshots remain mutable',async t=>{
  const lab=await harness({schedulerIntervalMs:100000});t.after(()=>lab.dispose());
  const client=await lab.client();await client.staff();await client.createRun('normal','staff');
  const reader=new CurrentState(lab.store),first=reader.read(client.runId);
  assert.equal(Reflect.set(first.state.passengerLegs[0]!, 'revision', 777),false);
  assert.equal(Reflect.set(first.state.flights[0]!.readiness,'crewReady',false),false);
  assert.equal(Reflect.set(first.state.seats,'length',0),false);
  const publicSnapshot=lab.authority.snapshot(client.runId);publicSnapshot.state.passengerLegs[0]!.revision=888;
  assert.notEqual(reader.read(client.runId).state.passengerLegs[0]!.revision,888);
  assert.notEqual(lab.authority.snapshot(client.runId).state.passengerLegs[0]!.revision,888);
});

async function fixture(t:import('node:test').TestContext){
  const lab=await harness({schedulerIntervalMs:100000});t.after(()=>lab.dispose());
  const client=await lab.client();await client.staff();await client.createRun('normal','staff');
  return {lab,client,reader:new CurrentState(lab.store),initial:lab.authority.snapshot(client.runId)};
}

test('current reads observe exact content independently of sequence and return fresh clock and metadata',async t=>{
  const {lab,client,reader,initial}=await fixture(t),id=client.runId;
  reader.read(id);
  lab.store.run('UPDATE runs SET sequence=sequence+1 WHERE id=?',id);
  assert.equal(reader.read(id).cursor.sequence,initial.cursor.sequence+1);
  const changed={...initial.state,seed:initial.state.seed+1};
  lab.store.run("UPDATE run_payloads SET value=? WHERE kind='state' AND run_id=?",JSON.stringify(changed),id);
  assert.equal(reader.read(id).state.seed,changed.seed);
  const clock={...initial.clock,speed:2}, replacement='owned-replacement';
  lab.store.run('UPDATE runs SET clock=?,status=?,replacement=? WHERE id=?',JSON.stringify(clock),'replaced',replacement,id);
  const current=reader.read(id);assert.deepEqual(current.clock,clock);assert.equal(current.run.status,'replaced');assert.equal(current.run.replacementRunId,replacement);
  current.clock.speed=1;current.run.status='active';current.cursor.sequence=0;
  const next=reader.read(id);assert.deepEqual(next.clock,clock);assert.equal(next.run.status,'replaced');assert.equal(next.cursor.sequence,initial.cursor.sequence+1);
  const pending=lab.authority.pending(id);lab.store.run('UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=0',JSON.stringify({...pending[0]!,blockedContext:'fresh-current-work'}),id);
  assert.equal(lab.authority.pending(id)[0]!.blockedContext,'fresh-current-work');assert.equal(reader.read(id).state.seed,changed.seed);
});

test('reader follows rollback, ABA, exact run identity, deletion and recreation',async t=>{
  const {lab,client,reader,initial}=await fixture(t),id=client.runId;
  reader.read(id);
  assert.throws(()=>lab.store.transaction(()=>{lab.store.run("UPDATE run_payloads SET value=? WHERE kind='state' AND run_id=?",JSON.stringify({...initial.state,seed:901}),id);assert.equal(reader.read(id).state.seed,901);throw new Error('owned rollback');}),/owned rollback/);
  assert.equal(reader.read(id).state.seed,initial.state.seed);
  lab.store.run("UPDATE run_payloads SET value=? WHERE kind='state' AND run_id=?",JSON.stringify({...initial.state,seed:902}),id);assert.equal(reader.read(id).state.seed,902);
  lab.store.run("UPDATE run_payloads SET value=? WHERE kind='state' AND run_id=?",JSON.stringify(initial.state),id);assert.equal(reader.read(id).state.seed,initial.state.seed);
  const other=await client.createRun('normal','staff');assert.notEqual(other.runId,id);reader.read(other.runId);
  lab.store.run("UPDATE run_payloads SET value=? WHERE kind='state' AND run_id=?",JSON.stringify({...initial.state,seed:903}),id);assert.equal(reader.read(id).state.seed,903);assert.equal(reader.read(other.runId).state.seed,other.state.seed);
  // Rollback creates the same parent again after an observed missing row, with no authority mutation.
  assert.throws(()=>lab.store.transaction(()=>{lab.store.run('DELETE FROM runs WHERE id=?',other.runId);assert.throws(()=>reader.read(other.runId),/This run was not found/);throw new Error('owned recreate');}),/owned recreate/);
  assert.equal(reader.read(other.runId).run.id,other.runId);assert.equal(reader.read(other.runId).state.runId,other.state.runId);
});

test('reader preserves clock-before-state failure order and does not hide invalid stored JSON',async t=>{
  const {lab,client,reader}=await fixture(t),id=client.runId;
  const original=lab.store.get("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,clock FROM runs WHERE id=?",id)!;
  try {
    reader.read(id);rawClockState(lab.store,id,'[','{');
    let expected='';try{JSON.parse('[');}catch(error){if(error instanceof Error)expected=error.message;}
    assert.throws(()=>reader.read(id),error=>error instanceof SyntaxError&&error.message===expected);
    lab.store.run('UPDATE runs SET clock=? WHERE id=?',JSON.stringify({state:'paused',speed:1,simulationTime:'2026-10-04T12:00:00.000Z'}),id);
    assert.throws(()=>reader.read(id),SyntaxError);
  } finally { rawClockState(lab.store,id,original.clock,original.state); }
});

test('retained JSON trees are completely frozen without recursive traversal',async t=>{
  const {lab,client,reader,initial}=await fixture(t),id=client.runId,depth=4000;
  const raw=JSON.stringify(initial.state).slice(0,-1)+',"readerProbe":'+ '{"next":'.repeat(depth)+'{}'+'}'.repeat(depth)+'}';
  lab.store.run("UPDATE run_payloads SET value=? WHERE kind='state' AND run_id=?",raw,id);
  let node:unknown=Reflect.get(reader.read(id).state,'readerProbe');
  for(let i=0;i<depth;i++){assert.ok(node!==null&&typeof node==='object');assert.equal(Reflect.set(node,'mutation','refused'),false);node=Reflect.get(node,'next');}
  assert.ok(node!==null&&typeof node==='object');assert.equal(Reflect.set(node,'mutation','refused'),false);
  assert.equal(lab.store.get("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state FROM runs WHERE id=?",id)!.state,raw);
});

test('oversized UTF8 state remains readable with no retained mutable alias or new admission rejection',async t=>{
  const {lab,client,reader,initial}=await fixture(t),id=client.runId;
  reader.read(id);const large=Object.assign({...initial.state},{readerProbe:'é'.repeat(8*1024*1024+1)}),raw=JSON.stringify(large);
  assert.ok(raw.length<16*1024*1024);assert.ok(Buffer.byteLength(raw,'utf8')>16*1024*1024);
  lab.store.run("UPDATE run_payloads SET value=? WHERE kind='state' AND run_id=?",raw,id);
  const first=reader.read(id);Reflect.set(first.state,'seed',777);
  assert.equal(reader.read(id).state.seed,initial.state.seed);assert.equal(Reflect.get(reader.read(id).state,'readerProbe').length,large.readerProbe.length);
  lab.store.run("UPDATE run_payloads SET value=? WHERE kind='state' AND run_id=?",JSON.stringify(initial.state),id);assert.equal(reader.read(id).state.seed,initial.state.seed);
});

test('save hooks keep mutable detached graphs and later reads observe actual postcommit SQL',async t=>{
  const {lab,client,reader,initial}=await fixture(t),id=client.runId;await client.register();reader.read(id);
  const persisted=lab.authority.onPersistedState,committed=lab.authority.onCommit;
  let savedObserved=false,postcommitObserved=false;
  lab.authority.onPersistedState=(runId,state,time)=>{
    persisted(runId,state,time);
    if(runId!==id)return;
    const stored=reader.read(id);assert.equal(stored.state.seed,initial.state.seed);
    state.seed=initial.state.seed+11;assert.equal(state.seed,initial.state.seed+11);
    assert.equal(reader.read(id).state.seed,initial.state.seed);savedObserved=true;
  };
  lab.authority.onCommit=runId=>{
    if(runId===id){const state=lab.authority.snapshot(id).state;state.seed=initial.state.seed+17;
      lab.store.run("UPDATE run_payloads SET value=? WHERE kind='state' AND run_id=?",JSON.stringify(state),id);
      assert.equal(reader.read(id).state.seed,state.seed);postcommitObserved=true;}
    committed(runId);
  };
  try {
    const receipt=await client.seat('pax-001-leg-102','20A');assert.equal(receipt.body.outcome.status,'committed');
    assert.equal(savedObserved,true);assert.equal(postcommitObserved,true);
    const observed=await client.snapshot();assert.equal(observed.state.seed,initial.state.seed+17);
    assert.equal(observed.state.passengerLegs.find(p=>p.id==='pax-001-leg-102')!.seat,'20A');
    assert.deepEqual((await client.request(`/runs/${id}/operations/${receipt.body.operationId}`)).body,receipt.body);
  } finally {lab.authority.onPersistedState=persisted;lab.authority.onCommit=committed;}
});

test('scanner commit decisions observe current reader facts and release their synchronous scope',async t=>{
  const {lab,client}=await fixture(t),id=client.runId;
  await client.register('gate');await client.ready('leg-102-20261004');
  const snapshot=await client.snapshot(),reader=snapshot.state.devices.find(d=>d.id===client.readerId)!;
  const input={flightLegId:'leg-102-20261004',readerId:reader.id,bindingRevision:reader.bindingRevision!,workstationId:client.workstationId};
  let saved:ScannerCommitDecisions|undefined;
  lab.authority.withScannerCommitDecisions(id,decisions=>{saved=decisions;assert.equal(decisions.runActive,true);assert.equal(decisions.pairing(input),true);});
  const retained=saved;assert.ok(retained);assert.throws(()=>retained.pairing(input),/scope closed/);
  // The same sequence is not evidence of unchanged current reader content.
  const changed=structuredClone(snapshot.state);changed.devices.find(d=>d.id===reader.id)!.state='offline';
  lab.store.run("UPDATE run_payloads SET value=? WHERE run_id=? AND kind='state'",JSON.stringify(changed),id);
  lab.authority.withScannerCommitDecisions(id,decisions=>assert.equal(decisions.pairing(input),false));
  lab.store.run("UPDATE run_payloads SET value=? WHERE run_id=? AND kind='state'",JSON.stringify(snapshot.state),id);
  lab.authority.withScannerCommitDecisions(id,decisions=>assert.equal(decisions.pairing(input),true));
  lab.store.run('UPDATE runs SET status=? WHERE id=?','replaced',id);
  lab.authority.withScannerCommitDecisions(id,decisions=>assert.equal(decisions.runActive,false));
  const failure=new Error('owned callback failure');
  assert.throws(()=>lab.authority.withScannerCommitDecisions(id,decisions=>{saved=decisions;throw failure;}),error=>error===failure);
  const failedScope=saved;assert.ok(failedScope);assert.throws(()=>failedScope.pairing(input),/scope closed/);
});

test('scanner commit acquisition preserves clock-first parsing and physical refusal without a pairing demand',async t=>{
  const {lab,client,initial}=await fixture(t),id=client.runId;
  let called=false;
  try {
    rawClockState(lab.store,id,'[','{');
    let clockError='';try{JSON.parse('[');}catch(error){if(error instanceof Error)clockError=error.message;}
    assert.throws(()=>lab.authority.withScannerCommitDecisions(id,()=>{called=true;}),error=>error instanceof SyntaxError&&error.message===clockError);
    assert.equal(called,false);
    lab.store.run('UPDATE runs SET clock=? WHERE id=?',JSON.stringify(initial.clock),id);
    assert.throws(()=>lab.authority.withScannerCommitDecisions(id,()=>{called=true;}),SyntaxError);assert.equal(called,false);
  } finally {rawClockState(lab.store,id,JSON.stringify(initial.clock),JSON.stringify(initial.state));}
  assert.throws(()=>lab.store.transaction(()=>{
    lab.store.run('DELETE FROM run_work_order WHERE run_id=? AND ordinal=0',id);
    assert.throws(()=>lab.authority.withScannerCommitDecisions(id,()=>{called=true;}),/Unsupported operational payload/);
    assert.equal(called,false);throw new Error('owned rollback');
  }),/owned rollback/);
  lab.authority.withScannerCommitDecisions(id,decisions=>assert.equal(decisions.runActive,true));
});
