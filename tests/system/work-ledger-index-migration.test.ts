import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../../apps/service/src/store.js';
import {WorkLedger} from '../../apps/service/src/work-ledger.js';
import {RunPersistence} from '../../apps/service/src/run-persistence.js';
import {LEGACY_OPERATIONAL_CORE_SQL,VERSION4_OPERATIONAL_CORE_SQL,FORMAT5_OPERATIONAL_CORE_SQL,OPERATIONAL_CORE_SQL,initializeOperationalSchema,inspectOperationalSchema} from '../../apps/service/src/operational-schema.js';
import {registerWorkLedgerScalar} from '../../apps/service/src/work-ledger-json.js';
const tokens=['{"id":"duplicate","unknown":1e400,"zero":-0}','{"id":"duplicate","unknown":[2,1]}','null','"comma,]"'];
const pending='['+tokens.join(',')+']',state=' {"state":"original"} ',initial=' {"initial":"original"} ',clock='{ "state": "paused" }';
function seed(path:string,version:'1'|'2'|'4'|'5'|'6'){
 const db=new DatabaseSync(path);try{
  registerWorkLedgerScalar(db);db.exec('PRAGMA foreign_keys=ON');
  const sql=version==='6'?OPERATIONAL_CORE_SQL:version==='5'?FORMAT5_OPERATIONAL_CORE_SQL:version==='4'?VERSION4_OPERATIONAL_CORE_SQL:LEGACY_OPERATIONAL_CORE_SQL;
  db.exec(sql.join(';'));db.prepare("INSERT INTO metadata VALUES('schema',?)").run(version);
  if(version==='1'||version==='2')db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run('owned','normal','staff','active',null,1,2,3,7,state,initial,clock,' [ '+tokens.join(', ')+' ] ');
  else {
   if(version==='4')db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?,?,?)').run('owned','normal','staff','active',null,1,2,3,7,clock);
   else db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?,?,?,?)').run('owned','normal','staff','active',null,1,2,3,7,clock,tokens.length);
   for(const [kind,value]of [['state',state],['initial',initial],...(version==='4'?[['pending',pending]]:[])])db.prepare('INSERT INTO run_payloads VALUES(?,?,?)').run('owned',kind!,value!);
   if(version==='5')tokens.forEach((value,ordinal)=>db.prepare('INSERT INTO run_work(run_id,ordinal,value) VALUES(?,?,?)').run('owned',ordinal,value));
   if(version==='6')tokens.forEach((value,ordinal)=>db.prepare('INSERT INTO run_work_order(run_id,ordinal,encoded_input) VALUES(?,?,?)').run('owned',ordinal,value));
  }
  db.prepare('INSERT INTO receipts VALUES(?,?,?,?,?,?)').run('owned','actor','original','{"intent":"original"}','{"outcome":"accepted"}',4);
 }finally{db.close();}
}
function physical(db:DatabaseSync){return {
 catalog:db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_*' ORDER BY type,name").all(),
 runs:db.prepare('SELECT * FROM runs ORDER BY id').all(),payloads:db.prepare('SELECT * FROM run_payloads ORDER BY run_id,kind').all(),
 values:db.prepare('SELECT CAST(occurrence AS TEXT) AS occurrence,run_id,value,typeof(value) AS value_type,roundtrip_safe,fast_shape,work_id,status,time_basis,due_time,retry_at,work_order FROM run_work_values ORDER BY occurrence').all(),
 order:db.prepare('SELECT run_id,ordinal,CAST(occurrence AS TEXT) AS occurrence,encoded_input FROM run_work_order ORDER BY run_id,ordinal').all(),
 sequence:db.prepare('SELECT name,CAST(seq AS TEXT) AS seq FROM sqlite_sequence ORDER BY name').all(),receipts:db.prepare('SELECT * FROM receipts ORDER BY run_id,actor_id,operation_id').all(),
};}
function publicBytes(store:Store){const record=new RunPersistence(store).read({kind:'record',id:'owned'});assert(record);assert.equal(record.state,state);assert.equal(record.initial_state,initial);assert.equal(record.clock,clock);assert.equal(record.pending,pending);const captured=new WorkLedger(store,()=>0).capture({kind:'public-all',runId:'owned'});assert(captured);assert.equal(captured.raw,pending);assert.equal(captured.count,tokens.length);assert.equal(store.get('SELECT receipt FROM receipts WHERE run_id=?','owned')!.receipt,'{"outcome":"accepted"}');}
test('format7 admits fresh and legacy1/2/4/5/6 while retaining public raw bytes and original receipt',t=>{
 const directory=mkdtempSync(join(tmpdir(),'owned-census-cover-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const fresh=new Store(':memory:');try{assert.equal(inspectOperationalSchema(fresh.db).version,'7');}finally{fresh.close();}
 for(const version of ['1','2','4','5','6'] as const){const path=join(directory,'format'+version+'.sqlite');seed(path,version);const store=new Store(path);try{assert.equal(inspectOperationalSchema(store.db).version,'7');publicBytes(store);assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(),[]);}finally{store.close();}const reopened=new Store(path);try{assert.equal(inspectOperationalSchema(reopened.db).version,'7');publicBytes(reopened);}finally{reopened.close();}}
});
test('format6 index upgrade preserves occurrences and rollback restores schema marker and every canonical row',t=>{
 const directory=mkdtempSync(join(tmpdir(),'owned-census-rollback-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));const path=join(directory,'source.sqlite');seed(path,'6');
 const db=new DatabaseSync(path);try{registerWorkLedgerScalar(db);const before=physical(db),prepare=db.prepare,sentinel=Error('owned marker publication failed');let injected=false;
 db.prepare=function(sql){const statement=Reflect.apply(prepare,this,[sql]);if(sql==="UPDATE metadata SET value='7' WHERE key='schema'"){const run=statement.run;statement.run=function(...args){Reflect.apply(run,this,args);injected=true;throw sentinel;};}return statement;};
 try{assert.throws(()=>initializeOperationalSchema(db),error=>error===sentinel);assert.equal(injected,true);}finally{db.prepare=prepare;}
 assert.equal(inspectOperationalSchema(db).version,'6');assert.deepEqual(physical(db),before);initializeOperationalSchema(db);assert.equal(inspectOperationalSchema(db).version,'7');const after=physical(db);for(const key of ['runs','payloads','values','order','sequence','receipts'] as const)assert.deepEqual(after[key],before[key]);
 }finally{db.close();}
});
test('format7 online Store backup and reopening preserve canonical raw occurrence identity',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'owned-census-backup-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));const path=join(directory,'source.sqlite'),backup=join(directory,'backup.sqlite');seed(path,'6');
 const source=new Store(path);let before:ReturnType<typeof physical>;try{before=physical(source.db);await source.backup(backup);publicBytes(source);}finally{source.close();}
 const restored=new Store(backup);try{assert.equal(inspectOperationalSchema(restored.db).version,'7');assert.deepEqual(physical(restored.db),before);publicBytes(restored);}finally{restored.close();}
});
test('format7 admission rejects partial index upgrades and corrupt inventories without publishing a new marker',t=>{
 const directory=mkdtempSync(join(tmpdir(),'owned-census-corruption-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
 for(const corruption of ['partial-index','BLOB-value','count-mismatch'] as const){const path=join(directory,corruption+'.sqlite');seed(path,'6');const db=new DatabaseSync(path);try{registerWorkLedgerScalar(db);if(corruption==='partial-index')db.exec('CREATE INDEX run_work_values_census_cover ON run_work_values(run_id)');else if(corruption==='BLOB-value')db.prepare('UPDATE run_work_values SET value=? WHERE occurrence=(SELECT min(occurrence) FROM run_work_values)').run(Buffer.from('{}'));else db.prepare('UPDATE runs SET work_count=work_count+1').run();}finally{db.close();}assert.throws(()=>new Store(path),/Unsupported operational schema/);const inspect=new DatabaseSync(path);try{assert.equal(inspect.prepare("SELECT value FROM metadata WHERE key='schema'").get()!.value,'6');}finally{inspect.close();}}
 const path=join(directory,'wrong-expression.sqlite');const created=new Store(path);created.close();const changed=new DatabaseSync(path);try{registerWorkLedgerScalar(changed);changed.exec('DROP INDEX run_work_values_census_cover;CREATE INDEX run_work_values_census_cover ON run_work_values(run_id,occurrence,typeof(run_id))');}finally{changed.close();}assert.throws(()=>new Store(path),/Unsupported operational schema/);
});
