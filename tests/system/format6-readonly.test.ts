import {materializeFormat6OperationalFixture} from '../support/legacy-operational-fixture.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {chmod,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {ltmEnvironmentFixture} from '../support/ltm-environment-fixture.js';
import {FORMAT5_AUDIT_POLICY} from '../../scripts/lib/ltm-soak-effects.js';
import {format6AuditPolicy,openFormat6Audit} from '../../scripts/lib/ltm-soak-format6.js';
import {registerWorkLedgerScalar} from '../../apps/service/src/work-ledger-json.js';
test('sealed expected6 reader admits genuine historical6 catalogue and remains readonly', {timeout:30000},async t=>{
 const fixture=await ltmEnvironmentFixture(t,{schedulerIntervalMs:100000},true);await fixture.lab.stop();
 const target=join(fixture.lab.directory,'new-owned-sealed6.sqlite');
 materializeFormat6OperationalFixture(fixture.lab.databasePath,target);
 const prepared=new DatabaseSync(target);try{registerWorkLedgerScalar(prepared);prepared.exec('PRAGMA journal_mode=DELETE');}finally{prepared.close();}
 await chmod(fixture.lab.directory,0o700);await chmod(target,0o600);
 const before=createHash('sha256').update(await readFile(target)).digest('hex');
 const opened=openFormat6Audit(target,{maxCellBytes:16777216,maxDecodedRecordBytes:16777216,maxDecodedTotalBytes:134217728},format6AuditPolicy(FORMAT5_AUDIT_POLICY),{sqlLength:65536,column:64,compoundSelect:16});
 try{
  assert.equal(opened.database.prepare("SELECT value FROM metadata WHERE key='schema'").get()!.value,'6');
  assert.equal(opened.database.prepare('PRAGMA table_xinfo("run_work_values")').all().length,11);
  assert.equal(opened.database.prepare('PRAGMA table_xinfo("run_work_order")').all().length,4);
  assert.deepEqual(opened.database.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.equal(opened.database.prepare('PRAGMA integrity_check(1)').get()!.integrity_check,'ok');
  assert.throws(()=>opened.database.prepare('DELETE FROM run_work_order'));
  assert.throws(()=>opened.database.prepare('SELECT load_extension(?)'));
 }finally{opened.database.close();}
 assert.equal(createHash('sha256').update(await readFile(target)).digest('hex'),before);
});

