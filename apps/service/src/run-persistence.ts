import {types as pendingWriteTypes} from 'node:util';
import {ledgerNativesUnchanged} from './work-ledger-bootstrap.js';
import {WorkLedger,tryReadOwnedPending,type PendingWorkPublication} from './work-ledger.js';
import {meta,joins,integrity,workIntegrity,checked,type PhysicalRow} from './run-read-admission.js';
import type {Clock, OperationalState} from '@airline/contracts';
import type {RunMetadata, RunRecord, Work} from './authority.js';
import {Store,ownedPendingReadStore} from './store.js';
type RunStatus = 'active'|'replaced'|'expired';
export type RunRead = {kind:'metadata';id:string}|{kind:'clock';id:string}|{kind:'snapshot';id:string}|{kind:'state';id:string}|{kind:'initial';id:string}|{kind:'pending';id:string}|{kind:'record';id:string}|{kind:'records';status:'all'|RunStatus};
type SnapshotRow = Pick<RunRecord,'id'|'preset'|'kind'|'status'|'replacement'|'sequence'|'state'|'clock'>;
export type ReadResult<D extends RunRead> = D extends {kind:'metadata'}?RunMetadata|undefined:D extends {kind:'clock'}?{clock:string}|undefined:D extends {kind:'snapshot'}?SnapshotRow|undefined:D extends {kind:'state'}?{state:string}|undefined:D extends {kind:'initial'}?{initial_state:string}|undefined:D extends {kind:'pending'}?{pending:string}|undefined:D extends {kind:'record'}?RunRecord|undefined:RunRecord[];
type NewRun=Pick<RunMetadata,'id'|'preset'|'kind'|'status'|'created'|'activity'|'retained_until'>;
export type RunWrite={kind:'create';run:NewRun;state:OperationalState;clock:Clock;seedPending:()=>Work[]}|{kind:'operation';id:string;sequence:number;state:OperationalState;clock:Clock;pending:Work[]}|{kind:'checkpoint';id:string;sequence:number;clock:Clock}|{kind:'pending';id:string;pending:Work[]}|{kind:'backfill';id:string;state:OperationalState;initial:OperationalState};
const ownDescriptor=Object.getOwnPropertyDescriptor;
/** Physical run ownership only. Callers retain authority, parse order and transactions. */
export class RunPersistence {
 constructor(private readonly store:Store){}
 read<D extends RunRead>(demand:D):ReadResult<D>;
 read(demand:RunRead):unknown {
  const columns=demand.kind==='metadata'?meta:demand.kind==='clock'?'r.clock':demand.kind==='snapshot'?'r.id,r.preset,r.kind,r.status,r.replacement,r.sequence,s.value AS state,r.clock':demand.kind==='state'?'s.value AS state':demand.kind==='initial'?'i.value AS initial_state':demand.kind==='pending'?'NULL AS pending':meta+',s.value AS state,i.value AS initial_state,r.clock,NULL AS pending';
  const base=`SELECT ${columns},${integrity},${workIntegrity} AS work_valid,0 AS physical_orphan FROM runs r${joins}`;
  const absent=Array(columns.split(',').length+6).fill('NULL').join(',')+',1';
  const orphan="SELECT "+absent+" WHERE EXISTS(SELECT 1 FROM run_payloads x LEFT JOIN runs parent ON parent.id=x.run_id WHERE parent.id IS NULL";
  const owned=tryReadOwnedPending(this,demand,base+' WHERE r.id=? UNION ALL '+orphan+' AND x.run_id=?)');
  if(owned.handled)return owned.value;
  const db=this.store.db;db.exec('SAVEPOINT owned_run_read');
  try {
   const finish=(row:PhysicalRow)=>{
    const value=checked(row),id=typeof value.id==='string'?value.id:demand.kind==='records'?undefined:demand.id;
    if(id===undefined)throw Error('Unsupported operational payload.');
    if(ownDescriptor(value,'pending')){const work=new WorkLedger(this.store).capture({kind:'public-all',runId:id});if(!work)throw Error('Unsupported operational payload.');value.pending=work.raw;}
    return value;
   };
   let value:unknown;
   if(demand.kind==='records'){
    if(this.store.get('SELECT 1 FROM run_work_order w LEFT JOIN runs r ON r.id=w.run_id WHERE r.id IS NULL UNION ALL SELECT 1 FROM run_work_values w LEFT JOIN runs r ON r.id=w.run_id WHERE r.id IS NULL LIMIT 1'))throw Error('Unsupported WorkLedger record.');
    value=this.store.all<PhysicalRow>(base+(demand.status==='all'?'':' WHERE r.status=?')+' UNION ALL '+orphan+')',...(demand.status==='all'?[]:[demand.status])).map(finish);
   }else{
    const id=demand.id,row=this.store.get<PhysicalRow>(base+' WHERE r.id=? UNION ALL '+orphan+' AND x.run_id=?)',id,id);
    if(!row)new WorkLedger(this.store).capture({kind:'public-all',runId:id});
    value=row?finish(row):undefined;
   }
   db.exec('RELEASE SAVEPOINT owned_run_read');return value;
  }catch(error){try{db.exec('ROLLBACK TO SAVEPOINT owned_run_read');}catch{}try{db.exec('RELEASE SAVEPOINT owned_run_read');}catch{}throw error;}


 }
 write(change:RunWrite):void {
  if(change.kind==='create'){
   const {id,preset,kind,status,created,activity,retained_until}=change.run;
   const state=JSON.stringify(change.state),initial=JSON.stringify(change.state),clock=JSON.stringify(change.clock),pending=JSON.stringify(change.seedPending());
   if([state,initial,clock,pending].some(value=>value===undefined))this.store.get('SELECT ?,?,?,?,?,?,?,?,?,?,?',id,preset,kind,status,created,activity,retained_until,state,initial,clock,pending);
   this.store.run('INSERT INTO runs(id,preset,kind,status,created,activity,retained_until,clock,work_count) VALUES(?,?,?,?,?,?,?,?,0)',id,preset,kind,status,created,activity,retained_until,clock);
   for(const [kind,value] of [['state',state],['initial',initial]])this.store.run('INSERT INTO run_payloads VALUES(?,?,?)',id,kind,value);
   new WorkLedger(this.store).publish({kind:'import-all',runId:id,encoded:pending!});
   return;
  }
  this.writeUpdate(change,{publish:(publication,edit)=>publication?publication.publish(edit.encoded):new WorkLedger(this.store).publish(edit)});
 }
 /** Direct archive callers own rollback; ordinary writes retain their statement boundaries. */
 writeArchiveRetirement(change:Extract<RunWrite,{kind:'operation'}>):void {
  this.store.transaction(()=>this.writeUpdate(change,{
   publish:(publication,edit)=>publication?publication.publishArchiveRetirement(edit.encoded):new WorkLedger(this.store).publishArchiveRetirement(edit.runId,edit.encoded),
  }));
 }
 private writeUpdate(change:Exclude<RunWrite,{kind:'create'}>,pendingPublication:{publish(publication:PendingWorkPublication|undefined,edit:{kind:'import-all';runId:string;encoded:string}):void}):void {
  const id=change.id,sequence=change.kind==='operation'||change.kind==='checkpoint'?change.sequence:undefined;
  // Encoding remains before the physical observation: getters may reenter SQL.
  let state:string|undefined,initial:string|undefined,clock:string|undefined,pending:string|undefined;
  const finish=(publication?:PendingWorkPublication)=>{
  const selected = change.kind==='operation' ? [['state',state],['pending',pending]] : change.kind==='backfill' ? [['state',state],['initial',initial]] : change.kind==='pending' ? [['pending',pending]] : [];
  const encoded = change.kind==='operation'?[state,clock,pending]:change.kind==='backfill'?[state,initial]:change.kind==='pending'?[pending]:[clock];
  // Use SQLite's own binding refusal for an undefined JSON encoding, including a missing parent.
  if(encoded.some(value=>value===undefined))this.store.get('SELECT '+encoded.map(()=>'?').join(','),...encoded);
  const row=this.read({kind:'metadata',id});
  if(!row)return;
  if(change.kind==='operation'||change.kind==='checkpoint')this.store.run('UPDATE runs SET clock=?,sequence=? WHERE id=?',clock,sequence,id);
  for(const [kind,value]of selected){if(kind==='pending')pendingPublication.publish(publication,{kind:'import-all',runId:id,encoded:value!});else this.store.run('UPDATE run_payloads SET value=? WHERE run_id=? AND kind=?',value,id,kind);}
  };
  if(change.kind==='operation'){
   state=JSON.stringify(change.state);clock=JSON.stringify(change.clock);
   return WorkLedger.withPendingSerialization(()=>this.store,id,change,(encoded,publication)=>{pending=encoded;finish(publication);});
  }
  else if(change.kind==='checkpoint')clock=JSON.stringify(change.clock);
  else if(change.kind==='pending'){
   return WorkLedger.withPendingSerialization(()=>this.store,id,change,(encoded,publication)=>{pending=encoded;if(pendingWriteDefault(this)&&publication.tryPending())return;finish(publication);});
  }
  else {state=JSON.stringify(change.state);initial=JSON.stringify(change.initial);}
  finish();
 }
}

const pendingWritePrototype=RunPersistence.prototype,pendingWriteDescriptor=Object.getOwnPropertyDescriptor,pendingWriteProxy=pendingWriteTypes.isProxy;
const pendingWriteMethods=['read','write','writeUpdate'] as const;
const pendingWriteSlots=pendingWriteMethods.map(key=>pendingWriteDescriptor(pendingWritePrototype,key));
const pendingWriteProducer=pendingWriteDescriptor(WorkLedger,'withPendingSerialization');
function pendingWriteDefault(owner:RunPersistence):boolean {
  if(!ledgerNativesUnchanged()||!ownedPendingReadStore(owner)||pendingWriteProxy(owner)||Object.getPrototypeOf(owner)!==pendingWritePrototype)return false;
  const same=(a:PropertyDescriptor|undefined,b:PropertyDescriptor|undefined)=>{
    if(!a||!b)return a===b;
    const fields=['value','writable','get','set','enumerable','configurable'];
    for(let i=0;i<fields.length;i++)if(a[fields[i] as keyof PropertyDescriptor]!==b[fields[i] as keyof PropertyDescriptor])return false;
    return true;
  };
  if(!same(pendingWriteDescriptor(WorkLedger,'withPendingSerialization'),pendingWriteProducer))return false;
  for(let i=0;i<pendingWriteMethods.length;i++)if(pendingWriteDescriptor(owner,pendingWriteMethods[i]!)||!same(pendingWriteDescriptor(pendingWritePrototype,pendingWriteMethods[i]!),pendingWriteSlots[i]))return false;
  return true;
}
