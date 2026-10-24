import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../../apps/service/src/store.js';
import {WorkLedger,type WorkCaptureDemand} from '../../apps/service/src/work-ledger.js';
const factsSql="SELECT EXISTS(SELECT 1 FROM run_work_read WHERE run_id=? AND fast_shape=0 LIMIT 1) AS uncertain,EXISTS(SELECT 1 FROM run_work_read WHERE run_id=? AND fast_shape=1 GROUP BY work_id HAVING count(*)>1 LIMIT 1) AS duplicate";
function fixture(store:Store,encoded='[{"unknown":1},{"unknown":2}]'){
 store.run('INSERT INTO runs(id,preset,kind,status,created,activity,retained_until,clock,work_count) VALUES(?,?,?,?,?,?,?,?,0)','facts','normal','staff','active',0,0,0,'{}');
 const ledger=new WorkLedger(store);
 store.transaction(()=>ledger.publish({kind:'import-all',runId:'facts',encoded}));
 return ledger;
}
test('complete captures preserve uncertain lexical records and current canonical corruption refusal',()=>{
 const store=new Store(':memory:');try{
  const raw='[{"unknown":1e400},{"zero":-0},{"unknown":1e400}]',ledger=fixture(store,raw);
  assert.equal(ledger.capture({kind:'public-all',runId:'facts'})!.raw,raw);
  store.run('UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=1','{},{}','facts');
  assert.throws(()=>ledger.capture({kind:'public-all',runId:'facts'}),SyntaxError);
 }finally{store.close();}
});
test('capture preserves original get callable and two runId getter evaluations at facts',()=>{
 const store=new Store(':memory:');try{
  const ledger=fixture(store),events:string[]=[],original=store.get;
  Object.defineProperty(store,'get',{configurable:true,get(){events.push('get');return function(this:Store,sql:string,...args:unknown[]){
   assert.equal(this,store);events.push(sql===factsSql?'facts':'query');return Reflect.apply(original,this,[sql,...args]);
  };}});
  const demand:WorkCaptureDemand={kind:'public-all',get runId(){events.push('id');return 'facts';}};
  assert.equal(ledger.capture(demand)!.raw,'[{"unknown":1},{"unknown":2}]');
  const index=events.indexOf('facts');assert.ok(index>=3);assert.deepEqual(events.slice(index-3,index+1),['get','id','id','facts']);
 }finally{store.close();}
});
test('mapping mutation after local density retains original facts query and current capture refusal',()=>{
 const store=new Store(':memory:');try{
  const ledger=fixture(store),original=store.get;let originalFacts=0;
  store.get=function<T = Record<string, any>>(this:Store,sql:string,...args:unknown[]):T|undefined{
   if(sql===factsSql){originalFacts++;store.run('DELETE FROM run_work_order WHERE run_id=? AND ordinal=0','facts');}
   return (original<T>).call(this,sql,...args);
  };
  assert.throws(()=>ledger.capture({kind:'public-all',runId:'facts'}),/Unsupported WorkLedger record/);
  assert.equal(originalFacts,1);
  assert.equal(store.get('SELECT count(*) AS n FROM run_work_order WHERE run_id=?','facts')!.n,2);
 }finally{store.close();}
});
