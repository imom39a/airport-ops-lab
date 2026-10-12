import { DatabaseSync, backup, type StatementSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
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
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db
      .exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      INSERT OR IGNORE INTO metadata VALUES('schema','1');
      CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,actor_id TEXT UNIQUE NOT NULL,csrf TEXT NOT NULL,staff INTEGER NOT NULL DEFAULT 0,created INTEGER NOT NULL,expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,preset TEXT NOT NULL,kind TEXT NOT NULL,status TEXT NOT NULL,replacement TEXT,created INTEGER NOT NULL,activity INTEGER NOT NULL,retained_until INTEGER NOT NULL,sequence INTEGER NOT NULL DEFAULT 0,state TEXT NOT NULL,initial_state TEXT NOT NULL,clock TEXT NOT NULL,pending TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS memberships(run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,actor_id TEXT NOT NULL,role TEXT NOT NULL,revoked INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(run_id,actor_id));
      CREATE TABLE IF NOT EXISTS invitations(token_hash TEXT PRIMARY KEY,run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,role TEXT NOT NULL,expires INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS workstations(id TEXT PRIMARY KEY,run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,actor_id TEXT NOT NULL,mode TEXT NOT NULL,reader_id TEXT,fault_delay INTEGER NOT NULL DEFAULT 0,lose_reply INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS receipts(run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,actor_id TEXT NOT NULL,operation_id TEXT NOT NULL,envelope TEXT NOT NULL,receipt TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(run_id,actor_id,operation_id));
      CREATE TABLE IF NOT EXISTS intents(run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,actor_id TEXT NOT NULL,operation_id TEXT NOT NULL,envelope TEXT NOT NULL,target TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(run_id,actor_id,operation_id));
      CREATE TABLE IF NOT EXISTS journal(run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,sequence INTEGER NOT NULL,created INTEGER NOT NULL,event TEXT NOT NULL,PRIMARY KEY(run_id,sequence));
      CREATE TABLE IF NOT EXISTS admissions(admission_key TEXT NOT NULL,created INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS admissions_key ON admissions(admission_key,created);
      CREATE TABLE IF NOT EXISTS seat_occupancy(run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,flight_leg_id TEXT NOT NULL,seat TEXT NOT NULL,passenger_leg_id TEXT NOT NULL,PRIMARY KEY(run_id,flight_leg_id,seat),UNIQUE(run_id,passenger_leg_id));
      CREATE TABLE IF NOT EXISTS previews(id TEXT PRIMARY KEY,run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,actor_id TEXT NOT NULL,expires INTEGER NOT NULL,preview TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS login_attempts(admission_key TEXT NOT NULL,created INTEGER NOT NULL);
    `);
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
    return this.statement(sql).get(...args) as T | undefined;
  }
  all<T = Record<string, any>>(sql: string, ...args: any[]): T[] {
    return this.statement(sql).all(...args) as T[];
  }
  run(sql: string, ...args: any[]) {
    const result = this.statement(sql).run(...args);
    if (this.depth === 0 && result.changes) this.notifyCommit();
    return result;
  }
  private statement(sql: string): StatementSync {
    let statement = this.statements.get(sql);
    if (!statement) {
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
    this.statements.clear();
    this.db.close();
  }
}
