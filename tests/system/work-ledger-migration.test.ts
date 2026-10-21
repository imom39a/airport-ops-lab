import {FORMAT5_OPERATIONAL_CORE_SQL} from '../../apps/service/src/operational-schema.js';
import {registerWorkLedgerScalar} from '../../apps/service/src/work-ledger-json.js';
import {WorkLedger} from '../../apps/service/src/work-ledger.js';
import {RunPersistence} from '../../apps/service/src/run-persistence.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {LEGACY_OPERATIONAL_CORE_SQL, initializeOperationalSchema, inspectOperationalSchema} from '../../apps/service/src/operational-schema.js';

test('legacy pending migration preserves numeric lexemes, unknown values and original receipt across two admissions',()=>{
 const db=new DatabaseSync(':memory:');
 try {
  db.exec('PRAGMA foreign_keys=ON;'+LEGACY_OPERATIONAL_CORE_SQL.join(';'));
  db.prepare("INSERT INTO metadata VALUES('schema','2')").run();
  const pending=' [ {"id":"owned","unknown":{"overflow":1e400,"zero":-0,"order":[2,1]}}, null, [1,2], "comma,]" ] ';
  db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run('owned','normal','staff','active',null,1,2,3,7,' {"raw":true} ',' {"initial":true} ','{"state":"paused"}',pending);
  db.prepare('INSERT INTO receipts VALUES(?,?,?,?,?,?)').run('owned','actor','original','{"identity":"original"}','{"status":"accepted"}',4);
  const original=db.prepare('SELECT * FROM receipts').all();
  initializeOperationalSchema(db);
  assert.equal(inspectOperationalSchema(db).version,'7');
  const records=db.prepare('SELECT ordinal,value FROM run_work_read ORDER BY ordinal').all();
  assert.deepEqual(records.map(r=>r.value),['{"id":"owned","unknown":{"overflow":1e400,"zero":-0,"order":[2,1]}}','null','[1,2]','"comma,]"']);
  const decoded=JSON.parse('['+records.map(r=>r.value).join(',')+']');
  assert.equal(decoded[0].unknown.overflow,Infinity);assert.ok(Object.is(decoded[0].unknown.zero,-0));
  assert.deepEqual(db.prepare('SELECT * FROM receipts').all(),original);
  initializeOperationalSchema(db);assert.equal(inspectOperationalSchema(db).version,'7');
  assert.deepEqual(db.prepare('SELECT * FROM receipts').all(),original);
 } finally {db.close();}
});

import {VERSION4_OPERATIONAL_CORE_SQL} from '../../apps/service/src/operational-schema.js';
test('legacy4 payload migration retains exact state and initial bytes, numeric Work tokens and original receipts',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('PRAGMA foreign_keys=ON;'+VERSION4_OPERATIONAL_CORE_SQL.join(';'));
  db.prepare("INSERT INTO metadata VALUES('schema','4')").run();
  db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?,?,?)').run('owned4','normal','staff','active',null,1,2,3,7,'{"state":"paused"}');
  for(const [kind,value]of [['state',' {"unknown":1} '],['initial',' {"initial":2} '],['pending',' [ {"unknown":1e400,"zero":-0},null ] ']])db.prepare('INSERT INTO run_payloads VALUES(?,?,?)').run('owned4',kind,value);
  db.prepare('INSERT INTO receipts VALUES(?,?,?,?,?,?)').run('owned4','actor','original','{"original":true}','{"accepted":true}',1);
  const originals=db.prepare('SELECT * FROM receipts').all();
  initializeOperationalSchema(db);assert.equal(inspectOperationalSchema(db).version,'7');
  assert.deepEqual(db.prepare('SELECT kind,value FROM run_payloads ORDER BY kind').all().map(row=>[row.kind,row.value]),[['initial',' {"initial":2} '],['state',' {"unknown":1} ']]);
  assert.deepEqual(db.prepare('SELECT ordinal,value FROM run_work_read ORDER BY ordinal').all().map(row=>[row.ordinal,row.value]),[[0,'{"unknown":1e400,"zero":-0}'],[1,'null']]);
  assert.equal(db.prepare('SELECT work_count FROM runs').get()!.work_count,2);assert.deepEqual(db.prepare('SELECT * FROM receipts').all(),originals);
  initializeOperationalSchema(db);assert.equal(inspectOperationalSchema(db).version,'7');assert.deepEqual(db.prepare('SELECT * FROM receipts').all(),originals);
 }finally{db.close();}
});

import {Store} from '../../apps/service/src/store.js';
import {Authority} from '../../apps/service/src/authority.js';
test('raw numeric admission does not share the generated scalar as its only oracle',()=>{
 const store=new Store(':memory:');try{
  const run=new Authority(store).create('normal','staff','owned-numeric-admission');
  // This inactive owned fault fixture deliberately makes the registry and stored
  // projections agree on a wrong answer. It is not a supported public extension.
  store.db.function('ltm_work_roundtrip_safe',{deterministic:true},(_raw)=>1);
  const row=store.get<{ordinal:number;value:string}>('SELECT ordinal,value FROM run_work_read WHERE run_id=? ORDER BY ordinal LIMIT 1',run.runId)!;
  store.run('UPDATE run_work_values SET value=? WHERE run_id=? AND occurrence=(SELECT occurrence FROM run_work_order WHERE run_id=? AND ordinal=?)',row.value.slice(0,-1)+',"ownedUnknown":1e400}',run.runId,run.runId,row.ordinal);
  assert.equal(store.get('SELECT roundtrip_safe FROM run_work_read WHERE run_id=? AND ordinal=?',run.runId,row.ordinal)!.roundtrip_safe,1);
  assert.throws(()=>inspectOperationalSchema(store.db),/Unsupported operational schema/);
 }finally{store.close();}
});

test('format6 migration keeps raw occurrence order and original receipts through two public admissions',()=>{
 const db=new DatabaseSync(':memory:');
 try {
  db.exec('PRAGMA foreign_keys=ON;'+LEGACY_OPERATIONAL_CORE_SQL.join(';'));
  db.prepare("INSERT INTO metadata VALUES('schema','2')").run();
  const tokens=['{"id":"same","unknown":{"overflow":1e400,"zero":-0}}','{"id":"duplicate","unknown":[2,1]}','{"id":"duplicate","unknown":[2,1]}','null','"comma,]"'];
  const state=' {"state":"kept"} ',initial=' {"initial":"kept"} ',clock='{ "state": "paused" }';
  db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run('owned6','normal','staff','active',null,1,2,3,7,state,initial,clock,' [ '+tokens.join(', ')+' ] ');
  db.prepare('INSERT INTO receipts VALUES(?,?,?,?,?,?)').run('owned6','actor','original','{"identity":"original"}','{"status":"accepted"}',4);
  const original=db.prepare('SELECT * FROM receipts').all();
  initializeOperationalSchema(db);
  // OLD code reaches this real feature refusal: it publishes recognized5, not6.
  assert.equal(inspectOperationalSchema(db).version,'7');
  // Actual public component methods use the same native database; no copied writer/reader.
  // Store is not constructed around a borrowed DB. Existing migration tests use db directly;
  // subsequent Store-backed capture is a separate file-backed continuation, specified in recipe.
  const rows=db.prepare('SELECT ordinal,value FROM run_work_read WHERE run_id=? ORDER BY ordinal').all('owned6');
  assert.deepEqual(rows.map(row=>[row.ordinal,row.value]),tokens.map((value,ordinal)=>[ordinal,value]));
  assert.equal(db.prepare('SELECT count(*) AS n FROM run_work_values').get()!.n,5);
  assert.equal(db.prepare('SELECT count(*) AS n FROM run_work_order').get()!.n,5);
  assert.equal(db.prepare('SELECT count(DISTINCT occurrence) AS n FROM run_work_order').get()!.n,5);
  assert.equal(db.prepare('SELECT count(*) AS n FROM run_work_order WHERE occurrence IS NULL OR encoded_input IS NOT NULL').get()!.n,0);
  assert.deepEqual(db.prepare('SELECT kind,value FROM run_payloads ORDER BY kind').all().map(row=>[row.kind,row.value]),[['initial',initial],['state',state]]);
  assert.equal(db.prepare('SELECT clock FROM runs WHERE id=?').get('owned6')!.clock,clock);
  assert.deepEqual(db.prepare('SELECT * FROM receipts').all(),original);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  const decoded=JSON.parse('['+rows.map(row=>row.value).join(',')+']');
  assert.equal(decoded[0].unknown.overflow,Infinity);assert(Object.is(decoded[0].unknown.zero,-0));
  initializeOperationalSchema(db);assert.equal(inspectOperationalSchema(db).version,'7');
  assert.deepEqual(db.prepare('SELECT * FROM receipts').all(),original);
 }finally{db.close();}
});

test('format6 direct archive publication retires one occurrence while preserving three retained canonical records',()=>{
 const store=new Store(':memory:');
 try {
  assert.equal(inspectOperationalSchema(store.db).version,'7');
  store.run('INSERT INTO runs(id,preset,kind,status,created,activity,retained_until,clock,work_count) VALUES(?,?,?,?,?,?,?,?,0)','owned-map','normal','staff','active',0,0,0,'{}');
  store.run('INSERT INTO run_payloads VALUES(?,?,?)','owned-map','state','{}');
  store.run('INSERT INTO run_payloads VALUES(?,?,?)','owned-map','initial','{}');
  const tokens=['{"retired":"first"}','{"id":"duplicate","unknown":[2,1]}','{"id":"duplicate","unknown":[2,1]}','{"retained":"last","unknown":1e400}'];
  const ledger=new WorkLedger(store);
  store.transaction(()=>ledger.publish({kind:'import-all',runId:'owned-map',encoded:'['+tokens.join(',')+']'}));
  const values=store.all('SELECT occurrence,run_id,value,roundtrip_safe,fast_shape,work_id,status,time_basis,due_time,retry_at,work_order FROM run_work_values WHERE run_id=? ORDER BY occurrence','owned-map').map(row=>[row.occurrence,row.run_id,row.value,row.roundtrip_safe,row.fast_shape,row.work_id,row.status,row.time_basis,row.due_time,row.retry_at,row.work_order]);
  const keys=store.all('SELECT ordinal,occurrence FROM run_work_order WHERE run_id=? ORDER BY ordinal','owned-map').map(row=>row.occurrence);
  assert.equal(new Set(keys).size,4);
  let notifications=0;const off=store.onCommit(()=>notifications++);
  try{ledger.publishArchiveRetirement('owned-map','['+tokens.slice(1).join(',')+']');}finally{off();}
  assert.equal(notifications,1);
  assert.equal(ledger.capture({kind:'public-all',runId:'owned-map'})!.raw,'['+tokens.slice(1).join(',')+']');
  assert.equal(new RunPersistence(store).read({kind:'pending',id:'owned-map'})!.pending,'['+tokens.slice(1).join(',')+']');
  assert.deepEqual(store.all('SELECT ordinal,occurrence,encoded_input FROM run_work_order WHERE run_id=? ORDER BY ordinal','owned-map').map(row=>[row.ordinal,row.occurrence,row.encoded_input]),[[0,keys[1],null],[1,keys[2],null],[2,keys[3],null]]);
  assert.deepEqual(store.all('SELECT occurrence,run_id,value,roundtrip_safe,fast_shape,work_id,status,time_basis,due_time,retry_at,work_order FROM run_work_values WHERE run_id=? ORDER BY occurrence','owned-map').map(row=>[row.occurrence,row.run_id,row.value,row.roundtrip_safe,row.fast_shape,row.work_id,row.status,row.time_basis,row.due_time,row.retry_at,row.work_order]),values.slice(1));
  assert.equal(inspectOperationalSchema(store.db).version,'7');
 }finally{store.close();}
});

test('recognized format5 migrates every raw duplicate occurrence and original into format6 twice',()=>{
 const db=new DatabaseSync(':memory:');try{
  registerWorkLedgerScalar(db);db.exec('PRAGMA foreign_keys=ON;'+FORMAT5_OPERATIONAL_CORE_SQL.join(';'));db.prepare("INSERT INTO metadata VALUES('schema','5')").run();
  const tokens=['{"unknown":{"overflow":1e400,"zero":-0}}','{"id":"duplicate"}','{"id":"duplicate"}','null'];
  db.prepare('INSERT INTO runs(id,preset,kind,status,created,activity,retained_until,clock,work_count) VALUES(?,?,?,?,?,?,?,?,?)').run('old5','normal','staff','active',1,2,3,' {"clock":"kept"} ',4);
  for(const [kind,value]of [['state',' {"state":"kept"} '],['initial',' {"initial":"kept"} ']])db.prepare('INSERT INTO run_payloads VALUES(?,?,?)').run('old5',kind,value);
  tokens.forEach((raw,ordinal)=>db.prepare('INSERT INTO run_work(run_id,ordinal,value) VALUES(?,?,?)').run('old5',ordinal,raw));
  db.prepare('INSERT INTO receipts VALUES(?,?,?,?,?,?)').run('old5','actor','original','{"envelope":"kept"}','{"receipt":"kept"}',4);
  const originals=db.prepare('SELECT * FROM receipts').all(),payloads=db.prepare('SELECT * FROM run_payloads ORDER BY kind').all();
  for(let i=0;i<2;i++){
   initializeOperationalSchema(db);assert.equal(inspectOperationalSchema(db).version,'7');assert.deepEqual(db.prepare('SELECT ordinal,value FROM run_work_read ORDER BY ordinal').all().map(row=>[row.ordinal,row.value]),tokens.map((value,ordinal)=>[ordinal,value]));
   assert.equal(db.prepare('SELECT count(DISTINCT occurrence) AS n FROM run_work_order').get()!.n,4);assert.equal(db.prepare('SELECT count(*) AS n FROM run_work_values').get()!.n,4);
   assert.deepEqual(db.prepare('SELECT * FROM receipts').all(),originals);assert.deepEqual(db.prepare('SELECT * FROM run_payloads ORDER BY kind').all(),payloads);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  }
 }finally{db.close();}
});
