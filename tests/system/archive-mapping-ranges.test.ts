import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../../apps/service/src/store.js';
import {RunPersistence} from '../../apps/service/src/run-persistence.js';

// Public physical persistence seam. These cases establish equivalence, not a
// timing RED or private branch activation. Mechanism evidence stays separate.
function fixture(store:Store) {
  store.run('INSERT INTO runs(id,preset,kind,status,created,activity,retained_until,clock,work_count) VALUES(?,?,?,?,?,?,?,?,0)','ranges','normal','staff','active',0,0,0,'{}');
  store.run('INSERT INTO run_payloads VALUES(?,?,?)','ranges','state','{}');
  store.run('INSERT INTO run_payloads VALUES(?,?,?)','ranges','initial','{}');
  const runs=new RunPersistence(store);
  runs.write({kind:'pending',id:'ranges',pending:JSON.parse('[{"token":"a"},{"token":"b"},{"token":"b"},{"token":"c"},{"token":"d"}]')});
  return runs;
}
function retire(runs:RunPersistence,labels:string[]) {
  runs.writeArchiveRetirement({kind:'operation',id:'ranges',sequence:1,state:JSON.parse('{}'),clock:JSON.parse('{}'),pending:JSON.parse(JSON.stringify(labels.map(token=>({token}))))});
}
function inventory(store:Store) {
  return store.all('SELECT o.ordinal,o.occurrence,v.value FROM run_work_order o JOIN run_work_values v ON v.run_id=o.run_id AND v.occurrence=o.occurrence WHERE o.run_id=? ORDER BY o.ordinal','ranges').map(row=>[row.ordinal,row.occurrence,row.value]);
}
test('archive retirement preserves duplicate FIFO identity across reorder and insert boundaries',async t=>{
  for(const labels of [[],['a'],['a','b','b','c','d'],['b','b','c','d'],['a','b','b','c'],['a','b','c','d'],['c','d','new','a','b','b'],['b','b','new','c','d'],['new','other']])await t.test(JSON.stringify(labels),()=>{
    const stores=[new Store(':memory:'),new Store(':memory:')];
    try {
      const runs=stores.map(fixture);
      const original=stores[1]!.run;
      // A supported interceptor deliberately selects the original point loop.
      stores[1]!.run=function(sql,...args){return Reflect.apply(original,this,[sql,...args]);};
      for(let i=0;i<2;i++)retire(runs[i]!,labels);
      assert.equal(runs[0]!.read({kind:'pending',id:'ranges'})!.pending,JSON.stringify(labels.map(token=>({token}))));
      assert.deepEqual(inventory(stores[0]!),inventory(stores[1]!));
      if(JSON.stringify(labels)==='["b","b","new","c","d"]')assert.deepEqual(inventory(stores[0]!).map(row=>row[1]),[2,3,6,4,5]);
      assert.equal(stores[0]!.get('SELECT work_count FROM runs WHERE id=?','ranges')!.work_count,labels.length);
      assert.deepEqual(stores[0]!.all('PRAGMA foreign_key_check'),[]);
    }finally{for(const store of stores)store.close();}
  });
});
test('archive intercepted point refusal preserves exact error and owning rollback',()=>{
  const store=new Store(':memory:');
  try {
    const runs=fixture(store),before=runs.read({kind:'record',id:'ranges'}),rows=inventory(store),sentinel=new Error('point refusal');
    const original=store.run;let points=0;
    store.run=function(sql,...args){
      if(sql==='UPDATE run_work_order SET ordinal=? WHERE run_id=? AND ordinal=?'&&++points===2)throw sentinel;
      return Reflect.apply(original,this,[sql,...args]);
    };
    assert.throws(()=>retire(runs,['b','b','c','d']),error=>error===sentinel);
    assert.equal(points,2);
    store.run=original;
    assert.deepEqual(runs.read({kind:'record',id:'ranges'}),before);
    assert.deepEqual(inventory(store),rows);
  }finally{store.close();}
});

test('archive retirement matches original loop for exhaustive short plans and seeded varied plans',()=>{
  const plans:string[][]=[[]];
  for(let length=1;length<=3;length++){
    for(let code=0;code<3**length;code++){
      let rest=code;const labels:string[]=[];
      for(let index=0;index<length;index++){labels.push(['a','b','new'][rest%3]!);rest=Math.floor(rest/3);}
      plans.push(labels);
    }
  }
  let seed=421;
  for(let sample=0;sample<40;sample++){
    const labels:string[]=[];
    for(let index=0;index<sample%9;index++){seed=(seed*1664525+1013904223)>>>0;labels.push(['a','b','c','d','new'][seed%5]!);}
    plans.push(labels);
  }
  for(const labels of plans){
    const active=new Store(':memory:'),legacy=new Store(':memory:');
    try {
      const a=fixture(active),b=fixture(legacy),original=legacy.run;
      legacy.run=function(sql,...args){return Reflect.apply(original,this,[sql,...args]);};
      retire(a,labels);retire(b,labels);
      assert.equal(a.read({kind:'pending',id:'ranges'})!.pending,JSON.stringify(labels.map(token=>({token}))));
      assert.deepEqual(inventory(active),inventory(legacy),JSON.stringify(labels));
    }finally{active.close();legacy.close();}
  }
});
test('nested archive publication rolls back both range mapping and enclosing operation',()=>{
  const store=new Store(':memory:');
  try{
    const runs=fixture(store),before=runs.read({kind:'record',id:'ranges'}),rows=inventory(store),sentinel=new Error('outer refusal');
    assert.throws(()=>store.transaction(()=>{retire(runs,['b','b','c','d']);throw sentinel;}),error=>error===sentinel);
    assert.deepEqual(runs.read({kind:'record',id:'ranges'}),before);
    assert.deepEqual(inventory(store),rows);
  }finally{store.close();}
});
