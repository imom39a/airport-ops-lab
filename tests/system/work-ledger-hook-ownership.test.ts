import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {harness} from '../api/helpers.js';
import type {Work} from '../../apps/service/src/authority.js';
import {RunPersistence} from '../../apps/service/src/run-persistence.js';

test('a committed lifecycle callback retaining the earlier movement payload cannot change unrelated outer work',async t=>{
 const lab=await harness({schedulerIntervalMs:100000});t.after(()=>lab.dispose());
 const client=await lab.client();await client.staff();await client.createRun('normal','staff');await client.register();
 const original=await client.seat('pax-001-leg-102','20A');assert.equal(original.body.outcome.status,'committed');
 const before=await client.snapshot(),id=client.runId,time=new Date(before.clock.simulationTime).toISOString(),flight=before.state.flights.find(f=>f.id==='leg-102-20261004')!;
 const movement:Work={id:'owned-movement',kind:'flight-movement',dueTime:time,timeBasis:'simulation',order:1,status:'pending',attempt:0,operationId:randomUUID(),payload:{flightLegId:flight.id,milestone:'gate-departure',observedAt:time},workstationId:'simulator'};
 const unrelated:Work={id:'owned-future',kind:'check-in',dueTime:'2026-10-05T12:00:00.000Z',timeBasis:'simulation',order:2,status:'pending',attempt:0,operationId:randomUUID(),payload:{marker:'outer-original'},workstationId:'simulator'};
 lab.store.transaction(()=>new RunPersistence(lab.store).write({kind:'pending',id,pending:[movement,unrelated]}));
 const previous=lab.authority.lifecycle;let retained=false,serialized=0;
 lab.authority.lifecycle={effectsAllowed:()=>true,autonomous:()=>false,desired:()=> 'paused',commitControl(runId,envelope){
  if(runId!==id||envelope.operationId!==movement.operationId)return;
  retained=true;const payload={...envelope.payload};
  Object.defineProperty(envelope.payload,'toJSON',{value(){serialized++;lab.store.run('UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=1',JSON.stringify({...unrelated,payload:{marker:'nested-change'}}),id);return payload;}});
 }};
 try{await lab.authority.settle(id,Date.parse(time));}finally{lab.authority.lifecycle=previous;}
 assert.equal(retained,true);assert.ok(serialized>0);
 const exported=await client.request(`/runs/${id}/export`);assert.equal(exported.status,200);
 assert.equal(exported.body.commands.find((value:{input:{operationId:string}})=>value.input.operationId===movement.operationId).outcome.outcome.status,'committed',JSON.stringify(exported.body.commands.find((value:{input:{operationId:string}})=>value.input.operationId===movement.operationId).outcome.outcome));
 assert.equal(exported.body.pendingWork.find((w:Work)=>w.id===unrelated.id).payload.marker,'outer-original');
 const after=await client.snapshot(),changed=after.state.flights.find(f=>f.id===flight.id)!;
 assert.equal(changed.actualDeparture,time);assert.equal(changed.revision,flight.revision+1);
 assert.deepEqual((await client.request(`/runs/${id}/operations/${original.body.operationId}`)).body,original.body);
});

test('a public whole pending publication normalizes overflow and negative zero in unrelated canonical work at its original encoding stage',async t=>{
 const lab=await harness({schedulerIntervalMs:100000});t.after(()=>lab.dispose());
 const client=await lab.client();await client.staff();await client.createRun('normal','staff');await client.register();
 const row=lab.store.get<{ordinal:number;value:string}>('SELECT ordinal,value FROM run_work_read WHERE run_id=? ORDER BY ordinal DESC LIMIT 1',client.runId)!;
 const raw=row.value.slice(0,-1)+',"ownedUnknown":{"overflow":1e400,"zero":-0}}';
 lab.store.run('UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=?',raw,client.runId,row.ordinal);
 const before=JSON.parse(raw);assert.equal(before.ownedUnknown.overflow,Infinity);assert.ok(Object.is(before.ownedUnknown.zero,-0));
 assert.equal(lab.store.get('SELECT fast_shape FROM run_work_read WHERE run_id=? AND ordinal=?',client.runId,row.ordinal)!.fast_shape,0);
 const original=await client.seat('pax-001-leg-102','20A');assert.equal(original.body.outcome.status,'committed');
 const after=JSON.parse(lab.store.get<{value:string}>('SELECT value FROM run_work_read WHERE run_id=? AND ordinal=?',client.runId,row.ordinal)!.value);
 assert.equal(after.ownedUnknown.overflow,null);assert.equal(after.ownedUnknown.zero,0);assert.equal(Object.is(after.ownedUnknown.zero,-0),false);
 const exported=await client.request(`/runs/${client.runId}/export`);assert.equal(exported.status,200);assert.deepEqual(exported.body.pendingWork.find((w:Work)=>w.id===after.id),after);
 assert.deepEqual((await client.request(`/runs/${client.runId}/operations/${original.body.operationId}`)).body,original.body);
});

test('an unbranded final work uses the first strict current ID without an attempt fence or duplicate retarget',async t=>{
 const lab=await harness({schedulerIntervalMs:100000});t.after(()=>lab.dispose());const client=await lab.client();await client.staff();await client.createRun('normal','staff');await client.register();
 const original=await client.seat('pax-001-leg-102','20A');assert.equal(original.body.outcome.status,'committed');
 const clock=(await client.snapshot()).clock;
 const first:Work={id:randomUUID(),kind:'print',dueTime:new Date(Date.parse(clock.simulationTime)).toISOString(),timeBasis:'simulation',order:1,status:'pending',attempt:0,operationId:randomUUID(),payload:{printJobId:'owned-absent-first'},workstationId:'simulator'};
 const second:Work={...first,attempt:9,operationId:randomUUID(),payload:{printJobId:'owned-absent-second'}};
 lab.store.transaction(()=>new RunPersistence(lab.store).write({kind:'pending',id:client.runId,pending:[first,second]}));
 const earlier={...first,attempt:7,operationId:randomUUID()};lab.store.transaction(()=>assert.equal(lab.authority.executeWork(client.runId,earlier),'skipped'));
 const exported=await client.request(`/runs/${client.runId}/export`);assert.equal(exported.status,200);assert.deepEqual(exported.body.pendingWork,[{...earlier,status:'done'},second]);
 assert.deepEqual((await client.request(`/runs/${client.runId}/operations/${original.body.operationId}`)).body,original.body);
});
