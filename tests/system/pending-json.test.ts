import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {commandEnvelopeSchema} from '@airline/contracts';
import {harness} from '../api/helpers.js';
async function fixture(t:TestContext){const lab=await harness({schedulerIntervalMs:100000});t.after(()=>lab.dispose());const client=await lab.client();await client.staff();await client.createRun('normal','staff');await client.register();const original=await client.seat('pax-001-leg-102','20A');assert.equal(original.body.outcome.status,'committed');return {lab,client,original};}
function command(workstationId:string){return commandEnvelopeSchema.parse({operationId:randomUUID(),command:'failNextOutput',workstationId,payload:{deviceId:'lobby-pass-1'},expected:{}});}

test('pending JSON reads are detached and direct current updates retain order, custom fields and public originals',async t=>{
  const {lab,client,original}=await fixture(t),id=client.runId,sequence=lab.authority.record(id).sequence,pending=lab.authority.pending(id);
  pending[0]!.payload.localProbe='caller-only';assert.equal(lab.authority.pending(id)[0]!.payload.localProbe,undefined);
  const changed=lab.authority.pending(id).reverse().map((w,i)=>i?w:{...w,payload:{...w.payload,retainedProbe:'exact-custom-field'}});lab.store.transaction(()=>{lab.store.run('DELETE FROM run_work_order WHERE run_id=?',id);for(const [ordinal,value] of changed.entries())lab.store.run('INSERT INTO run_work_order(run_id,ordinal,encoded_input) VALUES(?,?,?)',id,ordinal,JSON.stringify(value));lab.store.run('UPDATE runs SET work_count=? WHERE id=?',changed.length,id);});
  assert.equal(lab.authority.record(id).sequence,sequence);assert.deepEqual(lab.authority.pending(id),changed);
  const exported=await client.request(`/runs/${id}/export`);assert.equal(exported.status,200);assert.deepEqual(exported.body.pendingWork,changed);assert.deepEqual((await client.request(`/runs/${id}/operations/${original.body.operationId}`)).body,original.body);
});

test('pending serialization getter failure rolls back state, nested SQL, pending and original receipt atomically',async t=>{
  const {lab,client,original}=await fixture(t),id=client.runId,before=lab.authority.record(id),receipts=lab.store.all('SELECT * FROM receipts WHERE run_id=? ORDER BY actor_id,operation_id',id),work=lab.authority.pending(id),entry={...work[0]!};
  Object.defineProperty(entry,'payload',{enumerable:true,get(){lab.store.transaction(()=>lab.store.run('UPDATE runs SET activity=activity+77 WHERE id=?',id));throw new Error('owned pending getter refused');}});
  assert.throws(()=>lab.authority.operational(id,'owned-json','facilitator',command(client.workstationId),'employee',[entry,...work.slice(1)]),/owned pending getter refused/);
  assert.deepEqual(lab.authority.record(id),before);assert.deepEqual(lab.store.all('SELECT * FROM receipts WHERE run_id=? ORDER BY actor_id,operation_id',id),receipts);assert.deepEqual((await client.request(`/runs/${id}/operations/${original.body.operationId}`)).body,original.body);
});

test('final admission still precedes pending serialization without a second work truth',async t=>{
  const {lab,client}=await fixture(t),id=client.runId,before=lab.authority.record(id),work=lab.authority.pending(id),entry={...work[0]!};let serialized=false;
  Object.defineProperty(entry,'payload',{enumerable:true,get(){serialized=true;throw new Error('pending must follow admission');}});
  assert.throws(()=>lab.authority.operational(id,'owned-json','facilitator',command(client.workstationId),'employee',[entry,...work.slice(1)],()=>{throw new Error('owned admission first');}),/owned admission first/);assert.equal(serialized,false);assert.deepEqual(lab.authority.record(id),before);
});
