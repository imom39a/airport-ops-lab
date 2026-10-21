import {DatabaseSync} from 'node:sqlite';
import {LEGACY_OPERATIONAL_CORE_SQL,VERSION4_OPERATIONAL_CORE_SQL,FORMAT5_OPERATIONAL_CORE_SQL} from '../../apps/service/src/operational-schema.js';
import {registerWorkLedgerScalar} from '../../apps/service/src/work-ledger-json.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {StatementSync} from 'node:sqlite';
import {Store} from '../../apps/service/src/store.js';
import {WorkLedger} from '../../apps/service/src/work-ledger.js';
import {RunPersistence} from '../../apps/service/src/run-persistence.js';
import {inspectOperationalSchema} from '../../apps/service/src/operational-schema.js';
const insert='INSERT INTO run_work_order(run_id,ordinal,encoded_input) VALUES(?,?,?)';
function fixture(){const store=new Store(':memory:');store.run('INSERT INTO runs(id,preset,kind,status,created,activity,retained_until,clock,work_count) VALUES(?,?,?,?,?,?,?,?,0)','owned','normal','staff','active',0,0,0,'{}');for(const kind of ['state','initial'])store.run('INSERT INTO run_payloads VALUES(?,?,?)','owned',kind,'{}');return store;}
function inventory(store:Store){return {orders:store.all('SELECT run_id,ordinal,occurrence,encoded_input FROM run_work_order ORDER BY run_id,ordinal').map(row=>[row.run_id,row.ordinal,row.occurrence,row.encoded_input]),values:store.all('SELECT occurrence,run_id,value FROM run_work_values ORDER BY occurrence').map(row=>[row.occurrence,row.run_id,row.value])};}
test('closed format6 native statements retain result and refusal identity with zero-earlier-DML notification parity',()=>{
 const store=fixture(),descriptor=Object.getOwnPropertyDescriptor(StatementSync.prototype,'run')!;let returned:unknown,thrown:unknown;
 try{
  Object.defineProperty(StatementSync.prototype,'run',{...descriptor,value:function(this:StatementSync,...args:unknown[]){try{const result=Reflect.apply(descriptor.value,this,args);returned=result;return result;}catch(error){thrown=error;throw error;}}});
  let notify=0;const off=store.onCommit(()=>notify++);
  try{
   const result=store.run(insert,'owned','0',17);assert.equal(result,returned);assert.equal(result.changes,1);assert.equal(notify,1);
   assert.deepEqual(store.all('SELECT ordinal,value FROM run_work_read').map(row=>[row.ordinal,row.value]),[[0,'17.0']]);
   store.run('UPDATE runs SET work_count=1 WHERE id=?','owned');notify=0;
   for(const args of [['missing',0,'null'],['owned',1,undefined],['owned',1,null],['owned',-1,'null'],['owned',null,'null'],['owned',0,'null']]){
    const before=inventory(store);for(const nested of [false,true]){
     const refusal=()=>{let error:unknown;try{store.run(insert,...args);}catch(e){error=e;}assert(error);assert.equal(error,thrown);};
     if(nested)store.transaction(refusal);else refusal();assert.equal(notify,0);assert.deepEqual(inventory(store),before);
    }
   }
   const empty=store.run('UPDATE run_work_order SET encoded_input=NULL WHERE run_id=? AND ordinal=?','missing',0);assert.equal(empty,returned);assert.equal(empty.changes,0);assert.equal(notify,0);
   let binding:unknown;try{store.run('UPDATE run_work_order SET encoded_input=? WHERE run_id=?',undefined,'missing');}catch(error){binding=error;}assert(binding instanceof TypeError);assert.equal(binding,thrown);assert.equal(notify,0);
  }finally{off();}
 }finally{Object.defineProperty(StatementSync.prototype,'run',descriptor);store.close();}
});
for(const corruption of ['unmapped-value','missing-value','input-residue','cross-run'] as const)test('format6 '+corruption+' cannot hide behind a logical join or metadata read',()=>{
 const store=fixture();try{
  const ledger=new WorkLedger(store);store.transaction(()=>ledger.publish({kind:'import-all',runId:'owned',encoded:'[{"id":"duplicate"},{"id":"duplicate"}]'}));
  store.db.exec('PRAGMA foreign_keys=OFF');
  if(corruption==='unmapped-value')store.run('INSERT INTO run_work_values(run_id,value) VALUES(?,?)','owned','null');
  else if(corruption==='missing-value')store.run('DELETE FROM run_work_values WHERE occurrence=(SELECT occurrence FROM run_work_order WHERE run_id=? AND ordinal=0)','owned');
  else if(corruption==='input-residue'){store.db.exec('DROP TRIGGER run_work_order_replace');store.run('UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=0','null','owned');}
  else {store.run('INSERT INTO runs(id,preset,kind,status,created,activity,retained_until,clock,work_count) VALUES(?,?,?,?,?,?,?,?,0)','other','normal','staff','active',0,0,0,'{}');store.db.exec('DROP TRIGGER run_work_order_run');store.run('UPDATE run_work_order SET run_id=? WHERE run_id=? AND ordinal=0','other','owned');}
  assert.throws(()=>ledger.capture({kind:'public-all',runId:'owned'}),/Unsupported WorkLedger/);assert.throws(()=>new RunPersistence(store).read({kind:'metadata',id:'owned'}),/Unsupported operational|Unsupported WorkLedger/);assert.throws(()=>inspectOperationalSchema(store.db),/Unsupported operational schema/);
 }finally{store.close();}
});
test('format6 generated columns refuse mixed NULL and zero-row writes before canonical effects',async t=>{
 const store=fixture();try{
  store.transaction(()=>new WorkLedger(store).publish({kind:'import-all',runId:'owned',encoded:'[null]'}));const before=inventory(store);
  for(const column of ['roundtrip_safe','fast_shape','work_id','status','time_basis','due_time','retry_at','work_order'])await t.test(column,()=>{
   for(const sql of [`UPDATE run_work_values SET ${column}=NULL WHERE 0`,`UPDATE run_work_values SET value='null',${column}=0 WHERE 0`,`INSERT INTO run_work_values(run_id,value,${column}) SELECT 'owned','null',NULL WHERE 0`,`UPDATE run_work_order SET encoded_input='null',${column}=NULL WHERE 0`,`UPDATE run_work_read SET value='null',${column}=NULL WHERE 0`])assert.throws(()=>store.db.prepare(sql));
   assert.deepEqual(inventory(store),before);
  });
 }finally{store.close();}
});

for(const version of ['1','2','4','5'] as const)test('recognized'+version+' refuses reserved format6 leftovers before migration effects',()=>{
 const db=new DatabaseSync(':memory:');try{registerWorkLedgerScalar(db);db.exec((version==='5'?FORMAT5_OPERATIONAL_CORE_SQL:version==='4'?VERSION4_OPERATIONAL_CORE_SQL:LEGACY_OPERATIONAL_CORE_SQL).join(';'));db.prepare("INSERT INTO metadata VALUES('schema',?)").run(version);assert.equal(inspectOperationalSchema(db).version,version);db.exec('CREATE TABLE run_work_values(owned TEXT)');const before=db.prepare('SELECT type,name,sql FROM sqlite_master ORDER BY type,name').all();assert.throws(()=>inspectOperationalSchema(db),/Unsupported operational schema/);assert.deepEqual(db.prepare('SELECT type,name,sql FROM sqlite_master ORDER BY type,name').all(),before);assert.equal(db.prepare("SELECT value FROM metadata WHERE key='schema'").get()!.value,version);}finally{db.close();}
});
