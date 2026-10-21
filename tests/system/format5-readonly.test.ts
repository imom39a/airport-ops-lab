import {materializeLegacyOperationalFixture} from '../support/legacy-operational-fixture.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync,backup} from 'node:sqlite';
import {join} from 'node:path';
import {readFile,chmod} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {ltmEnvironmentFixture} from '../support/ltm-environment-fixture.js';
import {FORMAT5_AUDIT_POLICY} from '../../scripts/lib/ltm-soak-effects.js';
import {openFormat5Audit} from '../../scripts/lib/ltm-soak-format5.js';
import {registerWorkLedgerScalar} from '../../apps/service/src/work-ledger-json.js';

test('the sealed expected5 reader admits its full declared catalogue before returning a readonly census capability',async t=>{
 const fixture=await ltmEnvironmentFixture(t,{schedulerIntervalMs:100000},true);
 await fixture.lab.stop();
 const target=join(fixture.lab.directory,'new-owned-sealed.sqlite');
 materializeLegacyOperationalFixture(fixture.lab.databasePath,target,'5');
 const prepared=new DatabaseSync(target);
 try{registerWorkLedgerScalar(prepared);prepared.exec('PRAGMA journal_mode=DELETE');}finally{prepared.close();}
 await chmod(fixture.lab.directory,0o700);await chmod(target,0o600);
 const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex'),before=digest(await readFile(target));
 const opened=openFormat5Audit(target,{maxCellBytes:16*1024*1024,maxDecodedRecordBytes:16*1024*1024,maxDecodedTotalBytes:128*1024*1024},FORMAT5_AUDIT_POLICY,{sqlLength:65536,column:64,compoundSelect:16});
 try{
  assert.equal(opened.database.prepare("SELECT value FROM metadata WHERE key='schema'").get()!.value,'5');
  assert.equal(opened.database.prepare('PRAGMA table_xinfo("run_work")').all().length,11);
  assert.equal(opened.database.prepare('PRAGMA integrity_check(1)').get()!.integrity_check,'ok');
  assert.deepEqual(opened.database.prepare('PRAGMA foreign_key_check').all(),[]);
 }finally{opened.database.close();}
 assert.equal(digest(await readFile(target)),before);
});
