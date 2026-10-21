import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,chmod,readFile,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {Store} from '../../apps/service/src/store.js';
import {Authority} from '../../apps/service/src/authority.js';
import {normalizeLtmSoakCopy} from '../../scripts/lib/ltm-soak-sqlite-copy.js';

test('normalization preserves canonical Work rows and projections on a new stopped format7 copy',async t=>{
 const base=await realpath(await mkdtemp(join(tmpdir(),'owned-work-copy-')));t.after(()=>rm(base,{recursive:true,force:true}));await chmod(base,0o700);
 const raw=join(base,'raw'),out=join(base,'normalized');await mkdir(raw,{mode:0o700});await mkdir(out,{mode:0o700});
 const path=join(raw,'airline-ops.sqlite'),store=new Store(path);let expected;
 try{new Authority(store).create('normal','staff','owned-copy');expected=store.all('SELECT * FROM run_work_read ORDER BY run_id,ordinal');store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');}finally{store.close();}
 await chmod(path,0o600);const before=await readFile(path),digest=createHash('sha256').update(before).digest('hex');
 const result=await normalizeLtmSoakCopy({rawDirectory:raw,outputDirectory:out,sourceFiles:[{name:'airline-ops.sqlite',state:'present',bytes:before.length,digest},{name:'airline-ops.sqlite-wal',state:'absent',bytes:0},{name:'airline-ops.sqlite-shm',state:'absent',bytes:0}],kind:'stopped-raw-set',maxRawBytes:67108864,maxDurationMs:10000});
 assert.equal(result.worker.exitCode,0);assert.equal(result.worker.bothDrained,true);assert.equal(result.productionCoverageMs,0);
 const db=new DatabaseSync(join(out,result.normalized.name),{readOnly:true});try{assert.equal(db.prepare("SELECT value FROM metadata WHERE key='schema'").get()!.value,'7');assert.deepEqual(db.prepare('SELECT * FROM run_work_read ORDER BY run_id,ordinal').all(),expected);}finally{db.close();}
 assert.deepEqual(await readFile(path),before);
});
