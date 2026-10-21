import {test} from 'node:test';
import assert from 'node:assert/strict';
import {harness} from '../api/helpers.js';
import {admitGeneratedLeg,generateAdultLeg,LTM_TIMETABLE_V1,windows,chooseBackgroundSeat} from '../../packages/domain/src/index.js';
import {RunPersistence} from '../../apps/service/src/run-persistence.js';
import {WorkLedger} from '../../apps/service/src/work-ledger.js';

for(const residents of [3,48])for(const dormant of [false,true])test(`default native clock ${residents} resident ${dormant?'forced dormant control':'affected publication'} retains public parity`,{timeout:30000},async t=>{
 const lab=await harness({schedulerIntervalMs:100000});t.after(()=>lab.dispose());
 assert.equal(lab.authority.now,Date.now);
 const client=await lab.client();await client.staff();await client.createRun('normal','staff');await client.register();
 let initial=await client.snapshot(),state=initial.state;
 for(let i=0;i<residents-3;i++){
  const date=new Date(Date.UTC(2026,9,5+Math.floor(i/12))).toISOString().slice(0,10);
  state=admitGeneratedLeg(state,generateAdultLeg(state,{slot:LTM_TIMETABLE_V1[i%12]!,date,namespace:100+i,seed:42,datasetId:'owned-ledger-activation'}),initial.clock.simulationTime);
 }
 if(residents===48)lab.store.transaction(()=>{
  const persistence=new RunPersistence(lab.store);persistence.write({kind:'backfill',id:client.runId,state,initial:state});
  persistence.write({kind:'pending',id:client.runId,pending:lab.authority.seedWork(state,'normal')});
 });
 const snapshot=await client.snapshot();assert.equal(snapshot.state.flights.length,residents);
 const exported=await client.request(`/runs/${client.runId}/export`),pending=exported.body.pendingWork;
 const chosen=pending.find((w:any)=>w.kind==='check-in'&&w.status==='pending'&&snapshot.state.passengerLegs.some(p=>{
  const f=snapshot.state.flights.find(f=>f.id===p.flightLegId),coupon=snapshot.state.coupons.find(c=>c.id===p.couponId);
  return p.id===w.payload.passengerLegId&&!p.accepted&&!p.hold&&coupon?.status==='usable'&&f&&f.mode!=='closed'&&Date.parse(snapshot.clock.simulationTime)>=Date.parse(windows(f).checkInOpen)&&Date.parse(snapshot.clock.simulationTime)<Date.parse(windows(f).checkInClose);
 }));assert.ok(chosen,'An actual seeded check-in must be publicly eligible.');
 const p=snapshot.state.passengerLegs.find(p=>p.id===chosen.payload.passengerLegId)!;
 if(!p.seat){const seat=chooseBackgroundSeat(snapshot.state,p);assert.ok(seat);assert.equal((await client.seat(p.id,seat)).body.outcome.status,'committed');}
 const original=await client.accept(p.id);assert.equal(original.body.outcome.status,'committed');
 const future=pending.find((w:any)=>w.id!==chosen.id&&w.status==='pending'&&w.timeBasis==='simulation'&&Date.parse(w.dueTime)>Date.parse(chosen.dueTime));assert.ok(future,'An untouched future simulation record is required.');
 const sentinelRow=lab.store.get("SELECT ordinal,value FROM run_work_read WHERE run_id=? AND json_extract(value,'$.id')=?",client.runId,future.id)!;
 const sentinel='  '+sentinelRow.value+'  ';lab.store.transaction(()=>lab.store.run('UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=?',sentinel,client.runId,sentinelRow.ordinal));
 const capture=WorkLedger.prototype.capture,publish=WorkLedger.prototype.publish;
 let cohort=0,finish=0,legacyImports=0,completedAffected=0,chosenCompleted=0;let dormantGuardError:string|undefined;const modes:Record<string,number>={};
 WorkLedger.prototype.capture=function(demand){const value=Reflect.apply(capture,this,[demand]);if(demand.runId===client.runId){const key=demand.kind+':'+value?.mode;modes[key]=(modes[key]??0)+1;if(demand.kind==='settle'&&value?.mode==='cohort')cohort++;}return value;};
 WorkLedger.prototype.publish=function(edit){
  const selected=edit.runId===client.runId&&edit.kind==='finish'&&edit.earlier.id===chosen.id;
  if(edit.runId===client.runId){if(edit.kind==='finish')finish++;else legacyImports++;}
  const before=selected?lab.store.get('SELECT value FROM run_work_read WHERE run_id=? AND ordinal=?',client.runId,sentinelRow.ordinal)?.value:undefined;
  const delegated=selected&&dormant&&edit.kind==='finish'?{...edit,pending:structuredClone(edit.pending)}:edit;
  const result=Reflect.apply(publish,this,[delegated]);
  if(selected){
   chosenCompleted++;
   const after=lab.store.get('SELECT value FROM run_work_read WHERE run_id=? AND ordinal=?',client.runId,sentinelRow.ordinal)?.value;
   const selectedRow=lab.store.get("SELECT value FROM run_work_read WHERE run_id=? AND json_extract(value,'$.id')=?",client.runId,chosen.id)!;
   assert.equal(JSON.parse(String(selectedRow.value)).status,'done');
   const assertAffected=()=>{assert.equal(before,sentinel,'The encoding witness must still be present at the chosen finish.');assert.equal(after,sentinel,'Completed affected publication must preserve untouched future raw bytes.');};
   if(dormant){assert.notEqual(after,sentinel);assert.throws(assertAffected,error=>{dormantGuardError=String(error);return error instanceof assert.AssertionError;});}
   else{assertAffected();completedAffected++;}
  }
  return result;
 };
 let outcomes;
 try{outcomes=await lab.authority.settle(client.runId,Date.parse(chosen.dueTime));}
 finally{WorkLedger.prototype.capture=capture;WorkLedger.prototype.publish=publish;}
 const after=await client.request(`/runs/${client.runId}/export`);
 assert.equal(after.status,200);assert.equal(after.body.pendingWork.find((w:any)=>w.id===chosen.id).status,'done');
 assert.ok(outcomes.some(row=>row.workId===chosen.id&&row.status==='skipped'));
 assert.ok(cohort>0,'Positive native cohort activation is mandatory.');assert.ok(finish>0,'The historical entry-only guard passes even for forced fallback.');assert.ok(chosenCompleted>0,'The chosen finish must return successfully.');
 if(dormant)assert.ok(dormantGuardError,'The SAME completed-affected guard must reject dormant publication.');else assert.ok(completedAffected>0,'A completed affected encoding witness is mandatory.');
 assert.deepEqual((await client.request(`/runs/${client.runId}/operations/${original.body.operationId}`)).body,original.body);
 const current=await client.snapshot();assert.equal(current.state.passengerLegs.find(row=>row.id===p.id)?.accepted,true);
 t.diagnostic(JSON.stringify({residents,seededWork:pending.length,cohort,finishEntries:finish,completedAffected,dormant,dormantGuardError,legacyImports,captureModes:modes,qualification:false}));
});
