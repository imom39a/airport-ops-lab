import assert from 'node:assert/strict';
import type {DatabaseSync} from 'node:sqlite';
import {registerWorkLedgerScalar} from '../../apps/service/src/work-ledger-json.js';
/** Physical controls for NEW exclusively owned test databases. Never an audit oracle. */
export function ownedPending(db:DatabaseSync,runId:string):string {
 const parent=db.prepare('SELECT work_count FROM runs WHERE id=?').get(runId)!;
 const format=db.prepare("SELECT value FROM metadata WHERE key='schema'").get()!.value;
 const records=db.prepare('SELECT ordinal,value FROM '+((format==='6'||format==='7')?'run_work_read':'run_work')+' WHERE run_id=? ORDER BY ordinal').all(runId);
 assert.equal(records.length,parent.work_count);
 records.forEach((row,index)=>{assert.equal(row.ordinal,index);assert.equal(typeof row.value,'string');JSON.parse(String(row.value));});
 return '['+records.map(row=>String(row.value)).join(',')+']';
}
export function replaceOwnedPending(db:DatabaseSync,runId:string,encoded:string):void {
 registerWorkLedgerScalar(db);
 const work:unknown=JSON.parse(encoded);assert.ok(Array.isArray(work));
 const format=db.prepare("SELECT value FROM metadata WHERE key='schema'").get()!.value;
 db.prepare('DELETE FROM '+((format==='6'||format==='7')?'run_work_order':'run_work')+' WHERE run_id=?').run(runId);
 work.forEach((value,ordinal)=>db.prepare((format==='6'||format==='7')?'INSERT INTO run_work_order(run_id,ordinal,encoded_input) VALUES(?,?,?)':'INSERT INTO run_work(run_id,ordinal,value) VALUES(?,?,?)').run(runId,ordinal,JSON.stringify(value)));
 db.prepare('UPDATE runs SET work_count=? WHERE id=?').run(work.length,runId);
}
