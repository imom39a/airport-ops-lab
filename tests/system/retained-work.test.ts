import {ownedPending,replaceOwnedPending} from '../support/work-ledger-storage.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { once } from 'node:events';
import { createService } from '../../apps/service/src/server.ts';
import { harness, LabClient, testOrigin } from '../api/helpers.ts';

function rewritePending(db: DatabaseSync, runId: string, workId: string, record: string) {
  const pending=JSON.parse(ownedPending(db,runId));let found=false;
  const next=pending.map((w:{id:string})=>{if(w.id!==workId)return w;found=true;return JSON.parse(record);});
  assert.equal(found,true);replaceOwnedPending(db,runId,JSON.stringify(next));
}
import {removeExpiredRuns} from '../../apps/service/src/run-retention.js';
test('retention refuses a changed accepted dependency and preserves its exact recoverable original',{timeout:20000},async t=>{
  const wall=Date.now(),lab=await harness({now:()=>wall,schedulerIntervalMs:100000});t.after(()=>lab.dispose());
  const client=await lab.client();await client.staff();await client.createRun('normal','staff');await client.register();await client.seat('pax-001-leg-102','20A');await client.accept('pax-001-leg-102');
  const document=(await client.snapshot()).state.boardingDocuments.find(d=>d.passengerLegId==='pax-001-leg-102')!;
  const original=await client.command('printDocument',{documentId:document.id,documentKind:'pass',deviceId:'lobby-pass-1'},{documentRevision:document.revision});assert.equal(original.body.outcome.status,'committed');
  assert.deepEqual((await client.request(`/runs/${client.runId}/operations/${original.body.operationId}`)).body,original.body);
  const work=lab.authority.pending(client.runId).find(w=>w.kind==='print')!;
  lab.store.transaction(()=>{const changed={...work,status:'done',dueTime:new Date(Date.parse(work.dueTime)+1000).toISOString()};rewritePending(lab.store.db,client.runId,work.id,JSON.stringify(changed));lab.store.run("UPDATE runs SET status='expired',retained_until=? WHERE id=?",wall-1,client.runId);});
  assert.throws(()=>removeExpiredRuns(lab.store,wall,lab.authority),/Retained accepted work must match its immutable origin/);
  // Renew only this disposable fixture's lifetime to exercise the same public original read.
  lab.store.run("UPDATE runs SET status='active',retained_until=? WHERE id=?",wall+86400000,client.runId);
  assert.deepEqual((await client.request(`/runs/${client.runId}/operations/${original.body.operationId}`)).body,original.body);
});

import {startProcess} from './process.js';
import {setTimeout as delay} from 'node:timers/promises';
for(const faultKind of ['interpretation','attempt','operation','cancelled','failed'] as const) test(`the real retention timer refuses ${faultKind} corruption and restart retains its public original`,{timeout:20000},async t=>{
  let wall=Date.now();const lab=await harness({now:()=>wall,schedulerIntervalMs:20});let processOwner:Awaited<ReturnType<typeof startProcess>>|undefined;
  t.after(async()=>{await processOwner?.stop('SIGKILL');await lab.dispose();});
  const client=await lab.client();await client.staff();await client.createRun('normal','staff');await client.register();await client.seat('pax-001-leg-102','20A');await client.accept('pax-001-leg-102');
  const document=(await client.snapshot()).state.boardingDocuments.find(d=>d.passengerLegId==='pax-001-leg-102')!;
  const original=await client.command('printDocument',{documentId:document.id,documentKind:'pass',deviceId:'lobby-pass-1'},{documentRevision:document.revision});assert.equal(original.body.outcome.status,'committed');
  if(faultKind!=='interpretation'){
    wall+=1000;let observed=await client.snapshot();for(let n=0;n<100&&observed.state.printJobs.find(j=>j.documentId===document.id)?.state==='pending';n++){await delay(10);observed=await client.snapshot();}
    assert.equal(observed.state.printJobs.find(j=>j.documentId===document.id)?.state,'succeeded');
  }
  const work=lab.authority.pending(client.runId).find(w=>w.kind==='print')!;await lab.close();
  const fault=new DatabaseSync(lab.databasePath);try{const changed={...work,...(faultKind==='interpretation'?{status:'done',dueTime:new Date(Date.parse(work.dueTime)+1000).toISOString()}:faultKind==='attempt'?{attempt:work.attempt+1}:faultKind==='operation'?{operationId:'forged-operation'}:{status:faultKind,terminalAt:new Date(wall).toISOString(),terminalReason:'forged-terminal'})};rewritePending(fault,client.runId,work.id,JSON.stringify(changed));fault.prepare("UPDATE runs SET status='expired',retained_until=? WHERE id=?").run(wall-1,client.runId);}finally{fault.close();}
  processOwner=await startProcess(lab.databasePath,undefined,testOrigin,{OPS_RUNTIME_TELEMETRY:'1'});
  const refused=await Promise.race([once(processOwner.child,'close'),delay(3000).then(()=>undefined)]);assert.ok(refused,'Owned service timer must refuse inconsistent accepted interpretation.');assert.equal(refused[0],1);
  const retained=new DatabaseSync(lab.databasePath);try{
    assert.deepEqual(JSON.parse(String(retained.prepare('SELECT receipt FROM receipts WHERE operation_id=?').get(original.body.operationId)!.receipt)),original.body);
    assert.equal(JSON.parse(String(retained.prepare("SELECT value AS state FROM run_payloads WHERE kind='state' AND run_id=?").get(client.runId)!.state)).printJobs.find((j:{id:string})=>j.id===work.payload.printJobId).state,faultKind==='interpretation'?'pending':'succeeded');
    // Repair ONLY this fresh fault fixture and renew its lifetime for public recovery.
    rewritePending(retained,client.runId,work.id,JSON.stringify(work));
    retained.prepare("UPDATE runs SET status='active',retained_until=? WHERE id=?").run(Date.now()+86400000,client.runId);
  }finally{retained.close();}
  processOwner=await startProcess(lab.databasePath,undefined,testOrigin,{OPS_RUNTIME_TELEMETRY:'1'});
  const recovered=await LabClient.create(processOwner.base);Object.assign(recovered,{cookie:client.cookie,csrf:client.csrf,runId:client.runId,workstationId:client.workstationId});
  assert.deepEqual((await recovered.request(`/runs/${client.runId}/operations/${original.body.operationId}`)).body,original.body);
  const observed=await recovered.snapshot();assert.equal(observed.state.printJobs.filter(j=>j.id===work.payload.printJobId).length,1);
  await processOwner.stop();assert.equal(processOwner.child.exitCode,0);
  t.diagnostic('Actual timer child exited1 on corruption; repaired fresh fixture restarted; exact public original retained; actual graceful child exit0.');
});

for(const corruption of ['attempt','operation','cancelled','failed'] as const) test(`retention rejects forged ${corruption} terminal identity after genuine output completion`,{timeout:15000},async t=>{
  let wall=Date.now();const lab=await harness({now:()=>wall,schedulerIntervalMs:20});t.after(()=>lab.dispose());
  const client=await lab.client();await client.staff();await client.createRun('normal','staff');await client.register();await client.seat('pax-001-leg-102','20A');await client.accept('pax-001-leg-102');
  const document=(await client.snapshot()).state.boardingDocuments.find(d=>d.passengerLegId==='pax-001-leg-102')!;
  const original=await client.command('printDocument',{documentId:document.id,documentKind:'pass',deviceId:'lobby-pass-1'},{documentRevision:document.revision});assert.equal(original.body.outcome.status,'committed');
  wall+=1000;let observed=await client.snapshot();for(let n=0;n<100&&observed.state.printJobs.find(j=>j.documentId===document.id)?.state==='pending';n++){await delay(10);observed=await client.snapshot();}
  assert.equal(observed.state.printJobs.find(j=>j.documentId===document.id)?.state,'succeeded');
  const work=lab.authority.pending(client.runId).find(w=>w.kind==='print')!;assert.equal(work.status,'done');
  const changed={...work,...(corruption==='attempt'?{attempt:work.attempt+1}:corruption==='operation'?{operationId:'forged-operation'}:{status:corruption,terminalAt:new Date(wall).toISOString(),terminalReason:'forged-terminal'})};
  lab.store.transaction(()=>{rewritePending(lab.store.db,client.runId,work.id,JSON.stringify(changed));lab.store.run("UPDATE runs SET status='expired',retained_until=? WHERE id=?",wall-1,client.runId);});
  assert.throws(()=>removeExpiredRuns(lab.store,wall,lab.authority),/interpretation changed|Retained terminal work changed/);
  lab.store.run("UPDATE runs SET status='active',retained_until=? WHERE id=?",wall+86400000,client.runId);
  assert.deepEqual((await client.request(`/runs/${client.runId}/operations/${original.body.operationId}`)).body,original.body);
});

for(const timeFault of ['different-time','invalid-time'] as const) test(`real retention timer preserves authentic failed ramp originals with ${timeFault} corruption`,{timeout:30000},async t=>{
  const wall=Date.now(),lab=await harness({now:()=>wall,schedulerIntervalMs:100000});let child:Awaited<ReturnType<typeof startProcess>>|undefined;t.after(async()=>{await child?.stop('SIGKILL');await lab.dispose();});
  const client=await lab.client();await client.staff();await client.createRun('normal','staff');await client.register();await client.seat('pax-001-leg-102','20A');await client.accept('pax-001-leg-102');
  let state=(await client.snapshot()).state;const person=state.passengerLegs.find(p=>p.id==='pax-001-leg-102')!;
  assert.equal((await client.command('acceptBag',{passengerLegId:person.id,weightKg:18,deviceId:'lobby-tag-1'},{passengerLegRevision:person.revision})).body.outcome.status,'committed');
  const flightId=person.flightLegId;assert.equal((await client.advance(flightId,'boarding-open')).outcome.status,'committed');await client.register('gate');await client.ready(flightId);
  state=(await client.snapshot()).state;assert.equal((await client.command('startBoarding',{flightLegId:flightId,readerId:client.readerId},{flightRevision:state.flights.find(f=>f.id===flightId)!.revision})).body.outcome.status,'committed');
  state=(await client.snapshot()).state;const bag=state.bags.find(b=>b.passengerLegId===person.id)!,document=state.boardingDocuments.find(d=>d.passengerLegId===person.id)!;
  const boarded=await client.scan(flightId,document.token);assert.equal(boarded.body.outcome.status,'committed');
  const observedAt=(await client.snapshot()).clock.simulationTime;
  for(const milestone of ['gate-departure','takeoff','landing','gate-arrival']){state=(await client.snapshot()).state;const flight=state.flights.find(f=>f.id===flightId)!;const result=await client.command('observeFlightMovement',{flightLegId:flightId,milestone,observedAt,...(milestone==='gate-arrival'?{station:flight.arrivalStation}:{})},{flightRevision:flight.revision});assert.equal(result.body.outcome.status,'committed',JSON.stringify(result.body));}
  assert.equal((await client.advance(flightId,'boarding-close')).outcome.status,'committed');
  const diagnostic=await client.request(`/runs/${client.runId}/ramp-work?flightLegId=${flightId}`);assert.equal(diagnostic.status,200);const entry=diagnostic.body.entries.find((e:{work:{payload:{bagId:string}}})=>e.work.payload.bagId===bag.id);assert.equal(entry.work.status,'blocked');assert.equal(entry.rejection.receipt.outcome.code,'MOVEMENT_COMPLETE');
  state=(await client.snapshot()).state;const resolved=await client.command('resolveRampWork',{flightLegId:flightId,bagId:bag.id,workId:entry.work.id,attempt:entry.work.attempt,workOperationId:entry.work.operationId,rejectedOperationId:entry.rejection.receipt.operationId,reason:'Retain this known unloaded synthetic bag.'},{flightRevision:state.flights.find(f=>f.id===flightId)!.revision,bagRevision:state.bags.find(b=>b.id===bag.id)!.revision});assert.equal(resolved.body.outcome.code,'RAMP_FAILURE_RESOLVED');
  const failed=lab.authority.pending(client.runId).find(w=>w.id===entry.work.id)!;assert.equal(failed.status,'failed');assert.equal(failed.terminalAt,resolved.body.simulationTime);await lab.close();
  const fault=new DatabaseSync(lab.databasePath);try{rewritePending(fault,client.runId,failed.id,JSON.stringify({...failed,terminalAt:timeFault==='different-time'?new Date(Date.parse(failed.terminalAt!)+1).toISOString():'not-a-time'}));fault.prepare("UPDATE runs SET status='expired',retained_until=? WHERE id=?").run(wall-1,client.runId);}finally{fault.close();}
  child=await startProcess(lab.databasePath,undefined,testOrigin,{OPS_RUNTIME_TELEMETRY:'1'});const ended=await Promise.race([once(child.child,'close'),delay(3000).then(()=>undefined)]);assert.ok(ended,'Authentic failed ramp terminal-time corruption must stop the real retention timer.');assert.equal(ended[0],1);
  const retained=new DatabaseSync(lab.databasePath);try{for(const original of [boarded.body,resolved.body,entry.rejection.receipt])assert.deepEqual(JSON.parse(String(retained.prepare('SELECT receipt FROM receipts WHERE run_id=? AND operation_id=?').get(client.runId,original.operationId)!.receipt)),original);rewritePending(retained,client.runId,failed.id,JSON.stringify(failed));retained.prepare("UPDATE runs SET status='active',retained_until=? WHERE id=?").run(Date.now()+86400000,client.runId);}finally{retained.close();}
  child=await startProcess(lab.databasePath,undefined,testOrigin,{OPS_RUNTIME_TELEMETRY:'1'});const recovered=await LabClient.create(child.base);Object.assign(recovered,{cookie:client.cookie,csrf:client.csrf,runId:client.runId,workstationId:client.workstationId});for(const original of [boarded.body,resolved.body])assert.deepEqual((await recovered.request(`/runs/${client.runId}/operations/${original.operationId}`)).body,original);await child.stop();assert.equal(child.child.exitCode,0);
});


for(const corruption of ['non-work-value','duplicate','invalid-unaccepted','historical-projection','unaccepted-terminal-invalid-time','unaccepted-terminal-interpretation'] as const)test(`service retention refuses complete pending/history ${corruption} corruption before deleting its original`,{timeout:20000},async t=>{
  let wall=Date.now();const lab=await harness({now:()=>wall,schedulerIntervalMs:20});let child:Awaited<ReturnType<typeof startProcess>>|undefined;t.after(async()=>{await child?.stop('SIGKILL');await lab.dispose();});
  const client=await lab.client();await client.staff();await client.createRun('normal','staff');await client.register();await client.seat('pax-001-leg-102','20A');await client.accept('pax-001-leg-102');const document=(await client.snapshot()).state.boardingDocuments.find(d=>d.passengerLegId==='pax-001-leg-102')!;
  const original=await client.command('printDocument',{documentId:document.id,documentKind:'pass',deviceId:'lobby-pass-1'},{documentRevision:document.revision});assert.equal(original.body.outcome.status,'committed');
  if(corruption.startsWith('unaccepted-terminal')){wall+=1000;let observed=await client.snapshot();for(let n=0;n<100&&observed.state.printJobs.find(j=>j.documentId===document.id)?.state==='pending';n++){await delay(10);observed=await client.snapshot();}assert.equal(observed.state.printJobs.find(j=>j.documentId===document.id)?.state,'succeeded');}
  await lab.close();
  const fault=new DatabaseSync(lab.databasePath);let pending='';try{
    pending=ownedPending(fault,client.runId);const work=JSON.parse(pending);
    if(corruption==='historical-projection')fault.prepare('INSERT INTO historical_work VALUES(?,?,?,?)').run(client.runId,'owned-history-corrupt','leg-102-20261004',JSON.stringify({...work[0],id:'different-history-identity'}));
    else replaceOwnedPending(fault,client.runId,JSON.stringify(corruption==='non-work-value'?[null]:corruption==='duplicate'?[...work,work[0]]:work.map((w:{kind:string},i:number)=>i===0?(corruption.startsWith('unaccepted-terminal')?{...w,status:'cancelled',terminalAt:corruption==='unaccepted-terminal-invalid-time'?'not-a-time':new Date(wall).toISOString(),terminalReason:'ORIGIN_SERVICING_ENDED'}:{...w,payload:null}):w)));
    fault.prepare("UPDATE runs SET status='expired',retained_until=? WHERE id=?").run(wall-1,client.runId);
  }finally{fault.close();}
  child=await startProcess(lab.databasePath,undefined,testOrigin,{OPS_RUNTIME_TELEMETRY:'1'});const ended=await Promise.race([once(child.child,'close'),delay(3000).then(()=>undefined)]);if(!ended){const observed=await LabClient.create(child.base);Object.assign(observed,{cookie:client.cookie,csrf:client.csrf,runId:client.runId});t.diagnostic(`Unrefused terminal corruption original lookup status=${(await observed.request(`/runs/${client.runId}/operations/${original.body.operationId}`)).status}`);}assert.ok(ended,'Real retention must refuse every malformed current/historical interpretation.');assert.equal(ended[0],1);
  const fix=new DatabaseSync(lab.databasePath);try{assert.deepEqual(JSON.parse(String(fix.prepare('SELECT receipt FROM receipts WHERE run_id=? AND operation_id=?').get(client.runId,original.body.operationId)!.receipt)),original.body);fix.exec('BEGIN');replaceOwnedPending(fix,client.runId,pending);fix.prepare('UPDATE runs SET status=?,retained_until=? WHERE id=?').run('active',Date.now()+86400000,client.runId);fix.exec('COMMIT');fix.prepare('DELETE FROM historical_work WHERE run_id=? AND work_id=?').run(client.runId,'owned-history-corrupt');}finally{fix.close();}
  child=await startProcess(lab.databasePath,undefined,testOrigin,{OPS_RUNTIME_TELEMETRY:'1'});const recovered=await LabClient.create(child.base);Object.assign(recovered,{cookie:client.cookie,csrf:client.csrf,runId:client.runId,workstationId:client.workstationId});assert.deepEqual((await recovered.request(`/runs/${client.runId}/operations/${original.body.operationId}`)).body,original.body);await child.stop();assert.equal(child.child.exitCode,0);
});
