import type { Store } from "../store.js";
import { canonical, HttpError } from "../auth.js";
import type { CredentialReference } from "../credential-authority.js";

export interface SourceRetention {
  auditEntries?: number;
  diagnosticEntries?: number;
  viewEntries?: number;
  completedOperationDetails?: number;
  operationTransitions?: number;
  callbackEntries?: number;
}
export const DEFAULT_SOURCE_RETENTION = Object.freeze({
  auditEntries: 1000,
  diagnosticEntries: 100,
  viewEntries: 1000,
  completedOperationDetails: 1000,
  operationTransitions: 100,
  callbackEntries: 1000,
});
export interface DispatchState {
  admission: "not-sent" | "io-started";
  attempts: number;
  nextAttemptAt: number;
  authorization: { airlines: string[]; stations: string[]; capabilities?: string[]; visibilityVersion?: number; canAdmin?: boolean; canOperate?: boolean };
  /** Immutable original authority and separately audited worker authority. Server-only pointers. */
  originalCredential?: CredentialReference;
  dispatchCredential?: CredentialReference;
  configurationFingerprint: string;
  mappingVersion: number;
  policyVersion: number;
  archived?: boolean;
  recoveryRequired?: boolean;
  /** Set only by the guarded explicit unsent handover, never by configuration or observation. */
  explicitlyResumedUnsent?: true;
}
/** Durable dispatch evidence and disposable history have different lifetimes. */
export class SourceLifecycle {
  constructor(private store: Store, private now: () => number, private configured: (workspaceId: string) => SourceRetention = () => ({})) {
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS source_retention(workspace_id TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS source_operation_state(tenant_id TEXT NOT NULL,operation_id TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(tenant_id,operation_id));
      CREATE TABLE IF NOT EXISTS source_operation_transitions(id INTEGER PRIMARY KEY AUTOINCREMENT,tenant_id TEXT NOT NULL,operation_id TEXT NOT NULL,actor_id TEXT NOT NULL,created INTEGER NOT NULL,status TEXT NOT NULL,code TEXT,attempt INTEGER NOT NULL,evidence TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS source_callback_replay(connection_id TEXT NOT NULL,event_id TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(connection_id,event_id));
    `);
    for (const [name, definition] of Object.entries({ actor_id: "TEXT NOT NULL DEFAULT 'source-worker'", subject: "TEXT", details: "TEXT NOT NULL DEFAULT '{}'" }))
      if (!store.all("PRAGMA table_info(source_audit)").some((row) => row.name === name))
        store.db.exec(`ALTER TABLE source_audit ADD COLUMN ${name} ${definition}`);
    if (!store.all("PRAGMA table_info(source_views)").some((row) => row.name === "updated"))
      store.db.exec("ALTER TABLE source_views ADD COLUMN updated INTEGER NOT NULL DEFAULT 0");
  }
  retention(workspaceId: string, configured: SourceRetention = {}) {
    const row = this.store.get("SELECT value FROM source_retention WHERE workspace_id=?", workspaceId);
    return { ...DEFAULT_SOURCE_RETENTION, ...this.configured(workspaceId), ...configured, ...(row ? JSON.parse(row.value) : {}) } as typeof DEFAULT_SOURCE_RETENTION;
  }
  configure(workspaceId: string, value: unknown) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "INVALID_RETENTION", "Use record-class retention limits.");
    for (const [key, limit] of Object.entries(value)) {
      if (!(key in DEFAULT_SOURCE_RETENTION) || !Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > 10000)
        throw new HttpError(400, "INVALID_RETENTION", "Retention counts must be from 1 to 10,000. Unresolved requests and operation identities cannot expire.");
    }
    const row = this.store.get("SELECT value FROM source_retention WHERE workspace_id=?", workspaceId);
    const retained = { ...(row ? JSON.parse(row.value) : {}), ...value };
    this.store.run("INSERT INTO source_retention VALUES(?,?) ON CONFLICT(workspace_id) DO UPDATE SET value=excluded.value", workspaceId, JSON.stringify(retained));
    return retained;
  }
  state(tenantId: string, operationId: string): DispatchState | undefined {
    const row = this.store.get("SELECT value FROM source_operation_state WHERE tenant_id=? AND operation_id=?", tenantId, operationId);
    return row ? JSON.parse(row.value) : undefined;
  }
  save(tenantId: string, operationId: string, state: DispatchState) {
    this.store.run("INSERT INTO source_operation_state VALUES(?,?,?) ON CONFLICT(tenant_id,operation_id) DO UPDATE SET value=excluded.value", tenantId, operationId, JSON.stringify(state));
  }
  transition(row: Record<string, any>, receipt: { status: string; code?: string }, actorId: string, evidence: Record<string, unknown> = {}) {
    const attempt = this.state(row.tenant_id, row.operation_id)?.attempts ?? 0;
    this.store.run("INSERT INTO source_operation_transitions(tenant_id,operation_id,actor_id,created,status,code,attempt,evidence) VALUES(?,?,?,?,?,?,?,?)", row.tenant_id, row.operation_id, actorId, this.now(), receipt.status, receipt.code ?? null, attempt, canonical(evidence));
    const limit = this.retention(row.workspace_id).operationTransitions;
    this.store.run("DELETE FROM source_operation_transitions WHERE tenant_id=? AND operation_id=? AND id NOT IN (SELECT id FROM source_operation_transitions WHERE tenant_id=? AND operation_id=? ORDER BY id DESC LIMIT ?)", row.tenant_id, row.operation_id, row.tenant_id, row.operation_id, limit);
  }
  evidence(tenantId: string, operationId: string) {
    const state = this.state(tenantId, operationId);
    return {
      dispatchAdmission: state?.admission ?? "legacy-unknown",
      attempts: state?.attempts ?? 0,
      nextAttemptAt: state?.nextAttemptAt ? new Date(state.nextAttemptAt).toISOString() : undefined,
      mappingVersion: state?.mappingVersion,
      policyVersion: state?.policyVersion,
      configurationFingerprint: state?.configurationFingerprint,
      detailsArchived: state?.archived ?? false,
      transitions: this.store.all("SELECT actor_id AS actorId,created,status,code,attempt,evidence FROM source_operation_transitions WHERE tenant_id=? AND operation_id=? ORDER BY id", tenantId, operationId).map((row) => ({ ...row, evidence: JSON.parse(row.evidence) })),
    };
  }
  prune(workspaceId: string, hash: (value: string) => string, configured: SourceRetention = {}) {
    const limits = this.retention(workspaceId, configured);
    for (const [table, count] of [["source_audit", limits.auditEntries], ["source_quarantine", limits.diagnosticEntries]] as const)
      this.store.run(`DELETE FROM ${table} WHERE workspace_id=? AND id NOT IN (SELECT id FROM ${table} WHERE workspace_id=? ORDER BY id DESC LIMIT ?)`, workspaceId, workspaceId, count);
    this.store.run("DELETE FROM source_views WHERE workspace_id=? AND view_id NOT IN (SELECT view_id FROM source_views WHERE workspace_id=? ORDER BY updated DESC,rowid DESC LIMIT ?)", workspaceId, workspaceId, limits.viewEntries);
    this.store.run("DELETE FROM source_record_routes WHERE NOT EXISTS (SELECT 1 FROM source_current WHERE source_current.tenant_id=source_record_routes.tenant_id AND source_current.namespace=source_record_routes.namespace AND source_current.id=source_record_routes.id) AND NOT EXISTS (SELECT 1 FROM source_records JOIN source_connections ON source_connections.id=source_records.connection_id WHERE source_records.id=source_record_routes.id AND source_connections.tenant_id=source_record_routes.tenant_id AND json_extract(source_connections.value,'$.namespace')=source_record_routes.namespace)");
    const terminal = this.store.all("SELECT rowid,* FROM external_operations WHERE workspace_id=? AND json_extract(receipt,'$.status') IN ('confirmed','rejected') ORDER BY rowid DESC", workspaceId);
    for (const row of terminal.slice(limits.completedOperationDetails)) {
      const state = this.state(row.tenant_id, row.operation_id);
      if (state?.archived) continue;
      const receipt = JSON.parse(row.receipt);
      delete receipt.result;
      delete receipt.message;
      const destination = JSON.parse(row.destination);
      this.store.run("UPDATE external_operations SET envelope=?,receipt=?,destination=? WHERE tenant_id=? AND operation_id=?", row.envelope.startsWith("archived:") ? row.envelope : `archived:${hash(row.envelope)}`, JSON.stringify(receipt), JSON.stringify({ airline: destination.airline, station: destination.station, requestKey: destination.requestKey, credentialRealm: destination.credentialRealm }), row.tenant_id, row.operation_id);
      this.store.run("DELETE FROM source_operation_transitions WHERE tenant_id=? AND operation_id=?", row.tenant_id, row.operation_id);
      if (state) this.save(row.tenant_id, row.operation_id, { ...state, archived: true });
    }
  }
  callback(connectionId: string, eventId: string, workspaceId: string, tenantId: string) {
    // Only authenticated notices reach this method. Keep their full anti-replay window.
    this.store.run("DELETE FROM source_callback_replay WHERE connection_id=? AND created<?", connectionId, this.now() - 600000);
    if (this.store.get("SELECT 1 FROM source_callback_replay WHERE connection_id=? AND event_id=?", connectionId, eventId)) return false;
    const tenantCount = this.store.get("SELECT COUNT(*) AS count FROM source_callback_replay AS replay JOIN source_connections AS connection ON connection.id=replay.connection_id WHERE connection.tenant_id=? AND replay.created>=?", tenantId, this.now() - 60000)!.count;
    if (tenantCount >= 240) throw new HttpError(429, "CALLBACK_TENANT_ADMISSION_LIMIT", "The tenant callback admission window is full.");
    const limits = this.retention(workspaceId);
    if (this.store.get("SELECT COUNT(*) AS count FROM source_callback_replay WHERE connection_id=?", connectionId)!.count >= limits.callbackEntries)
      throw new HttpError(429, "CALLBACK_ADMISSION_LIMIT", "The authenticated callback admission window is full.");
    this.store.run("INSERT INTO source_callback_replay VALUES(?,?,?)", connectionId, eventId, this.now());
    return true;
  }
}
