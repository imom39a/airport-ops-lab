import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../../apps/service/src/store.js';
import {WorkLedger} from '../../apps/service/src/work-ledger.js';

test('archive retirement keeps inherited numeric setters outside its reconciliation and exact original bytes',()=>{
 const store=new Store(':memory:'),previous=Object.getOwnPropertyDescriptor(Array.prototype,'0');
 try{
  store.run('INSERT INTO runs(id,preset,kind,status,created,activity,retained_until,clock,work_count) VALUES(?,?,?,?,?,?,?,?,0)','owned','normal','staff','active',0,0,0,'{}');
  for(const kind of ['state','initial'])store.run('INSERT INTO run_payloads VALUES(?,?,?)','owned',kind,'{}');
  store.run('INSERT INTO receipts VALUES(?,?,?,?,?,?)','owned','actor','original',' {"identity":"original"} ',' {"outcome":"committed"} ',1);
  store.run('CREATE TABLE owned_setter_effect(marker TEXT)');
  const ledger=new WorkLedger(store),tokens=['{"terminal":true}','{"id":"duplicate","unknown":1e400}','{"id":"duplicate","unknown":1e400}','null','"comma,]"'];
  store.transaction(()=>ledger.publish({kind:'import-all',runId:'owned',encoded:'['+tokens.join(',')+']'}));
  const original=store.all('SELECT * FROM receipts'),valuesBefore=store.all('SELECT occurrence,value FROM run_work_values ORDER BY occurrence');let notifications=0;const off=store.onCommit(()=>notifications++);
  // Forward normal own-index creation. Existing Store transaction-frame Array/Map
  // pushes remain allowed. Any other configured numeric setter can reenter real SQL.
  try{
   Object.defineProperty(Array.prototype,'0',{configurable:true,set:function(value:unknown){Object.defineProperty(this,'0',{value,writable:true,enumerable:true,configurable:true});if(!Array.isArray(value)&&!(value instanceof Map))store.run('INSERT INTO owned_setter_effect VALUES(?)','configured-code-reentered');}});
   ledger.publishArchiveRetirement('owned','['+tokens.slice(1).join(',')+']');
  }finally{if(previous)Object.defineProperty(Array.prototype,'0',previous);else delete Array.prototype[0];off();}
  assert.equal(store.get('SELECT count(*) AS n FROM owned_setter_effect')!.n,0,'Archive reconciliation must not introduce configured setter effects.');
  assert.equal(ledger.capture({kind:'public-all',runId:'owned'})!.raw,'['+tokens.slice(1).join(',')+']');
  assert.deepEqual(store.all('SELECT occurrence,value FROM run_work_values ORDER BY occurrence'),valuesBefore.slice(1));
  assert.deepEqual(store.all('SELECT * FROM receipts'),original);assert.equal(notifications,1);
 }finally{if(previous)Object.defineProperty(Array.prototype,'0',previous);else delete Array.prototype[0];store.close();}
});

import {DatabaseSync} from 'node:sqlite';
import {registerWorkLedgerScalar} from '../../apps/service/src/work-ledger-json.js';
import {inspectOperationalSchema} from '../../apps/service/src/operational-schema.js';
import {mkdtempSync,rmSync,readFileSync,openSync,writeSync,fsyncSync,closeSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
for(const route of ['read-view','index-name-collision'] as const)test('format6 admission rejects '+route+' triggers without changing source or originals',t=>{
 const retained=process.env.LTM_FORMAT6_REPAIR_EVIDENCE_DIR,mask=process.umask(0o077),directory=mkdtempSync(join(retained??tmpdir(),'owned6-trigger-')),path=join(directory,'owned.sqlite');
 let before='',after='',originals:unknown,nativeNamespaceRefusal:unknown;
 try{
  const store=new Store(path);try{store.run('INSERT INTO runs(id,preset,kind,status,created,activity,retained_until,clock,work_count) VALUES(?,?,?,?,?,?,?,?,0)','owned','normal','staff','active',0,0,0,'{}');for(const kind of ['state','initial'])store.run('INSERT INTO run_payloads VALUES(?,?,?)','owned',kind,'{}');store.run('INSERT INTO receipts VALUES(?,?,?,?,?,?)','owned','actor','original',' {"exact":"original"} ',' {"committed":true} ',1);
   if(route==='index-name-collision')assert.equal(store.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='index' AND name='run_work_values_identity'").get()!.n,1);
   try{store.db.exec(route==='read-view'?'CREATE TRIGGER owned_readview_write INSTEAD OF DELETE ON run_work_read BEGIN DELETE FROM run_work_order WHERE run_id=OLD.run_id AND ordinal=OLD.ordinal; END':'CREATE TRIGGER run_work_values_identity AFTER UPDATE ON run_work_values BEGIN SELECT 1; END');}catch(error){nativeNamespaceRefusal=error;if(route!=='index-name-collision')throw error;}
  }finally{store.close();}
  if(nativeNamespaceRefusal){t.skip('Actual SQLite refused the namespace collision before admission; no reachability claim.');return;}
  before=createHash('sha256').update(readFileSync(path)).digest('hex');
  const database=new DatabaseSync(path,{readOnly:true});try{registerWorkLedgerScalar(database);originals=database.prepare('SELECT * FROM receipts').all();assert.throws(()=>inspectOperationalSchema(database),/Unsupported operational schema/);}finally{database.close();}
  assert.throws(()=>new Store(path),/Unsupported operational schema/);
  const databaseAfter=new DatabaseSync(path,{readOnly:true});try{assert.deepEqual(databaseAfter.prepare('SELECT * FROM receipts').all(),originals);}finally{databaseAfter.close();}
 }finally{
  after=createHash('sha256').update(readFileSync(path)).digest('hex');
  if(retained){const evidence=Buffer.from(JSON.stringify({route,beforeDigest:before,afterDigest:after,originals,nativeNamespaceRefusal:nativeNamespaceRefusal instanceof Error?nativeNamespaceRefusal.message:null})+'\n'),fd=openSync(join(directory,'preservation.json'),'wx',0o600);try{let at=0;while(at<evidence.length){const n=writeSync(fd,evidence,at,evidence.length-at);assert.ok(n>0);at+=n;}fsyncSync(fd);}finally{closeSync(fd);}}
  else rmSync(directory,{recursive:true,force:true});process.umask(mask);if(before)assert.equal(after,before,'Public admission must leave the original database bytes unchanged.');
 }
});

import {fileURLToPath} from 'node:url';
test('both public acceptance source maps bind the independent auditor departure program',async()=>{
 const modulePath=new URL('../../scripts/lib/acceptance-store.mjs',import.meta.url).href;
 const {evidenceStore}=await import(modulePath),store=evidenceStore(fileURLToPath(new URL('../../',import.meta.url)));
 const admitted=[];
 for(const path of ['docs/agents/acceptance/ltm-airlines.json','docs/agents/acceptance/ltm-09.json']){
  const {plan}=await store.loadPlan(path),actual=await store.fingerprint(plan.sourceInputs);
  admitted.push(actual.files['docs/specifications/fixtures/departure-program-v1.json']);
 }
 assert.deepEqual(admitted,['6e373fe88d77c6c38c6bd6415e04eb0cef5c15c1bf93cc21f8ad587b2627c13c','6e373fe88d77c6c38c6bd6415e04eb0cef5c15c1bf93cc21f8ad587b2627c13c'],'Both public source fingerprints must bind actual imported JSON authority.');
});
