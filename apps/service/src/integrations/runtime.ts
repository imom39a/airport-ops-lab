import { randomUUID, createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import {
  connectionNamespaceSchema,
  connectionPauseSchema,
  connectedCommandSchema,
  type SourceRecord,
  type ConnectedCommand,
  type ConnectedRecord,
  type ConnectedReceipt,
} from "../../../../packages/contracts/src/integrations.js";
import { OperationalAttribution } from "../operational-attribution.js";
import type { ClientDestination } from "../../../../packages/contracts/src/operational-attribution.js";
import { HttpError, canonical } from "../auth.js";
import type { Store } from "../store.js";
import { credentialReferenceSchema, type CredentialAuthority, type CredentialReference } from "../credential-authority.js";
import { SourceLifecycle, type SourceRetention, type DispatchState } from "./lifecycle.js";
import { createObservationAdapter, manifestFor, AdapterError, sourceIdentity, relationshipIdentities, operatingSubjectIdentity, authenticationHeaders } from "./adapters/index.js";
import { SourceBindings, type SourceBinding } from "./bindings.js";
import { PartyOperations, partyCapability, type PartyGroup, type PinnedPartyTarget } from "./party-operations.js";
import { ControlledPartyAdapter } from "./adapters/controlled-party.js";
import { stationBoardProfileSchema, type StationBoardProfile } from "../../../../packages/contracts/src/station-board.js";
import { sourceOriginalResultSchema } from "../../../../packages/contracts/src/source-recovery.js";
export interface IntegrationProfile {
  id: string;
  label: string;
  namespace: string;
  environment?: "controlled" | "sandbox" | "production";
  tenantIds: string[];
  baseUrl: string;
  secretRef: string;
  secrets: Record<string, string>;
  capabilities: string[];
  airlines: string[];
  stations: string[];
  timeoutMs?: number;
  maxRequestsPerMinute?: number;
  pollIntervalMs?: number;
  adapterId?: string;
  mappingVersion?: number;
  policyVersion?: number;
  callbackSecretRef?: string;
  freshnessMs?: number;
  retention?: SourceRetention;
  relationshipNamespaces?: Record<string, string>;
  stationBoard?: StationBoardProfile;
}
export interface IntegrationContext {
  workspaceId: string;
  tenantId: string;
  actorId: string;
  canAdmin: boolean;
  canOperate: boolean;
  visibilityVersion?: number;
  airlines: string[];
  stations: string[];
  capabilities?: string[];
  authorize: () => boolean;
  /** Exact admitted credential. Native commands always supply this authority. */
  credential?: CredentialAuthority;
  /** Realm adapter admission, outside transactions and before effect/delivery. */
  revalidate?: () => Promise<void>;
  /** Bounded configuration/read projection; external originals retain their own purpose. */
  sourceAdministrationOnly?: boolean;
  admitClient?: (operationId: string, destinations: ClientDestination[]) => void;
}
export interface SourceCredentialScope {
  credential: CredentialReference;
  workspaceId: string;
  tenantId: string;
  actorId: string;
  authorization: DispatchState["authorization"];
}
interface Connection {
  id: string;
  workspaceId: string;
  tenantId: string;
  profileId: string;
  label: string;
  namespace: string;
  configurationVersion: number;
  mappingVersion: number;
  policyVersion: number;
  adapterId: string;
  configurationFingerprint: string;
  profileFingerprint: string;
  ownedCapabilities: string[];
  generation: number;
  active: boolean;
  ingestionPaused: boolean;
  dispatchPaused: boolean;
  ready: boolean;
  observationReady?: boolean;
  observationCoverage?: "complete" | "partial";
  checkpoint: { epoch: string; cursor: number } | null;
  observationPublicationId?: string;
  localObservationRevision?: number;
  preparedObservationRevision?: number;
  preparedAuthorityCheckpoint?: { epoch: string; cursor: number } | null;
  health: {
    state: string;
    code?: string;
    lastSuccessAt?: string;
    upstreamObservedAt?: string;
    connectivity?: string;
    lastTestAt?: string;
    failureStreak?: number;
  };
  usage: { requests: number; failures: number };
  capabilities: string[];
  airlines: string[];
  stations: string[];
  secretRef: string;
}
const out = (res: ServerResponse, status: number, value: unknown) => {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(value));
};
function fail(status: number, code: string, message: string): never {
  throw new HttpError(status, code, message);
}
export const CONTROLLED_LAB_SOURCE_LIMITS = Object.freeze({
  maxRequestsPerTenantMinute: 240,
  maxConcurrentRequestsPerTenant: 4,
  maxResponseBytes: 2_000_000,
  maxRecordsPerClass: 10000,
  retainedAuditEntries: 1000,
  retainedQuarantineEntries: 100,
  unresolvedOperationsPerPage: 100,
});
const hash = (s: string) =>
  createHash("sha256").update(s).digest("hex").slice(0, 32);
// SQL narrows candidates before the page limit. Retained provenance and the
// canonical reference parser still validate every row before publication.
const originalRealmPredicate = `COALESCE(
  (SELECT CASE WHEN json_valid(original_state.value) THEN CASE WHEN json_extract(original_state.value,'$.originalCredential.actorId')=external_operations.actor_id THEN json_extract(original_state.value,'$.originalCredential.realm') END END
   FROM source_operation_state AS original_state WHERE original_state.tenant_id=external_operations.tenant_id AND original_state.operation_id=external_operations.operation_id),
  CASE WHEN json_valid(destination) THEN CASE WHEN json_type(destination,'$.installation') IS NULL AND json_type(destination,'$.credentialRealm') IS NULL
    AND NOT EXISTS (SELECT 1 FROM source_operation_state AS historical_state WHERE historical_state.tenant_id=external_operations.tenant_id AND historical_state.operation_id=external_operations.operation_id
      AND CASE WHEN json_valid(historical_state.value) THEN json_type(historical_state.value,'$.originalCredential') IS NOT NULL OR
        (json_type(historical_state.value,'$.dispatchCredential') IS NOT NULL AND NOT
          (json_extract(historical_state.value,'$.explicitlyResumedUnsent')=1 AND json_extract(historical_state.value,'$.dispatchCredential.realm')='legacy' AND json_extract(historical_state.value,'$.dispatchCredential.actorId')=external_operations.actor_id)) ELSE 1 END)
    THEN 'legacy' END END)=?`;
const historicalRouteSchema = z.strictObject({
  baseUrl: z.string().min(1), secretRef: z.string().min(1), profileId: z.string().min(1),
  externalId: z.string().min(1), airline: z.string().min(1), station: z.string().min(1), requestKey: z.string().min(1),
  configurationFingerprint: z.string().min(1).optional(), mappingVersion: z.number().int().positive().optional(),
  policyVersion: z.number().int().positive().optional(), adapterId: z.string().min(1).optional(), namespace: z.string().min(1).optional(),
  operatingSubjectId: z.string().min(1).optional(), relationshipNamespaces: z.record(z.string(), z.string()).optional(),
});
const historicalArchivedRouteSchema = historicalRouteSchema.pick({ airline: true, station: true, requestKey: true });
export class IntegrationRuntime {
  private clientAttribution: OperationalAttribution;
  private profiles: Map<string, IntegrationProfile>;
  private now: () => number;
  private busy = new Set<string>();
  private tenantInFlight = new Map<string, number>();
  private streams = new Set<() => void>();
  private closing = false;
  private dispatching = new Set<string>();
  private pending = new Set<Promise<unknown>>();
  private lastPoll = new Map<string, number>();
  private pollingTimer: ReturnType<typeof setInterval>;
  private lifecycle: SourceLifecycle;
  private bindings: SourceBindings;
  private deferredContexts = new Map<string, IntegrationContext>();
  private restoreSourceContext?: (saved: SourceCredentialScope) => IntegrationContext;
  private callbackPending = new Set<string>();
  private parties: PartyOperations;
  private partySchemaRevision: (ctx: IntegrationContext, namespace?: string) => number = () => 0;
  constructor(
    private store: Store,
    config: { profiles?: IntegrationProfile[]; now?: () => number; restoreSourceContext?: (saved: SourceCredentialScope) => IntegrationContext; restorePartyContext?: (saved: SourceCredentialScope) => IntegrationContext } = {},
  ) {
    this.now = config.now ?? Date.now;
    this.restoreSourceContext = config.restoreSourceContext;
    this.clientAttribution = new OperationalAttribution(store);
    const environments = new Map<string, string>();
    for (const profile of config.profiles ?? []) {
      if (profile.stationBoard) {
        stationBoardProfileSchema.parse(profile.stationBoard);
        if (Object.keys(profile.stationBoard.stations).some((station) => !profile.stations.includes(station))) fail(500, "STATION_COLLECTION_SCOPE_INVALID", "Station collections must stay inside their approved profile scope.");
      }
      const environment = profile.environment ?? "controlled";
      if (environments.has(profile.namespace) && environments.get(profile.namespace) !== environment) fail(500, "SOURCE_ENVIRONMENT_CONFLICT", "An approved source namespace cannot span different installation environments.");
      environments.set(profile.namespace, environment);
    }
    this.profiles = new Map((config.profiles ?? []).map((p) => [p.id, p]));
    store.db
      .exec(`CREATE TABLE IF NOT EXISTS source_connections(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL,tenant_id TEXT NOT NULL,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS source_workspaces(workspace_id TEXT PRIMARY KEY,generation INTEGER NOT NULL DEFAULT 0,connection_id TEXT,sequence INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS source_records(connection_id TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,value TEXT NOT NULL,deleted INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(connection_id,id));
      CREATE TABLE IF NOT EXISTS source_namespaces(tenant_id TEXT NOT NULL,namespace TEXT NOT NULL,epoch TEXT NOT NULL,cursor INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(tenant_id,namespace));
      CREATE TABLE IF NOT EXISTS source_current(tenant_id TEXT NOT NULL,namespace TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,value TEXT NOT NULL,deleted INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(tenant_id,namespace,id));
      CREATE TABLE IF NOT EXISTS source_views(workspace_id TEXT NOT NULL,view_id TEXT NOT NULL,fingerprint TEXT NOT NULL,sequence INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(workspace_id,view_id));
      CREATE TABLE IF NOT EXISTS external_operations(tenant_id TEXT NOT NULL,operation_id TEXT NOT NULL,workspace_id TEXT NOT NULL,actor_id TEXT NOT NULL,connection_id TEXT NOT NULL,envelope TEXT NOT NULL,receipt TEXT NOT NULL,destination TEXT NOT NULL,PRIMARY KEY(tenant_id,operation_id));
      CREATE TABLE IF NOT EXISTS source_tenant_usage_windows(tenant_id TEXT PRIMARY KEY,started INTEGER NOT NULL,count INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS source_usage_windows(connection_id TEXT PRIMARY KEY,started INTEGER NOT NULL,count INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS source_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,workspace_id TEXT NOT NULL,connection_id TEXT,created TEXT NOT NULL,code TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS source_quarantine(id INTEGER PRIMARY KEY AUTOINCREMENT,workspace_id TEXT NOT NULL,connection_id TEXT NOT NULL,created TEXT NOT NULL,code TEXT NOT NULL);`);
    store.db.exec("CREATE TABLE IF NOT EXISTS source_inventory_publications(tenant_id TEXT NOT NULL,namespace TEXT NOT NULL,revision INTEGER NOT NULL,PRIMARY KEY(tenant_id,namespace)); CREATE TABLE IF NOT EXISTS source_record_routes(tenant_id TEXT NOT NULL,namespace TEXT NOT NULL,id TEXT NOT NULL,external_id TEXT NOT NULL,PRIMARY KEY(tenant_id,namespace,id))");
    this.lifecycle = new SourceLifecycle(store, this.now, (workspaceId) => {
      const row = store.get("SELECT connection.value FROM source_workspaces AS workspace JOIN source_connections AS connection ON connection.id=workspace.connection_id WHERE workspace.workspace_id=?", workspaceId);
      return row ? this.profiles.get(JSON.parse(row.value).profileId)?.retention ?? {} : {};
    });
    if (store.all("PRAGMA table_info(source_bindings)").length && !store.all("PRAGMA table_info(source_bindings)").some((row) => row.name === "airline")) store.db.exec("DROP TABLE source_bindings");
    store.db.exec("CREATE TABLE IF NOT EXISTS source_bindings(workspace_id TEXT NOT NULL,capability TEXT NOT NULL,airline TEXT NOT NULL,station TEXT NOT NULL,connection_id TEXT NOT NULL,PRIMARY KEY(workspace_id,capability,airline,station))");
    this.bindings = new SourceBindings(store);
    store.db.exec("CREATE TABLE IF NOT EXISTS source_party_approvals(connection_id TEXT NOT NULL,capability TEXT NOT NULL,airline TEXT NOT NULL,station TEXT NOT NULL,fingerprint TEXT NOT NULL,actor_id TEXT NOT NULL,PRIMARY KEY(connection_id,capability,airline,station)); CREATE TABLE IF NOT EXISTS source_private_attributes(connection_id TEXT NOT NULL,id TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(connection_id,id));");
    this.parties = new PartyOperations(store, {
      resolve: (ctx, action, item) => this.resolvePartyTarget(ctx, action, item),
      check: (ctx, saved, group, recovery) => {
        this.check(ctx);
        if (!this.partyVisible(ctx, saved)) fail(403, "DISPATCH_FENCED", "Current original-item visibility is required.");
        if (recovery && !group) return;
        if (!ctx.canOperate || ctx.capabilities && !ctx.capabilities.includes("*") && !ctx.capabilities.includes(partyCapability(saved.request.action))) fail(403, "DISPATCH_FENCED", "Current passenger action permission is required.");
        if (saved.authorization.visibilityVersion !== ctx.visibilityVersion) fail(403, "VIEW_SCOPE_CHANGED", "Original request authorization changed.");
        for (const target of group?.targets ?? []) this.checkPartyTarget(ctx, saved.request.action, target, Boolean(recovery));
      },
      visible: (ctx, saved) => this.partyVisible(ctx, saved),
      adapter: (group, admitted) => {
        const target = group.targets[0], c = this.connection(target.connectionId);
        if (!c) fail(502, "ORIGINAL_ROUTE_UNAVAILABLE", "The original party route is unavailable.");
        return new ControlledPartyAdapter((path, init) => this.operationRemote(c!, target, path, init, init?.method === "POST" ? admitted : undefined));
      },
      emit: (ctx, operationId, group, evidence) => this.bump(ctx.workspaceId, "party.operation", group?.targets[0].connectionId ?? null, ctx.actorId, operationId, evidence),
      sanitize: (id, value) => { const c = this.connection(id); return c ? this.safeData(c, value) : undefined; },
      restore: config.restorePartyContext ?? config.restoreSourceContext,
    }, this.now);

    for (const row of store.all("SELECT value FROM source_connections")) {
      const c = JSON.parse(row.value) as Connection;
      const profile = this.profiles.get(c.profileId);
      // Old stores did not record a reviewed endpoint or adapter contract.
      // Current configuration cannot retroactively establish that authority.
      c.adapterId ??= "controlled-http";
      c.mappingVersion ??= 1;
      c.policyVersion ??= 1;
      c.profileFingerprint ??= "legacy-unreviewed";
      c.configurationFingerprint ??= this.configurationFingerprint(c);
      c.ownedCapabilities ??= c.active ? [...c.capabilities] : [];
      this.save(c);
      for (const capability of c.ownedCapabilities)
        for (const airline of c.airlines)
          for (const station of c.stations)
            store.run("INSERT OR IGNORE INTO source_bindings VALUES(?,?,?,?,?)", c.workspaceId, capability, airline, station, c.id);
      this.lifecycle.prune(c.workspaceId, hash);
    }
    if (
      !store
        .all("PRAGMA table_info(source_namespaces)")
        .some((row) => row.name === "cursor")
    )
      store.db.exec(
        "ALTER TABLE source_namespaces ADD COLUMN cursor INTEGER NOT NULL DEFAULT 0",
      );
    this.pollingTimer = setInterval(() => this.poll(), 250);
    this.pollingTimer.unref();
    // Every process start fences new dispatch until a fresh source checkpoint is inspected.
    for (const row of store.all("SELECT value FROM source_connections")) {
      const c = JSON.parse(row.value) as Connection;
      this.lastPoll.set(c.id, this.now());
      c.dispatchPaused = true;
      c.health = {
        ...c.health,
        state: "reconciliation-required",
        code: "PROCESS_RESTART",
      };
      this.save(c);
    }
    for (const row of store.all(
      "SELECT tenant_id,operation_id,receipt FROM external_operations",
    )) {
      const r = JSON.parse(row.receipt) as ConnectedReceipt;
      const state = this.lifecycle.state(row.tenant_id, row.operation_id);
      if (["localaccepted", "dispatched"].includes(r.status)) {
        if (state?.admission === "not-sent") this.lifecycle.save(row.tenant_id, row.operation_id, { ...state, recoveryRequired: true });
        r.status = "unknown";
        r.code = "PROCESS_RESTART";
        r.message =
          "Inspect the original provider result before dispatching new work.";
        r.updatedAt = this.instant();
        store.run(
          "UPDATE external_operations SET receipt=? WHERE tenant_id=? AND operation_id=?",
          JSON.stringify(r),
          row.tenant_id,
          row.operation_id,
        );
      }
    }
  }
  private track(task: Promise<unknown>) {
    this.pending.add(task);
    void task.finally(() => this.pending.delete(task)).catch(() => {});
  }
  private poll() {
    if (this.closing) return;
    this.dispatchDeferred();
    this.parties.poll();
    for (const row of this.store.all("SELECT value FROM source_connections")) {
      const c = JSON.parse(row.value) as Connection;
      const p = this.profiles.get(c.profileId);
      if (
        !p ||
        !(p.tenantIds?.includes("*") || p.tenantIds?.includes(c.tenantId)) ||
        p.namespace !== c.namespace ||
        !c.active ||
        c.ingestionPaused ||
        this.busy.has(c.id) ||
        !this.callbackPending.has(c.id) && this.now() - (this.lastPoll.get(c.id) ?? 0) <
          Math.min(
            60000,
            (p.pollIntervalMs ?? 1000) *
              2 ** Math.min(5, c.health.failureStreak ?? 0),
          )
      )
        continue;
      // Only immediately eligible writes take priority over observations.
      // Paused, stale and backoff-bound intents must not stop ingestion.
      if (this.dispatchReady(c) && this.store.get("SELECT 1 FROM external_operations AS operation JOIN source_operation_state AS state ON state.tenant_id=operation.tenant_id AND state.operation_id=operation.operation_id WHERE operation.connection_id=? AND json_extract(operation.receipt,'$.status')='localaccepted' AND json_extract(state.value,'$.admission')='not-sent' AND json_extract(state.value,'$.nextAttemptAt')<=? LIMIT 1", c.id, this.now())) continue;
      this.lastPoll.set(c.id, this.now());
      this.callbackPending.delete(c.id);
      const context: IntegrationContext = {
        workspaceId: c.workspaceId,
        tenantId: c.tenantId,
        actorId: "source-worker",
        canAdmin: true,
        canOperate: false,
        airlines: c.airlines,
        stations: c.stations,
        authorize: () => {
          const current = this.connection(c.id);
          return (
            !this.closing &&
            !!current?.active &&
            !current.ingestionPaused &&
            current.tenantId === c.tenantId &&
            current.namespace === c.namespace
          );
        },
      };
      this.track(this.sync(c, context).catch(() => {}));
    }
  }
  private tenantUsage(tenantId: string) {
    const window = this.store.get(
      "SELECT started,count FROM source_tenant_usage_windows WHERE tenant_id=?",
      tenantId,
    );
    return {
      requestsThisMinute:
        window && this.now() - window.started < 60000 ? window.count : 0,
      inFlight: this.tenantInFlight.get(tenantId) ?? 0,
    };
  }
  private instant() {
    return new Date(this.now()).toISOString();
  }
  private profileFingerprint(p: IntegrationProfile) {
    return hash(canonical({ profileId: p.id, namespace: p.namespace, environment: p.environment ?? "controlled", baseUrl: p.baseUrl, adapterId: p.adapterId ?? "controlled-http", mappingVersion: p.mappingVersion ?? 1, policyVersion: p.policyVersion ?? 1, capabilities: [...p.capabilities].sort(), airlines: [...p.airlines].sort(), stations: [...p.stations].sort(), relationshipNamespaces: p.relationshipNamespaces ?? {}, ...(p.stationBoard ? { stationBoard: p.stationBoard } : {}) }));
  }
  private configurationFingerprint(c: Connection) {
    return hash(canonical({ profileFingerprint: c.profileFingerprint, adapterId: c.adapterId, mappingVersion: c.mappingVersion, policyVersion: c.policyVersion, capabilities: [...c.capabilities].sort(), airlines: [...c.airlines].sort(), stations: [...c.stations].sort() }));
  }
  private adapter(c: Connection, transport = (path: string, init?: RequestInit) => this.remote(c, path, init)) {
    return createObservationAdapter({ protocol: c.adapterId ?? "controlled-http", capabilities: c.capabilities, mappingVersion: c.mappingVersion, policyVersion: c.policyVersion, relationshipNamespaces: this.profiles.get(c.profileId)?.relationshipNamespaces }, transport);
  }
  private observationAdapter(c: Connection, ctx: IntegrationContext) {
    return this.adapter(c, (path, init) => this.remote(c, path, init, undefined, undefined, undefined, ctx.revalidate));
  }
  private readable(c: Connection, kind: string, capabilities = c.ownedCapabilities ?? c.capabilities) {
    const reads = manifestFor(c.adapterId ?? "controlled-http").reads;
    return capabilities.some((capability) => reads[capability]?.includes(kind as any));
  }
  private activationReadiness(c: Connection) {
    const observations = Boolean(c.observationReady && this.profiles.get(c.profileId)?.stationBoard);
    const reads = manifestFor(c.adapterId).reads;
    const available = c.health.state === "healthy" && !c.ingestionPaused;
    const eligibleCapabilities = c.capabilities.filter(capability => available && (c.ready || observations && Boolean(reads[capability])));
    return {
      mode: eligibleCapabilities.length ? c.ready ? "operational" as const : "observations" as const : "unavailable" as const,
      eligibleCapabilities,
      observationReady: c.observationReady ?? c.ready,
      coverage: c.observationCoverage ?? (c.ready ? "complete" as const : "unknown" as const),
      health: { state: c.health.state, ...(c.health.code ? { code: c.health.code } : {}) },
      ingestionPaused: c.ingestionPaused,
    };
  }
  private freshness(c: Connection) {
    const ageMs = c.health.lastSuccessAt ? Math.max(0, this.now() - Date.parse(c.health.lastSuccessAt)) : null;
    const maximumAgeMs = this.profiles.get(c.profileId)?.freshnessMs ?? 60000;
    return { ageMs, maximumAgeMs, stale: ageMs === null || ageMs > maximumAgeMs };
  }
  private actionAvailable(c: Connection, ctx: IntegrationContext) {
    return ctx.canOperate && (!ctx.capabilities || ctx.capabilities.includes("*") || ctx.capabilities.includes("flight.setGate")) && this.dispatchReady(c);
  }
  private dispatchReady(c: Connection) {
    return c.ready && c.health.state === "healthy" && !this.freshness(c).stale && !c.dispatchPaused && c.capabilities.includes("flight.setGate") && c.capabilities.includes("operation.lookup") && this.actionBudgetAvailable(c);
  }
  private actionBudgetAvailable(c: Connection) {
    const manifest = manifestFor(c.adapterId);
    return (this.profiles.get(c.profileId)?.maxRequestsPerMinute ?? manifest.rateHints.defaultRequestsPerMinute) >= (manifest.actions["flight.setGate"]?.minimumRequestsPerMinute ?? Number.POSITIVE_INFINITY);
  }
  private owns(c: Connection, capability: string, airline?: string, station?: string) {
    return this.bindings.owner(c.workspaceId, capability, airline, station) === c.id;
  }
  private ownsKind(c: Connection, kind: string, airline: string, station: string) {
    return c.ownedCapabilities.some((capability) => this.readable(c, kind, [capability]) && this.owns(c, capability, airline, station));
  }
  private gateTargets(c: Connection, prepared = false): ConnectedRecord[] {
    const rows = prepared
      ? this.store.all("SELECT value FROM source_records WHERE connection_id=? AND deleted=0", c.id)
      : this.store.all("SELECT value FROM source_current WHERE tenant_id=? AND namespace=? AND deleted=0", c.tenantId, c.namespace);
    return rows.map((row) => JSON.parse(row.value) as ConnectedRecord).filter((record) => record.kind === "flightLeg" && c.airlines.includes(record.airline) && c.stations.includes(record.station));
  }
  /** Workspaces select routes. They cannot establish competing authority for one departure. */
  private assertGateAuthority(c: Connection, target: ConnectedRecord, replaced = new Set<string>()) {
    const subject = target.operatingSubject?.id;
    if (!subject)
      fail(409, "OPERATING_SUBJECT_UNRESOLVED", "Establish the dated operating flight identity before enabling its action.");
    for (const row of this.store.all("SELECT connection_id,destination FROM external_operations WHERE tenant_id=? AND json_extract(receipt,'$.command')='setGate' AND json_extract(receipt,'$.status') NOT IN ('confirmed','rejected')", c.tenantId)) {
      const destination = JSON.parse(row.destination);
      const namespace = destination.namespace ?? this.connection(row.connection_id)?.namespace;
      if (namespace === c.namespace) continue;
      // Older intents lack a pinned subject. Keep their affected scope fenced.
      if (destination.operatingSubjectId ? destination.operatingSubjectId === subject : destination.airline === target.airline && destination.station === target.station)
        fail(409, "UNRESOLVED_OPERATIONS", "Reconcile original tenant requests before changing this departure's authoritative account.");
    }
    const owners = this.store.all("SELECT DISTINCT connection.value FROM source_bindings AS binding JOIN source_connections AS connection ON connection.id=binding.connection_id WHERE connection.tenant_id=? AND binding.capability='flight.setGate'", c.tenantId);
    for (const row of owners) {
      const owner = JSON.parse(row.value) as Connection;
      if (!owner.active || owner.namespace === c.namespace || replaced.has(owner.id)) continue;
      if (this.gateTargets(owner).some((record) => this.owns(owner, "flight.setGate", record.airline, record.station) && (record.operatingSubject?.id === subject || !record.operatingSubject && record.airline === target.airline && record.station === target.station)))
        fail(409, "SOURCE_OWNER_CONFLICT", "Another workspace retains a different authoritative account for this departure's action.");
    }
  }
  private comparison(c: Connection) {
    const w = this.ensure(c.workspaceId);
    const currentBindings = this.bindings.all(c.workspaceId);
    const affected = [...new Set(currentBindings.filter((binding) => c.capabilities.includes(binding.capability) && c.airlines.includes(binding.airline) && c.stations.includes(binding.station)).map((binding) => binding.connectionId))].map((id) => this.connection(id)!);
    // Retained origin evidence remains reviewable after a route upgrade. Only a
    // matching approved release can establish additional inbound collections.
    const declarations = new Map([c, ...affected].map(owner => {
      const profile = this.profiles.get(owner.profileId);
      return [owner.id, profile && owner.profileFingerprint === this.profileFingerprint(profile) ? profile.stationBoard : undefined] as const;
    }));
    const manifest = manifestFor(c.adapterId);
    const authority = this.store.get("SELECT epoch,cursor FROM source_namespaces WHERE tenant_id=? AND namespace=?", c.tenantId, c.namespace);
    // This fences platform captures; it never claims upstream revision or order.
    const candidateInventory = manifest.syncMode === "snapshot-only" ? {
      revision: c.localObservationRevision ?? null,
      preparedAgainst: c.preparedObservationRevision ?? null,
      currentRevision: Number(this.store.get("SELECT revision FROM source_inventory_publications WHERE tenant_id=? AND namespace=?", c.tenantId, c.namespace)?.revision ?? 0),
    } : null;
    const proposed = c.airlines.flatMap(airline => c.stations.map(station => ({ airline, station, capability: "flight.read", connectionId: c.id })));
    const comparison = { ...this.bindings.comparison(c, affected, (owner, record) => {
      if (!c.airlines.includes(record.airline)) return false;
      if (record.kind !== "flightLeg" || !c.capabilities.includes("flight.read")) return c.stations.includes(record.station);
      const bindings = owner.id === c.id ? proposed : currentBindings.filter(binding => binding.connectionId === owner.id && binding.capability === "flight.read" && c.airlines.includes(binding.airline) && c.stations.includes(binding.station));
      const scope = this.movementScope(record, bindings, declarations.get(owner.id));
      return Boolean(scope.departures || scope.arrivals);
    }), activation: this.activationReadiness(c), authority: { reviewRequired: affected.some((owner) => owner.profileFingerprint === "legacy-unreviewed"), epochChanged: Boolean(authority && authority.epoch !== c.checkpoint?.epoch), activeCheckpoint: authority ?? null, candidateCheckpoint: c.checkpoint, preparedAgainst: c.preparedAuthorityCheckpoint ?? null, candidateInventory }, recovery: manifest.recovery, supportedMappings: manifest.supportedMappingVersions, supportedPolicyVersion: manifest.policyVersion };
    return { ...comparison, reviewFingerprint: hash(canonical({ comparison, generation: w.generation, checkpoint: c.checkpoint, movementCollections: [...declarations].map(([connectionId, declaration]) => ({ connectionId, declaration: declaration ?? null })) })) };
  }
  private operationKey(tenantId: string, id: string) { return `${tenantId}:${id}`; }
  private deferredContext(row: Record<string, any>, state: DispatchState): IntegrationContext | undefined {
    if (state.recoveryRequired) return;
    const original = credentialReferenceSchema.safeParse(state.originalCredential);
    const active = credentialReferenceSchema.safeParse(state.dispatchCredential);
    if (!active.success || active.data.actorId !== row.actor_id) return;
    if (original.success) {
      if (original.data.actorId !== row.actor_id || original.data.realm !== active.data.realm) return;
    } else if (state.explicitlyResumedUnsent !== true || active.data.realm !== "legacy" || !this.historicalOriginal(row, state)) return;
    const saved = this.deferredContexts.get(this.operationKey(row.tenant_id, row.operation_id));
    if (saved && canonical(saved.credential?.reference) === canonical(active.data)) return saved;
    try {
      return this.restoreSourceContext?.({ credential: active.data, workspaceId: row.workspace_id, tenantId: row.tenant_id, actorId: row.actor_id, authorization: state.authorization });
    } catch { return; }
  }
  private dispatchDeferred() {
    const candidates = this.store.all(`SELECT operation.rowid,operation.* FROM external_operations AS operation JOIN source_operation_state AS state ON state.tenant_id=operation.tenant_id AND state.operation_id=operation.operation_id JOIN source_connections AS connection ON connection.id=operation.connection_id WHERE json_extract(operation.receipt,'$.status')='localaccepted' AND json_extract(state.value,'$.admission')='not-sent' AND json_extract(state.value,'$.nextAttemptAt')<=? AND json_extract(connection.value,'$.active')=1 AND json_extract(connection.value,'$.dispatchPaused')=0 AND json_extract(connection.value,'$.health.state')='healthy' ORDER BY operation.rowid`, this.now());
    const tenants = new Set<string>();
    for (const row of candidates) {
      if (tenants.has(row.tenant_id) || this.busy.has(row.connection_id)) continue;
      const state = this.lifecycle.state(row.tenant_id, row.operation_id);
      const c = this.connection(row.connection_id);
      const key = this.operationKey(row.tenant_id, row.operation_id);
      if (!state || state.admission !== "not-sent" || state.nextAttemptAt > this.now() || this.dispatching.has(key) || !c || !c.active || !this.dispatchReady(c)) continue;
      const context = this.deferredContext(row, state);
      if (!context) continue;
      tenants.add(row.tenant_id);
      this.queueDispatch(context, row.operation_id);
    }
  }
  private queueDispatch(ctx: IntegrationContext, id: string) {
    const key = this.operationKey(ctx.tenantId, id);
    if (this.dispatching.has(key) || this.closing) return;
    this.dispatching.add(key);
    this.track(this.dispatch(ctx, id).catch(() => {}).finally(() => this.dispatching.delete(key)));
  }
  private ensure(ws: string) {
    this.store.run(
      "INSERT OR IGNORE INTO source_workspaces(workspace_id) VALUES(?)",
      ws,
    );
    return this.store.get(
      "SELECT * FROM source_workspaces WHERE workspace_id=?",
      ws,
    )!;
  }
  getSourceContext(workspaceId: string) {
    const w = this.ensure(workspaceId);
    const c = w.connection_id ? this.connection(w.connection_id) : undefined;
    return {
      generation: w.generation as number,
      connectionId: (w.connection_id ?? null) as string | null,
      ready: c?.ready ?? false,
    };
  }
  private connection(id: string) {
    const row = this.store.get(
      "SELECT value FROM source_connections WHERE id=?",
      id,
    );
    return row ? (JSON.parse(row.value) as Connection) : undefined;
  }
  private save(c: Connection) {
    this.store.run(
      "INSERT INTO source_connections VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value",
      c.id,
      c.workspaceId,
      c.tenantId,
      JSON.stringify(c),
    );
  }
  private currentForEvidence(expected: Connection) {
    const current = this.connection(expected.id);
    return current &&
      current.tenantId === expected.tenantId &&
      current.workspaceId === expected.workspaceId &&
      current.profileId === expected.profileId &&
      current.namespace === expected.namespace &&
      current.configurationVersion === expected.configurationVersion &&
      current.mappingVersion === expected.mappingVersion &&
      current.generation === expected.generation
      ? current
      : undefined;
  }
  private recordSyncFailure(
    expected: Connection,
    code: string,
    state: string,
    event: string,
    resetCheckpoint = false,
    actorId = "source-worker",
  ) {
    const current = this.currentForEvidence(expected);
    if (!current) return;
    // Late evidence can change diagnostics for its original configuration only.
    // Ownership, generation, credentials, and independent pause fences stay current.
    this.save({
      ...current,
      ready: false,
      checkpoint: resetCheckpoint ? null : current.checkpoint,
      health: { ...current.health, state, code },
    });
    this.bump(current.workspaceId, event, current.id, actorId);
  }
  private public(c: Connection) {
    const { secretRef, ...value } = c;
    const environment = this.profiles.get(c.profileId)?.environment ?? "controlled";
    return this.safeData(c, { ...value, installation: { id: `${c.tenantId}:${environment}:${c.namespace}`, environment, namespace: c.namespace } });
  }
  private check(ctx: IntegrationContext) {
    ctx.credential?.current();
    if (this.closing || !ctx.authorize())
      fail(403, "FORBIDDEN", "Current workspace access is required.");
  }
  private admin(ctx: IntegrationContext) {
    this.check(ctx);
    if (!ctx.canAdmin)
      fail(
        403,
        "FORBIDDEN",
        "Connection administration requires administrator access.",
      );
  }
  /** Native configuration cannot hand over retained original dispatch authority. */
  private requireConfigurationResume(c: Connection, ctx: IntegrationContext) {
    if (!ctx.sourceAdministrationOnly) return;
    if (!this.parties.configurationResumeReady(c.id) || this.store.all("SELECT * FROM external_operations WHERE connection_id=?", c.id).some(row => !["confirmed", "rejected"].includes(JSON.parse(row.receipt).status) && !this.currentExplicitUnsentResume(c, row)))
      fail(409, "RECONCILIATION_REQUIRED", "Reconcile the exact original requests before resuming dispatch. Source administration cannot adopt their credentials.");
  }
  /** Configuration may release a pause; it cannot establish a worker credential. */
  private currentExplicitUnsentResume(c: Connection, row: Record<string, any>) {
    const state = this.lifecycle.state(row.tenant_id, row.operation_id);
    if (!state || state.explicitlyResumedUnsent !== true || state.recoveryRequired !== false || state.admission !== "not-sent" || state.attempts !== 0 || state.archived || JSON.parse(row.receipt).status !== "localaccepted" || state.configurationFingerprint !== c.configurationFingerprint) return false;
    try {
      const current = this.deferredContext(row, state);
      if (!current || current.credential?.reference.realm !== "product" || !current.canOperate || (current.capabilities && !current.capabilities.includes("*") && !current.capabilities.includes("flight.setGate"))) return false;
      this.check(current);
      this.profile(c);
      return this.operationVisible(current, row);
    } catch { return false; }
  }
  private scoped(ctx: IntegrationContext, id: string) {
    const c = this.connection(id);
    if (!c || c.workspaceId !== ctx.workspaceId || c.tenantId !== ctx.tenantId)
      fail(
        404,
        "CONNECTION_NOT_FOUND",
        "This connection is not available in this workspace.",
      );
    return c!;
  }
  private bump(ws: string, code: string, connectionId: string | null = null, actorId = "source-worker", subject: string | null = connectionId, details: Record<string, unknown> = {}) {
    this.ensure(ws);
    this.store.run(
      "UPDATE source_workspaces SET sequence=sequence+1 WHERE workspace_id=?",
      ws,
    );
    this.store.run(
      "INSERT INTO source_audit(workspace_id,connection_id,created,code,actor_id,subject,details) VALUES(?,?,?,?,?,?,?)",
      ws,
      connectionId,
      this.instant(),
      code,
      actorId,
      subject,
      canonical(details),
    );
    this.lifecycle.prune(ws, hash);
  }
  private profile(c: Connection) {
    const p = this.profiles.get(c.profileId);
    if (
      !p ||
      !(p.tenantIds?.includes("*") || p.tenantIds?.includes(c.tenantId)) ||
      p.namespace !== c.namespace
    )
      fail(
        422,
        "PROFILE_NOT_APPROVED",
        "Configure an approved source profile.",
      );
    if (c.profileFingerprint && c.profileFingerprint !== this.profileFingerprint(p!))
      fail(409, "SOURCE_PROFILE_CHANGED", "The approved route changed. Prepare and review a new source configuration.");
    return p!;
  }
  private async remote(
    c: Connection,
    path: string,
    init: RequestInit = {},
    profileOverride?: IntegrationProfile,
    secretRefOverride?: string,
    admitted?: () => void,
    revalidate?: () => Promise<void>,
  ) {
    const p = profileOverride ?? this.profile(c);
    const expected = { ...c };
    if (this.busy.has(c.id))
      fail(429, "SOURCE_BUSY", "Wait for the current source request.");
    const window = this.store.get(
      "SELECT started,count FROM source_usage_windows WHERE connection_id=?",
      c.id,
    );
    const bounds =
      window && this.now() - window.started < 60000
        ? window
        : { started: this.now(), count: 0 };
    if (bounds.count >= (p.maxRequestsPerMinute ?? manifestFor(c.adapterId).rateHints.defaultRequestsPerMinute))
      fail(429, "SOURCE_USAGE_LIMIT", "The source request limit was reached.");
    const tenantWindow = this.store.get(
      "SELECT started,count FROM source_tenant_usage_windows WHERE tenant_id=?",
      c.tenantId,
    );
    const tenantBounds =
      tenantWindow && this.now() - tenantWindow.started < 60000
        ? tenantWindow
        : { started: this.now(), count: 0 };
    if (
      tenantBounds.count >=
      CONTROLLED_LAB_SOURCE_LIMITS.maxRequestsPerTenantMinute
    )
      fail(
        429,
        "SOURCE_TENANT_USAGE_LIMIT",
        "The tenant source request limit was reached.",
      );
    if (
      (this.tenantInFlight.get(c.tenantId) ?? 0) >=
      CONTROLLED_LAB_SOURCE_LIMITS.maxConcurrentRequestsPerTenant
    )
      fail(
        429,
        "SOURCE_TENANT_BUSY",
        "The tenant already has its allowed source requests in flight.",
      );
    tenantBounds.count++;
    this.store.run(
      "INSERT INTO source_tenant_usage_windows VALUES(?,?,?) ON CONFLICT(tenant_id) DO UPDATE SET started=excluded.started,count=excluded.count",
      c.tenantId,
      tenantBounds.started,
      tenantBounds.count,
    );
    bounds.count++;
    this.store.run(
      "INSERT INTO source_usage_windows VALUES(?,?,?) ON CONFLICT(connection_id) DO UPDATE SET started=excluded.started,count=excluded.count",
      c.id,
      bounds.started,
      bounds.count,
    );
    const usage = this.connection(c.id)?.usage ?? c.usage;
    c.usage = { requests: usage.requests + 1, failures: usage.failures };
    this.store.run(
      "UPDATE source_connections SET value=? WHERE id=?",
      JSON.stringify({ ...this.connection(c.id)!, usage: c.usage }),
      c.id,
    );
    this.busy.add(c.id);
    this.tenantInFlight.set(
      c.tenantId,
      (this.tenantInFlight.get(c.tenantId) ?? 0) + 1,
    );
    try {
      const secret = p.secrets[secretRefOverride ?? c.secretRef];
      if (!secret)
        fail(
          422,
          "CREDENTIAL_REFERENCE_INVALID",
          "Select an approved credential reference.",
        );
      admitted?.();
      const response = await fetch(new URL(path, p.baseUrl), {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(p.timeoutMs ?? 2000),
        headers: {
          ...authenticationHeaders(c.adapterId, secret),
          "Content-Type": "application/json",
          ...init.headers,
        },
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        fail(
          502,
          response.status === 401 ? "SOURCE_AUTH_FAILED" : "SOURCE_HTTP_FAILED",
          "The approved provider request failed.",
        );
      }
      const reader = response.body?.getReader();
      if (!reader)
        fail(
          502,
          "SOURCE_UNAVAILABLE",
          "The approved provider reply has no body.",
        );
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          bytes += chunk.value.byteLength;
          if (bytes > CONTROLLED_LAB_SOURCE_LIMITS.maxResponseBytes) {
            await reader.cancel().catch(() => {});
            fail(
              502,
              "SOURCE_RESPONSE_LIMIT",
              "The provider reply exceeds its byte limit.",
            );
          }
          chunks.push(chunk.value);
        }
      } finally {
        reader.releaseLock();
      }
      await revalidate?.();
      return JSON.parse(Buffer.concat(chunks, bytes).toString("utf8"));
    } catch (error) {
      await revalidate?.();
      const latest = this.connection(c.id)!;
      c.usage = { ...latest.usage, failures: latest.usage.failures + 1 };
      const current = this.currentForEvidence(expected);
      const currentRoute = this.profiles.get(latest.profileId);
      const concernsCurrentRoute =
        current &&
        (secretRefOverride ?? expected.secretRef) === current.secretRef &&
        p.baseUrl === currentRoute?.baseUrl;
      this.save({
        ...latest,
        usage: c.usage,
        ...(concernsCurrentRoute
          ? {
              health: {
                ...current.health,
                state: "failed",
                code:
                  error instanceof HttpError
                    ? error.code
                    : "SOURCE_UNAVAILABLE",
                failureStreak: Math.min(
                  10,
                  (current.health.failureStreak ?? 0) + 1,
                ),
              },
            }
          : {}),
      });
      throw error instanceof HttpError
        ? error
        : new HttpError(
            502,
            "SOURCE_UNAVAILABLE",
            "The approved provider did not return a usable reply.",
          );
    } finally {
      this.busy.delete(c.id);
      const remaining = (this.tenantInFlight.get(c.tenantId) ?? 1) - 1;
      if (remaining) this.tenantInFlight.set(c.tenantId, remaining);
      else this.tenantInFlight.delete(c.tenantId);
    }
  }
  async handle(
    req: IncomingMessage,
    res: ServerResponse,
    ctx: IntegrationContext,
    route: string,
    body: () => Promise<any>,
  ): Promise<boolean> {
    if (
      ![
        "connections",
        "snapshot",
        "events",
        "commands",
        "operations",
        "diagnostics",
        "export",
        "retention",
        "audit",
      ].includes(route.split("/")[0]!)
    )
      return false;
    this.check(ctx);
    const respond = async (status: number, value: unknown) => {
      await ctx.revalidate?.();
      this.check(ctx);
      out(res, status, value);
    };

    if (route === "retention") {
      this.admin(ctx);
      if (req.method === "POST") {
        const value = await body(); await ctx.revalidate?.(); this.admin(ctx);
        this.lifecycle.configure(ctx.workspaceId, value);
        this.bump(ctx.workspaceId, "retention.configured", null, ctx.actorId, ctx.workspaceId);
      } else if (req.method !== "GET") return false;
      await respond(200, { retention: this.lifecycle.retention(ctx.workspaceId), protectedClasses: ["unresolvedRequests", "operationIdentities", "currentRecords"] });
      return true;
    }
    if (route === "audit" && req.method === "GET") {
      this.admin(ctx);
      const entries = this.auditEntries(ctx);
      await respond(200, { entries });
      return true;
    }
    if (route === "connections" && req.method === "GET") {
      await respond(200, {
        profiles: [...this.profiles.values()]
          .filter(
            (p) =>
              p.tenantIds?.includes("*") || p.tenantIds?.includes(ctx.tenantId),
          )
          .map((p) => ({
            id: p.id,
            label: p.label,
            protocol: manifestFor(p.adapterId).protocol,
            namespace: p.namespace,
            capabilities: p.capabilities,
            airlines: p.airlines,
            stations: p.stations,
            manifest: manifestFor(p.adapterId),
            maxRequestsPerMinute: p.maxRequestsPerMinute ?? manifestFor(p.adapterId).rateHints.defaultRequestsPerMinute,
          })),
        connections: this.store
          .all(
            "SELECT value FROM source_connections WHERE workspace_id=? AND tenant_id=?",
            ctx.workspaceId,
            ctx.tenantId,
          )
          .map((r) => this.public(JSON.parse(r.value))),
      });
      return true;
    }
    if (route === "connections" && req.method === "POST") {
      this.admin(ctx);
      const b = await body();
      await ctx.revalidate?.();
      this.admin(ctx);
      const p = this.profiles.get(b.profileId);
      if (
        !p ||
        !(p.tenantIds?.includes("*") || p.tenantIds?.includes(ctx.tenantId))
      )
        fail(
          422,
          "PROFILE_NOT_APPROVED",
          "Choose a server-approved source profile.",
        );
      if (Object.keys(b).some((k) => !["profileId", "namespace"].includes(k)))
        fail(
          400,
          "INVALID_CONNECTION",
          "Only an approved profile and namespace can be configured.",
        );
      const namespace = connectionNamespaceSchema.parse(p!.namespace);
      if (b.namespace !== undefined && b.namespace !== namespace)
        fail(
          422,
          "NAMESPACE_NOT_APPROVED",
          "The namespace belongs to the approved source account.",
        );
      const c: Connection = {
        id: randomUUID(),
        workspaceId: ctx.workspaceId,
        tenantId: ctx.tenantId,
        profileId: p!.id,
        label: p!.label,
        namespace,
        configurationVersion: 1,
        mappingVersion: p!.mappingVersion ?? 1,
        policyVersion: p!.policyVersion ?? 1,
        adapterId: p!.adapterId ?? "controlled-http",
        profileFingerprint: this.profileFingerprint(p!),
        configurationFingerprint: "",
        ownedCapabilities: [],
        generation: 0,
        active: false,
        ingestionPaused: false,
        dispatchPaused: false,
        ready: false,
        checkpoint: null,
        health: { state: "unconfigured" },
        usage: { requests: 0, failures: 0 },
        capabilities: p!.capabilities,
        airlines: p!.airlines.filter(
          (a) => ctx.airlines.includes("*") || ctx.airlines.includes(a),
        ),
        stations: p!.stations.filter(
          (s) => ctx.stations.includes("*") || ctx.stations.includes(s),
        ),
        secretRef: p!.secretRef,
      };
      if (!c.airlines.length || !c.stations.length)
        fail(
          422,
          "SOURCE_SCOPE_EMPTY",
          "The profile and workspace scopes do not overlap.",
        );
      c.configurationFingerprint = this.configurationFingerprint(c);
      this.save(c);
      this.bump(ctx.workspaceId, "connection.configured", c.id, ctx.actorId, c.id, { configurationFingerprint: c.configurationFingerprint });
      await respond(201, this.public(c));
      return true;
    }
    if (route === "snapshot" && req.method === "GET") {
      await respond(200, this.snapshot(ctx));
      return true;
    }
    if (route === "events" && req.method === "GET") {
      await this.stream(req, res, ctx);
      return true;
    }
    if (route === "operations" && req.method === "GET") {
      const query = new URL(req.url!, "http://localhost").searchParams;
      const supplied = query.get("after");
      const scope = this.operationCursorScope(ctx);
      let after = 0;
      if (supplied && supplied !== "0") {
        const cursor = supplied.match(/^([a-f0-9]{32}):(\d+)$/);
        if (!cursor) fail(400, "INVALID_OPERATION_CURSOR", "Use the complete authorized operation cursor.");
        if (cursor![1] !== scope) fail(409, "OPERATION_CURSOR_SCOPE_CHANGED", "Restart request discovery after an authorization change.");
        after = Number(cursor![2]);
      }
      const limit = Number(query.get("limit") ?? 100);
      if (!Number.isSafeInteger(after) || after < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) fail(400, "INVALID_OPERATION_CURSOR", "Use a valid operation cursor and limit from 1 to 100.");
      const page = this.unresolvedPage(ctx, after, limit);
      await respond(200, page);
      return true;
    }
    const parts = route.split("/");
    if (parts[0] === "connections" && parts[1]) {
      let c = this.scoped(ctx, parts[1]);
      if (req.method === "GET" && parts[2] === "comparison") {
        this.admin(ctx); await respond(200, this.comparison(c)); return true;
      }
      if (req.method === "GET" && parts.length === 2) {
        await respond(200, this.public(c));
        return true;
      }
      if (req.method !== "POST") return false;
      this.admin(ctx);
      const b = await body();
      await ctx.revalidate?.();
      this.admin(ctx);
      c = this.scoped(ctx, parts[1]);
      if (parts[2] === "update") {
        if (c.active || this.parties.unresolved(c.id) || this.store.all("SELECT receipt FROM external_operations WHERE connection_id=?", c.id).some((row) => !["confirmed", "rejected"].includes(JSON.parse(row.receipt).status))) fail(409, "SOURCE_UPDATE_REQUIRES_CANDIDATE", "Prepare a separate candidate before changing an active or unresolved source.");
        const allowedKeys = ["profileId", "capabilities", "airlines", "stations"];
        if (!b || Object.keys(b).some((key) => !allowedKeys.includes(key))) fail(400, "INVALID_CONNECTION_UPDATE", "Choose an approved profile and optional narrower capabilities and scope.");
        const p = this.profiles.get(b.profileId ?? c.profileId);
        if (!p || !(p.tenantIds.includes("*") || p.tenantIds.includes(ctx.tenantId))) fail(422, "PROFILE_NOT_APPROVED", "Choose an approved source profile.");
        const narrow = (value: unknown, declared: string[], grant: string[]) => {
          const values = value === undefined ? declared.filter((item) => grant.includes("*") || grant.includes(item)) : value;
          if (!Array.isArray(values) || !values.length || values.some((item) => typeof item !== "string" || !declared.includes(item) || !(grant.includes("*") || grant.includes(item))) || new Set(values).size !== values.length) fail(422, "SOURCE_SCOPE_INVALID", "The reviewed source scope must remain inside the approved profile and current grant.");
          return values as string[];
        };
        c = { ...c, profileId: p!.id, label: p!.label, namespace: p!.namespace, adapterId: p!.adapterId ?? "controlled-http", mappingVersion: p!.mappingVersion ?? 1, policyVersion: p!.policyVersion ?? 1, profileFingerprint: this.profileFingerprint(p!), secretRef: p!.secretRef, capabilities: narrow(b.capabilities, p!.capabilities, ctx.capabilities ?? ["*"]), airlines: narrow(b.airlines, p!.airlines, ctx.airlines), stations: narrow(b.stations, p!.stations, ctx.stations), configurationVersion: c.configurationVersion + 1, checkpoint: null, ready: false, health: { state: "unconfigured" } };
        c.configurationFingerprint = this.configurationFingerprint(c);
        this.store.transaction(() => { this.save(c); this.store.run("DELETE FROM source_records WHERE connection_id=?", c.id); this.bump(ctx.workspaceId, "connection.updated", c.id, ctx.actorId, c.id, { configurationVersion: c.configurationVersion, configurationFingerprint: c.configurationFingerprint }); });
        await respond(200, this.public(c)); return true;
      }
      if (parts[2] === "test") {
        this.bump(ctx.workspaceId, "connection.test-started", c.id, ctx.actorId);
        const expected = { ...c };
        await this.observationAdapter(c, ctx).health();
        await ctx.revalidate?.();
        this.admin(ctx);
        const current = this.currentForEvidence(expected);
        if (!current)
          fail(
            409,
            "SOURCE_CONFIGURATION_CHANGED",
            "Repeat the connectivity test for the current configuration.",
          );
        current.health = {
          ...current.health,
          connectivity: "healthy",
          lastTestAt: this.instant(),
        };
        this.save(current);
        this.bump(ctx.workspaceId, "connection.tested", current.id, ctx.actorId);
        await respond(200, { ok: true, connection: this.public(current) });
        return true;
      }
      if (parts[2] === "pause") {
        const parsed = connectionPauseSchema.parse(b);
        if (parsed.dispatchPaused === false) this.requireConfigurationResume(c, ctx);
        if (parsed.dispatchPaused === false) this.profile(c);
        if (parsed.dispatchPaused === false && c.generation > 0 && !this.bindings.all(c.workspaceId).some((binding) => binding.connectionId === c.id && ["flight.setGate", "acceptance.checkIn", "boarding.board"].includes(binding.capability))) fail(409, "DISPATCH_OWNER_FENCED", "A retired action owner must complete a new reviewed cutover before dispatch can resume.");
        Object.assign(c, parsed);
        if (
          parsed.dispatchPaused === false &&
          (!c.ready || c.health.state !== "healthy" || this.parties.uncertain(c.id) ||
            this.store
              .all(
                "SELECT receipt FROM external_operations WHERE connection_id=?",
                c.id,
              )
              .some((row) =>
                ["unknown", "dispatched", "externallyaccepted"].includes(
                  JSON.parse(row.receipt).status,
                ),
              ))
        )
          fail(
            409,
            "RECONCILIATION_REQUIRED",
            "Synchronize and reconcile original requests before resuming dispatch.",
          );
        this.save(c);
        this.bump(ctx.workspaceId, "connection.pause", c.id, ctx.actorId);
        await respond(200, this.public(c));
        return true;
      }
      if (parts[2] === "rotate") {
        if (
          typeof b.secretRef !== "string" ||
          !this.profile(c).secrets[b.secretRef]
        )
          fail(
            422,
            "CREDENTIAL_REFERENCE_INVALID",
            "Choose a server-approved credential reference.",
          );
        c.secretRef = b.secretRef;
        c.configurationVersion++;
        this.save(c);
        this.bump(ctx.workspaceId, "connection.rotate", c.id, ctx.actorId);
        await respond(200, this.public(c));
        return true;
      }
      if (parts[2] === "preview") {
        this.bump(ctx.workspaceId, "connection.previewed", c.id, ctx.actorId);
        const preview = await this.preview(c, ctx);
        this.admin(ctx);
        await respond(200, preview);
        return true;
      }
      if (parts[2] === "sync") {
        await this.sync(c, ctx);
        await respond(200, {
          connection: this.public(c),
          snapshot: this.snapshot(ctx),
        });
        return true;
      }
      if (parts[2] === "activate") {
        this.activate(c, ctx, b);
        await respond(200, {
          connection: this.public(c),
          snapshot: this.snapshot(ctx),
        });
        return true;
      }
    }
    if (route === "commands" && req.method === "POST") {
      const b = connectedCommandSchema.parse(await body());
      this.check(ctx);
      await respond(202, this.accept(ctx, b));
      return true;
    }
    if (parts[0] === "operations" && parts[1] && parts[2] === "resume" && req.method === "POST") {
      const input = await body();
      if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length) fail(400, "INVALID_SOURCE_RESUMPTION", "Resume the retained original without a replacement body.");
      await respond(202, await this.resume(ctx, parts[1]));
      return true;
    }
    if (parts[0] === "operations" && parts[1] && parts[2] === "original" && req.method === "GET") {
      const original = await this.original(ctx, parts[1]);
      await respond(["confirmed", "rejected"].includes(original.receipt.status) ? 200 : 202, original);
      return true;
    }
    if (parts[0] === "operations" && parts[1] && req.method === "GET") {
      const receipt = await this.lookup(ctx, parts[1]);
      await respond(
        [
          "localaccepted",
          "dispatched",
          "externallyaccepted",
          "unknown",
        ].includes(receipt.status)
          ? 202
          : 200,
        receipt,
      );
      return true;
    }
    if (["diagnostics", "export"].includes(route) && req.method === "GET") {
      this.admin(ctx);
      await respond(200, {
        workspaceId: ctx.workspaceId,
        limits: CONTROLLED_LAB_SOURCE_LIMITS,
        usage: { tenant: this.tenantUsage(ctx.tenantId) },
        retention: this.lifecycle.retention(ctx.workspaceId),
        storage: { views: this.store.get("SELECT COUNT(*) AS count FROM source_views WHERE workspace_id=?", ctx.workspaceId)!.count, operationIdentities: this.store.get("SELECT COUNT(*) AS count FROM external_operations WHERE workspace_id=?", ctx.workspaceId)!.count, detailedTerminalOperations: this.store.get("SELECT COUNT(*) AS count FROM external_operations WHERE workspace_id=? AND json_extract(receipt,'$.status') IN ('confirmed','rejected') AND envelope NOT LIKE 'archived:%'", ctx.workspaceId)!.count },
        operations: this.unresolvedOperations(ctx),
        clientAttributions: this.originalClientEvidence(ctx),
        source: this.getSourceContext(ctx.workspaceId),
        connections: this.store
          .all(
            "SELECT value FROM source_connections WHERE workspace_id=?",
            ctx.workspaceId,
          )
          .map((r) => this.public(JSON.parse(r.value))),
        audit: this.auditEntries(ctx),
        quarantine: this.store.all(
          "SELECT created,code,connection_id AS connectionId FROM source_quarantine WHERE workspace_id=? ORDER BY id DESC LIMIT 100",
          ctx.workspaceId,
        ),
        snapshot: this.snapshot(ctx),
      });
      return true;
    }
    return false;
  }
  private safeData(c: Connection, value: unknown): unknown {
    if (typeof value === "string") {
      let text = value;
      for (const secret of Object.values(
        this.profiles.get(c.profileId)?.secrets ?? {},
      ))
        if (secret) text = text.replaceAll(secret, "[redacted]");
      return text;
    }
    if (Array.isArray(value)) return value.map((v) => this.safeData(c, v));
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value)
          .filter(
            ([key]) =>
              !/(password|secret|authorization|credential|token)/i.test(key),
          )
          .map(([key, v]) => [key, this.safeData(c, v)]),
      );
    return value;
  }
  private normalized(c: Connection, r: SourceRecord): ConnectedRecord {
    return {
      id: sourceIdentity(c.tenantId, c.namespace, r.kind, r.externalId),
      externalId: this.safeData(c, r.externalId) as string,
      kind: r.kind,
      airline: r.airline,
      station: r.station,
      data: this.safeData(c, r.data) as Record<string, unknown>,
      relationships: this.safeData(c, relationshipIdentities(c.tenantId, c.namespace, r, this.profiles.get(c.profileId)?.relationshipNamespaces)) as ConnectedRecord["relationships"],
      operatingSubject: this.safeData(c, operatingSubjectIdentity(c.tenantId, r)) as ConnectedRecord["operatingSubject"],
      provenance: this.safeData(c, {
        connectionId: c.id,
        namespace: c.namespace,
        configurationVersion: c.configurationVersion,
        mappingVersion: c.mappingVersion,
        sourceRevision: r.revision,
        sourceEpoch: c.checkpoint?.epoch,
        sourceObservedAt: r.observedAt,
        sourceMetadata: r.sourceMetadata,
        ingestedAt: this.instant(),
      }) as ConnectedRecord["provenance"],
    };
  }
  private allowed(c: Connection, r: SourceRecord) {
    const prior = r.deleted && r.kind === "flightLeg" ? this.store.get("SELECT value FROM source_records WHERE connection_id=? AND id=?", c.id, sourceIdentity(c.tenantId, c.namespace, r.kind, r.externalId)) : undefined;
    const priorArrival = prior ? JSON.parse(prior.value).data.arrivalStation : undefined;
    const arrival = r.kind === "flightLeg" ? typeof r.data.arrivalStation === "string" ? r.data.arrivalStation : typeof priorArrival === "string" ? priorArrival : undefined : undefined;
    const inboundCollection = arrival && c.stations.includes(arrival) && this.profiles.get(c.profileId)?.stationBoard?.stations[arrival] !== undefined;
    return c.airlines.includes(r.airline) && (c.stations.includes(r.station) || !!inboundCollection) && this.readable(c, r.kind, c.capabilities);
  }
  private quarantine(c: Connection, code: string) {
    this.store.run(
      "INSERT INTO source_quarantine(workspace_id,connection_id,created,code) VALUES(?,?,?,?)",
      c.workspaceId,
      c.id,
      this.instant(),
      code,
    );
    this.store.run(
      "DELETE FROM source_quarantine WHERE workspace_id=? AND id NOT IN (SELECT id FROM source_quarantine WHERE workspace_id=? ORDER BY id DESC LIMIT 100)",
      c.workspaceId,
      c.workspaceId,
    );
  }
  private async preview(c: Connection, ctx: IntegrationContext) {
    try {
      const preview = await this.observationAdapter(c, ctx).previewSnapshot();
      await ctx.revalidate?.();
      this.admin(ctx);
      if (!this.currentForEvidence(c)) fail(409, "SOURCE_CONFIGURATION_CHANGED", "Repeat the preview for the current source configuration.");
      const data = preview.snapshot;
      const snapshotOnly = manifestFor(c.adapterId).syncMode === "snapshot-only";
      const invalid = data.records.filter((r) => !this.allowed(c, r));
      return this.safeData(c, {
        complete: data.complete,
        records: data.records
          .filter((r) => this.allowed(c, r))
          .map((r) => this.normalized(c, r)),
        errors: [...preview.errors, ...(invalid.length ? ["SOURCE_SCOPE_VIOLATION"] : [])],
        diagnostics: preview.diagnostics,
        comparison: this.comparison(c),
        checkpoint: snapshotOnly ? null : { epoch: data.epoch, cursor: data.cursor },
        ...(snapshotOnly ? { publicationId: data.publicationId } : {}),
      });
    } catch (error) {
      await ctx.revalidate?.();
      this.admin(ctx);
      if (!this.currentForEvidence(c)) fail(409, "SOURCE_CONFIGURATION_CHANGED", "Repeat the preview for the current source configuration.");
      if (error instanceof HttpError) throw error;
      this.quarantine(c, "SOURCE_SCHEMA_INVALID");
      fail(
        502,
        "SOURCE_SCHEMA_INVALID",
        "The provider snapshot does not match the controlled contract.",
      );
    }
  }
  private publish(
    c: Connection,
    record: ConnectedRecord,
    revision: number,
    deleted: number,
    replaceProvenance = false,
  ) {
    const old = this.store.get(
      "SELECT revision,value FROM source_current WHERE tenant_id=? AND namespace=? AND id=?",
      c.tenantId,
      c.namespace,
      record.id,
    );
    if (
      old &&
      JSON.parse(old.value).provenance.sourceEpoch ===
        record.provenance.sourceEpoch &&
      (old.revision > revision || (old.revision === revision && !replaceProvenance))
    )
      return;
    if (
      !old &&
      this.store.get(
        "SELECT COUNT(*) AS count FROM source_current WHERE tenant_id=? AND namespace=? AND json_extract(value,'$.kind')=?",
        c.tenantId,
        c.namespace,
        record.kind,
      )!.count >= 10000
    )
      fail(
        409,
        "SOURCE_RECORD_LIMIT",
        "This source record class reached its retention bound.",
      );
    this.store.run(
      "INSERT INTO source_current VALUES(?,?,?,?,?,?) ON CONFLICT(tenant_id,namespace,id) DO UPDATE SET revision=excluded.revision,value=excluded.value,deleted=excluded.deleted",
      c.tenantId,
      c.namespace,
      record.id,
      revision,
      JSON.stringify(record),
      deleted,
    );
  }
  private retireInboundMembership(c: Connection, r: SourceRecord, epoch?: string) {
    // Keep only the correction's revision fence, without retaining out-of-scope facts.
    if (r.kind !== "flightLeg" || r.deleted || typeof r.data.arrivalStation !== "string" || !c.airlines.includes(r.airline) || !this.readable(c, r.kind, c.capabilities)) return;
    const id = sourceIdentity(c.tenantId, c.namespace, r.kind, r.externalId);
    const old = this.store.get("SELECT revision,value FROM source_records WHERE connection_id=? AND id=?", c.id, id);
    const prior = old ? JSON.parse(old.value) as ConnectedRecord : undefined;
    if (epoch !== undefined && prior?.provenance.sourceEpoch !== epoch) return;
    const priorArrival = prior?.data.arrivalStation;
    if (old && old.revision < r.revision && prior?.airline === r.airline && prior.station === r.station && typeof priorArrival === "string" && c.stations.includes(priorArrival) && this.profiles.get(c.profileId)?.stationBoard?.stations[priorArrival] !== undefined && priorArrival !== r.data.arrivalStation) {
      this.store.run("UPDATE source_records SET revision=?,deleted=1 WHERE connection_id=? AND id=?", r.revision, c.id, id);
      this.store.run("DELETE FROM source_private_attributes WHERE connection_id=? AND id=?", c.id, id);
    }
  }
  private apply(c: Connection, r: SourceRecord) {
    if (!this.allowed(c, r)) {
      this.retireInboundMembership(c, r);
      this.quarantine(c, "SOURCE_SCOPE_VIOLATION");
      return;
    }
    const record = this.normalized(c, r);
    this.store.run("INSERT INTO source_record_routes VALUES(?,?,?,?) ON CONFLICT(tenant_id,namespace,id) DO UPDATE SET external_id=excluded.external_id", c.tenantId, c.namespace, record.id, r.externalId);
    const old = this.store.get(
      "SELECT revision,value FROM source_records WHERE connection_id=? AND id=?",
      c.id,
      record.id,
    );
    if (old && old.revision >= r.revision) return;
    const attributeId = sourceIdentity(c.tenantId, c.namespace, r.kind, r.externalId);
    if (r.deleted) this.store.run("DELETE FROM source_private_attributes WHERE connection_id=? AND id=?", c.id, attributeId);
    else this.store.run("INSERT INTO source_private_attributes VALUES(?,?,?) ON CONFLICT(connection_id,id) DO UPDATE SET value=excluded.value", c.id, attributeId, JSON.stringify({ attributes: r.attributes ?? {}, sourceRevision: r.revision, observedAt: r.observedAt, sourceMetadata: r.sourceMetadata }));

    if (
      !old &&
      this.store.get(
        "SELECT COUNT(*) AS count FROM source_records WHERE connection_id=? AND json_extract(value,'$.kind')=?",
        c.id,
        record.kind,
      )!.count >= 10000
    )
      fail(
        409,
        "SOURCE_RECORD_LIMIT",
        "This source record class reached its retention bound.",
      );
    this.store.run(
      "INSERT INTO source_records VALUES(?,?,?,?,?) ON CONFLICT(connection_id,id) DO UPDATE SET revision=excluded.revision,value=excluded.value,deleted=excluded.deleted",
      c.id,
      record.id,
      r.revision,
      JSON.stringify(record),
      r.deleted ? 1 : 0,
    );
    if (c.active && this.ownsKind(c, r.kind, r.airline, r.station)) this.publish(c, record, r.revision, r.deleted ? 1 : 0);
  }
  private async sync(c: Connection, ctx: IntegrationContext) {
    if (c.ingestionPaused)
      fail(409, "INGESTION_PAUSED", "Resume ingestion before synchronization.");
    const expected = { ...c };
    const config = c.configurationVersion;
    const namespaceAtStart = this.store.get(
      "SELECT epoch,cursor FROM source_namespaces WHERE tenant_id=? AND namespace=?",
      c.tenantId,
      c.namespace,
    );
    try {
      const snapshotOnly = manifestFor(c.adapterId).syncMode === "snapshot-only";
      const observationAtStart = Number(this.store.get("SELECT revision FROM source_inventory_publications WHERE tenant_id=? AND namespace=?", c.tenantId, c.namespace)?.revision ?? 0);
      const bootstrap = snapshotOnly || !c.checkpoint || !c.ready;
      const adapter = this.observationAdapter(c, ctx);
      const snapshot = bootstrap ? await adapter.snapshot() : undefined;
      const partialObservation = snapshot && !snapshot.complete && this.profiles.get(c.profileId)?.stationBoard && c.capabilities.every((capability) => manifestFor(c.adapterId).reads[capability]);
      if (snapshot && !snapshot.complete && !partialObservation)
        fail(
          409,
          "SNAPSHOT_INCOMPLETE",
          "A partial source snapshot cannot become operationally ready.",
        );
      const checkpoint = snapshot
        ? { epoch: snapshot.epoch, cursor: snapshot.cursor }
        : c.checkpoint!;
      const changes = snapshotOnly ? { epoch: checkpoint.epoch, cursor: checkpoint.cursor, changes: [] } : await adapter.changes(checkpoint);
      await ctx.revalidate?.();
      this.admin(ctx);
      const current = this.scoped(ctx, c.id);
      if (
        current.configurationVersion !== config ||
        current.generation !== expected.generation ||
        current.ingestionPaused
      )
        fail(
          409,
          "SOURCE_CONFIGURATION_CHANGED",
          "Repeat synchronization for the current source configuration.",
        );
      if (changes.epoch !== checkpoint.epoch)
        fail(
          409,
          "SOURCE_RESET",
          "The source restarted. Synchronize a fresh complete snapshot.",
        );
      // Duplicate delivery is legal. The provider cursor must otherwise form a contiguous sequence.
      const sourceSequences = new Map<number, string>();
      for (const change of changes.changes) {
        const prior = sourceSequences.get(change.sequence);
        const encoded = canonical(change.record);
        if (prior && prior !== encoded)
          fail(
            409,
            "SOURCE_SEQUENCE_CONFLICT",
            "The source reused a delivery sequence for different observations.",
          );
        sourceSequences.set(change.sequence, encoded);
      }
      const unique = [
        ...new Map(changes.changes.map((e) => [e.sequence, e])).values(),
      ]
        .filter((e) => e.sequence > checkpoint.cursor)
        .sort((a, b) => a.sequence - b.sequence);
      let next = checkpoint.cursor;
      for (const change of unique) {
        if (change.sequence !== next + 1)
          fail(
            409,
            "SOURCE_GAP",
            "Source changes have a missing sequence. Synchronize a fresh snapshot.",
          );
        next = change.sequence;
      }
      if (next !== changes.cursor)
        fail(
          409,
          "SOURCE_GAP",
          "The source checkpoint exceeds the delivered changes.",
        );
      c.dispatchPaused = current.dispatchPaused;
      c.ingestionPaused = current.ingestionPaused;
      c.active = current.active;
      c.generation = current.generation;
      c.ownedCapabilities = current.ownedCapabilities;
      const records = [
        ...(snapshot?.records ?? []),
        ...unique.map((e) => e.record),
      ];
      if (current.active && !current.dispatchPaused && current.ownedCapabilities.some(capability => ["flight.setGate", "acceptance.checkIn", "boarding.board"].includes(capability))) this.requireConfigurationResume(current, ctx);
      this.store.transaction(() => {
        if (snapshotOnly && Number(this.store.get("SELECT revision FROM source_inventory_publications WHERE tenant_id=? AND namespace=?", c.tenantId, c.namespace)?.revision ?? 0) !== observationAtStart) fail(409, "SOURCE_CHECKPOINT_STALE", "Another workspace published a newer complete capture while this inventory request waited. Repeat the snapshot.");
        if (c.active && !snapshotOnly) {
          const namespace = this.store.get(
            "SELECT epoch,cursor FROM source_namespaces WHERE tenant_id=? AND namespace=?",
            c.tenantId,
            c.namespace,
          );
          // Another active workspace may advance shared authority while this reply waits.
          // A stale bootstrap must never delete its newer records or roll back its epoch.
          if (
            namespace &&
            (namespace.epoch === changes.epoch
              ? namespace.cursor > changes.cursor
              : !namespaceAtStart || namespace.epoch !== namespaceAtStart.epoch)
          )
            fail(
              409,
              "SOURCE_CHECKPOINT_STALE",
              "Another workspace advanced this source. Synchronize a fresh snapshot.",
            );
        }
        if (snapshot && snapshot.complete) {
          const capturedIds = new Set(records.map((r) => sourceIdentity(c.tenantId, c.namespace, r.kind, r.externalId)));
          // Establish explicit corrections before inventory replacement removes their prior route.
          const localRevision = Math.max(c.localObservationRevision ?? 0, observationAtStart) + 1;
          for (const r of records) if (!this.allowed(c, r)) this.retireInboundMembership(c, snapshotOnly ? { ...r, revision: localRevision } : r, snapshotOnly ? undefined : snapshot.epoch);
          // Retired inbound membership keeps its last authorized route as a revision fence.
          // Present ordered entities merge by revision; omissions and new epochs replace inventory.
          this.store.run(
            "DELETE FROM source_records WHERE connection_id=? AND (deleted=0 OR COALESCE(json_extract(value,'$.kind'),'')<>'flightLeg' OR COALESCE(json_type(value,'$.data.arrivalStation'),'')<>'text' OR (?=0 AND COALESCE(json_extract(value,'$.provenance.sourceEpoch'),'')<>?)) AND (?=1 OR COALESCE(json_extract(value,'$.provenance.sourceEpoch'),'')<>? OR id NOT IN (SELECT value FROM json_each(?)))",
            c.id,
            snapshotOnly ? 1 : 0,
            snapshot.epoch,
            snapshotOnly ? 1 : 0,
            snapshot.epoch,
            JSON.stringify([...capturedIds]),
          );
          this.store.run("DELETE FROM source_private_attributes WHERE connection_id=? AND id NOT IN (SELECT id FROM source_records WHERE connection_id=?)", c.id, c.id);
          if (c.active) {
            for (const row of this.store.all(
              "SELECT id,value FROM source_current WHERE tenant_id=? AND namespace=?",
              c.tenantId,
              c.namespace,
            )) {
              const record = JSON.parse(row.value);
              if (
                c.airlines.includes(record.airline) &&
                c.stations.includes(record.station) && this.ownsKind(c, record.kind, record.airline, record.station)
              ) {
                if (!snapshotOnly && record.provenance.sourceEpoch === snapshot.epoch && capturedIds.has(row.id)) continue;
                this.store.run(
                  "DELETE FROM source_current WHERE tenant_id=? AND namespace=? AND id=?",
                  c.tenantId,
                  c.namespace,
                  row.id,
                );
              }
            }
          }
        }
        c.checkpoint = snapshotOnly ? null : { epoch: changes.epoch, cursor: changes.cursor };
        if (snapshotOnly) {
          c.localObservationRevision = Math.max(c.localObservationRevision ?? 0, observationAtStart) + 1;
          c.preparedObservationRevision = observationAtStart;
          if (c.active) this.store.run("INSERT INTO source_inventory_publications VALUES(?,?,?) ON CONFLICT(tenant_id,namespace) DO UPDATE SET revision=excluded.revision", c.tenantId, c.namespace, c.localObservationRevision);
          c.observationPublicationId = snapshot?.publicationId;
        }
        if (!c.active) c.preparedAuthorityCheckpoint = namespaceAtStart ? { epoch: namespaceAtStart.epoch, cursor: namespaceAtStart.cursor } : null;
        for (const r of records) this.apply(c, snapshotOnly ? { ...r, revision: c.localObservationRevision!, observedAt: this.instant() } : r);
        if (c.active && snapshot?.complete) {
          for (const row of this.store.all("SELECT value,revision,deleted FROM source_records WHERE connection_id=?", c.id)) {
            const record = JSON.parse(row.value) as ConnectedRecord;
            if (this.ownsKind(c, record.kind, record.airline, record.station)) this.publish(c, record, row.revision, row.deleted);
          }
        }
        if (c.active && !snapshotOnly)
          this.store.run(
            "INSERT INTO source_namespaces VALUES(?,?,?,?) ON CONFLICT(tenant_id,namespace) DO UPDATE SET epoch=excluded.epoch,cursor=excluded.cursor",
            c.tenantId,
            c.namespace,
            changes.epoch,
            changes.cursor,
          );
        c.observationCoverage = snapshot ? snapshot.complete ? "complete" : "partial" : c.observationCoverage ?? "complete";
        c.observationReady = true;
        c.ready = c.observationCoverage === "complete";
        c.health = {
          state: "healthy",
          failureStreak: 0,
          lastSuccessAt: this.instant(),
          upstreamObservedAt:
            records
              .filter((r) => r.sourceMetadata?.observedAt !== "unavailable")
              .map((r) => r.observedAt)
              .sort()
              .at(-1) ?? c.health.upstreamObservedAt,
        };
        this.save(c);
        this.bump(c.workspaceId, "source.synchronized", c.id, ctx.actorId, c.id, { checkpoint: c.checkpoint, configurationFingerprint: c.configurationFingerprint });
      });
    } catch (error) {
      await ctx.revalidate?.();
      this.check(ctx);
      if (!(error instanceof HttpError)) {
        const code = error instanceof AdapterError ? error.code : "SOURCE_SCHEMA_INVALID";
        this.quarantine(expected, code);
        this.recordSyncFailure(
          expected,
          code,
          "unready",
          "source.quarantine",
          false,
          ctx.actorId,
        );
        fail(
          502,
          code,
          "The provider response does not match its declared adapter contract.",
        );
      }
      if (
        [
          "SOURCE_UNAVAILABLE",
          "SOURCE_HTTP_FAILED",
          "SOURCE_AUTH_FAILED",
          "SOURCE_RESPONSE_LIMIT",
        ].includes(error.code)
      )
        this.recordSyncFailure(
          expected,
          error.code,
          "failed",
          "source.unavailable",
          false,
          ctx.actorId,
        );
      if (error.code === "SNAPSHOT_INCOMPLETE")
        this.recordSyncFailure(
          expected,
          error.code,
          "unready",
          "source.incomplete",
          false,
          ctx.actorId,
        );
      if (
        [
          "SOURCE_RESET",
          "SOURCE_GAP",
          "SOURCE_RECORD_LIMIT",
          "SOURCE_SEQUENCE_CONFLICT",
          "SOURCE_CHECKPOINT_STALE",
        ].includes(error.code)
      )
        this.recordSyncFailure(
          expected,
          error.code,
          "resync-required",
          error.code === "SOURCE_RESET" ? "source.reset" : "source.gap",
          true,
          ctx.actorId,
        );
      throw error;
    }
  }
  private activate(c: Connection, ctx: IntegrationContext, input: any = {}) {
    this.admin(ctx);
    this.profile(c);
    this.adapter(c);
    const selected = this.bindings.selection(c, input);
    if (!c.dispatchPaused && selected.some(capability => ["flight.setGate", "acceptance.checkIn", "boarding.board"].includes(capability))) this.requireConfigurationResume(c, ctx);
    const readiness = this.activationReadiness(c);
    if (selected.some(capability => !readiness.eligibleCapabilities.includes(capability)))
      fail(409, "SOURCE_NOT_READY", "Synchronize a healthy source that supports the selected capabilities before activation.");
    if (manifestFor(c.adapterId).syncMode === "snapshot-only" && !c.active && Number(this.store.get("SELECT revision FROM source_inventory_publications WHERE tenant_id=? AND namespace=?", c.tenantId, c.namespace)?.revision ?? 0) !== (c.preparedObservationRevision ?? 0)) fail(409, "SOURCE_CHECKPOINT_STALE", "Repeat the candidate inventory snapshot after the active authority changes.");
    const comparison = this.comparison(c);
    if (input.reviewFingerprint !== undefined && input.reviewFingerprint !== comparison.reviewFingerprint) fail(409, "SOURCE_REVIEW_STALE", "Repeat the comparison after the source or ownership context changes.");
    const epoch = this.store.get("SELECT epoch,cursor FROM source_namespaces WHERE tenant_id=? AND namespace=?", c.tenantId, c.namespace);
    const replaced = new Set(this.bindings.all(c.workspaceId).filter((binding) => selected.includes(binding.capability) && c.airlines.includes(binding.airline) && c.stations.includes(binding.station) && binding.connectionId !== c.id).map((binding) => binding.connectionId));
    if (replaced.size && (comparison.authority.reviewRequired || comparison.authority.epochChanged || comparison.identity.namespaceChanged || comparison.identity.missing.length || comparison.mapping.activeVersions.some((version) => version !== comparison.mapping.candidate) || comparison.policy.activeVersions.some((version) => version !== comparison.policy.candidate)) && input.reviewFingerprint !== comparison.reviewFingerprint) fail(409, "SOURCE_REVIEW_REQUIRED", "Review the replacement authority, identity, coverage, mapping, and policy comparison before activation.");
    if (manifestFor(c.adapterId).syncMode !== "snapshot-only" && epoch && (epoch.epoch === c.checkpoint?.epoch ? epoch.cursor > c.checkpoint!.cursor : input.reviewFingerprint !== comparison.reviewFingerprint || canonical(epoch) !== canonical(c.preparedAuthorityCheckpoint)))
      fail(409, "SOURCE_CHECKPOINT_STALE", "Synchronize the replacement against the current source epoch.");
    if (selected.some((capability) => [...replaced].some((id) => this.parties.unresolved(id, capability, c.airlines, c.stations)))) fail(409, "UNRESOLVED_OPERATIONS", "Reconcile original passenger requests before transferring affected ownership.");
    if (selected.includes("flight.setGate") && this.store.all("SELECT connection_id,receipt FROM external_operations WHERE workspace_id=?", c.workspaceId).some((row) => replaced.has(row.connection_id) && !["confirmed", "rejected"].includes(JSON.parse(row.receipt).status)))
      fail(409, "UNRESOLVED_OPERATIONS", "Reconcile original requests before transferring source ownership.");
    if (selected.includes("flight.setGate"))
      for (const target of this.gateTargets(c, true)) this.assertGateAuthority(c, target, replaced);
    const w = this.ensure(c.workspaceId);
    this.store.transaction(() => {
      const bindings = this.bindings.transfer(c, selected);
      for (const row of this.store.all("SELECT value FROM source_connections WHERE workspace_id=?", c.workspaceId)) {
        const owner = JSON.parse(row.value) as Connection;
        owner.ownedCapabilities = [...new Set(bindings.filter((binding) => binding.connectionId === owner.id).map((binding) => binding.capability))];
        owner.active = owner.ownedCapabilities.length > 0;
        if (!owner.active) { owner.dispatchPaused = true; this.callbackPending.delete(owner.id); }
        if (owner.id === c.id) { c.ownedCapabilities = owner.ownedCapabilities; c.active = true; c.generation = w.generation + 1; this.save(c); }
        else this.save(owner);
      }
      this.lastPoll.set(c.id, this.now());
      if (manifestFor(c.adapterId).syncMode === "snapshot-only") this.store.run("INSERT INTO source_inventory_publications VALUES(?,?,?) ON CONFLICT(tenant_id,namespace) DO UPDATE SET revision=excluded.revision", c.tenantId, c.namespace, c.localObservationRevision ?? 1);
      if (c.checkpoint) this.store.run("INSERT INTO source_namespaces VALUES(?,?,?,?) ON CONFLICT(tenant_id,namespace) DO UPDATE SET epoch=excluded.epoch,cursor=excluded.cursor", c.tenantId, c.namespace, c.checkpoint.epoch, c.checkpoint.cursor);
      for (const current of this.store.all("SELECT id,value FROM source_current WHERE tenant_id=? AND namespace=?", c.tenantId, c.namespace)) {
        const record = JSON.parse(current.value);
        if (this.ownsKind(c, record.kind, record.airline, record.station) && c.airlines.includes(record.airline) && c.stations.includes(record.station) && !this.store.get("SELECT id FROM source_records WHERE connection_id=? AND id=?", c.id, current.id))
          this.store.run("DELETE FROM source_current WHERE tenant_id=? AND namespace=? AND id=?", c.tenantId, c.namespace, current.id);
      }
      for (const row of this.store.all("SELECT value,revision,deleted FROM source_records WHERE connection_id=?", c.id)) {
        const record = JSON.parse(row.value);
        if (this.ownsKind(c, record.kind, record.airline, record.station)) this.publish(c, record, row.revision, row.deleted, true);
      }
      const primary = bindings.find((binding) => binding.capability === "flight.read")?.connectionId ?? bindings.find((binding) => manifestFor(this.connection(binding.connectionId)!.adapterId).reads[binding.capability])?.connectionId ?? c.id;
      this.store.run("UPDATE source_workspaces SET generation=?,connection_id=? WHERE workspace_id=?", c.generation, primary, c.workspaceId);
      this.bump(c.workspaceId, "source.activated", c.id, ctx.actorId, c.id, { generation: c.generation, capabilities: selected, configurationFingerprint: c.configurationFingerprint, reviewFingerprint: comparison.reviewFingerprint, comparison: { activation: comparison.activation, authority: comparison.authority, identity: comparison.identity, coverage: comparison.coverage, mapping: comparison.mapping, policy: comparison.policy, recovery: comparison.recovery } });
    });
  }
  setPartySchemaRevision(resolve: (ctx: IntegrationContext, namespace?: string) => number) { this.partySchemaRevision = resolve; }
  /** Explain current passenger action prerequisites without creating or dispatching work. */
  partyReadiness(ctx: IntegrationContext, recordId: string): Array<{ action: "checkIn" | "board"; available: boolean; code?: string }> {
    this.check(ctx);
    const passenger = this.visibleRecords(ctx).find((record) => record.id === recordId && record.kind === "passengerLeg");
    if (!passenger) fail(404, "RECORD_NOT_FOUND", "Choose an authorized passenger-leg observation.");
    return (["checkIn", "board"] as const).map((action) => {
      if (!ctx.canOperate || ctx.capabilities && !ctx.capabilities.includes("*") && !ctx.capabilities.includes(partyCapability(action)) || !(ctx.airlines.includes("*") || ctx.airlines.includes(passenger!.airline)) || !(ctx.stations.includes("*") || ctx.stations.includes(passenger!.station))) return { action, available: false, code: "FORBIDDEN" };
      try {
        this.resolvePartyTarget(ctx, action, { itemId: recordId, passengerLegId: recordId, expectedRevision: passenger!.provenance.sourceRevision, input: action === "board" ? { operatingLegId: passenger!.relationships?.operatingLegId?.id } : {} });
        return { action, available: true };
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        return { action, available: false, code: error.code };
      }
    });
  }
  partySubmit(ctx: IntegrationContext, input: unknown) { return this.parties.submit(ctx, input); }
  partyGet(ctx: IntegrationContext, id: string) { return this.parties.get(ctx, id); }
  partyResume(ctx: IntegrationContext, id: string) { return this.parties.resume(ctx, id); }
  async partyOriginal(ctx: IntegrationContext, id: string) {
    const result = await this.parties.original(ctx, id);
    return result.state === "retained" ? { ...result, clientAttribution: this.clientAttribution.read("connected", ctx.tenantId, result.actorId, id) ?? null } : result;
  }
  partyOwners(ctx: IntegrationContext, namespace: string) {
    this.check(ctx);
    const owners = new Map<string, { action: "checkIn" | "board"; connectionId: string }>();
    if (!ctx.canOperate) return [];
    for (const binding of this.bindings.all(ctx.workspaceId)) {
      const action = binding.capability === "acceptance.checkIn" ? "checkIn" : binding.capability === "boarding.board" ? "board" : undefined;
      if (!action || ctx.capabilities && !ctx.capabilities.includes("*") && !ctx.capabilities.includes(binding.capability)
        || !ctx.airlines.includes("*") && !ctx.airlines.includes(binding.airline) || !ctx.stations.includes("*") && !ctx.stations.includes(binding.station)) continue;
      const connection = this.scoped(ctx, binding.connectionId);
      if (connection.namespace === namespace && connection.active && connection.adapterId === "controlled-http") owners.set(action + ":" + connection.id, { action, connectionId: connection.id });
    }
    return [...owners.values()].sort((left, right) => (left.action === "checkIn" ? 0 : 1) - (right.action === "checkIn" ? 0 : 1) || left.connectionId.localeCompare(right.connectionId));
  }
  partyList(ctx: IntegrationContext, query: { after?: string; limit?: number } = {}) { return this.parties.list(ctx, query); }
  connectionInstallation(ctx: IntegrationContext, connectionId: string) {
    this.check(ctx);
    const c = this.scoped(ctx, connectionId);
    return { namespace: c.namespace, environment: this.profile(c).environment ?? "controlled" };
  }
  partyApprove(ctx: IntegrationContext, connectionId: string, action: "checkIn" | "board") {
    this.check(ctx);
    if (!ctx.capabilities?.includes("source.actions.approve")) fail(403, "FORBIDDEN", "Explicit operational action approval permission is required.");
    if (!["checkIn", "board"].includes(action)) fail(400, "PARTY_ACTION_INVALID", "Choose a controlled passenger action.");
    const c = this.scoped(ctx, connectionId), capability = partyCapability(action);
    this.profile(c);
    if (c.adapterId !== "controlled-http" || !c.capabilities.includes(capability)) fail(422, "CAPABILITY_UNAVAILABLE", "This controlled source does not declare the requested passenger action.");
    const scopes = c.airlines.filter((airline) => ctx.airlines.includes("*") || ctx.airlines.includes(airline)).flatMap((airline) => c.stations.filter((station) => ctx.stations.includes("*") || ctx.stations.includes(station)).map((station) => ({ airline, station })));
    if (!scopes.length) fail(403, "FORBIDDEN", "Current approval scope does not overlap the source.");
    this.store.transaction(() => {
      for (const scope of scopes) this.store.run("INSERT INTO source_party_approvals VALUES(?,?,?,?,?,?) ON CONFLICT(connection_id,capability,airline,station) DO UPDATE SET fingerprint=excluded.fingerprint,actor_id=excluded.actor_id", c.id, capability, scope.airline, scope.station, c.configurationFingerprint, ctx.actorId);
      this.bump(ctx.workspaceId, "party.action-approved", c.id, ctx.actorId, capability, { capability, scopes, configurationFingerprint: c.configurationFingerprint });
    });
    return { connectionId: c.id, capability, scopes, configurationFingerprint: c.configurationFingerprint };
  }
  providerAttribute(ctx: IntegrationContext, recordId: string, input: string | string[]) {
    this.check(ctx);
    const selector = Array.isArray(input) && input.length === 1 ? input[0] : typeof input === "string" ? input : "";
    if (!/^[a-zA-Z][a-zA-Z0-9_.-]{0,159}$/.test(selector)) fail(400, "ATTRIBUTE_SELECTOR_INVALID", "Use one registered attribute selector.");
    const record = this.snapshot(ctx).records.find((record) => record.id === recordId);
    if (!record) return { state: "unavailable" as const };
    const row = this.store.get("SELECT value FROM source_private_attributes WHERE connection_id=? AND id=?", record.provenance.connectionId, recordId);
    if (!row) return { state: "unavailable" as const };
    const data = JSON.parse(row.value), c = this.connection(record.provenance.connectionId);
    if (!c || !Object.hasOwn(data.attributes, selector)) return { state: "unavailable" as const };
    return { state: "known" as const, value: this.safeData(c, data.attributes[selector]) as string | number | boolean | null, sourceRevision: data.sourceMetadata?.revision === "unavailable" ? undefined : String(data.sourceRevision), observedAt: data.sourceMetadata?.observedAt === "unavailable" ? undefined : data.observedAt, sourceMetadata: data.sourceMetadata, connectionId: c.id, namespace: c.namespace, mappingVersion: c.mappingVersion };
  }
  installation(ctx: IntegrationContext, namespace: string) {
    this.check(ctx);
    const connection = this.store.all("SELECT value FROM source_connections WHERE tenant_id=? AND workspace_id=?", ctx.tenantId, ctx.workspaceId).map((row) => JSON.parse(row.value) as Connection).find((c) => c.namespace === namespace && c.active && c.ownedCapabilities.some((cap) => manifestFor(c.adapterId).reads[cap] && (!ctx.capabilities || ctx.capabilities.includes("*") || ctx.capabilities.includes(cap))) && c.airlines.some((airline) => ctx.airlines.includes("*") || ctx.airlines.includes(airline)) && c.stations.some((station) => ctx.stations.includes("*") || ctx.stations.includes(station)));
    if (!connection) return undefined;
    return { namespace, environment: this.profile(connection).environment ?? "controlled" };
  }
  private partyAvailable(c: Connection, ctx: IntegrationContext, capability: string, airline: string, station: string) {
    if (!(ctx.canOperate && (!ctx.capabilities || ctx.capabilities.includes("*") || ctx.capabilities.includes(capability)) && c.ready && c.health.state === "healthy" && !this.freshness(c).stale && !c.dispatchPaused && (this.profiles.get(c.profileId)?.maxRequestsPerMinute ?? manifestFor(c.adapterId).rateHints.defaultRequestsPerMinute) >= (manifestFor(c.adapterId).actions[capability]?.minimumRequestsPerMinute ?? Infinity) && this.store.get("SELECT 1 FROM source_party_approvals WHERE connection_id=? AND capability=? AND airline=? AND station=? AND fingerprint=?", c.id, capability, airline, station, c.configurationFingerprint))) return false;
    const manifest = manifestFor(c.adapterId), dependencies = manifest.actions[capability]?.requires.filter((cap) => manifest.reads[cap]) ?? [];
    if (dependencies.some((cap) => ctx.capabilities && !ctx.capabilities.includes("*") && !ctx.capabilities.includes(cap))) return false;
    if (dependencies.some((cap) => { const id = this.bindings.owner(ctx.workspaceId, cap, airline, station), owner = id && this.connection(id); return !owner || owner.namespace !== c.namespace || !owner.ready || owner.health.state !== "healthy" || this.freshness(owner).stale; })) return false;
    const records = this.store.all("SELECT value FROM source_current WHERE tenant_id=? AND namespace=? AND deleted=0", c.tenantId, c.namespace).map((row) => JSON.parse(row.value) as ConnectedRecord).filter((record) => record.airline === airline && record.station === station);
    return records.some((passenger) => passenger.kind === "passengerLeg" && !this.partyCompleted(records, passenger, capability === "boarding.board" ? "board" : "checkIn") && this.partyFactsAvailable(records, passenger, capability === "boarding.board" ? "board" : "checkIn"));
  }
  private partyCompleted(records: ConnectedRecord[], passenger: ConnectedRecord, action: "checkIn" | "board") {
    const kind = action === "checkIn" ? "acceptance" : "boarding", status = action === "checkIn" ? "accepted" : "boarded";
    return records.some((record) => record.kind === kind && record.provenance.namespace === passenger.provenance.namespace && record.airline === passenger.airline && record.station === passenger.station && record.relationships?.passengerLegId?.kind === "passengerLeg" && record.relationships.passengerLegId.namespace === passenger.provenance.namespace && record.relationships.passengerLegId.id === passenger.id && record.data.status === status);
  }
  /** Readiness and command admission use the same exact traveller and journey facts. */
  private partyFactsAvailable(records: ConnectedRecord[], passenger: ConnectedRecord, action: "checkIn" | "board") {
    const namespace = passenger.provenance.namespace;
    const scoped = (record: ConnectedRecord) => record.provenance.namespace === namespace && record.airline === passenger.airline && record.station === passenger.station;
    const linked = (record: ConnectedRecord, field: string, kind: ConnectedRecord["kind"]) => {
      const link = record.relationships?.[field];
      return link?.namespace === namespace && link.kind === kind ? records.find((candidate) => candidate.id === link.id && candidate.kind === kind && scoped(candidate)) : undefined;
    };
    const sameLink = (a: ConnectedRecord, b: ConnectedRecord, field: string, kind: ConnectedRecord["kind"]) => {
      const left = a.relationships?.[field], right = b.relationships?.[field];
      return !!left && !!right && left.kind === kind && right.kind === kind && left.namespace === namespace && right.namespace === namespace && left.id === right.id;
    };
    const traveller = linked(passenger, "passengerId", "passenger"), flight = linked(passenger, "operatingLegId", "flightLeg"), entitlement = linked(passenger, "entitlementId", "entitlement");
    if (!traveller || !flight?.operatingSubject || !entitlement || entitlement.data.status !== "valid" || !sameLink(passenger, entitlement, "passengerId", "passenger")) return false;
    const segment = linked(entitlement, "itinerarySegmentId", "itinerarySegment");
    if (!segment || !sameLink(passenger, segment, "operatingLegId", "flightLeg")) return false;
    if (passenger.relationships?.itinerarySegmentId && !sameLink(passenger, entitlement, "itinerarySegmentId", "itinerarySegment")) return false;
    if (segment.relationships?.passengerId && !sameLink(passenger, segment, "passengerId", "passenger")) return false;
    if (passenger.relationships?.reservationId && !sameLink(passenger, segment, "reservationId", "reservation")) return false;
    return action !== "board" || records.some((record) => record.kind === "acceptance" && scoped(record) && record.relationships?.passengerLegId?.kind === "passengerLeg" && record.relationships.passengerLegId.namespace === namespace && record.relationships.passengerLegId.id === passenger.id && record.data.status === "accepted");
  }
  private partyVisible(ctx: IntegrationContext, saved: { request: { action: "checkIn" | "board" }; groups: PartyGroup[] }) {
    const read = saved.request.action === "checkIn" ? "acceptance.read" : "boarding.read";
    if (ctx.capabilities && !ctx.capabilities.includes("*") && (!ctx.capabilities.includes("passenger.read") || !ctx.capabilities.includes(read))) return false;
    return saved.groups.every((group) => group.targets.every((target) => (ctx.airlines.includes("*") || ctx.airlines.includes(target.airline)) && (ctx.stations.includes("*") || ctx.stations.includes(target.station))));
  }
  private rawPartyId(c: Connection, id: string) {
    const route = this.store.get("SELECT external_id FROM source_record_routes WHERE tenant_id=? AND namespace=? AND id=?", c.tenantId, c.namespace, id);
    if (!route) fail(409, "PARTY_TARGET_UNRESOLVED", "The exact approved source target is unavailable.");
    return route!.external_id as string;
  }
  private resolvePartyTarget(ctx: IntegrationContext, action: "checkIn" | "board", item: { itemId: string; passengerLegId: string; expectedRevision: number; input: { operatingLegId?: string } }): PinnedPartyTarget {
    this.check(ctx);
    const records = this.visibleRecords(ctx), passenger = records.find((record) => record.id === item.passengerLegId && record.kind === "passengerLeg");
    if (!passenger) fail(404, "RECORD_NOT_FOUND", "Choose an authorized passenger-leg observation.");
    const capability = partyCapability(action), id = this.bindings.owner(ctx.workspaceId, capability, passenger!.airline, passenger!.station), c = id ? this.connection(id) : undefined;
    if (!c || c.adapterId !== "controlled-http") fail(422, "CAPABILITY_UNAVAILABLE", "No controlled passenger action owner is bound.");
    if (passenger!.provenance.namespace !== c!.namespace) fail(422, "PARTY_TARGET_UNRESOLVED", "The action owner requires an established same-account target mapping.");
    const operatingId = passenger!.relationships?.operatingLegId?.id;
    if (!operatingId || action === "board" && item.input.operatingLegId !== operatingId) fail(422, "PARTY_TARGET_UNRESOLVED", "The requested operating leg does not match the passenger's exact original target.");
    if (item.expectedRevision !== passenger!.provenance.sourceRevision) fail(409, "REVISION_CONFLICT", "Refresh the passenger observation before creating a new intent.");
    const flight = records.find((record) => record.id === operatingId && record.kind === "flightLeg");
    if (!flight?.operatingSubject || flight.provenance.namespace !== c!.namespace || flight.airline !== passenger!.airline || flight.station !== passenger!.station) fail(409, "PARTY_TARGET_UNRESOLVED", "Establish the exact dated operating subject before passenger actions.");
    const target: PinnedPartyTarget = { itemId: item.itemId, passengerLegId: item.passengerLegId, externalId: this.rawPartyId(c!, passenger!.id), operatingLegId: this.rawPartyId(c!, operatingId!), canonicalOperatingLegId: operatingId!, operatingSubjectId: flight!.operatingSubject!.id, airline: passenger!.airline, station: passenger!.station, expectedRevision: item.expectedRevision, connectionId: c!.id, namespace: c!.namespace, profileId: c!.profileId, baseUrl: this.profile(c!).baseUrl, secretRef: c!.secretRef, configurationFingerprint: c!.configurationFingerprint, mappingVersion: c!.mappingVersion, policyVersion: c!.policyVersion, adapterId: c!.adapterId, schemaRevision: this.partySchemaRevision(ctx, c!.namespace) };
    this.checkPartyTarget(ctx, action, target);
    return target;
  }
  private checkPartyTarget(ctx: IntegrationContext, action: "checkIn" | "board", target: PinnedPartyTarget, allowPaused = false) {
    const c = this.scoped(ctx, target.connectionId), capability = partyCapability(action);
    this.profile(c);
    if (!c.active || !this.owns(c, capability, target.airline, target.station) || c.configurationFingerprint !== target.configurationFingerprint || !c.capabilities.includes(capability) || !c.capabilities.includes("operation.lookup")) fail(403, "DISPATCH_FENCED", "The original passenger action owner and contract are required.");
    if (!this.store.get("SELECT 1 FROM source_party_approvals WHERE connection_id=? AND capability=? AND airline=? AND station=? AND fingerprint=?", c.id, capability, target.airline, target.station, target.configurationFingerprint)) fail(403, "PARTY_ACTION_NOT_APPROVED", "This controlled action requires separate operational approval.");
    if (!allowPaused && c.dispatchPaused) fail(409, "SOURCE_DISPATCH_PAUSED", "The original passenger request is waiting for dispatch to resume.");
    if (!c.ready || c.health.state !== "healthy") fail(409, "SOURCE_NOT_READY", "The original passenger request requires healthy source facts.");
    if (this.freshness(c).stale) fail(409, "SOURCE_STALE", "Refresh the source facts before passenger dispatch.");
    if ((this.profile(c).maxRequestsPerMinute ?? manifestFor(c.adapterId).rateHints.defaultRequestsPerMinute) < (manifestFor(c.adapterId).actions[capability]?.minimumRequestsPerMinute ?? Infinity)) fail(422, "CAPABILITY_QUOTA_UNAVAILABLE", "Controlled passenger actions require at least three provider requests per minute.");
    const manifest = manifestFor(c.adapterId), dependencies = manifest.actions[capability]?.requires.filter((cap) => manifest.reads[cap]) ?? [];
    for (const read of dependencies) {
      if (ctx.capabilities && !ctx.capabilities.includes("*") && !ctx.capabilities.includes(read)) fail(403, "PARTY_REQUIRED_FACT_UNAUTHORIZED", "Current permission for essential action facts is required.");
      const ownerId = this.bindings.owner(ctx.workspaceId, read, target.airline, target.station), owner = ownerId && this.connection(ownerId);
      if (!owner || owner.namespace !== target.namespace) fail(422, "PARTY_REQUIRED_FACT_UNAVAILABLE", "An approved same-account dependency owner is required for this controlled action.");
      if (!owner.ready || owner.health.state !== "healthy") fail(409, "SOURCE_NOT_READY", "The original passenger request is waiting for healthy dependency facts.");
      if (this.freshness(owner).stale) fail(409, "SOURCE_STALE", "Refresh the authoritative dependency facts before passenger dispatch.");
    }
    const records = this.visibleRecords(ctx), passenger = records.find((record) => record.id === target.passengerLegId && record.kind === "passengerLeg"), flight = records.find((record) => record.kind === "flightLeg" && record.id === passenger?.relationships?.operatingLegId?.id);
    if (!passenger || passenger.airline !== target.airline || passenger.station !== target.station || passenger.provenance.namespace !== target.namespace || passenger.relationships?.operatingLegId?.externalId !== target.operatingLegId || !flight?.operatingSubject || flight.provenance.namespace !== target.namespace || flight.id !== target.canonicalOperatingLegId || flight.operatingSubject.id !== target.operatingSubjectId) fail(409, "PARTY_TARGET_UNRESOLVED", "The original dated passenger operating target must remain established.");
    if (!this.partyFactsAvailable(records, passenger, action)) fail(422, "PARTY_REQUIRED_FACT_UNAVAILABLE", "Controlled passenger actions require matching traveller, journey, valid entitlement and acceptance facts.");
    if (this.partyCompleted(records, passenger, action)) fail(409, action === "checkIn" ? "ALREADY_ACCEPTED" : "ALREADY_BOARDED", "This passenger already has the requested authoritative effect. Recover its original request.");
  }
  captureTrainingFlight(ctx: IntegrationContext, recordId: string) {
    const snapshot = this.snapshot(ctx);
    if (!snapshot.ready)
      fail(
        409,
        "SOURCE_NOT_READY",
        "Synchronize an active complete source before importing.",
      );
    const record = snapshot.records.find(
      (r) => r.id === recordId && r.kind === "flightLeg",
    );
    if (!record)
      fail(
        404,
        "RECORD_NOT_FOUND",
        "Choose an authorized imported flight leg.",
      );
    return { record: record!, generation: snapshot.generation };
  }
  private visibleRecords(ctx: IntegrationContext): ConnectedRecord[] {
    const owners = this.store.all("SELECT value FROM source_connections WHERE workspace_id=? AND tenant_id=?", ctx.workspaceId, ctx.tenantId).map((row) => JSON.parse(row.value) as Connection).filter((owner) => owner.active);
    const visible = new Map<string, ConnectedRecord>();
    for (const owner of owners) {
      const reads = owner.ownedCapabilities.filter((capability) => !ctx.capabilities || ctx.capabilities.includes("*") || ctx.capabilities.includes(capability));
      for (const row of this.store.all("SELECT value FROM source_current WHERE tenant_id=? AND namespace=? AND deleted=0 ORDER BY id", owner.tenantId, owner.namespace)) {
        const record = JSON.parse(row.value) as ConnectedRecord;
        if (reads.some((capability) => this.owns(owner, capability, record.airline, record.station) && this.readable(owner, record.kind, [capability])) && owner.airlines.includes(record.airline) && owner.stations.includes(record.station) && (ctx.airlines.includes("*") || ctx.airlines.includes(record.airline)) && (ctx.stations.includes("*") || ctx.stations.includes(record.station))) visible.set(record.id, this.safeData(owner, record) as ConnectedRecord);
      }
    }
    return [...visible.values()].sort((a, b) => a.id.localeCompare(b.id));
  }
  /** Use trusted mapped routes for collection placement before hiding fields. */
  private movementScope(record: ConnectedRecord, bindings: SourceBinding[], declaration?: StationBoardProfile) {
    const outbound = bindings.some(binding => binding.airline === record.airline && binding.station === record.station && (record.data.departureStation === undefined || record.data.departureStation === record.station));
    const inbound = bindings.some(binding => binding.airline === record.airline && binding.station === record.data.arrivalStation && declaration?.stations[binding.station] !== undefined);
    return { ...(outbound ? { departures: record.station } : {}), ...(inbound ? { arrivals: String(record.data.arrivalStation) } : {}) };
  }
  /** Flight movement visibility is separate from origin passenger and action authority. */
  stationSource(ctx: IntegrationContext) {
    this.check(ctx);
    if (ctx.capabilities && !ctx.capabilities.includes("*") && !ctx.capabilities.includes("flight.read")) fail(403, "FLIGHT_READ_REQUIRED", "Station movement reads require flight.read permission.");
    const owners = this.store.all("SELECT value FROM source_connections WHERE workspace_id=? AND tenant_id=?", ctx.workspaceId, ctx.tenantId).map((row) => JSON.parse(row.value) as Connection).filter((owner) => owner.active && owner.ownedCapabilities.includes("flight.read"));
    const records = new Map<string, ConnectedRecord & { movementScope: { departures?: string; arrivals?: string }; arrivalActualValid: boolean; upcomingEligible: { departures: boolean; arrivals: boolean } }>();
    const zones = new Map<string, Set<string>>();
    const bindings = [];
    for (const owner of owners) {
      const authorizedBindings = this.bindings.all(ctx.workspaceId).filter((binding) => binding.connectionId === owner.id && binding.capability === "flight.read" && (ctx.airlines.includes("*") || ctx.airlines.includes(binding.airline)) && (ctx.stations.includes("*") || ctx.stations.includes(binding.station)));
      if (!authorizedBindings.length) continue;
      const profile = this.profile(owner);
      for (const binding of authorizedBindings) {
        const declaration = profile.stationBoard?.stations[binding.station];
        const zone = zones.get(binding.station) ?? new Set<string>();
        if (declaration?.timeZone) zone.add(declaration.timeZone);
        zones.set(binding.station, zone);
        bindings.push({ ...binding, namespace: owner.namespace, mappingVersion: owner.mappingVersion, configurationVersion: owner.configurationVersion, configurationFingerprint: owner.configurationFingerprint, declaration: declaration ?? null, health: owner.health, freshness: this.freshness(owner), ready: owner.ready, observationReady: owner.observationReady ?? owner.ready, observationCoverage: owner.observationCoverage ?? "complete", ingestionPaused: owner.ingestionPaused });
      }
      for (const row of this.store.all("SELECT value FROM source_records WHERE connection_id=? AND deleted=0 ORDER BY id", owner.id)) {
        const record = JSON.parse(row.value) as ConnectedRecord;
        if (record.kind !== "flightLeg" || !owner.airlines.includes(record.airline) || !(ctx.airlines.includes("*") || ctx.airlines.includes(record.airline))) continue;
        const movementScope = this.movementScope(record, authorizedBindings, profile.stationBoard);
        if (movementScope.departures || movementScope.arrivals) {
          // Movement validity uses the mapped facts before disclosure limits hide them.
          const arrivalActualValid = record.data.actualArrivalStation === undefined ? record.data.movementStatus !== "diverted" : record.data.actualArrivalStation === record.data.arrivalStation;
          const upcomingEligible = { departures: record.data.movementStatus !== "canceled" && typeof record.data.actualDeparture !== "string", arrivals: record.data.movementStatus !== "canceled" && !(arrivalActualValid && typeof record.data.actualArrival === "string") };
          const fields = profile.stationBoard?.fields;
          const data = fields ? Object.fromEntries(Object.entries(record.data).filter(([field]) => fields.includes(field as (typeof fields)[number]))) : record.data;
          const safe = this.safeData(owner, { ...record, data }) as ConnectedRecord;
          records.set(record.id, { ...safe, arrivalActualValid, upcomingEligible, movementScope });
        }
      }
    }
    this.check(ctx);
    const stationCodes = ctx.stations.includes("*") ? [...zones.keys()] : ctx.stations;
    return { records: [...records.values()], generation: this.ensure(ctx.workspaceId).generation as number, bindings, stations: stationCodes.map((code) => ({ code, timeZone: zones.get(code)?.size === 1 ? [...zones.get(code)!][0]! : null })) };
  }
  snapshot(ctx: IntegrationContext) {
    this.check(ctx);
    const w = this.ensure(ctx.workspaceId);
    let c = w.connection_id ? this.connection(w.connection_id) : undefined;
    const records = this.visibleRecords(ctx);
    const bindings = this.bindings.all(ctx.workspaceId).filter((binding) => (ctx.airlines.includes("*") || ctx.airlines.includes(binding.airline)) && (ctx.stations.includes("*") || ctx.stations.includes(binding.station)) && (!ctx.capabilities || ctx.capabilities.includes("*") || ctx.capabilities.includes(binding.capability))).map((binding) => {
      const owner = this.connection(binding.connectionId)!;
      return { ...binding, namespace: this.safeData(owner, owner.namespace) as string, installation: { id: `${owner.tenantId}:${this.profiles.get(owner.profileId)?.environment ?? "controlled"}:${owner.namespace}`, environment: this.profiles.get(owner.profileId)?.environment ?? "controlled", namespace: owner.namespace }, ready: owner.ready, health: owner.health, freshness: this.freshness(owner), dispatchPaused: owner.dispatchPaused, configurationVersion: owner.configurationVersion, configurationFingerprint: owner.configurationFingerprint, mappingVersion: owner.mappingVersion, policyVersion: owner.policyVersion, available: binding.capability === "flight.setGate" ? this.actionAvailable(owner, ctx) : ["acceptance.checkIn", "boarding.board"].includes(binding.capability) ? this.partyAvailable(owner, ctx, binding.capability, binding.airline, binding.station) : owner.ready };
    });
    const visiblePrimary = bindings.find((binding) => binding.capability === "flight.read") ?? bindings.find((binding) => manifestFor(this.connection(binding.connectionId)!.adapterId).reads[binding.capability]);
    c = visiblePrimary ? this.connection(visiblePrimary.connectionId) : undefined;
    const availableCapabilities = [...new Set(bindings.map((binding) => binding.capability))];
    const anyActionAvailable = bindings.some((binding) => binding.capability === "flight.setGate" && binding.available);
    const viewId = hash(
      `${ctx.tenantId}:${ctx.workspaceId}:${ctx.actorId}:${ctx.visibilityVersion ?? 0}:${[...ctx.airlines].sort()}:${[...ctx.stations].sort()}`,
    );
    const fingerprint = hash(
      canonical({
        generation: w.generation,
        records,
        ready: c?.ready ?? false,
        capabilities: availableCapabilities,
        bindings: bindings.map((binding) => ({ ...binding, health: { state: binding.health.state, code: binding.health.code }, freshness: { stale: binding.freshness.stale, maximumAgeMs: binding.freshness.maximumAgeMs } })),
        health: { state: c?.health.state, code: c?.health.code },
        ingestionPaused: c?.ingestionPaused,
        dispatchPaused: c?.dispatchPaused,
        operations: this.operationsFor(ctx),
        partyOperations: this.parties.list(ctx).operations,
      }),
    );
    const prior = this.store.get(
      "SELECT fingerprint,sequence FROM source_views WHERE workspace_id=? AND view_id=?",
      ctx.workspaceId,
      viewId,
    );
    const sequence = prior
      ? prior.fingerprint === fingerprint
        ? prior.sequence
        : prior.sequence + 1
      : 0;
    this.store.run(
      "INSERT INTO source_views(workspace_id,view_id,fingerprint,sequence,updated) VALUES(?,?,?,?,?) ON CONFLICT(workspace_id,view_id) DO UPDATE SET fingerprint=excluded.fingerprint,sequence=excluded.sequence,updated=excluded.updated",
      ctx.workspaceId,
      viewId,
      fingerprint,
      sequence,
      this.now(),
    );
    this.lifecycle.prune(ctx.workspaceId, hash);
    return {
      workspaceId: ctx.workspaceId,
      generation: w.generation as number,
      ready: c?.ready ?? false,
      connectionId: c?.id ?? null,
      records,
      cursor: {
        generation: w.generation as number,
        sequence: sequence as number,
        viewId,
      },
      bindings,
      capabilities: availableCapabilities.filter(
        (cap) =>
          cap !== "flight.setGate" ||
          anyActionAvailable,
      ).filter((cap) => !["acceptance.checkIn", "boarding.board"].includes(cap) || bindings.some((binding) => binding.capability === cap && binding.available)),
      canOperate: ctx.canOperate,
      canAdmin: ctx.canAdmin,
      sourceHealth: c ? { ...c.health, ...this.freshness(c), backlog: this.pendingCount(ctx) + this.parties.pendingCount(ctx) } : { state: "unconfigured", ageMs: null, stale: true, backlog: 0 },
      ingestionPaused: c?.ingestionPaused ?? false,
      dispatchPaused: c?.dispatchPaused ?? true,
    };
  }
  private async stream(
    req: IncomingMessage,
    res: ServerResponse,
    ctx: IntegrationContext,
  ) {
    const url = new URL(req.url!, "http://localhost");
    const requested =
      url.searchParams.get("after") ?? req.headers["last-event-id"]?.toString();
    await ctx.revalidate?.();
    this.snapshot(ctx);
    if (requested && !/^([a-f0-9]{32}):\d+:\d+$/.test(requested))
      fail(400, "INVALID_CURSOR", "Use the complete authorized view cursor.");
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    let last = "";
    let lastStatus = "";
    let beat = this.now();
    let timer: ReturnType<typeof setInterval> | undefined;
    let draining = false, ended = false;
    const send = async () => {
      if (draining || ended) return;
      draining = true;
      try {
        await ctx.revalidate?.();
        if (ended || res.destroyed) return;
        const snap = this.snapshot(ctx);
        const id = `${snap.cursor.viewId}:${snap.generation}:${snap.cursor.sequence}`;
        const status = {
          workspaceId: snap.workspaceId,
          generation: snap.generation,
          viewId: snap.cursor.viewId,
          connectionId: snap.connectionId,
          ready: snap.ready,
          sourceHealth: snap.sourceHealth,
          bindings: snap.bindings,
          ingestionPaused: snap.ingestionPaused,
          dispatchPaused: snap.dispatchPaused,
        };
        const statusFingerprint = canonical(status);
        if (id !== last) {
          const event = last ? "refreshed" : "snapshot";
          if (
            !res.write(
              `id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(ctx.sourceAdministrationOnly ? { snapshot: snap } : { snapshot: snap, operations: this.operationsFor(ctx), partyOperations: this.parties.list(ctx).operations })}\n\n`,
            )
          ) {
            end();
            return;
          }
          last = id;
          lastStatus = statusFingerprint;
        } else if (lastStatus !== statusFingerprint) {
          // Successful empty polls refresh source health without consuming a fact cursor.
          if (
            !res.write(
              `event: source.status\ndata: ${JSON.stringify(status)}\n\n`,
            )
          ) {
            end();
            return;
          }
          lastStatus = statusFingerprint;
        } else if (this.now() - beat > 15000) {
          res.write(": heartbeat\n\n");
          beat = this.now();
        }
      } catch {
        end();
      } finally { draining = false; }
    };
    const end = () => {
      if (ended) return;
      ended = true;
      clearInterval(timer);
      this.streams.delete(end);
      res.end();
    };
    this.streams.add(end);
    timer = setInterval(() => { void send(); }, 250);
    timer.unref();
    res.on("close", end);
    await send();
  }
  private auditEntries(ctx: IntegrationContext) {
    const entries: unknown[] = [];
    const retained = this.lifecycle.retention(ctx.workspaceId).auditEntries;
    let before: number | null = null;
    // Retention bounds the scan. Hidden entries do not consume the public budget.
    for (let scanned = 0; scanned < retained && entries.length < 100;) {
      const rows: { id: number; created: string; code: string; actorId: string | null; subject: string | null; connectionId: string | null; details: string }[] = this.store.all("SELECT id,created,code,actor_id AS actorId,subject,connection_id AS connectionId,details FROM source_audit WHERE workspace_id=? AND (? IS NULL OR id<?) ORDER BY id DESC LIMIT ?", ctx.workspaceId, before, before, Math.min(100, retained - scanned));
      if (!rows.length) break;
      scanned += rows.length;
      before = rows[rows.length - 1]!.id;
      for (const { id: _id, ...row } of rows) {
        const connection = row.connectionId ? this.connection(row.connectionId) : undefined;
        if (ctx.sourceAdministrationOnly) {
          // This supporting read exposes source administration, not original recovery.
          if (!connection || connection.tenantId !== ctx.tenantId || !/^(connection\.|source\.)/.test(row.code) ||
            !connection.airlines.every(airline => ctx.airlines.includes("*") || ctx.airlines.includes(airline)) ||
            !connection.stations.every(station => ctx.stations.includes("*") || ctx.stations.includes(station))) continue;
        } else if (row.code.startsWith("operation.")) {
          const original = this.store.get("SELECT * FROM external_operations WHERE tenant_id=? AND workspace_id=? AND operation_id=?", ctx.tenantId, ctx.workspaceId, row.subject);
          if (!original || !this.operationVisible(ctx, original)) continue;
        }
        const entry = { ...row, details: JSON.parse(row.details) };
        entries.push(connection ? this.safeData(connection, entry) : entry);
        if (entries.length === 100) break;
      }
    }
    return entries;
  }
  private operationVisible(ctx: IntegrationContext, row: Record<string, any>) {
    const c = this.connection(row.connection_id);
    const destination = JSON.parse(row.destination);
    return (
      !!c && !!this.originalReadRealm(ctx, row) &&
      c.tenantId === ctx.tenantId &&
      c.airlines.includes(destination.airline) &&
      c.stations.includes(destination.station) &&
      (ctx.canAdmin || !ctx.capabilities || ctx.capabilities.includes("*") || ctx.capabilities.includes("flight.setGate")) &&
      (ctx.airlines.includes("*") ||
        ctx.airlines.includes(destination.airline)) &&
      (ctx.stations.includes("*") || ctx.stations.includes(destination.station))
    );
  }
  private pendingCount(ctx: IntegrationContext) {
    return this.store.all(`SELECT operation_id,actor_id,connection_id,destination FROM external_operations WHERE tenant_id=? AND workspace_id=? AND (? OR actor_id=?) AND ${originalRealmPredicate} AND json_extract(receipt,'$.status') IN ('localaccepted','dispatched','externallyaccepted','unknown')`, ctx.tenantId, ctx.workspaceId, Number(ctx.canAdmin), ctx.actorId, ctx.credential?.reference.realm ?? "").filter((row) => this.operationVisible(ctx, row)).length;
  }
  private unresolvedOperations(ctx: IntegrationContext) {
    // Oldest unresolved evidence stays discoverable even as newer receipts arrive.
    return this.store
      .all(
        `SELECT operation_id,actor_id,receipt,connection_id,destination FROM external_operations
       WHERE tenant_id=? AND workspace_id=? AND (? OR actor_id=?)
       AND ${originalRealmPredicate}
       AND json_extract(receipt,'$.status') IN ('localaccepted','dispatched','externallyaccepted','unknown')
       AND (? OR json_extract(destination,'$.airline') IN (SELECT value FROM json_each(?)))
       AND (? OR json_extract(destination,'$.station') IN (SELECT value FROM json_each(?)))
       ORDER BY rowid ASC LIMIT 100`,
        ctx.tenantId,
        ctx.workspaceId,
        Number(ctx.canAdmin),
        ctx.actorId,
        ctx.credential?.reference.realm ?? "",
        Number(ctx.airlines.includes("*")),
        JSON.stringify(ctx.airlines),
        Number(ctx.stations.includes("*")),
        JSON.stringify(ctx.stations),
      )
      .filter((row) => this.operationVisible(ctx, row))
      .map((row) => { const receipt = JSON.parse(row.receipt); return { ...receipt, ...this.lifecycle.evidence(ctx.tenantId, receipt.operationId) }; });
  }
  private unresolvedPage(ctx: IntegrationContext, after: number, limit: number) {
    const rows = this.store.all(`SELECT rowid,* FROM external_operations WHERE tenant_id=? AND workspace_id=? AND rowid>? AND (? OR actor_id=?) AND ${originalRealmPredicate} AND json_extract(receipt,'$.status') IN ('localaccepted','dispatched','externallyaccepted','unknown') AND (? OR json_extract(destination,'$.airline') IN (SELECT value FROM json_each(?))) AND (? OR json_extract(destination,'$.station') IN (SELECT value FROM json_each(?))) ORDER BY rowid LIMIT ?`, ctx.tenantId, ctx.workspaceId, after, Number(ctx.canAdmin), ctx.actorId, ctx.credential?.reference.realm ?? "", Number(ctx.airlines.includes("*")), JSON.stringify(ctx.airlines), Number(ctx.stations.includes("*")), JSON.stringify(ctx.stations), limit + 1);
    const page = rows.slice(0, limit);
    return { operations: page.filter((row) => this.operationVisible(ctx, row)).map((row) => ({ ...JSON.parse(row.receipt), ...this.lifecycle.evidence(ctx.tenantId, row.operation_id) })), nextCursor: rows.length > limit ? `${this.operationCursorScope(ctx)}:${page[page.length - 1].rowid}` : null };
  }
  private operationCursorScope(ctx: IntegrationContext) {
    return hash(canonical({ tenant: ctx.tenantId, workspace: ctx.workspaceId, actor: ctx.actorId, realm: ctx.credential?.reference.realm, visibilityVersion: ctx.visibilityVersion, airlines: ctx.airlines, stations: ctx.stations, capabilities: ctx.capabilities, administrator: ctx.canAdmin }));
  }
  private originalClientEvidence(ctx: IntegrationContext) {
    const commands = this.store.all(`SELECT operation_id,actor_id,connection_id,destination FROM external_operations
      WHERE workspace_id=? AND tenant_id=? AND (? OR actor_id=?) AND ${originalRealmPredicate}
      AND (? OR json_extract(destination,'$.airline') IN (SELECT value FROM json_each(?)))
      AND (? OR json_extract(destination,'$.station') IN (SELECT value FROM json_each(?)))
      ORDER BY CASE WHEN json_extract(receipt,'$.status') IN ('localaccepted','dispatched','externallyaccepted','unknown') THEN 0 ELSE 1 END,
        CASE WHEN json_extract(receipt,'$.status') IN ('localaccepted','dispatched','externallyaccepted','unknown') THEN rowid ELSE -rowid END
      LIMIT 100`, ctx.workspaceId, ctx.tenantId, Number(ctx.canAdmin), ctx.actorId, ctx.credential?.reference.realm ?? "", Number(ctx.airlines.includes("*")), JSON.stringify(ctx.airlines), Number(ctx.stations.includes("*")), JSON.stringify(ctx.stations))
      .filter(row => this.operationVisible(ctx, row))
      .map(row => ({ operationId: row.operation_id as string, actorId: row.actor_id as string }));
    const parties = this.parties.list(ctx).operations.map(receipt => {
      const row = this.store.get("SELECT actor_id FROM party_operations WHERE tenant_id=? AND workspace_id=? AND operation_id=?", ctx.tenantId, ctx.workspaceId, receipt.operationId)!;
      return { operationId: receipt.operationId, actorId: row.actor_id as string };
    });
    return [...commands, ...parties].map(original => this.clientAttribution.read("connected", ctx.tenantId, original.actorId, original.operationId)).filter(value => value !== undefined);
  }
  private operationsFor(ctx: IntegrationContext) {
    return this.store
      .all(
        `SELECT operation_id,actor_id,receipt,connection_id,destination FROM external_operations WHERE workspace_id=? AND tenant_id=? AND actor_id=? AND ${originalRealmPredicate} ORDER BY rowid DESC LIMIT 100`,
        ctx.workspaceId,
        ctx.tenantId,
        ctx.actorId,
        ctx.credential?.reference.realm ?? "",
      )
      .filter((row) => this.operationVisible(ctx, row))
      .map((row) => { const receipt = JSON.parse(row.receipt); return { ...receipt, ...this.lifecycle.evidence(ctx.tenantId, receipt.operationId) }; });
  }
  private accept(ctx: IntegrationContext, b: ConnectedCommand) {
    if (!ctx.canOperate)
      fail(
        403,
        "FORBIDDEN",
        "A current operational workspace grant is required.",
      );
    if (this.store.get("SELECT 1 FROM party_operations WHERE tenant_id=? AND operation_id=?", ctx.tenantId, b.operationId)) fail(409, "OPERATION_ID_REUSED", "This identity names an original passenger operation.");
    const old = this.store.get(
      "SELECT operation_id,envelope,receipt,workspace_id,actor_id,connection_id,destination FROM external_operations WHERE tenant_id=? AND operation_id=?",
      ctx.tenantId,
      b.operationId,
    );
    if (old) {
      if (
        old.workspace_id !== ctx.workspaceId ||
        old.actor_id !== ctx.actorId ||
        old.envelope !== canonical(b) && old.envelope !== `archived:${hash(canonical(b))}`
      )
        fail(
          409,
          "OPERATION_ID_REUSED",
          "This operation identity already names a different request.",
        );
      if (!this.operationVisible(ctx, old))
        fail(
          404,
          "OPERATION_NOT_FOUND",
          "This operation is outside the current view.",
        );
      return JSON.parse(old.receipt) as ConnectedReceipt;
    }
    const w = this.ensure(ctx.workspaceId);
    if (b.generation !== w.generation)
      fail(
        409,
        "STALE_GENERATION",
        "Refresh the source snapshot before requesting work.",
      );
    const observed = this.store.get("SELECT value,deleted FROM source_current WHERE tenant_id=? AND id=?", ctx.tenantId, b.recordId);
    const target = observed ? JSON.parse(observed.value) as ConnectedRecord : undefined;
    if (!target || observed!.deleted || !(ctx.airlines.includes("*") || ctx.airlines.includes(target.airline)) || !(ctx.stations.includes("*") || ctx.stations.includes(target.station))) fail(404, "RECORD_NOT_FOUND", "Choose an authorized operating flight leg.");
    if (!this.snapshot(ctx).records.some((record) => record.id === b.recordId)) fail(404, "RECORD_NOT_FOUND", "Choose an operating flight leg in the current authorized source view.");
    if (ctx.capabilities && !ctx.capabilities.includes("*") && !ctx.capabilities.includes("flight.setGate")) fail(403, "FORBIDDEN", "Your current grant does not permit this action capability.");
    const ownerId = this.bindings.owner(ctx.workspaceId, "flight.setGate", target!.airline, target!.station);
    if (!ownerId) fail(422, "CAPABILITY_UNAVAILABLE", "No approved action owner is bound to this operating scope.");
    const c = ownerId ? this.connection(ownerId) : undefined;
    if (!c || !c.ready)
      fail(409, "SOURCE_NOT_READY", "The authoritative source is not ready.");
    if (c.dispatchPaused || c.health.state !== "healthy")
      fail(409, "DISPATCH_PAUSED", "New external dispatch is paused.");
    if (this.freshness(c).stale) fail(409, "SOURCE_STALE", "Refresh the authoritative source before requesting this action.");
    if (
      !c.capabilities.includes("flight.setGate") ||
      !c.capabilities.includes("operation.lookup")
    )
      fail(
        422,
        "CAPABILITY_UNAVAILABLE",
        "This source has no validated gate change and recovery capability.",
      );
    this.profile(c);
    if (!this.actionBudgetAvailable(c)) fail(422, "CAPABILITY_QUOTA_UNAVAILABLE", `This action requires at least ${manifestFor(c.adapterId).actions["flight.setGate"]!.minimumRequestsPerMinute} provider requests per minute for authoritative refresh, original-result lookup, and command execution.`);
    const queued = this.store.get("SELECT COUNT(*) AS count FROM external_operations WHERE tenant_id=? AND json_extract(receipt,'$.status') IN ('localaccepted','dispatched','externallyaccepted','unknown')", ctx.tenantId)!.count;
    if (queued >= 2000) fail(429, "OPERATION_QUEUE_LIMIT", "Recover existing tenant operations before accepting more work.");
    const row = this.store.get(
      "SELECT value,deleted FROM source_current WHERE tenant_id=? AND namespace=? AND id=?",
      c.tenantId,
      c.namespace,
      b.recordId,
    );
    const record = row ? (JSON.parse(row.value) as ConnectedRecord) : undefined;
    if (
      !record ||
      row!.deleted ||
      record.kind !== "flightLeg" ||
      !c.airlines.includes(record.airline) ||
      !c.stations.includes(record.station) ||
      !(ctx.airlines.includes("*") || ctx.airlines.includes(record.airline)) ||
      !(ctx.stations.includes("*") || ctx.stations.includes(record.station))
    )
      fail(
        404,
        "RECORD_NOT_FOUND",
        "Choose an authorized operating flight leg.",
      );
    this.assertGateAuthority(c, record!);
    const receipt: ConnectedReceipt = {
      operationId: b.operationId,
      command: b.command,
      recordId: b.recordId,
      status: "localaccepted",
      connectionId: c.id,
      configurationVersion: c.configurationVersion,
      generation: w.generation,
      createdAt: this.instant(),
      updatedAt: this.instant(),
    };
    const destination = {
      baseUrl: this.profile(c).baseUrl,
      secretRef: c.secretRef,
      profileId: c.profileId,
      externalId: this.store.get("SELECT external_id FROM source_record_routes WHERE tenant_id=? AND namespace=? AND id=?", c.tenantId, c.namespace, record.id)?.external_id ?? record.externalId,
      airline: record.airline,
      station: record.station,
      requestKey: hash(JSON.stringify([ctx.tenantId, b.operationId])),
      configurationFingerprint: c.configurationFingerprint,
      mappingVersion: c.mappingVersion,
      policyVersion: c.policyVersion,
      adapterId: c.adapterId,
      namespace: c.namespace,
      installation: { id: `${c.tenantId}:${this.profiles.get(c.profileId)?.environment ?? "controlled"}:${c.namespace}`, environment: this.profiles.get(c.profileId)?.environment ?? "controlled", namespace: c.namespace },
      credentialRealm: ctx.credential?.reference.realm,
      operatingSubjectId: record!.operatingSubject!.id,
      relationshipNamespaces: this.profiles.get(c.profileId)?.relationshipNamespaces ?? {},
    };
    this.store.transaction(() => {
      ctx.admitClient?.(b.operationId, [{ connectionId: c.id, namespace: c.namespace, externalId: destination.externalId,
        operatingSubjectId: destination.operatingSubjectId, airline: record.airline, station: record.station,
        mappingVersion: c.mappingVersion, policyVersion: c.policyVersion }]);
      this.store.run(
        "INSERT INTO external_operations VALUES(?,?,?,?,?,?,?,?)",
        ctx.tenantId,
        b.operationId,
        ctx.workspaceId,
        ctx.actorId,
        c.id,
        canonical(b),
        JSON.stringify(receipt),
        JSON.stringify(destination),
      );
      this.lifecycle.save(ctx.tenantId, b.operationId, { admission: "not-sent", attempts: 0, nextAttemptAt: 0,
        originalCredential: ctx.credential ? { ...ctx.credential.reference } : undefined,
        dispatchCredential: ctx.credential ? { ...ctx.credential.reference } : undefined,
        authorization: { airlines: ctx.airlines, stations: ctx.stations, capabilities: ctx.capabilities, visibilityVersion: ctx.visibilityVersion, canAdmin: ctx.canAdmin, canOperate: ctx.canOperate },
        configurationFingerprint: c.configurationFingerprint, mappingVersion: c.mappingVersion, policyVersion: c.policyVersion });
      const row = this.store.get("SELECT * FROM external_operations WHERE tenant_id=? AND operation_id=?", ctx.tenantId, b.operationId)!;
      this.lifecycle.transition(row, receipt, ctx.actorId, { configurationFingerprint: c.configurationFingerprint });
      this.bump(ctx.workspaceId, "operation.localaccepted", c.id, ctx.actorId, b.operationId);
    });
    this.deferredContexts.set(this.operationKey(ctx.tenantId, b.operationId), ctx);
    const task = setTimeout(() => this.queueDispatch(ctx, b.operationId), 10);
    task.unref();
    return receipt;
  }
  private setReceipt(row: Record<string, any>, receipt: ConnectedReceipt, actorId = row.actor_id, evidence: Record<string, unknown> = {}) {
    if (receipt.status !== "localaccepted") this.deferredContexts.delete(this.operationKey(row.tenant_id, row.operation_id));
    receipt.updatedAt = this.instant();
    this.store.transaction(() => {
      this.store.run(
        "UPDATE external_operations SET receipt=? WHERE tenant_id=? AND operation_id=?",
        JSON.stringify(receipt),
        row.tenant_id,
        row.operation_id,
      );
      this.lifecycle.transition(row, receipt, actorId, evidence);
      this.bump(
        row.workspace_id,
        `operation.${receipt.status}`,
        row.connection_id,
        actorId,
        row.operation_id,
        evidence,
      );
    });
  }
  private async operationRemote(
    c: Connection,
    dest: Record<string, any>,
    path: string,
    init: RequestInit = {},
    admitted?: () => void,
  ) {
    // The saved endpoint and credential reference pin all lookup and dispatch to the original route.
    const original = this.profiles.get(dest.profileId);
    if (
      !original ||
      !(
        original.tenantIds?.includes("*") ||
        original.tenantIds?.includes(c.tenantId)
      ) ||
      original.namespace !== c.namespace
    )
      fail(
        502,
        "ORIGINAL_ROUTE_UNAVAILABLE",
        "The original approved source profile is unavailable.",
      );
    return this.remote(
      c,
      path,
      init,
      { ...original!, baseUrl: dest.baseUrl },
      dest.secretRef,
      admitted,
    );
  }
  private async dispatch(ctx: IntegrationContext, id: string) {
    if (this.closing) return;
    const row = this.store.get("SELECT * FROM external_operations WHERE tenant_id=? AND operation_id=?", ctx.tenantId, id);
    if (!row) return;
    const r = JSON.parse(row.receipt) as ConnectedReceipt;
    const c = this.scoped(ctx, row.connection_id), b = JSON.parse(row.envelope) as ConnectedCommand, dest = JSON.parse(row.destination);
    const state = this.lifecycle.state(ctx.tenantId, id);
    if (!state || state.admission !== "not-sent" || r.status !== "localaccepted" || state.nextAttemptAt > this.now()) return;
    const check = () => {
      this.check(ctx);
      const current = this.scoped(ctx, c.id);
      this.profile(current);
      if (!ctx.canOperate || (ctx.capabilities && !ctx.capabilities.includes("*") && !ctx.capabilities.includes("flight.setGate")) || !this.operationVisible(ctx, row) || !current.active || !this.owns(current, "flight.setGate", dest.airline, dest.station) || !current.capabilities.includes("flight.setGate") || !current.capabilities.includes("operation.lookup") || current.configurationFingerprint !== dest.configurationFingerprint)
        fail(403, "DISPATCH_FENCED", "Current authorization and original capability ownership are required.");
      if (current.dispatchPaused) fail(409, "SOURCE_DISPATCH_PAUSED", "The original request is waiting for dispatch to resume.");
      if (!current.ready || current.health.state !== "healthy") fail(409, "SOURCE_NOT_READY", "The original request is waiting for a healthy source checkpoint.");
      if (this.freshness(current).stale) fail(409, "SOURCE_STALE", "The original request is waiting for a fresh source checkpoint.");
      const observed = this.store.get("SELECT value,deleted FROM source_current WHERE tenant_id=? AND namespace=? AND id=?", current.tenantId, current.namespace, b.recordId);
      const target = observed && !observed.deleted ? JSON.parse(observed.value) as ConnectedRecord : undefined;
      if (!target || !dest.operatingSubjectId || target.operatingSubject?.id !== dest.operatingSubjectId || dest.namespace !== current.namespace)
        fail(409, "DISPATCH_FENCED", "The original request's dated operating target must remain established before dispatch.");
      this.assertGateAuthority(current, target);
    };
    try {
      await ctx.revalidate?.();
      check();
      const adapter = this.adapter(c, (path, init) => this.operationRemote(c, dest, path, init, init?.method === "POST" ? () => {
        check();
        state.admission = "io-started"; state.attempts++; state.nextAttemptAt = 0;
        this.lifecycle.save(ctx.tenantId, id, state);
        r.status = "dispatched"; delete r.code; delete r.message;
        this.setReceipt(row, r, ctx.actorId, { route: dest.configurationFingerprint, attempt: state.attempts, dispatchAdmission: "io-started" });
      } : undefined));
      const existing = await adapter.lookup(dest.requestKey);
      await ctx.revalidate?.();
      check();
      this.validateResult(row, existing, dest.requestKey);
      if (existing.status !== "not-found") { this.reconcileResult(row, r, existing, dest.requestKey, ctx.actorId); return; }
      check();
      const result = await adapter.setGate({ operationId: dest.requestKey, externalId: dest.externalId, expectedRevision: b.expectedRevision, payload: b.payload });
      await ctx.revalidate?.();
      this.check(ctx);
      this.reconcileResult(row, r, result, dest.requestKey, ctx.actorId);
    } catch (error) {
      if (this.closing) return;
      const code = error instanceof HttpError || error instanceof AdapterError ? error.code : "SOURCE_UNAVAILABLE";
      if (state.admission === "not-sent" && ["SOURCE_BUSY", "SOURCE_USAGE_LIMIT", "SOURCE_TENANT_BUSY", "SOURCE_TENANT_USAGE_LIMIT", "SOURCE_DISPATCH_PAUSED", "SOURCE_NOT_READY", "SOURCE_STALE"].includes(code)) {
        const window = this.store.get(code === "SOURCE_TENANT_USAGE_LIMIT" ? "SELECT started FROM source_tenant_usage_windows WHERE tenant_id=?" : "SELECT started FROM source_usage_windows WHERE connection_id=?", code === "SOURCE_TENANT_USAGE_LIMIT" ? ctx.tenantId : c.id);
        state.nextAttemptAt = code.includes("USAGE_LIMIT") ? Math.max(this.now() + 250, (window?.started ?? this.now()) + 60000) : ["SOURCE_DISPATCH_PAUSED", "SOURCE_NOT_READY", "SOURCE_STALE"].includes(code) ? this.now() : this.now() + 250;
        this.lifecycle.save(ctx.tenantId, id, state);
        r.status = "localaccepted"; r.code = code; r.message = "The original request is queued. No command was sent to the provider.";
        this.setReceipt(row, r, ctx.actorId, { dispatchAdmission: "not-sent", nextAttemptAt: state.nextAttemptAt });
        return;
      }
      // Failed preflight is known not to have sent a command. It can safely be rejected.
      r.status = state.admission === "not-sent" ? "rejected" : "unknown";
      r.code = code;
      r.message = r.status === "unknown" ? "The original provider result is uncertain. Recover this operation before issuing replacement work." : "The command was blocked before provider dispatch.";
      this.setReceipt(row, r, ctx.actorId, { dispatchAdmission: state.admission });
    }
  }
  private validateResult(row: Record<string, any>, result: any, requestKey: string) {
    const destination = JSON.parse(row.destination);
    if (
      result.operationId !== requestKey ||
      !["confirmed", "rejected", "accepted", "unknown", "not-found"].includes(
        result.status,
      )
    )
      fail(
        502,
        "RESULT_CORRELATION_INVALID",
        "The provider result does not prove the original request.",
      );
    if (result.record && (result.record.kind !== "flightLeg" || result.record.externalId !== destination.externalId || result.record.airline !== destination.airline || result.record.station !== destination.station))
      fail(502, "RESULT_CORRELATION_INVALID", "The provider evidence does not identify the original operating flight leg.");
    if (result.record && !result.record.deleted && destination.operatingSubjectId && operatingSubjectIdentity(row.tenant_id, result.record)?.id !== destination.operatingSubjectId)
      fail(502, "RESULT_CORRELATION_INVALID", "The provider evidence does not identify the original dated departure.");
  }
  private reconcileResult(
    row: Record<string, any>,
    r: ConnectedReceipt,
    result: any,
    requestKey: string,
    actorId = row.actor_id,
  ) {
    this.validateResult(row, result, requestKey);
    r.status =
      result.status === "confirmed"
        ? "confirmed"
        : result.status === "rejected"
          ? "rejected"
          : result.status === "accepted"
            ? "externallyaccepted"
            : "unknown";
    r.code =
      result.status === "not-found"
        ? "REMOTE_EFFECT_UNKNOWN"
        : typeof result.code === "string" &&
            /^[A-Z0-9_]{1,80}$/.test(result.code)
          ? result.code
          : undefined;
    // Contract-shaped results only. Arbitrary provider error text and tokens are never forwarded.
    r.result = result.record
      ? {
          recordId: r.recordId,
          gate: this.safeData(this.connection(row.connection_id)!, result.record.data?.gate),
          sourceRevision: result.record.revision,
        }
      : undefined;
    r.message =
      r.status === "unknown"
        ? "The provider cannot establish the original result."
        : r.status === "confirmed"
          ? "The original provider confirmed the gate change."
          : r.status === "rejected"
            ? "The provider rejected the original request."
            : "The provider accepted the request. Confirmation remains pending.";
    this.setReceipt(row, r, actorId, { providerOperationId: requestKey, providerStatus: result.status, sourceRevision: result.record?.revision });
  }
  private historicalOriginal(row: Record<string, any>, state: DispatchState | undefined) {
    // Native admissions did not exist in this older protocol. Only its exact
    // saved route/body shapes establish historical Legacy provenance. A missing
    // pointer on a newer original is never a historical credential.
    if (state !== undefined && (!state || typeof state !== "object" || Array.isArray(state) || Object.hasOwn(state, "originalCredential"))) return false;
    if (state && Object.hasOwn(state, "dispatchCredential")) {
      const active = credentialReferenceSchema.safeParse(state.dispatchCredential);
      if (state.explicitlyResumedUnsent !== true || !active.success || active.data.realm !== "legacy" || active.data.actorId !== row.actor_id) return false;
    }
    const retained = typeof row.envelope === "string" && typeof row.receipt === "string" ? row :
      this.store.get("SELECT * FROM external_operations WHERE tenant_id=? AND operation_id=?", row.tenant_id, row.operation_id);
    if (!retained) return false;
    try {
      const receipt = JSON.parse(retained.receipt), destination = JSON.parse(retained.destination);
      if (receipt.operationId !== retained.operation_id || receipt.connectionId !== retained.connection_id || receipt.command !== "setGate" ||
        !["localaccepted", "dispatched", "externallyaccepted", "confirmed", "rejected", "unknown"].includes(receipt.status)) return false;
      if (retained.envelope.startsWith("archived:")) return ["confirmed", "rejected"].includes(receipt.status) && historicalArchivedRouteSchema.safeParse(destination).success;
      const envelope = connectedCommandSchema.safeParse(JSON.parse(retained.envelope));
      return historicalRouteSchema.safeParse(destination).success && envelope.success && envelope.data.operationId === retained.operation_id && envelope.data.recordId === receipt.recordId;
    } catch { return false; }
  }
  private originalReadRealm(ctx: IntegrationContext, row: Record<string, any>) {
    if (!ctx.credential) return null;
    let state: DispatchState | undefined;
    try { state = this.lifecycle.state(ctx.tenantId, row.operation_id); }
    catch (failure) { if (failure instanceof SyntaxError) return null; throw failure; }
    const credential = credentialReferenceSchema.safeParse(state?.originalCredential);
    let realm: CredentialReference["realm"] | null = null;
    if (credential.success && credential.data.actorId === row.actor_id) {
      try {
        const destination = JSON.parse(row.destination);
        if (destination.credentialRealm !== undefined && destination.credentialRealm !== credential.data.realm) return null;
      } catch { return null; }
      realm = credential.data.realm;
    } else if (this.historicalOriginal({ ...row, tenant_id: ctx.tenantId }, state)) realm = "legacy";
    return realm === ctx.credential.reference.realm ? realm : null;
  }
  private originalRealm(ctx: IntegrationContext, row: Record<string, any>) {
    const realm = this.originalReadRealm(ctx, row);
    if (!realm)
      fail(404, "OPERATION_NOT_FOUND", "The original credential realm is not established in this recovery scope.");
    return realm;
  }
  async lookup(ctx: IntegrationContext, id: string) {
    this.check(ctx);
    const row = this.store.get(
      "SELECT * FROM external_operations WHERE tenant_id=? AND operation_id=? AND workspace_id=?",
      ctx.tenantId,
      id,
      ctx.workspaceId,
    );
    if (!row || (row.actor_id !== ctx.actorId && !ctx.canAdmin))
      fail(
        404,
        "OPERATION_NOT_FOUND",
        "This operation is not available in the current workspace.",
      );
    this.originalRealm(ctx, row!);
    const r = JSON.parse(row!.receipt) as ConnectedReceipt;
    const c = this.scoped(ctx, row!.connection_id);
    if (!this.operationVisible(ctx, row!))
      fail(
        404,
        "OPERATION_NOT_FOUND",
        "This operation is outside the current view.",
      );
    if (
      !this.dispatching.has(this.operationKey(ctx.tenantId, id)) &&
      ["unknown", "dispatched", "externallyaccepted"].includes(r.status) &&
      c.capabilities.includes("operation.lookup")
    ) {
      try {
        const dest = JSON.parse(row!.destination);
        const result = await this.adapter(c, (path, init) => this.operationRemote(c, dest, path, init)).lookup(dest.requestKey);
        this.check(ctx);
        this.validateResult(row!, result, dest.requestKey);
        this.reconcileResult(row!, r, result, dest.requestKey, ctx.actorId);
      } catch (error) {
        if (
          error instanceof HttpError &&
          ([401, 403].includes(error.status) ||
            error.code === "VIEW_SCOPE_CHANGED")
        )
          throw error;
        r.status = "unknown";
        r.code = "RESULT_LOOKUP_UNAVAILABLE";
        r.message = "The original provider result remains uncertain.";
        this.setReceipt(row!, r);
      }
    }
    return { ...r, ...this.lifecycle.evidence(ctx.tenantId, id) };
  }
  private async original(ctx: IntegrationContext, id: string) {
    this.check(ctx);
    const row = this.store.get("SELECT * FROM external_operations WHERE tenant_id=? AND workspace_id=? AND operation_id=?", ctx.tenantId, ctx.workspaceId, id);
    if (!row || row.actor_id !== ctx.actorId && !ctx.canAdmin || !this.operationVisible(ctx, row)) fail(404, "OPERATION_NOT_FOUND", "The original is unavailable in the current recovery scope.");
    const state = this.lifecycle.state(ctx.tenantId, id), realm = this.originalRealm(ctx, row);
    const receipt = await this.lookup(ctx, id);
    this.check(ctx);
    const owner = { realm: realm === "product" ? "named" : "demo", actorId: row.actor_id, tenantId: row.tenant_id, workspaceId: row.workspace_id };
    if (row.envelope.startsWith("archived:")) return sourceOriginalResultSchema.parse({ state: "archived", ...owner, envelopeDigest: row.envelope.slice(9), receipt });
    const envelope = connectedCommandSchema.parse(JSON.parse(row.envelope)), destination = JSON.parse(row.destination);
    if (!destination.installation) fail(409, "ORIGINAL_DETAILS_UNAVAILABLE", "The historical original has no retained installation identity. Its original receipt remains available.");
    return sourceOriginalResultSchema.parse({ state: "retained", ...owner, envelope,
      target: { connectionId: row.connection_id, profileId: destination.profileId, namespace: destination.namespace, installation: destination.installation,
        configurationVersion: receipt.configurationVersion, configurationFingerprint: destination.configurationFingerprint, mappingVersion: destination.mappingVersion, policyVersion: destination.policyVersion,
        externalId: destination.externalId, operatingSubjectId: destination.operatingSubjectId, airline: destination.airline, station: destination.station, providerOperationId: destination.requestKey },
      clientAttribution: this.clientAttribution.read("connected", ctx.tenantId, row.actor_id, id) ?? null, receipt,
      resumption: state?.recoveryRequired && state.admission === "not-sent" && state.attempts === 0 && row.actor_id === ctx.actorId && ctx.canOperate ? "eligible" : "unavailable",
    });
  }
  private async resume(ctx: IntegrationContext, id: string) {
    this.check(ctx);
    const row = this.store.get("SELECT * FROM external_operations WHERE tenant_id=? AND workspace_id=? AND operation_id=?", ctx.tenantId, ctx.workspaceId, id);
    if (!row || row.actor_id !== ctx.actorId || !this.operationVisible(ctx, row)) fail(404, "OPERATION_NOT_FOUND", "Only the original actor can resume this currently visible request.");
    const state = this.lifecycle.state(ctx.tenantId, id);
    const original = credentialReferenceSchema.safeParse(state?.originalCredential);
    const active = credentialReferenceSchema.safeParse(state?.dispatchCredential);
    const credential = ctx.credential;
    const realm = this.originalRealm(ctx, row);
    const exactOriginal = original.success && active.success && original.data.actorId === row.actor_id && active.data.actorId === row.actor_id && original.data.realm === active.data.realm;
    const historical = !original.success && this.historicalOriginal(row, state);
    if (!credential || (!exactOriginal && !historical) || credential.reference.actorId !== row.actor_id || credential.reference.realm !== realm)
      fail(403, "ORIGINAL_CREDENTIAL_REQUIRED", "The established original realm and current same-actor authority are required.");
    const receipt = JSON.parse(row.receipt) as ConnectedReceipt;
    if (["confirmed", "rejected"].includes(receipt.status) && state?.admission === "io-started") return { ...receipt, ...this.lifecycle.evidence(ctx.tenantId, id) };
    if (!state || state.admission !== "not-sent" || state.attempts !== 0 || !state.recoveryRequired || row.envelope.startsWith("archived:"))
      fail(409, "ORIGINAL_RESUME_UNSAFE", "Only an established unsent original with zero dispatch attempts can be resumed.");
    const envelope = connectedCommandSchema.parse(JSON.parse(row.envelope)), destination = JSON.parse(row.destination), capturedState = canonical(state);
    const validate = () => {
      this.check(ctx);
      const connection = this.scoped(ctx, row.connection_id);
      const profile = this.profile(connection), manifest = manifestFor(connection.adapterId);
      const observed = this.store.get("SELECT value,deleted FROM source_current WHERE tenant_id=? AND namespace=? AND id=?", ctx.tenantId, destination.namespace, envelope.recordId);
      const record = observed && !observed.deleted ? JSON.parse(observed.value) as ConnectedRecord : undefined;
      if (!ctx.canOperate || (ctx.capabilities && !ctx.capabilities.includes("*") && !ctx.capabilities.includes("flight.setGate")) || !connection.active || !connection.ready || connection.health.state !== "healthy" || this.freshness(connection).stale || !this.owns(connection, "flight.setGate", destination.airline, destination.station) || connection.configurationFingerprint !== destination.configurationFingerprint || connection.namespace !== destination.namespace || connection.profileId !== destination.profileId || profile.baseUrl !== destination.baseUrl || !profile.secrets[destination.secretRef] || !manifest.recovery.lookup || manifest.recovery.idempotency !== "immutable request key" || !record || record.operatingSubject?.id !== destination.operatingSubjectId)
        fail(409, "ORIGINAL_RESUME_UNSAFE", "Current original account, scope, capability owner and dated target must remain established.");
      this.assertGateAuthority(connection, record);
      return connection;
    };
    await ctx.revalidate?.();
    const connection = validate();
    const result = await this.adapter(connection, (path, init) => this.operationRemote(connection, destination, path, init)).lookup(destination.requestKey);
    await ctx.revalidate?.();
    validate();
    this.validateResult(row, result, destination.requestKey);
    if (result.status !== "not-found") {
      this.reconcileResult(row, receipt, result, destination.requestKey, ctx.actorId);
      fail(409, "ORIGINAL_RESUME_UNSAFE", "The provider has original result evidence. Reconcile it without dispatching again.");
    }
    this.store.transaction(() => {
      validate();
      if (canonical(this.lifecycle.state(ctx.tenantId, id)) !== capturedState) fail(409, "ORIGINAL_RESUME_CHANGED", "The original recovery state changed. Inspect its current evidence.");
      const next: DispatchState = { ...state, recoveryRequired: false, explicitlyResumedUnsent: true, nextAttemptAt: 0, dispatchCredential: { ...credential.reference },
        authorization: { airlines: ctx.airlines, stations: ctx.stations, capabilities: ctx.capabilities, visibilityVersion: ctx.visibilityVersion, canAdmin: ctx.canAdmin, canOperate: ctx.canOperate } };
      this.lifecycle.save(ctx.tenantId, id, next);
      receipt.status = "localaccepted"; receipt.code = "EXPLICIT_UNSENT_RESUMED"; receipt.message = "The current original actor explicitly resumed the protected unsent request.";
      this.setReceipt(row, receipt, ctx.actorId, { providerOperationId: destination.requestKey, providerStatus: "not-found", explicitResume: true,
        realm: credential.reference.realm, originalCredentialDigest: original.success ? hash(canonical(original.data)) : null, previousDispatchCredentialDigest: active.success ? hash(canonical(active.data)) : null, currentDispatchCredentialDigest: hash(canonical(credential.reference)) });
      this.bump(ctx.workspaceId, "operation.unsent-resumed", row.connection_id, ctx.actorId, id, { realm: credential.reference.realm,
        originalCredentialDigest: original.success ? hash(canonical(original.data)) : null, previousDispatchCredentialDigest: active.success ? hash(canonical(active.data)) : null, currentDispatchCredentialDigest: hash(canonical(credential.reference)) });
    });
    this.deferredContexts.set(this.operationKey(ctx.tenantId, id), ctx);
    const task = setTimeout(() => this.queueDispatch(ctx, id), 10); task.unref();
    return { ...receipt, ...this.lifecycle.evidence(ctx.tenantId, id) };
  }
  async close() {
    this.closing = true;
    clearInterval(this.pollingTimer);
    await this.parties.close();
    for (const end of [...this.streams]) end();
    await Promise.allSettled([...this.pending]);
  }
  async handleCallback(connectionId: string, req: IncomingMessage, res: ServerResponse, rawBody: Buffer) {
    const c = this.connection(connectionId);
    if (!c) fail(404, "CONNECTION_NOT_FOUND", "This callback connection is unavailable.");
    const profile = this.profile(c!);
    const secret = profile.callbackSecretRef ? profile.secrets[profile.callbackSecretRef] : undefined;
    if (!secret) fail(401, "CALLBACK_AUTH_FAILED", "The connection has no approved callback credential.");
    try {
      const adapter = this.adapter(c!);
      const signature = req.headers[manifestFor(c!.adapterId).callback.signatureHeader];
      const notice = adapter.parseCallback(rawBody.toString("utf8"), Array.isArray(signature) ? undefined : signature, secret!, this.now());
      if (!c!.active || c!.ingestionPaused) fail(409, "CALLBACK_SOURCE_FENCED", "The registered source cannot currently ingest this notice.");
      if (!this.lifecycle.callback(c!.id, notice.eventId, c!.workspaceId, c!.tenantId)) fail(409, "CALLBACK_REPLAY", "This authenticated callback was already admitted.");
      this.callbackPending.add(c!.id);
      this.bump(c!.workspaceId, "source.callback", c!.id, "source-callback", notice.eventId, { event: notice.event });
      out(res, 202, { status: "accepted", connectionId: c!.id });
    } catch (error) {
      if (error instanceof AdapterError) fail(error.code === "CALLBACK_AUTH_FAILED" ? 401 : 400, error.code, "The callback does not satisfy its registered source contract.");
      throw error;
    }
  }
}
