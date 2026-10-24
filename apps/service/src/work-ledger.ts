import {types as pendingWriteTypes} from 'node:util';
import {ledgerFastTarget,ledgerNativesUnchanged,ledgerNativeNow} from './work-ledger-bootstrap.js';
import type {Work} from './authority.js';
import {ownedWorkRowsEligible,acquireOwnedWorkRows,ownedPendingReadStore,ownedPendingReadEligible,stageOwnedPendingQuery,ownedPendingWriteEligible,publishOwnedArchiveMapping,ownedDirectFactsEligible,acquireOwnedDirectFacts,type Store} from './store.js';
import {checked,pendingHeaderSql,metadataHeaderSql,type PhysicalRow} from './run-read-admission.js';
import {splitWorkArray,withSerializedWorkArray} from './work-ledger-json.js';

export type WorkCaptureDemand = {kind:'public-all'|'pulse'|'accepted'|'archive';runId:string} | {kind:'settle';runId:string;target:number} | {kind:'final';runId:string;earlier:Work};
export type WorkCapture = Readonly<{mode:'legacy'|'cohort';raw:string;count:number;detached?:Work[]}>;
type WorkPublication = {kind:'import-all';runId:string;encoded:string} | {kind:'finish';runId:string;earlier:Work;pending:Work[]};
export type PendingWorkPublication = {publish(encoded:string):void;publishArchiveRetirement(encoded:string):void;tryPending():boolean};
type FinishFrame={runId:string;earlier:Work;count:number;ordinal:number|undefined;consumed:boolean};
const WeakMapConstructor=WeakMap,WeakSetConstructor=WeakSet,weakGet=WeakMap.prototype.get,weakSet=WeakMap.prototype.set,weakHas=WeakSet.prototype.has,weakAdd=WeakSet.prototype.add;
const stringify=JSON.stringify;
const pendingAdmissions=new WeakSetConstructor<WorkLedger>(),weakDelete=WeakSet.prototype.delete;
const pendingOwnDescriptor=Object.getOwnPropertyDescriptor;
const pendingCensusSql="WITH input AS MATERIALIZED (SELECT ? AS forward_id,? AS reverse_id),selected AS MATERIALIZED (SELECT i.forward_id,i.reverse_id,rp.id IS NULL AS forward_missing,rv.id IS NULL AS reverse_missing FROM input i LEFT JOIN runs rp ON rp.id=i.forward_id LEFT JOIN runs rv ON rv.id=i.reverse_id) SELECT 1 FROM selected s CROSS JOIN run_work_order o LEFT JOIN run_work_values v ON v.run_id=o.run_id AND v.occurrence=o.occurrence WHERE o.run_id=s.forward_id AND (s.forward_missing OR v.occurrence IS NULL OR typeof(o.ordinal)<>'integer' OR o.ordinal<0 OR typeof(o.occurrence)<>'integer' OR o.occurrence<=0 OR o.encoded_input IS NOT NULL) UNION ALL SELECT 1 FROM selected s CROSS JOIN run_work_values v LEFT JOIN run_work_order o ON o.occurrence=v.occurrence WHERE v.run_id=s.reverse_id AND (s.reverse_missing OR o.occurrence IS NULL OR o.run_id IS NOT v.run_id OR typeof(v.occurrence)<>'integer' OR v.occurrence<=0 OR typeof(v.value)<>'text') LIMIT 1";
const pendingDensitySql="SELECT count(*) AS count,min(ordinal) AS lo,max(ordinal) AS hi,sum(CASE WHEN typeof(ordinal)<>'integer' OR ordinal<0 THEN 1 ELSE 0 END) AS bad_ordinal FROM run_work_order WHERE run_id=?";
const MapConstructor=Map,mapGet=Map.prototype.get,mapSet=Map.prototype.set;

const parse = JSON.parse, safeInteger = Number.isSafeInteger, apply = Reflect.apply;
const push = Array.prototype.push, join = Array.prototype.join, setPrototype = Object.setPrototypeOf;
function unsupported():never {throw new Error('Unsupported WorkLedger record.');}

/** The ordered record bytes are the sole pending-work truth. Frames own bytes,
 * not mutable graphs, statements or a transaction surviving their synchronous use. */
export class WorkLedger {
  private readonly owned=new WeakSetConstructor<Work>();
  private readonly frames=new WeakMapConstructor<Work[],FinishFrame>();
  private readonly rawFrames=new WeakMapConstructor<WorkCapture,string[]>();
  private readonly occurrenceFrames=new WeakMapConstructor<WorkCapture,number[]>();
  constructor(private readonly store:Store, private readonly now:()=>number=ledgerNativeNow) {}
  capture(demand:WorkCaptureDemand):WorkCapture|undefined {
    const pendingAdmission=apply(weakHas,pendingAdmissions,[this]);
    const directFactsEntry=!pendingAdmission&&directFactsCapture(this,demand)&&ownedDirectFactsEligible(this);
    const fast=demand.kind==='settle'&&ledgerFastTarget(this.now,demand.target);
    const target=fast&&demand.kind==='settle'?new Date(demand.target).toISOString():undefined;
    const db=this.store.db;
    db.exec('SAVEPOINT owned_work_capture');
    try {
      if(pendingAdmission)stageOwnedPendingQuery(this.store,pendingCensusSql,demand.runId,demand.runId);
      else if(this.store.get(pendingCensusSql,demand.runId,demand.runId))unsupported();
      if(this.store.get('SELECT 1 FROM run_work_order WHERE run_id=? AND occurrence IS NULL GROUP BY occurrence HAVING count(*)<>1 LIMIT 1',demand.runId))unsupported();
      const parent=this.store.get<{work_count:unknown;count_type:unknown}>('SELECT work_count,typeof(work_count) AS count_type FROM runs WHERE id=?',demand.runId);
      if(!parent){db.exec('RELEASE SAVEPOINT owned_work_capture');return undefined;}
      if(parent.count_type!=='integer'||typeof parent.work_count!=='number'||!safeInteger(parent.work_count)||parent.work_count<0)unsupported();
      if(pendingAdmission)stageOwnedPendingQuery(this.store,pendingDensitySql,demand.runId);
      else {
      const summary=this.store.get<{count:number;lo:number|null;hi:number|null;bad_ordinal:number}>(pendingDensitySql,demand.runId)!;
      if(summary.count!==parent.work_count||summary.bad_ordinal|| (summary.count?(summary.lo!==0||summary.hi!==summary.count-1):(summary.lo!==null||summary.hi!==null)))unsupported();
      }
      // The generated bit is canonical, not an independently writable hint.
      // Unknown records still force a complete capture before any callback.
      const factsStore=this.store,factsGet=factsStore.get;
      const factsSql='SELECT EXISTS(SELECT 1 FROM run_work_read WHERE run_id=? AND fast_shape=0 LIMIT 1) AS uncertain,EXISTS(SELECT 1 FROM run_work_read WHERE run_id=? AND fast_shape=1 GROUP BY work_id HAVING count(*)>1 LIMIT 1) AS duplicate';
      const firstFactsId=demand.runId,secondFactsId=demand.runId;
      const acquiredFacts=directFactsEntry&&directFactsCapture(this,demand)&&ownedDirectFactsEligible(this)?acquireOwnedDirectFacts(factsStore,factsGet,factsSql,firstFactsId,secondFactsId):{handled:false as const};
      const facts=(acquiredFacts.handled?acquiredFacts.value:apply(factsGet,factsStore,[factsSql,firstFactsId,secondFactsId])) as {uncertain:number;duplicate:number};
      const uncertain=!!facts.uncertain,duplicate=!!facts.duplicate;
      let cohort=fast&&!uncertain&&!duplicate;
      let fullTuples:readonly (readonly [unknown,unknown,unknown])[]|undefined;
      const allRows=()=>{
        if(!ownedWorkRowsEligible(this))return this.store.all<{ordinal:unknown;ordinal_type?:unknown;occurrence:unknown;value:unknown;value_type?:unknown}>('SELECT o.ordinal,o.occurrence,v.value FROM run_work_order o JOIN run_work_values v ON v.run_id=o.run_id AND v.occurrence=o.occurrence WHERE o.run_id=? ORDER BY o.ordinal',demand.runId);
        // Preserve receiver -> callable -> argument evaluation exactly once.
        const store=this.store,all=store.all,runId=demand.runId;
        const acquired=acquireOwnedWorkRows(store,all,runId);
        if(acquired.tuple){fullTuples=acquired.rows;return [];}
        return acquired.rows;
      };
      let rows=cohort?this.store.all<{ordinal:unknown;ordinal_type:unknown;occurrence:unknown;value:unknown;value_type:unknown}>("SELECT w.ordinal,typeof(w.ordinal) AS ordinal_type,o.occurrence,w.value,typeof(w.value) AS value_type FROM run_work_read w JOIN run_work_order o ON o.run_id=w.run_id AND o.ordinal=w.ordinal WHERE w.run_id=? AND status NOT IN ('done','cancelled','failed') AND (time_basis='wall' OR status='blocked' OR (status='pending' AND time_basis='simulation' AND due_time<=?)) ORDER BY w.ordinal",demand.runId,target):allRows();
      if(cohort&&!ledgerNativesUnchanged()){cohort=false;rows=allRows();}
      const values:string[]=[],occurrences:number[]=[];setPrototype(values,null);setPrototype(occurrences,null);
      if(fullTuples){
        for(let index=0;index<fullTuples.length;index++){
          const row=fullTuples[index]!,ordinal=row[0],occurrence=row[1],value=row[2];
          if(ordinal!==index||!safeInteger(occurrence)||typeof occurrence!=='number'||occurrence<=0||typeof value!=='string')unsupported();
          if(uncertain)parse(value);
          apply(push,values,[value]);apply(push,occurrences,[occurrence]);
        }
      }else{
      for(let index=0;index<rows.length;index++){
        const row=rows[index]!;
        if((cohort&&row.ordinal_type!=='integer')||(!cohort&&row.ordinal!==index)||!safeInteger(row.occurrence)||typeof row.occurrence!=='number'||row.occurrence<=0||(cohort&&row.value_type!=='text')||typeof row.value!=='string')unsupported();
        // A current generated fast_shape=1 includes the pinned native standalone
        // parse/numeric proof from this exact canonical value. Any uncertain row
        // sends the WHOLE acquisition through standalone native validation.
        if(uncertain)parse(row.value);
        apply(push,values,[row.value]);apply(push,occurrences,[row.occurrence]);
      }
      }
      const raw='['+apply(join,values,[','])+']';
      let detached:Work[]|undefined;
      if(cohort){
        detached=parse(raw);
        for(let i=0;i<detached!.length;i++)apply(weakAdd,this.owned,[detached![i]]);
      }else if(demand.kind==='final'&&this.now===ledgerNativeNow&&ledgerNativesUnchanged()&&!uncertain&&!duplicate&&apply(weakHas,this.owned,[demand.earlier])){
        detached=parse(raw);
        let ordinal:number|undefined;
        for(let i=0;i<detached!.length;i++)if(detached![i]!.id===demand.earlier.id){ordinal=i;break;}
        apply(weakSet,this.frames,[detached,{runId:demand.runId,earlier:demand.earlier,count:parent.work_count,ordinal,consumed:false}]);
      }
      const captured:WorkCapture={mode:cohort?'cohort':'legacy',raw,count:parent.work_count,...(detached?{detached}:{})};
      apply(weakSet,this.rawFrames,[captured,values]);
      apply(weakSet,this.occurrenceFrames,[captured,occurrences]);
      db.exec('RELEASE SAVEPOINT owned_work_capture');
      return captured;
    }catch(error){try{db.exec('ROLLBACK TO SAVEPOINT owned_work_capture');}catch{}try{db.exec('RELEASE SAVEPOINT owned_work_capture');}catch{}throw error;}
  }
  /** Closed producer: its methods reconcile only these already encoded bytes.
   * No transaction is added to ordinary publication; archive owns its old scope. */
  static withPendingSerialization<T>(readStore:()=>Store,runId:string,change:{readonly pending:unknown},use:(encoded:string|undefined,publication:PendingWorkPublication)=>T):T {
    let open=true;
    const checkOpen=()=>{if(!open)throw new Error('Work array encoding scope closed.');};
    try{return withSerializedWorkArray(change,(encoded,split)=>use(encoded,{
      tryPending:()=>{
        checkOpen();
        const store=readStore(),owner={store};
        // The serializer and splitter are lexical producers. An arbitrary caller
        // cannot hand this operation a header receipt or a skipped-check flag.
        if(typeof encoded!=='string'||!pendingWriteChange(change,runId)||!ledgerNativesUnchanged()||!pendingCaptureUnchanged()||!ownedPendingWriteEligible(owner,metadataHeaderSql))return false;
        const db=store.db;db.exec('SAVEPOINT owned_run_read');
        try {
          const row=store.get<PhysicalRow>(metadataHeaderSql,runId,runId);
          if(!row){new WorkLedger(store).capture({kind:'public-all',runId});db.exec('RELEASE SAVEPOINT owned_run_read');return true;}
          const value=checked(row),id=typeof value.id==='string'?value.id:runId;
          if(pendingOwnDescriptor(value,'pending')){
            const work=new WorkLedger(store).capture({kind:'public-all',runId:id});
            if(!work)throw Error('Unsupported operational payload.');value.pending=work.raw;
          }
          db.exec('RELEASE SAVEPOINT owned_run_read');
        }catch(error){try{db.exec('ROLLBACK TO SAVEPOINT owned_run_read');}catch{}try{db.exec('RELEASE SAVEPOINT owned_run_read');}catch{}throw error;}
        const values=split(),ledger=new WorkLedger(store);
        // Continue from the checked original header on a failed endpoint fence.
        // The full capture is still fresh; only two redundant executions reuse it.
        const closed=pendingWriteChange(change,runId)&&ledgerNativesUnchanged()&&pendingCaptureUnchanged()&&ownedPendingWriteEligible(owner,metadataHeaderSql);
        if(closed)apply(weakAdd,pendingAdmissions,[ledger]);
        try{ledger.replaceEncodedRows({runId},values);}finally{if(closed)apply(weakDelete,pendingAdmissions,[ledger]);}
        return true;
      },
      publish:actual=>{checkOpen();const ledger=new WorkLedger(readStore());if(actual===encoded)ledger.replaceSerialized(runId,split);else ledger.publish({kind:'import-all',runId,encoded:actual});},
      publishArchiveRetirement:actual=>{checkOpen();const ledger=new WorkLedger(readStore());if(actual===encoded)ledger.replaceArchiveSerialized(runId,split);else ledger.publishArchiveRetirement(runId,actual);},
    }));}finally{open=false;}
  }
  private replaceSerialized(runId:string,split:()=>string[]):void {
    const values=split();
    this.replaceEncodedRows({runId},values);
  }
  private replaceArchiveSerialized(runId:string,split:()=>string[]):void {
    this.store.transaction(()=>{
      const values=split();
      this.replaceArchiveRows(runId,values);
    });
  }
  publish(edit:WorkPublication):void {
    if(edit.kind==='finish'){
      const frame:FinishFrame|undefined=apply(weakGet,this.frames,[edit.pending]);
      if(frame&&(frame.consumed||frame.runId!==edit.runId||frame.earlier!==edit.earlier))throw new Error('WorkLedger finish scope closed.');
      if(frame&&!frame.consumed&&frame.runId===edit.runId&&frame.earlier===edit.earlier&&ledgerNativesUnchanged()&&this.now===ledgerNativeNow&&edit.pending.length>=frame.count&&edit.pending.length<=frame.count+1){
        frame.consumed=true;
        // No callbacks or mutable aliases occur on the audited done branch between
        // full final capture and this encoding stage. Unknown branches use import.
        const replacements:Array<{ordinal:number;value:string}>=[];
        if(frame.ordinal!==undefined)apply(push,replacements,[{ordinal:frame.ordinal,value:stringify(edit.pending[frame.ordinal])}]);
        if(edit.pending.length>frame.count)apply(push,replacements,[{ordinal:frame.count,value:stringify(edit.pending[frame.count])}]);
        const current=this.capture({kind:'public-all',runId:edit.runId});
        if(!current)return;
        for(let i=0;i<replacements.length;i++){
          const row=replacements[i]!;
          if(row.ordinal<frame.count)this.store.run('UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=?',row.value,edit.runId,row.ordinal);
          else this.store.run('INSERT INTO run_work_order(run_id,ordinal,encoded_input) VALUES(?,?,?)',edit.runId,row.ordinal,row.value);
        }
        this.store.run('UPDATE runs SET work_count=? WHERE id=?',edit.pending.length,edit.runId);
        return;
      }
      // Full final bytes were already captured before all supported callbacks.
      // Never requery/replay to construct the legacy outer encoded replacement.
      if(frame)frame.consumed=true;
      this.publish({kind:'import-all',runId:edit.runId,encoded:JSON.stringify(edit.pending)});
      return;
    }
    // Encoding has already occurred at the caller's original serializer stage.
    const values=splitWorkArray(edit.encoded);
    this.replaceEncodedRows(edit,values);
  }
  private replaceEncodedRows(edit:{runId:string},values:string[]):void {
    const current=this.capture({kind:'public-all',runId:edit.runId});
    if(!current)return;
    const prior:string[]=apply(weakGet,this.rawFrames,[current]);
    this.replaceRows(edit.runId,values,current,prior);
  }
  private replaceRows(runId:string,values:string[],current:WorkCapture,prior:string[]):void {
    for(let ordinal=0;ordinal<values.length;ordinal++){
      if(ordinal>=current.count)this.store.run('INSERT INTO run_work_order(run_id,ordinal,encoded_input) VALUES(?,?,?)',runId,ordinal,values[ordinal]);
      else if(prior[ordinal]!==values[ordinal])this.store.run('UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=?',values[ordinal],runId,ordinal);
    }
    if(values.length<current.count)this.store.run('DELETE FROM run_work_order WHERE run_id=? AND ordinal>=?',runId,values.length);
    this.store.run('UPDATE runs SET work_count=? WHERE id=?',values.length,runId);
  }
  /** Closed archive replacement. Each direct call owns its rollback boundary. */
  publishArchiveRetirement(runId:string,encoded:string):void {
    this.store.transaction(()=>{
      const values=splitWorkArray(encoded);
      this.replaceArchiveRows(runId,values);
    });
  }
  private replaceArchiveRows(runId:string,values:string[]):void {
      const archiveClosed=ledgerNativesUnchanged()&&archivePublicationUnchanged(this);
      const current=this.capture({kind:'public-all',runId});
      if(!current)return;
      const prior:string[]=apply(weakGet,this.rawFrames,[current]);
      const occurrences:number[]=apply(weakGet,this.occurrenceFrames,[current]);
      const offset=current.count+values.length+1;
      // Choose fallback before any mapping DML; do not retry an observed SQL error.
      if(!safeInteger(offset)||!safeInteger(current.count+offset)){
        this.replaceRows(runId,values,current,prior);return;
      }
      const queues=new MapConstructor<string,{keys:number[];next:number}>(),retained=new MapConstructor<number,boolean>();
      for(let i=0;i<prior.length;i++){
        let queue=apply(mapGet,queues,[prior[i]!]);
        if(!queue){queue={keys:[],next:0};setPrototype(queue.keys,null);apply(mapSet,queues,[prior[i]!,queue]);}
        apply(push,queue.keys,[i]);
      }
      const plan:Array<{ordinal:number;oldOrdinal:number|undefined;value:string}>=[];setPrototype(plan,null);
      for(let ordinal=0;ordinal<values.length;ordinal++){
        const value=values[ordinal]!,queue=apply(mapGet,queues,[value]);
        const oldOrdinal=queue&&queue.next<queue.keys.length?queue.keys[queue.next++]:undefined;
        if(oldOrdinal!==undefined)apply(mapSet,retained,[oldOrdinal,true]);
        apply(push,plan,[{ordinal,oldOrdinal,value}]);
      }
      const removed:number[]=[];setPrototype(removed,null);
      for(let i=0;i<current.count;i++)if(!apply(mapGet,retained,[i]))apply(push,removed,[occurrences[i]!]);
      if(archiveClosed&&ledgerNativesUnchanged()&&archivePublicationUnchanged(this)&&publishOwnedArchiveMapping(this,runId,offset,values.length,removed,plan))return;
      // No supported callback/serializer sees this synchronous transient layout.
      this.store.run('UPDATE run_work_order SET ordinal=ordinal+? WHERE run_id=?',offset,runId);
      for(let i=0;i<current.count;i++)if(!apply(mapGet,retained,[i]))this.store.run('DELETE FROM run_work_order WHERE run_id=? AND occurrence=?',runId,occurrences[i]);
      for(let i=0;i<plan.length;i++){
        const row=plan[i]!;
        if(row.oldOrdinal===undefined)this.store.run('INSERT INTO run_work_order(run_id,ordinal,encoded_input) VALUES(?,?,?)',runId,row.ordinal,row.value);
        else this.store.run('UPDATE run_work_order SET ordinal=? WHERE run_id=? AND ordinal=?',row.ordinal,runId,row.oldOrdinal+offset);
      }
      this.store.run('UPDATE runs SET work_count=? WHERE id=?',values.length,runId);
  }
}

// One closed operation, not an exported skip flag or retained validity token.
const pendingCaptureSlot=pendingOwnDescriptor(WorkLedger.prototype,'capture');
function pendingCaptureUnchanged():boolean {
  const current=pendingOwnDescriptor(WorkLedger.prototype,'capture');
  if(!current||!pendingCaptureSlot)return false;
  const fields=['value','writable','get','set','enumerable','configurable'];
  for(let i=0;i<fields.length;i++){
    const a=pendingOwnDescriptor(current,fields[i]!),b=pendingOwnDescriptor(pendingCaptureSlot,fields[i]!);
    if(!!a!==!!b||(a&&b&&a.value!==b.value))return false;
  }
  return true;
}
export function tryReadOwnedPending(owner:object,demand:unknown,sql:string):{handled:false}|{handled:true;value:unknown} {
  if(sql!==pendingHeaderSql||!pendingCaptureUnchanged()||!ownedPendingReadEligible(owner,demand,sql))return {handled:false};
  const store=ownedPendingReadStore(owner);
  if(!store)return {handled:false};
  const db=store.db;db.exec('SAVEPOINT owned_run_read');
  try {
    // The original records-dispatch demand lookup remains at this point.
    void demand.kind; // Own-data pending by entry guard; preserve this dispatch Get.
    const boundId=demand.id,row=store.get<PhysicalRow>(sql,boundId,boundId);
    if(!row){new WorkLedger(store).capture({kind:'public-all',runId:boundId});db.exec('RELEASE SAVEPOINT owned_run_read');return {handled:true,value:undefined};}
    const value=checked(row),id=typeof value.id==='string'?value.id:demand.kind==='records'?undefined:demand.id;
    if(id===undefined)throw Error('Unsupported operational payload.');
    if(pendingOwnDescriptor(value,'pending')){
      const ledger=new WorkLedger(store);
      // A failed endpoint guard continues from the ORIGINAL row; no header replay.
      const closed=id===boundId&&pendingCaptureUnchanged()&&ownedPendingReadEligible(owner,demand,sql);
      if(closed)apply(weakAdd,pendingAdmissions,[ledger]);
      try{const work=ledger.capture({kind:'public-all',runId:id});if(!work)throw Error('Unsupported operational payload.');value.pending=work.raw;}
      finally{if(closed)apply(weakDelete,pendingAdmissions,[ledger]);}
    }
    db.exec('RELEASE SAVEPOINT owned_run_read');return {handled:true,value};
  }catch(error){try{db.exec('ROLLBACK TO SAVEPOINT owned_run_read');}catch{}try{db.exec('RELEASE SAVEPOINT owned_run_read');}catch{}throw error;}
}

const pendingWritePrototype=Object.prototype,pendingWriteKeys=Reflect.ownKeys,pendingWriteProxy=pendingWriteTypes.isProxy,pendingWriteGetPrototype=Object.getPrototypeOf;
function pendingWriteChange(change:object,runId:string):boolean {
  if(pendingWriteProxy(change)||pendingWriteGetPrototype(change)!==pendingWritePrototype)return false;
  const keys=pendingWriteKeys(change),kind=pendingOwnDescriptor(change,'kind'),id=pendingOwnDescriptor(change,'id'),pending=pendingOwnDescriptor(change,'pending');
  return keys.length===3&&!!kind&&!!pendingOwnDescriptor(kind,'value')&&kind.value==='pending'&&!!id&&!!pendingOwnDescriptor(id,'value')&&id.value===runId&&!!pending&&!!pendingOwnDescriptor(pending,'value');
}


const archiveLedgerPrototype=WorkLedger.prototype;
const archiveLedgerSlots=['capture','publishArchiveRetirement','replaceArchiveRows','replaceArchiveSerialized'];
const archiveLedgerDescriptors=archiveLedgerSlots.map(key=>pendingOwnDescriptor(archiveLedgerPrototype,key));
function archivePublicationUnchanged(ledger:WorkLedger):boolean {
  if(pendingWriteProxy(ledger)||pendingWriteGetPrototype(ledger)!==archiveLedgerPrototype)return false;
  for(let i=0;i<archiveLedgerSlots.length;i++){
    const key=archiveLedgerSlots[i]!;
    if(pendingOwnDescriptor(ledger,key))return false;
    const actual=pendingOwnDescriptor(archiveLedgerPrototype,key),expected=archiveLedgerDescriptors[i];
    if(!actual||!expected)return false;
    for(const field of ['value','get','set','writable','enumerable','configurable'])if(pendingOwnDescriptor(actual,field)?.value!==pendingOwnDescriptor(expected,field)?.value)return false;
  }
  return true;
}


/** No ordinary Get on demand/ledger during this metadata-only proof. */
function directFactsCapture(ledger:WorkLedger,demand:WorkCaptureDemand):boolean {
 if(pendingWriteProxy(ledger)||pendingWriteGetPrototype(ledger)!==archiveLedgerPrototype||pendingOwnDescriptor(ledger,'capture')||!pendingCaptureUnchanged())return false;
 if(!demand||typeof demand!=='object'||pendingWriteProxy(demand)||pendingWriteGetPrototype(demand)!==pendingWritePrototype)return false;
 const keys=pendingWriteKeys(demand),kind=pendingOwnDescriptor(demand,'kind'),id=pendingOwnDescriptor(demand,'runId');
 return keys.length===2&&!!kind&&!!pendingOwnDescriptor(kind,'value')&&kind.value==='public-all'&&!!id&&!!pendingOwnDescriptor(id,'value')&&typeof id.value==='string';
}
