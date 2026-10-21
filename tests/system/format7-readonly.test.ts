import {Store} from '../../apps/service/src/store.js';
import {Tenancy} from '../../apps/service/src/tenancy.js';
import {ProductIdentity} from '../../apps/service/src/product-identity.js';
import {LtmProvisioning} from '../../apps/service/src/ltm-provisioning.js';
import {inspectOperationalSchema} from '../../apps/service/src/operational-schema.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync,backup} from 'node:sqlite';
import {join} from 'node:path';
import {chmod,readFile,copyFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {ltmEnvironmentFixture} from '../support/ltm-environment-fixture.js';
import {FORMAT5_AUDIT_POLICY} from '../../scripts/lib/ltm-soak-effects.js';
import {format6AuditPolicy,openFormat6Audit} from '../../scripts/lib/ltm-soak-format6.js';
import {format7AuditPolicy,openFormat7Audit} from '../../scripts/lib/ltm-soak-format7.js';
import {registerWorkLedgerScalar} from '../../apps/service/src/work-ledger-json.js';
const limits={maxCellBytes:16777216,maxDecodedRecordBytes:16777216,maxDecodedTotalBytes:134217728},nativeLimits={sqlLength:65536,column:64,compoundSelect:16};
const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
/** Actual registration callback witness; no authorizer or connection bypass. */
function observedOpen(path:string,shouldAdmit:boolean,selectedLimits=limits){
 const slot=Object.getOwnPropertyDescriptor(DatabaseSync.prototype,'function');assert.ok(slot&&typeof slot.value==='function');
 let calls=0,returned=false,opened:ReturnType<typeof openFormat7Audit>|undefined;
 Object.defineProperty(DatabaseSync.prototype,'function',{...slot,value:function(this:DatabaseSync,...args:unknown[]){
  if(args[0]==='ltm_work_roundtrip_safe'){
   const callback=args[2];assert.ok(typeof callback==='function');
   args[2]=new Proxy(callback,{apply(target,receiver,values){calls++;return Reflect.apply(target,receiver,values);}});
  }
  return Reflect.apply(slot.value,this,args);
 }});
 try{
  if(!shouldAdmit){assert.throws(()=>{opened=openFormat7Audit(path,selectedLimits,format7AuditPolicy(FORMAT5_AUDIT_POLICY),nativeLimits);});assert.equal(calls,0);}
  else{
   opened=openFormat7Audit(path,selectedLimits,format7AuditPolicy(FORMAT5_AUDIT_POLICY),nativeLimits);assert.equal(calls,0);
   assert.equal(opened.database.prepare('SELECT ltm_work_roundtrip_safe(?) AS safe').get('{"safe":true}')!.safe,1);assert.equal(calls,1);
   returned=true;return opened;
  }
 }finally{
  Object.defineProperty(DatabaseSync.prototype,'function',slot);
  if(!returned)opened?.database.close();
 }
}
test('sealed expected7 reader requires exact7 catalogue before callbacks and preserves readonly bytes',{timeout:30000},async t=>{
 const fixture=await ltmEnvironmentFixture(t,{schedulerIntervalMs:100000},true);await fixture.lab.stop();
 const path=join(fixture.lab.directory,'sealed7.sqlite'),source=new DatabaseSync(fixture.lab.databasePath,{readOnly:true});
 try{registerWorkLedgerScalar(source);await backup(source,path);}finally{source.close();}
 const prepared=new DatabaseSync(path);try{registerWorkLedgerScalar(prepared);prepared.exec('PRAGMA journal_mode=DELETE');}finally{prepared.close();}
 await chmod(fixture.lab.directory,0o700);await chmod(path,0o600);const bytes=await readFile(path),before=digest(bytes);
 const opened=observedOpen(path,true);assert.ok(opened);
 try{
  assert.equal(opened.database.prepare("SELECT value FROM metadata WHERE key='schema'").get()!.value,'7');
  assert.equal(opened.database.prepare('PRAGMA table_xinfo("run_work_values")').all().length,11);
  assert.equal(opened.database.prepare('PRAGMA table_xinfo("run_work_order")').all().length,4);
  assert.equal(opened.database.prepare('PRAGMA integrity_check(1)').get()!.integrity_check,'ok');assert.deepEqual(opened.database.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.throws(()=>opened.database.prepare('DELETE FROM run_work_order'));assert.throws(()=>opened.database.prepare('SELECT load_extension(?)'));
 }finally{opened.database.close();}
 assert.equal(digest(await readFile(path)),before);
 assert.throws(()=>openFormat6Audit(path,limits,format6AuditPolicy(FORMAT5_AUDIT_POLICY),nativeLimits));
 for(const wrong of ['metadata6','missing-index','extra-index','wrong-index','adversarial-index'] as const)await t.test(wrong,async()=>{
  const copy=join(fixture.lab.directory,wrong+'.sqlite');await copyFile(path,copy);await chmod(copy,0o600);
  const db=new DatabaseSync(copy);try{
   registerWorkLedgerScalar(db);
   if(wrong==='metadata6')db.exec("UPDATE metadata SET value='6' WHERE key='schema'");
   else if(wrong==='missing-index')db.exec('DROP INDEX run_work_values_census_cover');
   else if(wrong==='extra-index')db.exec('CREATE INDEX unexpected_work_index ON run_work_values(run_id,value)');
   else if(wrong==='wrong-index')db.exec("DROP INDEX run_work_values_census_cover;CREATE INDEX run_work_values_census_cover ON run_work_values(run_id,occurrence,typeof(value||''))");
   else db.exec('CREATE INDEX unexpected_work_index ON runs(ltm_work_roundtrip_safe(clock))');
  }finally{db.close();}
  const changed=await readFile(copy);observedOpen(copy,false);assert.deepEqual(await readFile(copy),changed);
 });
 observedOpen(path,false,{...limits,maxCellBytes:1});assert.deepEqual(await readFile(path),bytes);
});

test('format7 remains admitted after actual provisioning component construction',async()=>{const store=new Store(':memory:');try{const identity=await ProductIdentity.create(store,{secret:'Synthetic-product-secret-for-tests-2026-only'},'http://localhost:4317');const tenancy=new Tenancy(store,Date.now,{mode:'shared'},actor=>identity.actorExists(actor));new LtmProvisioning(store,tenancy,identity);assert.equal(inspectOperationalSchema(store.db).version,'7');}finally{store.close();}});
