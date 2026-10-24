import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../../apps/service/src/store.js';
import {Authority} from '../../apps/service/src/authority.js';
import {RunPersistence} from '../../apps/service/src/run-persistence.js';

// Functional regression. The separately retained public HTTP timeout is the
// performance RED; this test makes no latency or private-branch claim.
test('pending reads retain inherited id callback errors and rollback', async t => {
  for (const mode of ['canonical-tail-delete', 'same-error'] as const) {
    await t.test(mode, () => {
      const store = new Store(':memory:');
      try {
        const authority = new Authority(store);
        const created = authority.create('normal', 'staff', 'pending-owner-control');
        const runId = created.runId;
        const runs = new RunPersistence(store);
        const before = runs.read({kind: 'pending', id: runId});
        assert.ok(before);
        assert.ok(JSON.parse(before.pending).length > 0);
        const priorId = Object.getOwnPropertyDescriptor(Object.prototype, 'id');
        assert.equal(priorId, undefined);
        const sentinel = new Error('inherited pending id refusal');
        let getterCalls = 0;
        let commits = 0;
        const release = store.onCommit(() => { commits++; });
        let caught: unknown;
        try {
          store.transaction(() => {
            Object.defineProperty(Object.prototype, 'id', {
              configurable: true,
              get() {
                getterCalls++;
                if (mode === 'same-error') throw sentinel;
                store.run(
                  'DELETE FROM run_work_order WHERE run_id=? AND ordinal=(SELECT max(ordinal) FROM run_work_order WHERE run_id=?)',
                  runId,
                  runId,
                );
                return undefined;
              },
            });
            try {
              return runs.read({kind: 'pending', id: runId});
            } finally {
              if (priorId) Object.defineProperty(Object.prototype, 'id', priorId);
              else Reflect.deleteProperty(Object.prototype, 'id');
            }
          });
        } catch (error) {
          caught = error;
        } finally {
          release();
        }
        assert.equal(getterCalls, 1);
        if (mode === 'same-error') {
          assert.equal(caught, sentinel);
        } else {
          assert.ok(caught instanceof Error);
          assert.equal(caught.message, 'Unsupported WorkLedger record.');
        }
        assert.equal(commits, 0);
        assert.equal(runs.read({kind: 'pending', id: runId})?.pending, before.pending);
      } finally {
        store.close();
      }
    });
  }
});

// Functional regression: restoring prepare does not restore ownership of a
// statement that escaped through that public native interception point.
test('pending reads retain escaped summary statement modes after prepare restoration', () => {
  const store = new Store(':memory:');
  try {
    const authority = new Authority(store);
    const {runId} = authority.create('normal', 'staff', 'retained-summary-control');
    const runs = new RunPersistence(store);
    const before = runs.read({kind: 'pending', id: runId});
    assert.ok(before);
    const expectedCount = JSON.parse(before.pending).length;
    assert.ok(expectedCount > 0);
    const beforeRecord = authority.record(runId);
    const rows = () => store.all(
      'SELECT o.ordinal,o.occurrence,v.value FROM run_work_order o JOIN run_work_values v ON v.run_id=o.run_id AND v.occurrence=o.occurrence WHERE o.run_id=? ORDER BY o.ordinal',
      runId,
    );
    const beforeRows = rows();
    let commits = 0;
    const release = store.onCommit(() => { commits++; });
    try {
      // Public, fixed SQL pressure exceeds the documented 256-statement bound.
      // It forces a subsequent prepare without exposing the private cache.
      for (let index = 0; index < 257; index++)
        store.get(`SELECT ${index} AS pending_cache_pressure`);
      const prepare = store.db.prepare;
      const priorPrepare = Object.getOwnPropertyDescriptor(store.db, 'prepare');
      const held: {summary?: ReturnType<typeof prepare>} = {};
      Object.defineProperty(store.db, 'prepare', {
        configurable: true,
        value: function(this: typeof store.db, ...args: Parameters<typeof prepare>) {
          const statement = prepare.call(this, ...args);
          // Public native column metadata identifies the actual density summary.
          if (statement.columns().map(column => column.name).join(',') ===
              'count,lo,hi,bad_ordinal') held.summary = statement;
          return statement;
        },
      });
      try {
        assert.equal(runs.read({kind: 'pending', id: runId})?.pending, before.pending);
      } finally {
        if (priorPrepare) Object.defineProperty(store.db, 'prepare', priorPrepare);
        else Reflect.deleteProperty(store.db, 'prepare');
      }
      const summary = held.summary;
      assert.ok(summary);
      try {
        summary.setReadBigInts(true);
        const native = summary.get(runId);
        assert.ok(native);
        assert.equal(typeof native.count, 'bigint');
        assert.equal(native.count, BigInt(expectedCount));
        assert.equal(native.lo, 0n);
        assert.equal(native.hi, BigInt(expectedCount - 1));
        assert.equal(native.bad_ordinal, 0n);
        assert.throws(
          () => runs.read({kind: 'pending', id: runId}),
          error => error instanceof Error &&
            Object.getPrototypeOf(error) === Error.prototype &&
            error.message === 'Unsupported WorkLedger record.',
        );
      } finally {
        summary.setReadBigInts(false);
      }
      assert.equal(runs.read({kind: 'pending', id: runId})?.pending, before.pending);
      assert.deepEqual(authority.record(runId), beforeRecord);
      assert.deepEqual(rows(), beforeRows);
      assert.equal(commits, 0);
    } finally {
      release();
    }
  } finally {
    store.close();
  }
});

// Functional boundaries for same-write observation reuse. The public native
// request timeout remains the independent performance oracle.
test('pending writes retain committed statement prefixes outside an owning transaction', () => {
  const store=new Store(':memory:');
  try {
    const {runId}=new Authority(store).create('normal','staff','pending-write-prefix');
    const runs=new RunPersistence(store),before=JSON.parse(runs.read({kind:'pending',id:runId})!.pending);
    assert.ok(before.length>1);
    const pending=structuredClone(before);
    pending[0].payload={marker:'first-committed'};
    pending[1].payload={marker:'second-not-issued'};
    const sentinel=new Error('first statement notification');
    let calls=0;
    const release=store.onCommit(()=>{calls++;throw sentinel;});
    try{assert.throws(()=>runs.write({kind:'pending',id:runId,pending}),error=>error===sentinel);}
    finally{release();}
    const after=JSON.parse(runs.read({kind:'pending',id:runId})!.pending);
    assert.equal(calls,1);
    assert.deepEqual(after,[pending[0],...before.slice(1)]);
  }finally{store.close();}
});

test('pending writes observe serializer canonical DML before the metadata header and roll it back', () => {
  const store=new Store(':memory:');
  try {
    const {runId}=new Authority(store).create('normal','staff','pending-write-serializer');
    const runs=new RunPersistence(store),before=runs.read({kind:'pending',id:runId})!.pending;
    let serialized=0;
    const pending=JSON.parse(before);
    pending[0].toJSON=()=>{
      serialized++;
      store.run('DELETE FROM run_work_order WHERE run_id=? AND ordinal=(SELECT max(ordinal) FROM run_work_order WHERE run_id=?)',runId,runId);
      return {...pending[0],toJSON:undefined};
    };
    assert.throws(()=>store.transaction(()=>runs.write({kind:'pending',id:runId,pending})),
      error=>error instanceof Error&&error.message==='Unsupported operational payload.');
    assert.equal(serialized,1);
    assert.equal(runs.read({kind:'pending',id:runId})!.pending,before);
  }finally{store.close();}
});

test('pending writes retain a metadata interceptor canonical mutation and original capture refusal', () => {
  const store=new Store(':memory:');
  try {
    const {runId}=new Authority(store).create('normal','staff','pending-write-header');
    const runs=new RunPersistence(store),before=runs.read({kind:'pending',id:runId})!.pending;
    const get=store.get;
    let mutated=0;
    Object.defineProperty(store,'get',{configurable:true,value:function(this:Store,sql:string,...args:unknown[]){
      const row=get.call(this,sql,...args);
      if(sql.startsWith('SELECT r.id,r.preset,r.kind,r.status')&&sql.includes('WHERE r.id=?')){
        mutated++;
        this.db.prepare('DELETE FROM run_work_order WHERE run_id=? AND ordinal=(SELECT max(ordinal) FROM run_work_order WHERE run_id=?)').run(runId,runId);
      }
      return row;
    }});
    try{assert.throws(()=>store.transaction(()=>runs.write({kind:'pending',id:runId,pending:JSON.parse(before)})),
      error=>error instanceof Error&&error.message==='Unsupported WorkLedger record.');}
    finally{Reflect.deleteProperty(store,'get');}
    assert.equal(mutated,1);
    assert.equal(runs.read({kind:'pending',id:runId})!.pending,before);
  }finally{store.close();}
});

test('pending writes in a native owning transaction publish the encoded original once', () => {
  const store=new Store(':memory:');
  try {
    const {runId}=new Authority(store).create('normal','staff','pending-write-original');
    const runs=new RunPersistence(store),pending=JSON.parse(runs.read({kind:'pending',id:runId})!.pending);
    pending[0].payload={marker:'encoded-original'};
    let commits=0;
    const release=store.onCommit(()=>{commits++;});
    try{store.transaction(()=>runs.write({kind:'pending',id:runId,pending}));}finally{release();}
    assert.deepEqual(JSON.parse(runs.read({kind:'pending',id:runId})!.pending),pending);
    assert.equal(commits,1);
  }finally{store.close();}
});
