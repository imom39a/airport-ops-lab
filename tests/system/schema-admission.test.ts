import {materializeLegacyOperationalFixture} from '../support/legacy-operational-fixture.js';
import {rename} from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../apps/service/src/store.js';
import { once } from 'node:events';
import { createService } from '../../apps/service/src/server.ts';
import { harness, LabClient, testOrigin } from '../api/helpers.ts';

test('schema3 refuses before recovery can complete an accepted original output', {timeout:20000}, async t => {
  const wall=Date.now(), lab=await harness({now:()=>wall,schedulerIntervalMs:100000});
  let reopened: Awaited<ReturnType<typeof createService>>|undefined;
  t.after(async()=>{await reopened?.close();await lab.dispose();});
  const client=await lab.client();await client.staff();await client.createRun('normal','staff');await client.register();
  assert.equal((await client.seat('pax-001-leg-102','20A')).body.outcome.status,'committed');
  assert.equal((await client.accept('pax-001-leg-102')).body.outcome.status,'committed');
  const before=await client.snapshot(),document=before.state.boardingDocuments.find(d=>d.passengerLegId==='pax-001-leg-102')!;
  const original=await client.command('printDocument',{documentId:document.id,documentKind:'pass',deviceId:'lobby-pass-1'},{documentRevision:document.revision});
  assert.equal(original.body.outcome.status,'committed');
  const job=(await client.snapshot()).state.printJobs.find(j=>j.documentId===document.id)!;
  assert.equal(job.state,'pending');
  await lab.close();
  const fault=new DatabaseSync(lab.databasePath);try{fault.prepare("UPDATE metadata SET value='3' WHERE key='schema'").run();}finally{fault.close();}
  let refusal:unknown;
  try{reopened=await createService({databasePath:lab.databasePath,origin:testOrigin,now:()=>wall+1000,schedulerIntervalMs:100000});}catch(error){refusal=error;}
  if(reopened){
    reopened.server.listen(0,'127.0.0.1');await once(reopened.server,'listening');const address=reopened.server.address();assert.ok(address&&typeof address!=='string');
    const returned=await LabClient.create(`http://127.0.0.1:${address.port}`);Object.assign(returned,{cookie:client.cookie,csrf:client.csrf,runId:client.runId,workstationId:client.workstationId});
    const after=await returned.snapshot();t.diagnostic(`Unsupported storage admitted recovery: original output state=${after.state.printJobs.find(j=>j.id===job.id)?.state}`);
  }
  assert.ok(refusal instanceof Error,'Unsupported storage must refuse before accepted original recovery or operational startup.');
  assert.match(refusal.message,/unsupported.*schema/i);
});


for(const viewName of ['retained_user_view','sqliteUserView'] as const) test(`persistent ${viewName} view-only storage refuses startup without changing its logical source`,{timeout:10000},async t=>{
  const lab=await harness();await lab.close();let reopened:Awaited<ReturnType<typeof createService>>|undefined;t.after(async()=>{await reopened?.close();await lab.dispose();});const path=join(lab.directory,'view-only.sqlite'),source=new DatabaseSync(path);source.exec(`CREATE VIEW "${viewName}" AS SELECT 7 AS marker`);source.close();
  const logical=()=>{const db=new DatabaseSync(path,{readOnly:true});try{return {schema:db.prepare('SELECT type,name,sql FROM sqlite_master ORDER BY type,name').all(),rows:db.prepare(`SELECT * FROM "${viewName}"`).all()};}finally{db.close();}};const before=logical();await assert.rejects(async()=>{reopened=await createService({databasePath:path,origin:testOrigin});},/Unsupported operational schema/);assert.deepEqual(logical(),before);
});

test('ambiguous metadata versions refuse before accepted output recovery and preserve both rows',{timeout:15000},async t=>{
  const wall=Date.now(),lab=await harness({now:()=>wall,schedulerIntervalMs:100000});let reopened:Awaited<ReturnType<typeof createService>>|undefined;t.after(async()=>{await reopened?.close();await lab.dispose();});const client=await lab.client();await client.staff();await client.createRun('normal','staff');await client.register();await client.seat('pax-001-leg-102','20A');await client.accept('pax-001-leg-102');const document=(await client.snapshot()).state.boardingDocuments.find(d=>d.passengerLegId==='pax-001-leg-102')!;const original=await client.command('printDocument',{documentId:document.id,documentKind:'pass',deviceId:'lobby-pass-1'},{documentRevision:document.revision});assert.equal(original.body.outcome.status,'committed');await lab.close();
  const fault=new DatabaseSync(lab.databasePath);try{fault.exec("BEGIN; ALTER TABLE metadata RENAME TO prior_metadata; CREATE TABLE metadata(key TEXT,value TEXT NOT NULL); INSERT INTO metadata SELECT * FROM prior_metadata; INSERT INTO metadata VALUES('schema','999'); DROP TABLE prior_metadata; COMMIT");}finally{fault.close();}
  const logical=()=>{const db=new DatabaseSync(lab.databasePath,{readOnly:true});try{return {schema:db.prepare('SELECT type,name,sql FROM sqlite_master ORDER BY type,name').all(),metadata:db.prepare('SELECT * FROM metadata ORDER BY rowid').all(),runs:db.prepare('SELECT * FROM runs ORDER BY id').all(),receipts:db.prepare('SELECT * FROM receipts ORDER BY run_id,actor_id,operation_id').all()};}finally{db.close();}};const before=logical();await assert.rejects(async()=>{reopened=await createService({databasePath:lab.databasePath,origin:testOrigin,now:()=>wall+1000,schedulerIntervalMs:100000});},/Unsupported operational schema/);assert.deepEqual(logical(),before);
});

for(const corrupt of ['unknown-version','mixed-table','work-count','extra-column','missing-table','index','unique-index','partial-unique-index','expression-unique-index','payload-missing','payload-extra','payload-orphan','payload-duplicate','work-projection','core-trigger','core-view'] as const)test(`core ${corrupt} refuses before accepted output recovery and preserves logical source`,{timeout:15000},async t=>{
  const wall=Date.now(),lab=await harness({now:()=>wall,schedulerIntervalMs:100000});let reopened:Awaited<ReturnType<typeof createService>>|undefined;t.after(async()=>{await reopened?.close();await lab.dispose();});
  const client=await lab.client();await client.staff();await client.createRun('normal','staff');await client.register();await client.seat('pax-001-leg-102','20A');await client.accept('pax-001-leg-102');const document=(await client.snapshot()).state.boardingDocuments.find(d=>d.passengerLegId==='pax-001-leg-102')!;
  assert.equal((await client.command('printDocument',{documentId:document.id,documentKind:'pass',deviceId:'lobby-pass-1'},{documentRevision:document.revision})).body.outcome.status,'committed');await lab.close();
  const fault=new DatabaseSync(lab.databasePath);try{
    if(corrupt==='unknown-version')fault.exec("UPDATE metadata SET value='999' WHERE key='schema'");
    else if(corrupt==='mixed-table')fault.exec("ALTER TABLE runs ADD COLUMN pending TEXT");
    else if(corrupt==='work-count')fault.exec('UPDATE runs SET work_count=work_count+1');
    else if(corrupt==='extra-column')fault.exec('ALTER TABLE runs ADD COLUMN unrecognized TEXT');
    else if(corrupt==='missing-table')fault.exec('DROP TABLE login_attempts');
    else if(corrupt==='unique-index')fault.exec('CREATE UNIQUE INDEX unexpected_core_unique ON runs(status)');
    else if(corrupt==='partial-unique-index')fault.exec("CREATE UNIQUE INDEX unexpected_core_unique ON runs(status) WHERE status='active'");
    else if(corrupt==='expression-unique-index')fault.exec('CREATE UNIQUE INDEX unexpected_core_unique ON runs(lower(status))');
    else if(corrupt==='core-trigger')fault.exec("CREATE TRIGGER unexpected_core_update AFTER UPDATE ON runs BEGIN SELECT 1; END");
    else if(corrupt==='core-view')fault.exec("CREATE VIEW unexpected_core_view AS SELECT id FROM runs");
    else if(corrupt==='work-projection'){fault.function('ltm_work_roundtrip_safe',{deterministic:true},(_value)=>1);const row=fault.prepare('SELECT run_id,ordinal,value FROM run_work_read ORDER BY ordinal LIMIT 1').get()!;fault.prepare('UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=?').run(String(row.value).slice(0,-1)+',"ownedUnknown":1e400}',row.run_id!,row.ordinal!);}
    else if(corrupt==='payload-missing')fault.prepare("DELETE FROM run_payloads WHERE run_id=? AND kind='state'").run(client.runId);
    else if(corrupt==='payload-extra'){fault.exec('PRAGMA ignore_check_constraints=ON');fault.prepare('INSERT INTO run_payloads VALUES(?,?,?)').run(client.runId,'extra','{}');}
    else if(corrupt==='payload-orphan'){fault.exec('PRAGMA foreign_keys=OFF');fault.prepare('INSERT INTO run_payloads VALUES(?,?,?)').run('unknown-parent','state','{}');}
    else if(corrupt==='payload-duplicate')fault.exec("BEGIN;ALTER TABLE run_payloads RENAME TO prior_payloads;CREATE TABLE run_payloads(run_id TEXT,kind TEXT,value TEXT);INSERT INTO run_payloads SELECT * FROM prior_payloads;INSERT INTO run_payloads SELECT * FROM prior_payloads WHERE kind='state';DROP TABLE prior_payloads;COMMIT");
    else fault.exec('DROP INDEX admissions_key;CREATE INDEX admissions_key ON admissions(created,admission_key)');
  }finally{fault.close();}
  const inspect=()=>{const db=new DatabaseSync(lab.databasePath,{readOnly:true});try{return {schema:db.prepare('SELECT type,name,sql FROM sqlite_master ORDER BY type,name').all(),runs:db.prepare('SELECT * FROM runs ORDER BY id').all(),metadata:db.prepare('SELECT * FROM metadata ORDER BY key').all(),payloads:db.prepare('SELECT * FROM run_payloads ORDER BY run_id,kind').all(),receipts:db.prepare('SELECT * FROM receipts ORDER BY run_id,actor_id,operation_id').all()};}finally{db.close();}};
  const before=inspect();await assert.rejects(async()=>{reopened=await createService({databasePath:lab.databasePath,origin:testOrigin,now:()=>wall+1000,schedulerIntervalMs:100000});},/Unsupported operational schema/);assert.deepEqual(inspect(),before);
});

for(const version of ['1','2','4'] as const)test(`supported schema${version} preserves pending identity, public original and second normal startup`,{timeout:20000},async t=>{
  const wall=Date.now(),lab=await harness({now:()=>wall,schedulerIntervalMs:100000});let reopened:Awaited<ReturnType<typeof createService>>|undefined;t.after(async()=>{await reopened?.close();await lab.dispose();});
  const client=await lab.client();await client.staff();await client.createRun('normal','staff');await client.register();await client.seat('pax-001-leg-102','20A');await client.accept('pax-001-leg-102');const document=(await client.snapshot()).state.boardingDocuments.find(d=>d.passengerLegId==='pax-001-leg-102')!;
  const original=await client.command('printDocument',{documentId:document.id,documentKind:'pass',deviceId:'lobby-pass-1'},{documentRevision:document.revision});assert.equal(original.body.outcome.status,'committed');const work=lab.authority.pending(client.runId);await lab.close();
  const legacyPath=lab.databasePath+'.legacy';materializeLegacyOperationalFixture(lab.databasePath,legacyPath,version);await rename(lab.databasePath,lab.databasePath+'.source5');await rename(legacyPath,lab.databasePath);
  const fault=new DatabaseSync(lab.databasePath);try{if(version==='1')fault.prepare('DELETE FROM run_scopes WHERE run_id=?').run(client.runId);}finally{fault.close();}
  for(let n=0;n<2;n++){
    reopened=await createService({databasePath:lab.databasePath,origin:testOrigin,now:()=>wall,schedulerIntervalMs:100000});reopened.server.listen(0,'127.0.0.1');await once(reopened.server,'listening');const address=reopened.server.address();assert.ok(address&&typeof address!=='string');
    const restored=await LabClient.create(`http://127.0.0.1:${address.port}`);Object.assign(restored,{cookie:client.cookie,csrf:client.csrf,runId:client.runId,workstationId:client.workstationId});assert.deepEqual((await restored.request(`/runs/${client.runId}/operations/${original.body.operationId}`)).body,original.body);
    const exported=await restored.request(`/runs/${client.runId}/export`);assert.equal(exported.status,200);assert.deepEqual(exported.body.pendingWork,work);await reopened.close();reopened=undefined;
  }
  const db=new DatabaseSync(lab.databasePath,{readOnly:true});try{assert.equal(db.prepare("SELECT value FROM metadata WHERE key='schema'").get()!.value,'7');assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name='run_work_read'").get());assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check,'ok');assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);}finally{db.close();}
});

import {Authority} from '../../apps/service/src/authority.js';
import {Tenancy} from '../../apps/service/src/tenancy.js';
test('fresh standalone core is schema5 and failed tenant extension rolls back before a valid shared bootstrap',()=>{
  const store=new Store(':memory:');try{
    assert.equal(store.get("SELECT value FROM metadata WHERE key='schema'")!.value,'7');const authority=new Authority(store);const run=authority.create('normal','staff','owned-schema-actor'),before=authority.record(run.runId);
    assert.throws(()=>new Tenancy(store,Date.now,{mode:'dedicated',tenantId:'owned-customer',tenantName:'Owned customer'}),/Deployment identity cannot change/);
    assert.equal(store.get("SELECT value FROM metadata WHERE key='schema'")!.value,'7');assert.equal(store.get("SELECT 1 FROM sqlite_master WHERE name='tenants'"),undefined);assert.deepEqual(authority.record(run.runId),before);
    new Tenancy(store,Date.now);assert.equal(store.get("SELECT value FROM metadata WHERE key='schema'")!.value,'7');assert.ok(store.get('SELECT * FROM run_scopes WHERE run_id=?',run.runId));assert.deepEqual(authority.pending(run.runId),JSON.parse(before.pending));
  }finally{store.close();}
});
