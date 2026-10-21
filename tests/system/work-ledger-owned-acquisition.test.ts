import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../../apps/service/src/store.js';
import {Authority,type Work} from '../../apps/service/src/authority.js';
import {RunPersistence} from '../../apps/service/src/run-persistence.js';
import {WorkLedger} from '../../apps/service/src/work-ledger.js';
import {harness} from '../api/helpers.js';
import {employee,identityCommand,ProductClient,productLab,productSecret} from '../support/product-identity.js';

const wall=Date.parse('2026-10-04T12:00:00.000Z');
const fullRows='SELECT o.ordinal,o.occurrence,v.value FROM run_work_order o JOIN run_work_values v ON v.run_id=o.run_id AND v.occurrence=o.occurrence WHERE o.run_id=? ORDER BY o.ordinal';
function work(id:string):Work{return {id,kind:'check-in',dueTime:'2026-10-05T12:00:00.000Z',timeBasis:'simulation',order:1,status:'pending',attempt:0,operationId:'op-'+id,payload:{},workstationId:'simulator'};}

test('full acquisition preserves ordinary row modes, warm fallback and rollback notifications',()=>{
 const store=new Store(':memory:');
 try{
  const authority=new Authority(store,()=>wall),run=authority.create('normal','staff','owned-mode'),ledger=new WorkLedger(store,()=>wall);
  store.transaction(()=>new RunPersistence(store).write({kind:'pending',id:run.runId,pending:[work('first'),work('second')]}));
  const tokens=[' \n'+JSON.stringify(work('first'))+' \t',JSON.stringify(work('second'))];
  store.run('UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=0',tokens[0],run.runId);
  const expected={mode:'legacy',raw:'['+tokens.join(',')+']',count:2};
  assert.deepEqual(ledger.capture({kind:'public-all',runId:run.runId}),expected);
  const one=store.get(fullRows,run.runId),all=store.all(fullRows,run.runId);
  assert.equal(Object.getPrototypeOf(one),null);assert.equal(Array.isArray(one),false);
  assert.deepEqual(Object.keys(one!),['ordinal','occurrence','value']);assert.equal(one!.value,tokens[0]);
  assert.equal(all.length,2);assert.ok(all.every(row=>Object.getPrototypeOf(row)===null&&!Array.isArray(row)));
  const original=Object.getOwnPropertyDescriptor(store.db,'prepare'),sentinel=new Error('prepare must remain unused on a warm cache');
  Object.defineProperty(store.db,'prepare',{configurable:true,value(){throw sentinel;}});
  try{assert.deepEqual(ledger.capture({kind:'public-all',runId:run.runId}),expected);}
  finally{if(original)Object.defineProperty(store.db,'prepare',original);else Reflect.deleteProperty(store.db,'prepare');}
  let notifications=0,escapedCallbacks=0;const release=store.onCommit(()=>{notifications++;});
  try{
   const rollback=new Error('discard owned acquisition mutation');
   assert.throws(()=>store.transaction(()=>{store.run('UPDATE runs SET activity=activity+1 WHERE id=?',run.runId);store.afterCommit(()=>{escapedCallbacks++;});throw rollback;}),error=>error===rollback);
   assert.equal(notifications,0);assert.equal(escapedCallbacks,0);assert.deepEqual(ledger.capture({kind:'public-all',runId:run.runId}),expected);
   const result=store.run('UPDATE runs SET activity=activity+1 WHERE id=?',run.runId);
   assert.equal(typeof result.changes,'number');assert.equal(typeof result.lastInsertRowid,'number');assert.equal(result.changes,1);assert.equal(notifications,1);
  }finally{release();}
 }finally{store.close();}
});

test('full acquisition retains lookup-before-getter and the same public interception error',()=>{
 const store=new Store(':memory:');
 try{
  const authority=new Authority(store,()=>wall),run=authority.create('normal','staff','owned-getter'),ledger=new WorkLedger(store,()=>wall),pending=[work('getter')];
  store.transaction(()=>new RunPersistence(store).write({kind:'pending',id:run.runId,pending}));
  let reads=0;const original=Object.getOwnPropertyDescriptor(store,'all'),sentinel=new Error('owned public all sentinel');
  const demand={kind:'public-all' as const,get runId(){if(++reads===8)Object.defineProperty(store,'all',{configurable:true,value(){throw sentinel;}});return run.runId;}};
  try{
   assert.deepEqual(ledger.capture(demand),{mode:'legacy',raw:JSON.stringify(pending),count:1});assert.equal(reads,8);
   assert.throws(()=>ledger.capture({kind:'public-all',runId:run.runId}),error=>error===sentinel);
  }finally{if(original)Object.defineProperty(store,'all',original);else Reflect.deleteProperty(store,'all');}
 }finally{store.close();}
});

test('named identity shares a warm acquisition connection without changing pending or ordinary row modes',async t=>{
 const account=await productLab();t.after(()=>account.dispose());
 const provisioned=identityCommand(account.databasePath,'create',employee);assert.equal(provisioned.status,0,'Synthetic identity provisioning succeeds');
 const lab=await harness({databasePath:account.databasePath,productIdentity:{secret:productSecret},now:()=>wall,schedulerIntervalMs:100000});t.after(()=>lab.dispose());
 const run=lab.authority.create('normal','staff','owned-shared-identity'),pending=[work('identity-work')];
 lab.store.transaction(()=>new RunPersistence(lab.store).write({kind:'pending',id:run.runId,pending}));
 const ledger=new WorkLedger(lab.store,()=>wall),expected={mode:'legacy',raw:JSON.stringify(pending),count:1};
 assert.deepEqual(ledger.capture({kind:'public-all',runId:run.runId}),expected);
 const named=new ProductClient(lab.base);assert.equal((await named.login()).status,200);assert.equal((await named.session()).status,200);
 assert.deepEqual(ledger.capture({kind:'public-all',runId:run.runId}),expected);
 const rows=lab.store.all(fullRows,run.runId);assert.equal(rows.length,1);assert.equal(Object.getPrototypeOf(rows[0]),null);assert.equal(rows[0]!.value,JSON.stringify(pending[0]));
 assert.equal((await named.request('/api/auth/sign-out',{})).status,200);assert.equal((await named.session()).status,401);
 assert.deepEqual(ledger.capture({kind:'public-all',runId:run.runId}),expected);
 const firstClose=lab.close();assert.equal(lab.close(),firstClose);await firstClose;
 await account.start({now:()=>wall});const reopened=new ProductClient(account.base);assert.equal((await reopened.login()).status,200);assert.equal((await reopened.session()).status,200);
});
