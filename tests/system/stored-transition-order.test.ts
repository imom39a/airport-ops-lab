import type {Store} from '../../apps/service/src/store.js';
function rawClockState(store:Store,id:string,clock:string,state:string){store.transaction(()=>{store.run('UPDATE runs SET clock=? WHERE id=?',clock,id);store.run("UPDATE run_payloads SET value=? WHERE kind='state' AND run_id=?",state,id);});}
import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {commandEnvelopeSchema} from '@airline/contracts';
import {harness} from '../api/helpers.js';
async function fixture(t:TestContext,now?:()=>number){
  const lab=await harness({schedulerIntervalMs:100000,...(now?{now}: {})});t.after(()=>lab.dispose());
  const client=await lab.client();await client.staff();await client.createRun('normal','staff');await client.register();
  return {lab,client,initial:lab.authority.snapshot(client.runId)};
}
function fault(workstationId:string){return commandEnvelopeSchema.parse({operationId:randomUUID(),command:'failNextOutput',workstationId,payload:{deviceId:'lobby-pass-1'},expected:{}});}

test('stored command retains clock then state parse before pending failure',async t=>{
  const {lab,client}=await fixture(t),id=client.runId,row=lab.store.get("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,clock FROM runs WHERE id=?",id)!,pending=lab.authority.pending;
  let pendingRead=false;lab.authority.pending=()=>{pendingRead=true;throw new Error('owned pending refused');};
  try{
    rawClockState(lab.store,id,'[','{');
    let clockError='';try{JSON.parse('[');}catch(error){if(error instanceof Error)clockError=error.message;}
    assert.throws(()=>lab.authority.operational(id,'owned-order','facilitator',fault(client.workstationId)),error=>error instanceof SyntaxError&&error.message===clockError);assert.equal(pendingRead,false);
    lab.store.run('UPDATE runs SET clock=? WHERE id=?',row.clock,id);assert.throws(()=>lab.authority.operational(id,'owned-order','facilitator',fault(client.workstationId)),SyntaxError);assert.equal(pendingRead,false);
    lab.store.run("UPDATE run_payloads SET value=? WHERE kind='state' AND run_id=?",row.state,id);assert.throws(()=>lab.authority.operational(id,'owned-order','facilitator',fault(client.workstationId)),/owned pending refused/);assert.equal(pendingRead,true);
  }finally{lab.authority.pending=pending;rawClockState(lab.store,id,row.clock,row.state);}
});

test('pending reentrant SQL does not rebase earlier command state and supplied work skips pending read',async t=>{
  const {lab,client,initial}=await fixture(t),id=client.runId,pending=lab.authority.pending;
  const p=initial.state.passengerLegs.find(p=>p.id==='pax-001-leg-102')!,seat=initial.state.seats.find(s=>s.flightLegId===p.flightLegId&&s.label==='20A')!;
  const envelope=commandEnvelopeSchema.parse({operationId:randomUUID(),command:'assignSeat',workstationId:client.workstationId,payload:{passengerLegId:p.id,seat:seat.label},expected:{passengerLegRevision:p.revision,targetSeatRevision:seat.revision}});
  lab.authority.pending=runId=>{lab.store.run("UPDATE run_payloads SET value=? WHERE kind='state' AND run_id=?",JSON.stringify({...initial.state,seed:901}),id);return pending.call(lab.authority,runId);};
  try{const receipt=lab.authority.operational(id,'owned-order','facilitator',envelope);assert.equal(receipt.outcome.status,'committed');assert.equal(lab.authority.snapshot(id).state.seed,initial.state.seed);assert.deepEqual(lab.authority.lookup(id,'owned-order',envelope.operationId),receipt);}
  finally{lab.authority.pending=pending;}
  const originalWork=pending.call(lab.authority,id);lab.authority.pending=()=>{throw new Error('must skip supplied pending');};
  try{assert.doesNotThrow(()=>lab.authority.operational(id,'owned-order','facilitator',fault(client.workstationId),'employee',originalWork));}finally{lab.authority.pending=pending;}
});

test('bag policy demand follows pending and wall time, and baggage SQL follows policy',async t=>{
  const trace:string[]=[];let observing=false;const {lab,client,initial}=await fixture(t,()=>{if(observing)trace.push('now');return Date.parse('2026-10-04T16:00:00Z');}),id=client.runId;
  const pending=lab.authority.pending,get=lab.store.get,boundGet=lab.store.get.bind(lab.store),row=lab.store.get("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state FROM runs WHERE id=?",id)!;
  lab.authority.pending=runId=>{trace.push('pending');return pending.call(lab.authority,runId);};
  lab.store.get=function<T=Record<string,unknown>>(sql:string,...args:unknown[]):T|undefined{if(sql.includes('SELECT license_plate FROM generation_baggage')){trace.push('baggage');throw new Error('owned baggage witness');}return boundGet<T>(sql,...args);};
  const command=commandEnvelopeSchema.parse({operationId:randomUUID(),command:'acceptBag',workstationId:client.workstationId,payload:{passengerLegId:'pax-001-leg-102',weightKg:12,deviceId:'lobby-tag-1'},expected:{passengerLegRevision:initial.state.passengerLegs.find(p=>p.id==='pax-001-leg-102')!.revision}});
  try{
    const missing={...initial.state};Reflect.deleteProperty(missing,'versions');lab.store.run("UPDATE run_payloads SET value=? WHERE kind='state' AND run_id=?",JSON.stringify(missing),id);observing=true;
    assert.throws(()=>lab.authority.operational(id,'owned-order','facilitator',command),TypeError);observing=false;assert.deepEqual(trace,['pending','now']);
    trace.length=0;lab.store.run("UPDATE run_payloads SET value=? WHERE kind='state' AND run_id=?",JSON.stringify({...initial.state,versions:{...initial.state.versions,residentPolicy:'ltm-operations-v1'}}),id);observing=true;
    assert.throws(()=>lab.authority.operational(id,'owned-order','facilitator',command),/owned baggage witness/);observing=false;assert.deepEqual(trace,['pending','now','baggage']);
  }finally{observing=false;lab.authority.pending=pending;lab.store.get=get;lab.store.run("UPDATE run_payloads SET value=? WHERE kind='state' AND run_id=?",row.state,id);}
});

test('final admission failure rolls back stored command graph and leaves no partial original',async t=>{
  const {lab,client,initial}=await fixture(t),id=client.runId,command=fault(client.workstationId),before=lab.store.all('SELECT * FROM receipts WHERE run_id=?',id);
  assert.throws(()=>lab.authority.operational(id,'owned-order','facilitator',command,'employee',undefined,()=>{throw new Error('owned final admission refused');}),/owned final admission refused/);
  assert.deepEqual(lab.authority.snapshot(id),initial);assert.deepEqual(lab.store.all('SELECT * FROM receipts WHERE run_id=?',id),before);
});
