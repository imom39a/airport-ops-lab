import { DatabaseSync, backup, type StatementSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
export class Store {
  readonly db: DatabaseSync;
  private depth = 0;
  private commitCallbacks: (() => void)[][] = [];
  private statements = new Map<string, StatementSync>();
  private commitListeners = new Set<() => void>();
  onCommit(listener: () => void) { this.commitListeners.add(listener); return () => this.commitListeners.delete(listener); }
  private notifyCommit() { for (const listener of this.commitListeners) listener(); }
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
    let result: T;
    try {
      result = fn();
      if (result && typeof result === "object" && "then" in result)
        throw new Error(
          "SQLite authority transactions must finish synchronously.",
        );
      this.db.exec(level === 0 ? "COMMIT" : `RELEASE SAVEPOINT ${name}`);
    } catch (error) {
      try {
        this.db.exec(
          level === 0 ? "ROLLBACK" : `ROLLBACK TO SAVEPOINT ${name}`,
        );
        if (level !== 0) this.db.exec(`RELEASE SAVEPOINT ${name}`);
      } finally {
        this.commitCallbacks.pop();
        this.depth--;
      }
      throw error;
    }
    const callbacks = this.commitCallbacks.pop()!;
    this.depth--;
    if (level === 0) {
      for (const callback of callbacks) {
        try {
          callback();
        } catch (error) {
          console.error("Commit notification failed", error);
        }
      }
      if (changesBefore !== this.db.prepare("SELECT total_changes() AS count").get()!.count) this.notifyCommit();
    } else this.commitCallbacks[level - 1]!.push(...callbacks);
    return result;
  }
  afterCommit(callback: () => void) {
    if (this.depth === 0) callback();
    else this.commitCallbacks[this.depth - 1]!.push(callback);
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
