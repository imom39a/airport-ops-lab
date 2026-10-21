import {registerWorkLedgerScalar} from './work-ledger-json.js';
import { inspectOperationalSchema, initializeOperationalSchema } from "./operational-schema.js";
import { DatabaseSync, backup, StatementSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {types as tupleTypes} from 'node:util';

// PRIVATE premise: pristine owned import; closed default connection/cache state.
// These descriptor guards do not authenticate hidden authorizer or mode state.
const tupleApply=Reflect.apply,tupleDescriptor=Object.getOwnPropertyDescriptor;
const tuplePrototype=Object.getPrototypeOf,tupleSame=Object.is,tupleIsProxy=tupleTypes.isProxy;
const tupleWeakGet=WeakMap.prototype.get,tupleWeakSet=WeakMap.prototype.set;
const tupleWeakDelete=WeakMap.prototype.delete,tupleMapGet=Map.prototype.get;
const tupleOwners=new WeakMap<object,TupleOwner>();
const tupleSql="SELECT o.ordinal,o.occurrence,v.value FROM run_work_order o JOIN run_work_values v ON v.run_id=o.run_id AND v.occurrence=o.occurrence WHERE o.run_id=? ORDER BY o.ordinal";
type TupleOwner={db:DatabaseSync;statements:Map<string,StatementSync>;tuple?:StatementSync;pendingSafe:boolean};
type NamedWorkRow={ordinal:unknown;ordinal_type?:unknown;occurrence:unknown;value:unknown;value_type?:unknown};
type OwnedWorkTuple=readonly [unknown,unknown,unknown];
type TupleAcquisition={tuple:false;rows:NamedWorkRow[]}|{tuple:true;rows:OwnedWorkTuple[]};
type TupleSlot={target:object;key:PropertyKey;slot:PropertyDescriptor|undefined};
function tupleSameSlot(a:PropertyDescriptor|undefined,b:PropertyDescriptor|undefined):boolean {
  if(!a||!b)return a===b;
  const fields=['value','writable','get','set','enumerable','configurable'];
  for(let i=0;i<fields.length;i++){
    const x=tupleDescriptor(a,fields[i]!),y=tupleDescriptor(b,fields[i]!);
    if(!!x!==!!y||(x&&y&&!tupleSame(x.value,y.value)))return false;
  }
  return true;
}
function tupleOwnData(target:object,key:PropertyKey):PropertyDescriptor|undefined {
  const slot=tupleDescriptor(target,key);
  return slot&&tupleDescriptor(slot,'value')?slot:undefined;
}
const tupleDbPrototype=DatabaseSync.prototype,tupleStatementPrototype=StatementSync.prototype;
const tupleMapPrototype=Map.prototype,tupleArrayPrototype=Array.prototype;
const tuplePrepare=DatabaseSync.prototype.prepare,tupleNativeAll=StatementSync.prototype.all;
const tupleSetArrays=StatementSync.prototype.setReturnArrays;
const tupleArrayIteratorPrototype=tuplePrototype(tupleApply(Array.prototype[Symbol.iterator],[],[]));
const tupleMapIteratorPrototype=tuplePrototype(tupleApply(Map.prototype.keys,new Map(),[]));
// Only dynamic method/iterator stages that the tuple path bypasses are fenced.
const tupleGuardSlots:TupleSlot[]=[];
const tupleGuardKeys:readonly (readonly [object,PropertyKey])[]=[
  [tupleDbPrototype,'prepare'],[tupleStatementPrototype,'all'],[tupleStatementPrototype,'setReturnArrays'],
  [tupleMapPrototype,'get'],[tupleMapPrototype,'set'],[tupleMapPrototype,'delete'],[tupleMapPrototype,'keys'],[tupleMapPrototype,'size'],
  [tupleArrayPrototype,Symbol.iterator],[tupleArrayIteratorPrototype,'next'],[tupleMapIteratorPrototype,'next'],
];
for(let i=0;i<tupleGuardKeys.length;i++){
  const [target,key]=tupleGuardKeys[i]!;
  tupleGuardSlots[i]={target,key,slot:tupleDescriptor(target,key)};
}
function tupleStagesUnchanged():boolean {
  for(let i=0;i<tupleGuardSlots.length;i++){
    const item=tupleGuardSlots[i]!;
    if(!tupleSameSlot(tupleDescriptor(item.target,item.key),item.slot))return false;
  }
  return true;
}
function tupleStatementUnchanged(statement:StatementSync):boolean {
  return !tupleIsProxy(statement)&&tuplePrototype(statement)===tupleStatementPrototype&&!tupleDescriptor(statement,'all');
}
function tupleOwnedStore(store:object):TupleOwner|undefined {
  if(tupleIsProxy(store)||tuplePrototype(store)!==tupleStorePrototype||!tupleStagesUnchanged()||
    !tupleSameSlot(tupleDescriptor(tupleStorePrototype,'all'),tupleAllSlot)||
    !tupleSameSlot(tupleDescriptor(tupleStorePrototype,'statement'),tupleStatementSlot))return undefined;
  const owned=tupleApply(tupleWeakGet,tupleOwners,[store]) as TupleOwner|undefined;
  if(!owned||tupleDescriptor(store,'all')||tupleDescriptor(store,'statement'))return undefined;
  const db=tupleOwnData(store,'db'),cache=tupleOwnData(store,'statements');
  if(!db||db.value!==owned.db||!cache||cache.value!==owned.statements||tupleIsProxy(owned.db)||
    tuplePrototype(owned.db)!==tupleDbPrototype||tupleDescriptor(owned.db,'prepare')||
    tupleIsProxy(owned.statements)||tuplePrototype(owned.statements)!==tupleMapPrototype)return undefined;
  const methods=['get','set','delete','keys','size'];
  for(let i=0;i<methods.length;i++)if(tupleDescriptor(owned.statements,methods[i]!))return undefined;
  const ordinary=tupleApply(tupleMapGet,owned.statements,[tupleSql]) as StatementSync|undefined;
  if(ordinary&&!tupleStatementUnchanged(ordinary))return undefined;
  if(owned.tuple&&!tupleStatementUnchanged(owned.tuple))return undefined;
  return owned;
}
/** Metadata-only guard: no ordinary property Get on the ledger or its store. */
export function ownedWorkRowsEligible(ledger:object):boolean {
  if(tupleIsProxy(ledger))return false;
  const slot=tupleOwnData(ledger,'store');
  return !!slot&&typeof slot.value==='object'&&slot.value!==null&&!!tupleOwnedStore(slot.value);
}
/** Arguments have already been evaluated in the original lookup order. */
export function acquireOwnedWorkRows(store:Store,all:Store['all'],runId:unknown):TupleAcquisition {
  const owned=typeof runId==='string'&&all===tupleDefaultAll?tupleOwnedStore(store):undefined;
  if(!owned)return {rows:tupleApply(all,store,[tupleSql,runId]) as NamedWorkRow[],tuple:false};
  // Preserve ordinary cache lookup/population/eviction before tuple acquisition.
  tupleApply(tupleDefaultStatement,store,[tupleSql]);
  let statement=owned.tuple;
  if(!statement){
    // This one handle never enters the ordinary get/all/run cache or escapes.
    statement=tupleApply(tuplePrepare,owned.db,[tupleSql]) as StatementSync;
    tupleApply(tupleSetArrays,statement,[true]);
    owned.tuple=statement;
  }
  // Eager default native INTEGER conversion completes before row validation.
  return {rows:tupleApply(tupleNativeAll,statement,[runId]) as OwnedWorkTuple[],tuple:true};
}

// Pending-read ownership is monotonic: observed statement interception can expose
// a cached handle whose mode changes after descriptors have been restored.
const pendingObjectPrototype=Object.prototype,pendingOwnKeys=Reflect.ownKeys;
const pendingGetSlot=tupleDescriptor(StatementSync.prototype,'get');
const pendingRunSlot=tupleDescriptor(StatementSync.prototype,'run');
const pendingExecSlot=tupleDescriptor(DatabaseSync.prototype,'exec');
function pendingExtraStagesUnchanged():boolean {
  return tupleSameSlot(tupleDescriptor(tupleStorePrototype,'get'),pendingStoreGetSlot)&&
    tupleSameSlot(tupleDescriptor(tupleStorePrototype,'run'),pendingStoreRunSlot)&&
    tupleSameSlot(tupleDescriptor(tupleStatementPrototype,'get'),pendingGetSlot)&&
    tupleSameSlot(tupleDescriptor(tupleStatementPrototype,'run'),pendingRunSlot)&&
    tupleSameSlot(tupleDescriptor(tupleDbPrototype,'exec'),pendingExecSlot);
}
function pendingConstructionStagesUnchanged():boolean {
  return tupleStagesUnchanged()&&pendingExtraStagesUnchanged()&&
    tupleSameSlot(tupleDescriptor(tupleStorePrototype,'all'),tupleAllSlot)&&
    tupleSameSlot(tupleDescriptor(tupleStorePrototype,'statement'),tupleStatementSlot);
}
function pendingStoreState(store:object,sql:unknown):TupleOwner|undefined {
  const owned=tupleOwnedStore(store);
  if(!owned||!owned.pendingSafe||typeof sql!=='string'||tupleDescriptor(store,'get')||tupleDescriptor(store,'run')||
    !pendingExtraStagesUnchanged()||tupleDescriptor(owned.db,'exec'))return undefined;
  const statement=tupleApply(tupleMapGet,owned.statements,[sql]) as StatementSync|undefined;
  if(statement&&(!tupleStatementUnchanged(statement)||tupleDescriptor(statement,'get')||tupleDescriptor(statement,'run')))return undefined;
  return owned;
}
function notePendingStatementUse(store:object,sql:unknown):void {
  const owned=tupleApply(tupleWeakGet,tupleOwners,[store]) as TupleOwner|undefined;
  if(owned&&owned.pendingSafe&&!pendingStoreState(store,sql))owned.pendingSafe=false;
}
/** Metadata only; no property Get or caller-provided validity assertion. */
export function ownedPendingReadStore(owner:object):Store|undefined {
  if(owner===null||(typeof owner!=='object'&&typeof owner!=='function')||tupleIsProxy(owner))return undefined;
  const slot=tupleOwnData(owner,'store');
  return slot&&slot.value!==null&&typeof slot.value==='object'&&tupleApply(tupleWeakGet,tupleOwners,[slot.value])?slot.value:undefined;
}
export function ownedPendingReadEligible(owner:object,demand:unknown,sql:string):demand is {kind:string;id:string} {
  if(demand===null||typeof demand!=='object'||tupleIsProxy(demand)||tuplePrototype(demand)!==pendingObjectPrototype||
    tuplePrototype(pendingObjectPrototype)!==null||tupleDescriptor(pendingObjectPrototype,'id'))return false;
  const keys=pendingOwnKeys(demand),kind=tupleOwnData(demand,'kind'),id=tupleOwnData(demand,'id');
  if(keys.length!==2||!kind||kind.value!=='pending'||!id||typeof id.value!=='string')return false;
  const store=ownedPendingReadStore(owner);
  return !!store&&!!pendingStoreState(store,sql);
}
/** Closed caller has already established default ownership; preserve cache history. */
export function stageOwnedPendingQuery(store:Store,sql:string,..._args:unknown[]):void {
  notePendingStatementUse(store,sql);
  tupleApply(tupleDefaultStatement,store,[sql]);
}

type CommitScalars = Readonly<Record<string,string|number|boolean|null>>;
type CommitProjection = {capture:()=>CommitScalars|undefined;holders:{value:CommitScalars|undefined}[]};
function captureProjection(projection:CommitProjection) {
  let value:CommitScalars|undefined;
  try {
    const raw=projection.capture();
    if(raw){const entries=Object.entries(raw);if(entries.length>16||entries.some(([key,value])=>key.length>64||(typeof value==='string'?value.length>128:typeof value==='number'?!Number.isFinite(value):value!==null&&typeof value!=='boolean')))throw Error();value=Object.freeze(Object.fromEntries(entries));}
  }catch {value=undefined;}
  for(const holder of projection.holders)holder.value=value;
}
export class Store {
  readonly db: DatabaseSync;
  private depth = 0;
  diagnostic?: (source: "afterCommit" | "commitListener") => void;
  private commitSnapshots: Map<string,CommitProjection>[] = [];
  private commitCallbacks: (() => void)[][] = [];
  private statements = new Map<string, StatementSync>();
  private commitListeners = new Set<() => void>();
  onCommit(listener: () => void) { this.commitListeners.add(listener); return () => this.commitListeners.delete(listener); }
  private notifyCommit() { for (const listener of this.commitListeners) { try { listener(); } catch (error) { this.reportDiagnostic("commitListener"); throw error; } } }
  private reportDiagnostic(source: "afterCommit" | "commitListener") { try { this.diagnostic?.(source); } catch {} }
  constructor(path: string) {
    const pendingConstructionDefault=pendingConstructionStagesUnchanged();
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    try {
      registerWorkLedgerScalar(this.db);
      inspectOperationalSchema(this.db);
      this.db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000");
      initializeOperationalSchema(this.db);
    } catch (error) { this.db.close(); throw error; }
    // Subclasses and borrowed receivers are not tuple owners.
    if(tuplePrototype(this)===Store.prototype){
      const db=tupleOwnData(this,'db'),cache=tupleOwnData(this,'statements');
      if(db&&cache)tupleApply(tupleWeakSet,tupleOwners,[this,{db:db.value,statements:cache.value,pendingSafe:pendingConstructionDefault&&pendingConstructionStagesUnchanged()&&!tupleDescriptor(db.value,'prepare')&&!tupleDescriptor(db.value,'exec')}]);
    }
  }

  transaction<T>(fn: () => T): T {
    const level = this.depth,
      name = `nested_${level}`;
    const changesBefore = level === 0 ? this.db.prepare("SELECT total_changes() AS count").get()!.count : undefined;
    this.db.exec(level === 0 ? "BEGIN IMMEDIATE" : `SAVEPOINT ${name}`);
    this.depth++;
    this.commitCallbacks.push([]);
    this.commitSnapshots.push(new Map());
    let result: T;
    try {
      result = fn();
      if (result && typeof result === "object" && "then" in result)
        throw new Error(
          "SQLite authority transactions must finish synchronously.",
        );
      if (level === 0) for (const capture of this.commitSnapshots[0]!.values()) captureProjection(capture);
      this.db.exec(level === 0 ? "COMMIT" : `RELEASE SAVEPOINT ${name}`);
    } catch (error) {
      try {
        this.db.exec(
          level === 0 ? "ROLLBACK" : `ROLLBACK TO SAVEPOINT ${name}`,
        );
        if (level !== 0) this.db.exec(`RELEASE SAVEPOINT ${name}`);
      } finally {
        this.commitCallbacks.pop();
        this.commitSnapshots.pop();
        this.depth--;
      }
      throw error;
    }
    const snapshots = this.commitSnapshots.pop()!;
    const callbacks = this.commitCallbacks.pop()!;
    this.depth--;
    if (level === 0) {
      for (const callback of callbacks) {
        try {
          callback();
        } catch (error) {
          if (this.diagnostic) this.reportDiagnostic("afterCommit");
          else console.error("Commit notification failed", error);
        }
      }
      if (changesBefore !== this.db.prepare("SELECT total_changes() AS count").get()!.count) this.notifyCommit();
    } else { this.commitCallbacks[level - 1]!.push(...callbacks); for(const [key,projection] of snapshots){const parent=this.commitSnapshots[level-1]!;const previous=parent.get(key);if(previous){previous.holders.push(...projection.holders);previous.capture=projection.capture;}else if(parent.size<1024)parent.set(key,projection);} }
    return result;
  }
  afterCommit(callback: () => void) {
    if (this.depth === 0) callback();
    else this.commitCallbacks[this.depth - 1]!.push(callback);
  }
  /** Capture final transaction scalars immediately before outer COMMIT, then
   * notify only after success. Capture failure cannot change domain behavior. */
  afterCommitSnapshot(key:string,capture:()=>CommitScalars|undefined,notify:(value:CommitScalars|undefined)=>void) {
    const holder:{value:CommitScalars|undefined}={value:undefined};
    if(this.depth===0){captureProjection({capture,holders:[holder]});notify(holder.value);}
    else {
      const frame=this.commitSnapshots[this.depth-1]!;
      if(key.length<=512){const previous=frame.get(key);if(previous){previous.holders.push(holder);previous.capture=capture;}else if(frame.size<1024)frame.set(key,{capture,holders:[holder]});}
      this.afterCommit(()=>notify(holder.value));
    }
  }
  get<T = Record<string, any>>(sql: string, ...args: any[]): T | undefined {
    notePendingStatementUse(this,sql);
    return this.statement(sql).get(...args) as T | undefined;
  }
  all<T = Record<string, any>>(sql: string, ...args: any[]): T[] {
    notePendingStatementUse(this,sql);
    return this.statement(sql).all(...args) as T[];
  }
  run(sql: string, ...args: any[]) {
    notePendingStatementUse(this,sql);
    const result = this.statement(sql).run(...args);
    if (this.depth === 0 && result.changes) this.notifyCommit();
    return result;
  }
  private statement(sql: string): StatementSync {
    notePendingStatementUse(this,sql);
    let statement = this.statements.get(sql);
    if (!statement) {
      notePendingStatementUse(this,sql);
      statement = this.db.prepare(sql);
      // SQL is normally a fixed application string. Bound the cache for callers
      // such as diagnostics that may supply additional statements.
      if (this.statements.size >= 256)
        this.statements.delete(this.statements.keys().next().value!);
      this.statements.set(sql, statement);
    }
    return statement;
  }
  async backup(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    await backup(this.db, path);
  }
  close() {
    // Drop isolated ownership before the original cache/connection close stage.
    tupleApply(tupleWeakDelete,tupleOwners,[this]);
    this.statements.clear();
    this.db.close();
  }
}

// Captured after class definition and before owned construction/configuration.
const tupleStorePrototype=Store.prototype,tupleDefaultAll=Store.prototype.all;
const tupleAllSlot=tupleDescriptor(tupleStorePrototype,'all');
const tupleStatementSlot=tupleDescriptor(tupleStorePrototype,'statement');
const tupleDefaultStatement:(this:Store,sql:string)=>StatementSync=tupleStatementSlot!.value;

const pendingStoreGetSlot=tupleDescriptor(tupleStorePrototype,'get');
const pendingStoreRunSlot=tupleDescriptor(tupleStorePrototype,'run');
