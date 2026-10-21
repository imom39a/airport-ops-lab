// Format5 replacements for the preserved format4 physical mechanics. Public ordering/original assertions remain.
import {materializeLegacyOperationalFixture} from '../support/legacy-operational-fixture.js';
import {Tenancy} from '../../apps/service/src/tenancy.js';
import type {RunWrite} from '../../apps/service/src/run-persistence.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Store} from '../../apps/service/src/store.js';
import {WorkLedger} from '../../apps/service/src/work-ledger.js';
import {RunPersistence} from '../../apps/service/src/run-persistence.js';
import {LEGACY_OPERATIONAL_CORE_SQL,initializeOperationalSchema,inspectOperationalSchema} from '../../apps/service/src/operational-schema.js';
import {acquireWriterLease} from '../../apps/service/src/writer-lease.js';
import {createService} from '../../apps/service/src/server.ts';
import {Authority,type Work} from '../../apps/service/src/authority.js';
function legacy(db:DatabaseSync,version='2'){
 db.exec('PRAGMA foreign_keys=ON;'+LEGACY_OPERATIONAL_CORE_SQL.join(';'));
 db.prepare('INSERT INTO metadata VALUES(?,?)').run('schema',version);
 const state=' {"unknown":{"order":[2,1]},"badBusinessShape":true} ',initial='{"initial":true}',pending=' [{"notAWork":"retained-raw"}] ',clock='{"state":"paused","simulationTime":"2026-10-04T12:00:00.000Z","speed":1}';
 db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run('owned','normal','staff','active',null,1,2,3,7,state,initial,clock,pending);
 db.prepare('INSERT INTO memberships VALUES(?,?,?,?)').run('owned','owned-actor','facilitator',0);
 db.prepare('INSERT INTO receipts VALUES(?,?,?,?,?,?)').run('owned','owned-actor','owned-original','{"preserve":"envelope"}','{"preserve":"receipt"}',4);
 return {state,initial,pending,clock};
}
function logical(db:DatabaseSync){return {schema:db.prepare('SELECT type,name,sql FROM sqlite_master ORDER BY type,name').all(),metadata:db.prepare('SELECT * FROM metadata').all(),runs:db.prepare('SELECT * FROM runs').all(),receipts:db.prepare('SELECT * FROM receipts').all(),memberships:db.prepare('SELECT * FROM memberships').all()};}
for(const version of ['1','2'])test(`version${version} raw text imports atomically without graph/work decoding`,()=>{
 const db=new DatabaseSync(':memory:');try{const before=legacy(db,version),original=db.prepare('SELECT * FROM receipts').all();initializeOperationalSchema(db);assert.equal(inspectOperationalSchema(db).version,'7');const payload=db.prepare('SELECT kind,value FROM run_payloads ORDER BY kind').all();assert.deepEqual(payload.map(r=>[r.kind,r.value]),[['initial',before.initial],['state',before.state]]);assert.deepEqual(db.prepare('SELECT value FROM run_work_read ORDER BY ordinal').all().map(row=>row.value),['{"notAWork":"retained-raw"}']);assert.deepEqual(db.prepare('SELECT * FROM receipts').all(),original);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);initializeOperationalSchema(db);assert.equal(inspectOperationalSchema(db).version,'7');}finally{db.close();}
});
for(const stage of ['create-work','insert-work','stage-runs','stage-payloads','drop-runs','create-runs','copy-runs','create-payloads','copy-payloads','post-shape','publish'])test(`format5 migration ${stage} fault rolls back exact legacy source and originals`,()=>{
 const db=new DatabaseSync(':memory:');try{legacy(db);const before=logical(db),exec=db.exec,prepare=db.prepare;let injected=false;
 db.prepare=function(sql){const statement=Reflect.apply(prepare,this,[sql]);if(stage==='publish'&&sql==="UPDATE metadata SET value='6' WHERE key='schema'"||stage==='insert-work'&&sql.startsWith('INSERT INTO run_work_order')){const run=statement.run;statement.run=function(...args){Reflect.apply(run,this,args);injected=true;throw Error('owned stage refusal');};}return statement;};
 db.exec=function(sql){Reflect.apply(exec,this,[sql]);const matches=stage==='create-work'?sql.startsWith('CREATE TABLE run_work_values'):stage==='stage-runs'?sql.startsWith('CREATE TEMP TABLE owned_run_migration'):stage==='stage-payloads'?sql.startsWith('CREATE TEMP TABLE owned_payload_migration'):stage==='drop-runs'?sql==='DROP TABLE runs':stage==='create-runs'?sql.startsWith('CREATE TABLE runs'):stage==='copy-runs'?sql.startsWith('INSERT INTO runs'):stage==='create-payloads'?sql.startsWith('CREATE TABLE run_payloads'):stage==='copy-payloads'?sql.startsWith('INSERT INTO run_payloads'):stage==='post-shape'?sql.startsWith('DROP TABLE temp.owned_payload_migration'):false;if(matches){injected=true;throw Error('owned stage refusal');}};
 assert.throws(()=>initializeOperationalSchema(db),/owned stage refusal/);assert.equal(injected,true);assert.deepEqual(logical(db),before);
 }finally{db.close();}
});
for(const corrupt of ['missing','extra','orphan'])test(`published5 ${corrupt} payload refuses before startup admission`,()=>{
 const store=new Store(':memory:');try{const authority=new Authority(store),run=authority.create('normal','staff','owned-actor');store.db.exec('PRAGMA foreign_keys=OFF;PRAGMA ignore_check_constraints=ON');if(corrupt==='missing')store.run("DELETE FROM run_work_order WHERE run_id=? AND ordinal=0",run.runId);else store.run('INSERT INTO run_payloads VALUES(?,?,?)',corrupt==='orphan'?'unknown':run.runId,corrupt==='orphan'?'state':'extra','{}');assert.throws(()=>inspectOperationalSchema(store.db),/Unsupported operational schema/);}finally{store.close();}
});
test('serialization errors and missing parent preserve ordering without payload healing',()=>{
 const store=new Store(':memory:');try{const authority=new Authority(store),run=authority.create('normal','staff','owned-actor'),persistence=new RunPersistence(store),before=authority.record(run.runId),pending=authority.pending(run.runId);let called=false;
 const entry={...pending[0]!};Object.defineProperty(entry,'payload',{enumerable:true,get(){called=true;store.run('UPDATE runs SET activity=activity+1 WHERE id=?',run.runId);throw Error('owned serialization refusal');}});
 assert.throws(()=>store.transaction(()=>persistence.write({kind:'pending',id:run.runId,pending:[entry]})),/owned serialization refusal/);assert.equal(called,true);assert.deepEqual(authority.record(run.runId),before);
 store.transaction(()=>{store.run('DELETE FROM memberships WHERE run_id=?',run.runId);store.run('DELETE FROM runs WHERE id=?',run.runId);persistence.write({kind:'pending',id:run.runId,pending:[]});});assert.equal(persistence.read({kind:'record',id:run.runId}),undefined);assert.equal(store.get('SELECT 1 FROM run_payloads WHERE run_id=?',run.runId),undefined);
 }finally{store.close();}
});
test('existing parent missing payload during serialization refuses and rolls back nested SQL',()=>{
 const store=new Store(':memory:');try{const authority=new Authority(store),run=authority.create('normal','staff','owned-actor'),persistence=new RunPersistence(store),before=authority.record(run.runId),pending=authority.pending(run.runId),entry={...pending[0]!};Object.defineProperty(entry,'payload',{enumerable:true,get(){store.run("DELETE FROM run_work_order WHERE run_id=? AND ordinal=0",run.runId);return pending[0]!.payload;}});assert.throws(()=>store.transaction(()=>persistence.write({kind:'pending',id:run.runId,pending:[entry]})),/Unsupported (operational payload|WorkLedger record)/);assert.deepEqual(authority.record(run.runId),before);}finally{store.close();}
});
test('second service writer lease refuses legacy migration before source changes',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'owned-v4-lease-')),path=join(directory,'owned.sqlite');let release:(()=>void)|undefined;try{const db=new DatabaseSync(path);legacy(db);const before=logical(db);db.close();release=acquireWriterLease(path);await assert.rejects(createService({databasePath:path}),/Another authority process owns/);const after=new DatabaseSync(path,{readOnly:true});try{assert.deepEqual(logical(after),before);}finally{after.close();}}finally{release?.();await rm(directory,{recursive:true,force:true});}
});

test('demanded undefined JSON encoding refuses before missing-parent no-op and preserves rollback',()=>{
 const store=new Store(':memory:');try{const authority=new Authority(store),run=authority.create('normal','staff','owned-actor'),persistence=new RunPersistence(store),before=authority.record(run.runId);const pending=Object.assign(authority.pending(run.runId),{toJSON(){store.run('UPDATE runs SET activity=activity+7 WHERE id=?',run.runId);return undefined;}});assert.throws(()=>store.transaction(()=>persistence.write({kind:'pending',id:run.runId,pending})),TypeError);assert.deepEqual(authority.record(run.runId),before);const absent=Object.assign([],{toJSON(){return undefined;}});assert.throws(()=>store.transaction(()=>persistence.write({kind:'pending',id:'absent',pending:absent})),TypeError);assert.equal(persistence.read({kind:'record',id:'absent'}),undefined);}finally{store.close();}
});

test('orphan-only singular reads and filtered record scans refuse rather than hide corruption',()=>{
 const store=new Store(':memory:');try{const persistence=new RunPersistence(store);store.db.exec('PRAGMA foreign_keys=OFF');store.run("INSERT INTO run_payloads VALUES('orphan','state','{}')");for(const kind of ['metadata','clock','snapshot','state','initial','pending','record'] satisfies Array<'metadata'|'clock'|'snapshot'|'state'|'initial'|'pending'|'record'>)assert.throws(()=>persistence.read({kind,id:'orphan'}),/Unsupported operational payload/);assert.throws(()=>persistence.read({kind:'records',status:'all'}),/Unsupported operational payload/);assert.throws(()=>persistence.read({kind:'records',status:'active'}),/Unsupported operational payload/);assert.equal(persistence.read({kind:'pending',id:'truly-missing'}),undefined);}finally{store.close();}
});

test('every run read demand retains empty and raw ordered pending inventories',()=>{
 const store=new Store(':memory:');try{
  const authority=new Authority(store,()=>1),run=authority.create('normal','staff','owned-read'),persistence=new RunPersistence(store);
  const demands=['metadata','clock','snapshot','state','initial','pending','record'] as const;
  for(const raw of ['[]','[{"unknown":1e400,"negative":-0,"nested":{"z":2,"a":1}},{"unknown":1e400,"negative":-0,"nested":{"z":2,"a":1}}]']){
   store.transaction(()=>new WorkLedger(store).publish({kind:'import-all',runId:run.runId,encoded:raw}));
   for(const kind of demands)assert.ok(persistence.read({kind,id:run.runId}),kind);
   assert.equal(persistence.read({kind:'pending',id:run.runId})!.pending,raw);
   assert.equal(persistence.read({kind:'record',id:run.runId})!.pending,raw);
   for(const status of ['all','active'] as const){const rows=persistence.read({kind:'records',status});assert.equal(rows.length,1);assert.equal(rows[0]!.id,run.runId);assert.equal(rows[0]!.pending,raw);}
   assert.deepEqual(authority.pending(run.runId),JSON.parse(raw));
  }
 }finally{store.close();}
});

test('every run read demand refuses physical inventory corruption without healing',async t=>{
 for(const corrupt of ['count-low','count-high','count-type','ordinal-gap','ordinal-type','missing-value','extra-value','wrong-run','value-type'] as const)await t.test(corrupt,()=>{
  const store=new Store(':memory:');try{
   const authority=new Authority(store,()=>1),run=authority.create('normal','staff','owned-read'),persistence=new RunPersistence(store);
   store.transaction(()=>new WorkLedger(store).publish({kind:'import-all',runId:run.runId,encoded:'[{"unknown":"first"},{"unknown":"second"}]'}));
   store.db.exec('PRAGMA foreign_keys=OFF;PRAGMA ignore_check_constraints=ON');
   if(corrupt==='count-low')store.run('UPDATE runs SET work_count=1 WHERE id=?',run.runId);
   else if(corrupt==='count-high')store.run('UPDATE runs SET work_count=3 WHERE id=?',run.runId);
   else if(corrupt==='count-type')store.run("UPDATE runs SET work_count='unknown' WHERE id=?",run.runId);
   else if(corrupt==='ordinal-gap')store.run('UPDATE run_work_order SET ordinal=4 WHERE run_id=? AND ordinal=1',run.runId);
   else if(corrupt==='ordinal-type')store.run("UPDATE run_work_order SET ordinal='unknown' WHERE run_id=? AND ordinal=1",run.runId);
   else if(corrupt==='missing-value')store.run('DELETE FROM run_work_values WHERE occurrence=(SELECT occurrence FROM run_work_order WHERE run_id=? AND ordinal=1)',run.runId);
   else if(corrupt==='extra-value')store.run("INSERT INTO run_work_values(run_id,value) VALUES(?,'{}')",run.runId);
   else if(corrupt==='wrong-run')store.run("UPDATE run_work_values SET run_id='unknown-parent' WHERE occurrence=(SELECT occurrence FROM run_work_order WHERE run_id=? AND ordinal=1)",run.runId);
   else store.run('UPDATE run_work_values SET value=? WHERE occurrence=(SELECT occurrence FROM run_work_order WHERE run_id=? AND ordinal=1)',Buffer.from('{}'),run.runId);
   const inventory=()=>({runs:store.all('SELECT id,work_count FROM runs ORDER BY id'),order:store.all('SELECT * FROM run_work_order ORDER BY run_id,ordinal'),values:store.all('SELECT occurrence,run_id,value FROM run_work_values ORDER BY occurrence')});
   const before=inventory();
   const exactError=(message:string)=>(error:unknown)=>error instanceof Error&&error.constructor===Error&&error.message===message;
   for(const kind of ['metadata','clock','snapshot','state','initial','pending','record'] as const)assert.throws(()=>persistence.read({kind,id:run.runId}),exactError('Unsupported operational payload.'),kind);
   for(const status of ['all','active'] as const)assert.throws(()=>persistence.read({kind:'records',status}),exactError(corrupt==='wrong-run'?'Unsupported WorkLedger record.':'Unsupported operational payload.'),status);
   assert.deepEqual(inventory(),before);
  }finally{store.close();}
 });
});

test('valid reentrant pending replacement remains visible and outer serialized value wins',()=>{
 const store=new Store(':memory:');try{const authority=new Authority(store),run=authority.create('normal','staff','owned-actor'),persistence=new RunPersistence(store),original=authority.pending(run.runId),changed=original.map((w,i)=>i?w:{...w,payload:{...w.payload,probe:'nested'}});const pending=Object.assign([...original],{toJSON(){store.transaction(()=>persistence.write({kind:'pending',id:run.runId,pending:changed}));assert.deepEqual(authority.pending(run.runId),changed);return original;}});store.transaction(()=>persistence.write({kind:'pending',id:run.runId,pending}));assert.deepEqual(authority.pending(run.runId),original);}finally{store.close();}
});


test('physical legacy migration remains committed when the separate tenant bootstrap refuses',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'owned-v4-tenant-')),source=join(directory,'source4.sqlite'),legacyPath=join(directory,'legacy1.sqlite');let store:Store|undefined;
 try{store=new Store(source);const authority=new Authority(store),run=authority.create('normal','staff','owned-actor');const before=authority.record(run.runId);store.close();store=undefined;materializeLegacyOperationalFixture(source,legacyPath,'1');store=new Store(legacyPath);assert.equal(inspectOperationalSchema(store.db).version,'7');assert.throws(()=>new Tenancy(store!,Date.now,{mode:'dedicated',tenantId:'owned-customer',tenantName:'Owned customer'}),/Deployment identity cannot change/);assert.equal(inspectOperationalSchema(store.db).version,'7');assert.equal(store.get("SELECT 1 FROM sqlite_master WHERE name='tenants'"),undefined);assert.deepEqual(new RunPersistence(store).read({kind:'record',id:run.runId}),before);new Tenancy(store,Date.now);assert.ok(store.get('SELECT 1 FROM run_scopes WHERE run_id=?',run.runId));assert.equal(inspectOperationalSchema(store.db).version,'7');}
 finally{store?.close();await rm(directory,{recursive:true,force:true});}
});

test('create retains primitive target and state then initial then clock then seed serialization',()=>{
 const store=new Store(':memory:');try{const authority=new Authority(store),run=authority.create('normal','staff','owned-actor'),snapshot=authority.snapshot(run.runId),trace:string[]=[],meta:Extract<RunWrite,{kind:'create'}>['run']={id:'new-owned',preset:'normal',kind:'staff',status:'active',created:1,activity:1,retained_until:2};const state=Object.assign({...snapshot.state},{toJSON(){trace.push('state');meta.id='changed-during-serialization';return snapshot.state;}}),clock=Object.assign({...snapshot.clock},{toJSON(){trace.push('clock');return snapshot.clock;}});store.transaction(()=>new RunPersistence(store).write({kind:'create',run:meta,state,clock,seedPending(){trace.push('seed');return Object.assign([],{toJSON(){trace.push('pending');return [];}});}}));assert.deepEqual(trace,['state','state','clock','seed','pending']);assert.ok(new RunPersistence(store).read({kind:'record',id:'new-owned'}));assert.equal(new RunPersistence(store).read({kind:'record',id:'changed-during-serialization'}),undefined);}finally{store.close();}
});

test('supported additive noncore views do not become a blanket schema refusal',()=>{
 const store=new Store(':memory:');try{store.db.exec('CREATE TABLE owned_additive(value TEXT);CREATE VIEW owned_additive_view AS SELECT value FROM owned_additive');assert.equal(inspectOperationalSchema(store.db).version,'7');}finally{store.close();}
});


test('reentrant parent deletion keeps the original later receipt FK refusal and atomic rollback',()=>{
 const store=new Store(':memory:');try{const authority=new Authority(store),run=authority.create('normal','staff','owned-actor'),persistence=new RunPersistence(store),before=authority.record(run.runId),pending=Object.assign([],{toJSON(){store.run('DELETE FROM runs WHERE id=?',run.runId);return [];}});assert.throws(()=>store.transaction(()=>{persistence.write({kind:'pending',id:run.runId,pending});store.run('INSERT INTO receipts VALUES(?,?,?,?,?,?)',run.runId,'owned','owned-original','{}','{}',1);}),/FOREIGN KEY constraint failed/);assert.deepEqual(authority.record(run.runId),before);assert.equal(store.get('SELECT 1 FROM receipts WHERE operation_id=?','owned-original'),undefined);}finally{store.close();}
});

test('fresh initialization publication fault rolls back every new physical table',()=>{
 const db=new DatabaseSync(':memory:');try{const prepare=db.prepare;let injected=false;db.prepare=function(sql){const statement=Reflect.apply(prepare,this,[sql]);if(sql==="INSERT INTO metadata VALUES('schema','7')"){const run=statement.run;statement.run=function(...args){Reflect.apply(run,this,args);injected=true;throw Error('owned fresh publication refusal');};}return statement;};assert.throws(()=>initializeOperationalSchema(db),/owned fresh publication refusal/);assert.equal(injected,true);assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE name NOT GLOB 'sqlite_*'").all(),[]);}finally{db.close();}
});


function archiveAtomicFixture(){
 const store=new Store(':memory:'),events:string[]=[],actor='owned-archive-actor';
 const authority=new Authority(store,()=>Date.parse('2026-10-04T12:00:00.000Z'),()=>events.push('log'));
 try{
  const id=authority.create('normal','staff',actor).runId;
  const registration=authority.snapshot(id),workstation={id:'owned-archive-desk',mode:'lobby' as const,station:'JFK',deviceIds:registration.state.devices.filter(device=>device.type!=='reader'&&!device.workstationId).map(device=>device.id)};
  registration.state.workstations.push(workstation);
  store.transaction(()=>{
   store.run('INSERT INTO workstations(id,run_id,actor_id,mode,reader_id) VALUES(?,?,?,?,?)',workstation.id,id,actor,workstation.mode,null);
   authority.save(id,registration.state,registration.clock,authority.pending(id),'workstation.registered','00000000-0000-4000-8000-000000000070',{updates:[{collection:'workstations',entity:workstation}],tombstones:[]});
  });
  authority.onCommit(id);
  const envelope={command:'failNextOutput' as const,operationId:'00000000-0000-4000-8000-000000000071',workstationId:workstation.id,payload:{deviceId:'lobby-pass-1'},expected:{}};
  const original=authority.operational(id,actor,'facilitator',envelope);
  assert.equal(original.outcome.status,'committed',JSON.stringify(original.outcome).slice(0,512));
  const terminal:Work={id:'retired-first',kind:'print',dueTime:'2026-10-04T12:00:00.000Z',timeBasis:'simulation',order:1,status:'done',attempt:0,operationId:'00000000-0000-4000-8000-000000000072',payload:{printJobId:'owned-archive-no-job'},workstationId:'simulator'};
  const retainedFirst:Work={...terminal,id:'retained-first',dueTime:'2026-10-05T12:00:00.000Z',order:2,status:'pending',operationId:'00000000-0000-4000-8000-000000000073'};
  const retainedSecond:Work={...retainedFirst,id:'retained-second',order:3,operationId:'00000000-0000-4000-8000-000000000074'};
  const retainedThird:Work={...retainedFirst,id:'retained-third',order:4,operationId:'00000000-0000-4000-8000-000000000075'};
  const retained:[Work,Work,Work]=[retainedFirst,retainedSecond,retainedThird];
  const initial=[terminal,...retained],persistence=new RunPersistence(store);
  store.transaction(()=>persistence.write({kind:'pending',id,pending:initial}));
  const beforeSnapshot=authority.snapshot(id),beforeRecord=authority.record(id),beforeRows=store.all('SELECT ordinal,value FROM run_work_read WHERE run_id=? ORDER BY ordinal',id),beforeJournal=store.all('SELECT * FROM journal WHERE run_id=? ORDER BY sequence',id);
  events.length=0;
  return {store,authority,events,actor,id,envelope,original,terminal,retained,initial,persistence,beforeRecord,beforeSnapshot,beforeRows,beforeJournal};
 }catch(error){store.close();throw error;}
}

function invokeArchiveEntry(entry:'authority'|'persistence'|'ledger',f:ReturnType<typeof archiveAtomicFixture>){
 const {authority,id,retained}=f;
 if(entry==='authority')return authority.saveArchiveRetirement(id,f.beforeSnapshot.state,f.beforeSnapshot.clock,retained,{updates:[],tombstones:[]});
 if(entry==='persistence')return f.persistence.writeArchiveRetirement({kind:'operation',id,state:f.beforeSnapshot.state,clock:f.beforeSnapshot.clock,pending:retained,sequence:f.beforeRecord.sequence+1});
 return new WorkLedger(f.store).publishArchiveRetirement(id,JSON.stringify(retained));
}

test('archive retirement owns its rollback boundary',{timeout:5000},()=>{
 for(const scenario of ['success','caught','uncaught'] as const){
  const f=archiveAtomicFixture(),{store,authority,events,actor,id,envelope,original,terminal,retained,persistence}=f;
  const before=f.beforeSnapshot,beforeRecord=f.beforeRecord,beforeJournal=f.beforeJournal,[retainedFirst,retainedSecond,retainedThird]=retained,sentinel=new Error('owned late archive persistence refusal');
  let unsubscribe:()=>void=()=>{};
  try{
   unsubscribe=store.onCommit(()=>events.push('notify'));
   authority.onCommit=()=>events.push('archive-commit');
   authority.onPersistedState=(savedId,state,simulationTime)=>{
    assert.equal(savedId,id);assert.deepEqual(state,before.state);assert.equal(simulationTime,before.clock.simulationTime);
    // A supported late hook observes the complete new pending sequence before
    // it refuses; no SQL implementation or statement-count oracle is mocked.
    assert.deepEqual(authority.pending(id),retained);
    assert.equal(store.get<{record:string}>('SELECT record FROM historical_work WHERE run_id=? AND work_id=?',id,terminal.id)!.record,JSON.stringify(terminal));
    assert.deepEqual(authority.lookup(id,actor,envelope.operationId),original);
    events.push('persisted');
    if(scenario!=='success'){
     store.afterCommit(()=>events.push('discarded-inner-callback'));
     store.afterCommitSnapshot('discarded-archive',()=>{events.push('discarded-inner-capture');return {retained:3};},()=>events.push('discarded-inner-notify'));
     throw sentinel;
    }
   };
   if(scenario==='success'){
    authority.archives.maintain(authority,id);
    assert.deepEqual(authority.pending(id),retained);
    assert.equal(persistence.read({kind:'pending',id})!.pending,JSON.stringify(retained));
    assert.deepEqual(authority.snapshot(id),{...before,cursor:{runId:id,sequence:before.cursor.sequence+1}});
    const history=store.get<{flight_id:string;record:string}>('SELECT flight_id,record FROM historical_work WHERE run_id=? AND work_id=?',id,terminal.id)!;
    assert.deepEqual({flightId:history.flight_id,work:JSON.parse(history.record)},{flightId:'',work:terminal});
    const journal=store.all<{event:string}>('SELECT event FROM journal WHERE run_id=? ORDER BY sequence',id);
    assert.equal(journal.length,beforeJournal.length+1);assert.equal(JSON.parse(journal.at(-1)!.event).outcome.code,'HISTORY_RETAINED');
    assert.deepEqual(events,['persisted','log','archive-commit','notify']);
   }else{
    const operation=()=>store.transaction(()=>{
     store.run('UPDATE runs SET activity=activity+7 WHERE id=?',id);
     store.afterCommit(()=>events.push('outer-commit'));
     store.afterCommitSnapshot('outer-activity',()=>{events.push('outer-capture');return {activity:store.get<{activity:number}>('SELECT activity FROM runs WHERE id=?',id)!.activity};},value=>{assert.equal(value?.activity,beforeRecord.activity+7);events.push('outer-snapshot-notify');});
     if(scenario==='caught'){
      assert.throws(()=>authority.archives.maintain(authority,id),error=>error===sentinel);events.push('caught');
      assert.deepEqual(authority.snapshot(id),before);assert.deepEqual(authority.pending(id),[terminal,retainedFirst,retainedSecond,retainedThird]);
      assert.equal(store.get('SELECT record FROM historical_work WHERE run_id=? AND work_id=?',id,terminal.id),undefined);
      assert.deepEqual(events,['persisted','caught']);
     }else authority.archives.maintain(authority,id);
    });
    if(scenario==='caught'){
     operation();assert.deepEqual(authority.record(id),{...beforeRecord,activity:beforeRecord.activity+7});
     assert.deepEqual(events,['persisted','caught','outer-capture','outer-commit','outer-snapshot-notify','notify']);
    }else{
     assert.throws(operation,error=>error===sentinel);assert.deepEqual(authority.record(id),beforeRecord);assert.deepEqual(events,['persisted']);
    }
    assert.deepEqual(authority.snapshot(id),before);assert.deepEqual(store.all('SELECT * FROM journal WHERE run_id=? ORDER BY sequence',id),beforeJournal);
    assert.equal(store.get('SELECT record FROM historical_work WHERE run_id=? AND work_id=?',id,terminal.id),undefined);
   }
   assert.deepEqual(authority.lookup(id,actor,envelope.operationId),original);
   assert.deepEqual(authority.existing(id,actor,envelope),original);
  }finally{unsubscribe();store.close();}
 }
});


for(const entry of ['authority','persistence','ledger'] as const)test(`archive atomic direct ${entry} preserves success and owns caught and uncaught rollback`,{timeout:5000},()=>{
 for(const scenario of ['success','direct-refusal','caught','uncaught'] as const){
  const f=archiveAtomicFixture(),{store,authority,id,retained,events}=f,sentinel=new Error('owned late archive row-state refusal'),run=store.run;
  const unsubscribe=store.onCommit(()=>events.push('notify'));
  authority.onPersistedState=()=>events.push('persisted');
  const invoke=()=>invokeArchiveEntry(entry,f);
  try{
   if(scenario!=='success'){
    // A data-state fault after the real public write has taken effect. No SQL
    // shape, statement count, scalar registry, private branch or batch count oracle.
    store.run=function(sql,...args){
     const result=Reflect.apply(run,this,[sql,...args]);
     if(this.get<{value:string}>('SELECT value FROM run_work_read WHERE run_id=? AND ordinal=?',id,2)?.value===JSON.stringify(retained[2])){
      events.push('late-row-state');this.afterCommit(()=>events.push('discarded-inner'));
      throw sentinel;
     }
     return result;
    };
   }
   if(scenario==='success'){
    invoke();
    assert.deepEqual(authority.pending(id),retained);
    assert.deepEqual(store.all<{value:string}>('SELECT value FROM run_work_read WHERE run_id=? ORDER BY ordinal',id).map(row=>row.value),retained.map(work=>JSON.stringify(work)));
    assert.deepEqual(events,entry==='authority'?['persisted','log','notify']:['notify']);
   }else if(scenario==='direct-refusal'){
    assert.throws(invoke,error=>error===sentinel);
    assert.deepEqual(authority.record(id),f.beforeRecord);
    assert.deepEqual(store.all('SELECT ordinal,value FROM run_work_read WHERE run_id=? ORDER BY ordinal',id),f.beforeRows);
    assert.deepEqual(authority.snapshot(id),f.beforeSnapshot);
    assert.deepEqual(store.all('SELECT * FROM journal WHERE run_id=? ORDER BY sequence',id),f.beforeJournal);
    assert.deepEqual(events,['late-row-state']);
   }else{
    const outer=()=>store.transaction(()=>{
     store.run('UPDATE runs SET activity=activity+7 WHERE id=?',id);
     store.afterCommit(()=>events.push('outer-commit'));
     store.afterCommitSnapshot('direct-outer',()=>{events.push('outer-capture');return {activity:store.get<{activity:number}>('SELECT activity FROM runs WHERE id=?',id)!.activity};},value=>{assert.equal(value?.activity,f.beforeRecord.activity+7);events.push('outer-notify');});
     if(scenario==='caught'){
      assert.throws(invoke,error=>error===sentinel);events.push('caught');
      assert.deepEqual(store.all('SELECT ordinal,value FROM run_work_read WHERE run_id=? ORDER BY ordinal',id),f.beforeRows);
      assert.deepEqual(authority.snapshot(id),f.beforeSnapshot);
      assert.deepEqual(store.all('SELECT * FROM journal WHERE run_id=? ORDER BY sequence',id),f.beforeJournal);
     }else invoke();
    });
    if(scenario==='caught'){
     outer();assert.deepEqual(authority.record(id),{...f.beforeRecord,activity:f.beforeRecord.activity+7});
     assert.deepEqual(events,['late-row-state','caught','outer-capture','outer-commit','outer-notify','notify']);
    }else{
     assert.throws(outer,error=>error===sentinel);assert.deepEqual(authority.record(id),f.beforeRecord);assert.deepEqual(events,['late-row-state']);
    }
    assert.deepEqual(store.all('SELECT ordinal,value FROM run_work_read WHERE run_id=? ORDER BY ordinal',id),f.beforeRows);
    assert.deepEqual(authority.snapshot(id),f.beforeSnapshot);
    assert.deepEqual(store.all('SELECT * FROM journal WHERE run_id=? ORDER BY sequence',id),f.beforeJournal);
   }
   assert.deepEqual(authority.lookup(id,f.actor,f.envelope.operationId),f.original);
   assert.deepEqual(authority.existing(id,f.actor,f.envelope),f.original);
  }finally{store.run=run;unsubscribe();store.close();}
 }
});

test('ordinary whole import retains its caught late-write prefix and original',{timeout:5000},()=>{
 const f=archiveAtomicFixture(),{store,authority,id,retained,events}=f,sentinel=new Error('owned ordinary second-row refusal'),run=store.run;
 const unsubscribe=store.onCommit(()=>events.push('notify'));
 try{
  store.run=function(sql,...args){
   const result=Reflect.apply(run,this,[sql,...args]);
   if(this.get<{value:string}>('SELECT value FROM run_work_read WHERE run_id=? AND ordinal=?',id,1)?.value===JSON.stringify(retained[1]))throw sentinel;
   return result;
  };
  store.transaction(()=>{
   store.run('UPDATE runs SET activity=activity+7 WHERE id=?',id);
   assert.throws(()=>new WorkLedger(store).publish({kind:'import-all',runId:id,encoded:JSON.stringify(retained)}),error=>error===sentinel);
   // The first two writes survive the caller's catch; later rows/count remain.
   assert.deepEqual(store.all<{value:string}>('SELECT value FROM run_work_read WHERE run_id=? ORDER BY ordinal',id).map(row=>row.value),[retained[0],retained[1],retained[1],retained[2]].map(work=>JSON.stringify(work)));
   assert.equal(store.get<{work_count:number}>('SELECT work_count FROM runs WHERE id=?',id)!.work_count,4);
   store.afterCommit(()=>events.push('outer-commit'));
  });
  assert.equal(authority.record(id).activity,f.beforeRecord.activity+7);
  assert.deepEqual(authority.pending(id),[retained[0],retained[1],retained[1],retained[2]]);
  assert.deepEqual(events,['outer-commit','notify']);
  assert.deepEqual(authority.lookup(id,f.actor,f.envelope.operationId),f.original);
  assert.deepEqual(authority.existing(id,f.actor,f.envelope),f.original);
 }finally{store.run=run;unsubscribe();store.close();}
});

for(const entry of ['authority','persistence','ledger'] as const)test(`archive direct ${entry} caught refusal with no earlier outer write retains notification semantics`,{timeout:5000},()=>{
 const f=archiveAtomicFixture(),{store,authority,id,retained,events}=f,run=store.run,sentinel=new Error('owned zero-earlier-write late refusal');
 const unsubscribe=store.onCommit(()=>events.push('notify'));
 const refuse=()=>{events.push('late');store.afterCommit(()=>events.push('discarded-inner'));throw sentinel;};
 const invoke=()=>invokeArchiveEntry(entry,f);
 try{
  if(entry==='authority')authority.onPersistedState=()=>{assert.deepEqual(authority.pending(id),retained);refuse();};
  else store.run=function(sql,...args){
   const value=Reflect.apply(run,this,[sql,...args]);
   if(this.get<{value:string}>('SELECT value FROM run_work_read WHERE run_id=? AND ordinal=?',id,2)?.value===JSON.stringify(retained[2]))refuse();
   return value;
  };
  store.transaction(()=>{
   // No earlier outer DML. Actual inner native writes happened before the
   // injected refusal; rolling them back does not subtract total_changes.
   assert.throws(invoke,error=>error===sentinel);events.push('caught');
   assert.deepEqual(store.all('SELECT ordinal,value FROM run_work_read WHERE run_id=? ORDER BY ordinal',id),f.beforeRows);
   assert.deepEqual(authority.record(id),f.beforeRecord);
   store.afterCommit(()=>events.push('outer-commit'));
  });
  assert.deepEqual(authority.record(id),f.beforeRecord);
  assert.deepEqual(authority.snapshot(id),f.beforeSnapshot);
  assert.deepEqual(store.all('SELECT * FROM journal WHERE run_id=? ORDER BY sequence',id),f.beforeJournal);
  assert.deepEqual(events,['late','caught','outer-commit','notify']);
  assert.deepEqual(authority.lookup(id,f.actor,f.envelope.operationId),f.original);
  assert.deepEqual(authority.existing(id,f.actor,f.envelope),f.original);
 }finally{store.run=run;unsubscribe();store.close();}
});

test('ordinary caught whole-import prefix without earlier outer write still notifies',{timeout:5000},()=>{
 const f=archiveAtomicFixture(),{store,authority,id,retained,events}=f,run=store.run,sentinel=new Error('owned zero-earlier ordinary prefix refusal');
 const unsubscribe=store.onCommit(()=>events.push('notify'));
 try{
  store.run=function(sql,...args){
   const value=Reflect.apply(run,this,[sql,...args]);
   if(this.get<{value:string}>('SELECT value FROM run_work_read WHERE run_id=? AND ordinal=?',id,1)?.value===JSON.stringify(retained[1]))throw sentinel;
   return value;
  };
  store.transaction(()=>{
   assert.throws(()=>new WorkLedger(store).publish({kind:'import-all',runId:id,encoded:JSON.stringify(retained)}),error=>error===sentinel);
   assert.deepEqual(store.all<{value:string}>('SELECT value FROM run_work_read WHERE run_id=? ORDER BY ordinal',id).map(row=>row.value),[retained[0],retained[1],retained[1],retained[2]].map(work=>JSON.stringify(work)));
   assert.equal(store.get<{work_count:number}>('SELECT work_count FROM runs WHERE id=?',id)!.work_count,4);
   store.afterCommit(()=>events.push('outer-commit'));
  });
  assert.equal(authority.record(id).activity,f.beforeRecord.activity);
  assert.deepEqual(authority.pending(id),[retained[0],retained[1],retained[1],retained[2]]);
  assert.deepEqual(events,['outer-commit','notify']);
  assert.deepEqual(authority.lookup(id,f.actor,f.envelope.operationId),f.original);
  assert.deepEqual(authority.existing(id,f.actor,f.envelope),f.original);
 }finally{store.run=run;unsubscribe();store.close();}
});

test('full pending serialization preserves getter order and late refusal stages',()=>{
 const store=new Store(':memory:');try{
  const authority=new Authority(store,()=>1),run=authority.create('normal','staff','owned-native-producer'),persistence=new RunPersistence(store),pending=authority.pending(run.runId),native=JSON.stringify,trace:string[]=[],wrong=new Error('pending was read before native callee lookup');
  const source=Object.assign([...pending],{toJSON(){trace.push('toJSON');JSON.stringify=native;return pending;}});
  const change:Extract<RunWrite,{kind:'pending'}>={kind:'pending',id:run.runId,pending:source};
  Object.defineProperty(change,'pending',{get(){trace.push('pending');JSON.stringify=()=>{throw wrong;};return source;}});
  try{store.transaction(()=>persistence.write(change));}finally{JSON.stringify=native;}
  assert.deepEqual(trace,['pending','toJSON']);assert.deepEqual(authority.pending(run.runId),pending);
  const sentinel=new Error('owned pending getter refusal'),before=authority.record(run.runId),refused:Extract<RunWrite,{kind:'pending'}>={kind:'pending',id:run.runId,pending:[]};
  Object.defineProperty(refused,'pending',{get(){throw sentinel;}});assert.throws(()=>persistence.write(refused),error=>error===sentinel);assert.deepEqual(authority.record(run.runId),before);
  const nonarray=Object.assign([],{toJSON(){store.run('UPDATE runs SET activity=activity+2 WHERE id=?',run.runId);return {not:'array'};}});
  assert.throws(()=>persistence.write({kind:'pending',id:run.runId,pending:nonarray}),error=>error instanceof Error&&error.constructor===Error&&error.message==='Unsupported WorkLedger record.');
  assert.equal(authority.record(run.runId).activity,before.activity+2);assert.deepEqual(authority.pending(run.runId),pending);
  assert.doesNotThrow(()=>persistence.write({kind:'pending',id:'owned-missing-native-producer',pending:Object.assign([],{toJSON(){return {not:'array'};}})}));
  assert.equal(persistence.read({kind:'record',id:'owned-missing-native-producer'}),undefined);
 }finally{store.close();}
});


test('run read admission preserves balanced corruption and status isolation',()=>{
 const store=new Store(':memory:');try{
  const authority=new Authority(store,()=>1),persistence=new RunPersistence(store),ledger=new WorkLedger(store);
  const selected=authority.create('normal','staff','owned-selected-reader'),excluded=authority.create('normal','staff','owned-excluded-reader');
  const raw='[{"unknown":"first"},{"unknown":"second"}]';
  store.transaction(()=>{for(const runId of [selected.runId,excluded.runId])ledger.publish({kind:'import-all',runId,encoded:raw});store.run("UPDATE runs SET status='expired' WHERE id=?",excluded.runId);});
  store.db.exec('PRAGMA foreign_keys=OFF');
  store.run('DELETE FROM run_work_values WHERE occurrence=(SELECT occurrence FROM run_work_order WHERE run_id=? AND ordinal=1)',excluded.runId);
  store.run("INSERT INTO run_work_values(run_id,value) VALUES(?,'{}')",excluded.runId);
  const inventory=()=>({runs:store.all('SELECT id,status,work_count FROM runs ORDER BY id'),order:store.all('SELECT * FROM run_work_order ORDER BY run_id,ordinal'),values:store.all('SELECT occurrence,run_id,value FROM run_work_values ORDER BY occurrence')});
  const exactError=(message:string)=>(error:unknown)=>error instanceof Error&&error.constructor===Error&&error.message===message;
  const before=inventory();let notifications=0;const unsubscribe=store.onCommit(()=>{notifications++;});
  try{
   for(const kind of ['metadata','clock','snapshot','state','initial','pending','record'] as const){
    assert.throws(()=>persistence.read({kind,id:excluded.runId}),exactError('Unsupported operational payload.'),kind);
    assert.ok(persistence.read({kind,id:selected.runId}),kind);
   }
   assert.equal(persistence.read({kind:'record',id:selected.runId})!.pending,raw);
   for(const status of ['all','expired'] as const)assert.throws(()=>persistence.read({kind:'records',status}),exactError('Unsupported operational payload.'),status);
   const active=persistence.read({kind:'records',status:'active'});assert.deepEqual(active.map(row=>({id:row.id,pending:row.pending})),[{id:selected.runId,pending:raw}]);
   assert.deepEqual(inventory(),before);assert.equal(notifications,0);
  }finally{unsubscribe();}
  // A global work orphan still takes priority over a filter that excludes its run.
  store.run("UPDATE run_work_values SET run_id='owned-unparented-reader' WHERE run_id=?",excluded.runId);
  const orphaned=inventory();const stop=store.onCommit(()=>{notifications++;});
  try{
   for(const status of ['all','active','expired'] as const)assert.throws(()=>persistence.read({kind:'records',status}),exactError('Unsupported WorkLedger record.'),status);
   assert.equal(persistence.read({kind:'pending',id:selected.runId})!.pending,raw);
   assert.deepEqual(inventory(),orphaned);assert.equal(notifications,0);
  }finally{stop();}
 }finally{store.close();}
});


test('capture retains third demand getter effects and earlier census refusal',()=>{
 for(const scenario of ['write','same-error','native-binding','census-first'] as const){
  const store=new Store(':memory:');try{
   const authority=new Authority(store,()=>1),ledger=new WorkLedger(store),left=authority.create('normal','staff','owned-third-getter-left'),right=authority.create('normal','staff','owned-third-getter-right');
   const leftRaw='[{"scope":"left","unknown":1e400},{"scope":"left","negative":-0}]',rightRaw='[{"scope":"right","id":"duplicate"},{"scope":"right","id":"duplicate"},{"scope":"right","unknown":true}]';
   store.transaction(()=>{ledger.publish({kind:'import-all',runId:left.runId,encoded:leftRaw});ledger.publish({kind:'import-all',runId:right.runId,encoded:rightRaw});});
   assert.equal(ledger.capture({kind:'public-all',runId:left.runId})!.raw,leftRaw);assert.equal(ledger.capture({kind:'public-all',runId:right.runId})!.raw,rightRaw);
   if(scenario==='census-first')store.run("INSERT INTO run_work_values(run_id,value) VALUES(?,'{}')",left.runId);
   const inventory=()=>({runs:store.all('SELECT id,activity,work_count FROM runs ORDER BY id'),order:store.all('SELECT * FROM run_work_order ORDER BY run_id,ordinal'),values:store.all('SELECT occurrence,run_id,value FROM run_work_values ORDER BY occurrence')});
   const before=inventory(),activity=store.get<{activity:number}>('SELECT activity FROM runs WHERE id=?',right.runId)!.activity,sentinel=new Error('owned third demand getter failure');let reads=0,notifications=0;
   const stop=store.onCommit(()=>{notifications++;}),demand={kind:'public-all' as const,runId:left.runId};
   Object.defineProperty(demand,'runId',{get(){
    if(++reads===3){store.run('UPDATE runs SET activity=activity+1 WHERE id=?',right.runId);if(scenario==='same-error'||scenario==='census-first')throw sentinel;if(scenario==='native-binding')return undefined;return right.runId;}
    return left.runId;
   }});
   try{
    if(scenario==='write'){
     const captured=ledger.capture(demand)!;assert.equal(captured.mode,'legacy');assert.equal(captured.count,2);assert.equal(captured.raw,leftRaw);
     assert.equal(ledger.capture({kind:'public-all',runId:right.runId})!.raw,rightRaw);
     assert.equal(store.get<{activity:number}>('SELECT activity FROM runs WHERE id=?',right.runId)!.activity,activity+1);
     before.runs.find(row=>row.id===right.runId)!.activity=activity+1;assert.deepEqual(inventory(),before);assert.equal(notifications,1);
    }else{
     if(scenario==='same-error')assert.throws(()=>ledger.capture(demand),error=>error===sentinel);
     else if(scenario==='native-binding')assert.throws(()=>ledger.capture(demand),error=>error instanceof TypeError&&error.message==='Provided value cannot be bound to SQLite parameter 1.'&&Object.getOwnPropertyDescriptor(error,'code')?.value==='ERR_INVALID_ARG_TYPE');
     else assert.throws(()=>ledger.capture(demand),error=>error instanceof Error&&error.constructor===Error&&error.message==='Unsupported WorkLedger record.');
     assert.deepEqual(inventory(),before);assert.equal(notifications,scenario==='census-first'?0:1);
    }
   }finally{stop();}
  }finally{store.close();}
 }
});

test('archive replacement preserves exact FIFO values and dense retirement layouts',{timeout:5000},async t=>{
 const layouts=['prefix','middle','suffix','all','duplicate','hole','reorder','right-shift','empty','identical'] as const;
 for(const layout of layouts)await t.test(layout,()=>{
  const f=archiveAtomicFixture(),{store,authority,persistence,id}=f,first=f.retained[0],events:string[]=[];
  let unsubscribe=()=>{};
  try{
   const token=(label:string,numeric:string)=>JSON.stringify({...first,id:'same-work-id',operationId:'00000000-0000-4000-8000-000000000080',payload:{label}}).replace(/}$/,`,"lexical":${numeric}}`);
   const a=token('a','1.00'),b=token('b','1e0'),c=token('c','-0'),d=token('d','2'),fresh=token('fresh','3.0');
   const prior=layout==='empty'?[]:layout==='duplicate'?[a,a,b,c]:layout==='identical'?[a,b]:[a,b,c,d];
   const desired=layout==='prefix'?[b,c,d]:layout==='middle'?[a,c,d]:layout==='suffix'?[a,b,c]:layout==='all'||layout==='empty'?[]:layout==='duplicate'?[a,b,c]:layout==='hole'?[fresh,c,d]:layout==='reorder'?[c,a]:layout==='right-shift'?[fresh,a,c]:[a,b];
   const ledger=new WorkLedger(store),encode=(values:string[])=>'['+values.join(',')+']';
   store.transaction(()=>{
    ledger.publish({kind:'import-all',runId:id,encoded:encode(prior)});
    persistence.write({kind:'create',run:{id:'unrelated-fifo',preset:'normal',kind:'staff',status:'active',created:1,activity:1,retained_until:2},state:f.beforeSnapshot.state,clock:f.beforeSnapshot.clock,seedPending:()=>[first]});
   });
   const rows=()=>store.all<{ordinal:number;occurrence:number;value:string}>('SELECT o.ordinal,o.occurrence,v.value FROM run_work_order o JOIN run_work_values v ON v.occurrence=o.occurrence AND v.run_id=o.run_id WHERE o.run_id=? ORDER BY o.ordinal',id);
   const values=()=>store.all<{occurrence:number}>('SELECT * FROM run_work_values WHERE run_id=? ORDER BY occurrence',id);
   const unrelated=()=>({parent:store.get('SELECT * FROM runs WHERE id=?','unrelated-fifo'),rows:store.all('SELECT * FROM run_work_read WHERE run_id=? ORDER BY ordinal','unrelated-fifo'),values:store.all('SELECT * FROM run_work_values WHERE run_id=? ORDER BY occurrence','unrelated-fifo')});
   const beforeRows=rows(),beforeValues=values(),other=unrelated(),record=authority.record(id),snapshot=authority.snapshot(id),journal=store.all('SELECT * FROM journal WHERE run_id=? ORDER BY sequence',id),receipts=store.all('SELECT * FROM receipts WHERE run_id=? ORDER BY actor_id,operation_id',id);
   const queues=new Map<string,number[]>();
   for(const row of beforeRows){const queue=queues.get(row.value)??[];queue.push(row.occurrence);queues.set(row.value,queue);}
   const expected=desired.map(value=>({value,occurrence:queues.get(value)?.shift()}));
   unsubscribe=store.onCommit(()=>events.push('notify'));
   store.transaction(()=>{store.afterCommit(()=>events.push('outer-commit'));ledger.publishArchiveRetirement(id,encode(desired));});
   const afterRows=rows(),afterValues=values(),retained=new Set<number>(),newOccurrences=new Set<number>();
   assert.deepEqual(afterRows.map(row=>row.ordinal),desired.map((_,ordinal)=>ordinal));assert.deepEqual(afterRows.map(row=>row.value),desired);
   for(let ordinal=0;ordinal<expected.length;ordinal++){
    const planned=expected[ordinal]!,actual=afterRows[ordinal]!;
    if(planned.occurrence!==undefined){
     assert.equal(actual.occurrence,planned.occurrence);retained.add(planned.occurrence);
     assert.deepEqual(afterValues.find(value=>value.occurrence===planned.occurrence),beforeValues.find(value=>value.occurrence===planned.occurrence));
    }else{
     assert.equal(beforeValues.some(value=>value.occurrence===actual.occurrence),false);assert.equal(newOccurrences.has(actual.occurrence),false);newOccurrences.add(actual.occurrence);
    }
   }
   for(const value of beforeValues)if(!retained.has(value.occurrence))assert.equal(afterValues.some(actual=>actual.occurrence===value.occurrence),false);
   assert.equal(afterValues.length,desired.length);assert.equal(store.get<{work_count:number}>('SELECT work_count FROM runs WHERE id=?',id)!.work_count,desired.length);
   const capture=ledger.capture({kind:'public-all',runId:id});assert.ok(capture);assert.equal(capture.raw,encode(desired));assert.equal(capture.count,desired.length);
   assert.deepEqual(unrelated(),other);assert.deepEqual(authority.record(id),{...record,pending:encode(desired)});assert.deepEqual(authority.snapshot(id),snapshot);
   assert.deepEqual(store.all('SELECT * FROM journal WHERE run_id=? ORDER BY sequence',id),journal);assert.deepEqual(store.all('SELECT * FROM receipts WHERE run_id=? ORDER BY actor_id,operation_id',id),receipts);
   assert.deepEqual(authority.lookup(id,f.actor,f.envelope.operationId),f.original);assert.deepEqual(authority.existing(id,f.actor,f.envelope),f.original);assert.deepEqual(events,['outer-commit','notify']);
  }finally{unsubscribe();store.close();}
 });
});

test('run read type admission isolates selected values and preserves malformed TEXT parse priority', async t => {
 for(const variant of ['BLOB-JSON','BLOB-malformed','TEXT-malformed','NULL-refused'] as const)await t.test(variant,()=>{
  const store=new Store(':memory:');
  try{
   const authority=new Authority(store,()=>1),main=authority.create('normal','staff','typed-main'),other=authority.create('normal','staff','typed-other');
   const runs=new RunPersistence(store),ledger=new WorkLedger(store);
   const raw='[{"retained":1e400,"negative":-0},{"retained":"tail"}]';
   store.transaction(()=>{ledger.publish({kind:'import-all',runId:main.runId,encoded:raw});ledger.publish({kind:'import-all',runId:other.runId,encoded:'[{"other":true}]'});store.run("UPDATE runs SET status='expired' WHERE id=?",main.runId);});
   const original=authority.record(main.runId),unrelated=authority.record(other.runId);
   const inventory=()=>({runs:store.all('SELECT * FROM runs ORDER BY id'),payloads:store.all('SELECT * FROM run_payloads ORDER BY run_id,kind'),order:store.all('SELECT run_id,ordinal,CAST(occurrence AS TEXT) AS occurrence,encoded_input FROM run_work_order ORDER BY run_id,ordinal'),values:store.all('SELECT CAST(occurrence AS TEXT) AS occurrence,run_id,value FROM run_work_values ORDER BY occurrence'),sequence:store.all('SELECT name,CAST(seq AS TEXT) AS seq,typeof(seq) AS seq_type FROM sqlite_sequence ORDER BY name')});
   const pristine=inventory();let commits=0;const release=store.onCommit(()=>{commits++;});const rollback=new Error('typed read rollback');
   try{
    assert.throws(()=>store.transaction(()=>{
     if(variant==='NULL-refused'){
      assert.throws(()=>store.run('UPDATE run_work_values SET value=NULL WHERE occurrence=(SELECT occurrence FROM run_work_order WHERE run_id=? AND ordinal=0)',main.runId),/NOT NULL constraint failed/);
      assert.deepEqual(inventory(),pristine);assert.deepEqual(authority.record(main.runId),original);
     }else{
      const rawValue=variant==='BLOB-JSON'?Buffer.from('{}'):variant==='BLOB-malformed'?Buffer.from('{'):'{';
      store.run('UPDATE run_work_values SET value=? WHERE occurrence=(SELECT occurrence FROM run_work_order WHERE run_id=? AND ordinal=0)',rawValue,main.runId);
      const before=inventory();
      if(variant==='TEXT-malformed'){
       assert.ok(runs.read({kind:'metadata',id:main.runId}));assert.ok(runs.read({kind:'clock',id:main.runId}));assert.ok(runs.read({kind:'snapshot',id:main.runId}));assert.ok(runs.read({kind:'state',id:main.runId}));assert.ok(runs.read({kind:'initial',id:main.runId}));
       for(const kind of ['pending','record'] as const)assert.throws(()=>runs.read({kind,id:main.runId}),error=>error instanceof SyntaxError&&Object.getPrototypeOf(error)===SyntaxError.prototype);
      }else{
       for(const kind of ['metadata','clock','snapshot','state','initial','pending','record'] as const)assert.throws(()=>runs.read({kind,id:main.runId}),error=>error instanceof Error&&Object.getPrototypeOf(error)===Error.prototype&&error.message==='Unsupported operational payload.');
      }
      assert.deepEqual(authority.record(other.runId),unrelated);
      assert.deepEqual(runs.read({kind:'records',status:'active'}),[unrelated]);
      assert.throws(()=>runs.read({kind:'records',status:'all'}),variant==='TEXT-malformed'?SyntaxError:/Unsupported operational payload/);
      assert.deepEqual(inventory(),before);
     }
     throw rollback;
    }),error=>error===rollback);
    assert.equal(commits,0);assert.deepEqual(inventory(),pristine);assert.deepEqual(authority.record(main.runId),original);assert.deepEqual(authority.record(other.runId),unrelated);
   }finally{release();}
  }finally{store.close();}
 });
});
