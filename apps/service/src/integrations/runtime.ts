import { randomUUID, createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  connectionNamespaceSchema,
  connectionPauseSchema,
  providerSnapshotSchema,
  providerChangesSchema,
  connectedCommandSchema,
  type SourceRecord,
  type ConnectedCommand,
  type ConnectedRecord,
  type ConnectedReceipt,
} from "../../../../packages/contracts/src/integrations.js";
import { HttpError, canonical } from "../auth.js";
import type { Store } from "../store.js";
export interface IntegrationProfile {
  id: string;
  label: string;
  namespace: string;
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
  authorize: () => boolean;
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
  generation: number;
  active: boolean;
  ingestionPaused: boolean;
  dispatchPaused: boolean;
  ready: boolean;
  checkpoint: { epoch: string; cursor: number } | null;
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
export class IntegrationRuntime {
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
  constructor(
    private store: Store,
    config: { profiles?: IntegrationProfile[]; now?: () => number } = {},
  ) {
    this.now = config.now ?? Date.now;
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
      if (["localaccepted", "dispatched"].includes(r.status)) {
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
        this.now() - (this.lastPoll.get(c.id) ?? 0) <
          Math.min(
            60000,
            (p.pollIntervalMs ?? 1000) *
              2 ** Math.min(5, c.health.failureStreak ?? 0),
          )
      )
        continue;
      this.lastPoll.set(c.id, this.now());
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
    this.bump(current.workspaceId, event, current.id);
  }
  private public(c: Connection) {
    const { secretRef, ...value } = c;
    return value;
  }
  private check(ctx: IntegrationContext) {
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
  private bump(ws: string, code: string, connectionId: string | null = null) {
    this.ensure(ws);
    this.store.run(
      "UPDATE source_workspaces SET sequence=sequence+1 WHERE workspace_id=?",
      ws,
    );
    this.store.run(
      "INSERT INTO source_audit(workspace_id,connection_id,created,code) VALUES(?,?,?,?)",
      ws,
      connectionId,
      this.instant(),
      code,
    );
    this.store.run(
      "DELETE FROM source_audit WHERE workspace_id=? AND id NOT IN (SELECT id FROM source_audit WHERE workspace_id=? ORDER BY id DESC LIMIT 1000)",
      ws,
      ws,
    );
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
    return p!;
  }
  private async remote(
    c: Connection,
    path: string,
    init: RequestInit = {},
    profileOverride?: IntegrationProfile,
    secretRefOverride?: string,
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
    if (bounds.count >= (p.maxRequestsPerMinute ?? 60))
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
      const response = await fetch(new URL(path, p.baseUrl), {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(p.timeoutMs ?? 2000),
        headers: {
          Authorization: `Bearer ${secret}`,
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
      return JSON.parse(Buffer.concat(chunks, bytes).toString("utf8"));
    } catch (error) {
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
      ].includes(route.split("/")[0]!)
    )
      return false;
    this.check(ctx);
    if (route === "connections" && req.method === "GET") {
      out(res, 200, {
        profiles: [...this.profiles.values()]
          .filter(
            (p) =>
              p.tenantIds?.includes("*") || p.tenantIds?.includes(ctx.tenantId),
          )
          .map((p) => ({
            id: p.id,
            label: p.label,
            protocol: "controlled-http",
            namespace: p.namespace,
            capabilities: p.capabilities,
            airlines: p.airlines,
            stations: p.stations,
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
        mappingVersion: 1,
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
      this.save(c);
      this.bump(ctx.workspaceId, "connection.configured", c.id);
      out(res, 201, this.public(c));
      return true;
    }
    if (route === "snapshot" && req.method === "GET") {
      out(res, 200, this.snapshot(ctx));
      return true;
    }
    if (route === "events" && req.method === "GET") {
      this.stream(req, res, ctx);
      return true;
    }
    if (route === "operations" && req.method === "GET") {
      out(res, 200, { operations: this.unresolvedOperations(ctx) });
      return true;
    }
    const parts = route.split("/");
    if (parts[0] === "connections" && parts[1]) {
      let c = this.scoped(ctx, parts[1]);
      if (req.method === "GET" && parts.length === 2) {
        out(res, 200, this.public(c));
        return true;
      }
      if (req.method !== "POST") return false;
      this.admin(ctx);
      const b = await body();
      this.admin(ctx);
      c = this.scoped(ctx, parts[1]);
      if (parts[2] === "test") {
        const expected = { ...c };
        await this.remote(c, "/health");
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
        out(res, 200, { ok: true, connection: this.public(current) });
        return true;
      }
      if (parts[2] === "pause") {
        const parsed = connectionPauseSchema.parse(b);
        Object.assign(c, parsed);
        if (
          parsed.dispatchPaused === false &&
          (c.health.state === "reconciliation-required" ||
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
        this.bump(ctx.workspaceId, "connection.pause", c.id);
        out(res, 200, this.public(c));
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
        this.bump(ctx.workspaceId, "connection.rotate", c.id);
        out(res, 200, this.public(c));
        return true;
      }
      if (parts[2] === "preview") {
        const preview = await this.preview(c);
        this.admin(ctx);
        out(res, 200, preview);
        return true;
      }
      if (parts[2] === "sync") {
        await this.sync(c, ctx);
        out(res, 200, {
          connection: this.public(c),
          snapshot: this.snapshot(ctx),
        });
        return true;
      }
      if (parts[2] === "activate") {
        this.activate(c, ctx);
        out(res, 200, {
          connection: this.public(c),
          snapshot: this.snapshot(ctx),
        });
        return true;
      }
    }
    if (route === "commands" && req.method === "POST") {
      const b = connectedCommandSchema.parse(await body());
      this.check(ctx);
      out(res, 202, this.accept(ctx, b));
      return true;
    }
    if (parts[0] === "operations" && parts[1] && req.method === "GET") {
      const receipt = await this.lookup(ctx, parts[1]);
      out(
        res,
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
      out(res, 200, {
        workspaceId: ctx.workspaceId,
        limits: CONTROLLED_LAB_SOURCE_LIMITS,
        usage: { tenant: this.tenantUsage(ctx.tenantId) },
        operations: this.unresolvedOperations(ctx),
        source: this.getSourceContext(ctx.workspaceId),
        connections: this.store
          .all(
            "SELECT value FROM source_connections WHERE workspace_id=?",
            ctx.workspaceId,
          )
          .map((r) => this.public(JSON.parse(r.value))),
        audit: this.store.all(
          "SELECT created,code,connection_id AS connectionId FROM source_audit WHERE workspace_id=? ORDER BY id DESC LIMIT 100",
          ctx.workspaceId,
        ),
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
      id: hash(JSON.stringify([c.tenantId, c.namespace, r.kind, r.externalId])),
      externalId: r.externalId,
      kind: r.kind,
      airline: r.airline,
      station: r.station,
      data: this.safeData(c, r.data) as Record<string, unknown>,
      provenance: {
        connectionId: c.id,
        namespace: c.namespace,
        configurationVersion: c.configurationVersion,
        mappingVersion: c.mappingVersion,
        sourceRevision: r.revision,
        sourceEpoch: c.checkpoint?.epoch,
        sourceObservedAt: r.observedAt,
        ingestedAt: this.instant(),
      },
    };
  }
  private allowed(c: Connection, r: SourceRecord) {
    return c.airlines.includes(r.airline) && c.stations.includes(r.station);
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
  private async preview(c: Connection) {
    try {
      const data = providerSnapshotSchema.parse(
        await this.remote(c, "/snapshot"),
      );
      const invalid = data.records.filter((r) => !this.allowed(c, r));
      return {
        complete: data.complete,
        records: data.records
          .filter((r) => this.allowed(c, r))
          .map((r) => this.normalized(c, r)),
        errors: invalid.length ? ["SOURCE_SCOPE_VIOLATION"] : [],
        checkpoint: { epoch: data.epoch, cursor: data.cursor },
      };
    } catch (error) {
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
      old.revision >= revision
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
  private apply(c: Connection, r: SourceRecord) {
    if (!this.allowed(c, r)) {
      this.quarantine(c, "SOURCE_SCOPE_VIOLATION");
      return;
    }
    const record = this.normalized(c, r);
    const old = this.store.get(
      "SELECT revision,value FROM source_records WHERE connection_id=? AND id=?",
      c.id,
      record.id,
    );
    if (old && old.revision >= r.revision) return;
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
    if (c.active) this.publish(c, record, r.revision, r.deleted ? 1 : 0);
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
      const bootstrap = !c.checkpoint || !c.ready;
      const snapshot = bootstrap
        ? providerSnapshotSchema.parse(await this.remote(c, "/snapshot"))
        : undefined;
      if (snapshot && !snapshot.complete)
        fail(
          409,
          "SNAPSHOT_INCOMPLETE",
          "A partial source snapshot cannot become operationally ready.",
        );
      const checkpoint = snapshot
        ? { epoch: snapshot.epoch, cursor: snapshot.cursor }
        : c.checkpoint!;
      const changes = providerChangesSchema.parse(
        await this.remote(
          c,
          `/changes?after=${checkpoint.cursor}&epoch=${encodeURIComponent(checkpoint.epoch)}`,
        ),
      );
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
      const records = [
        ...(snapshot?.records ?? []),
        ...unique.map((e) => e.record),
      ];
      this.store.transaction(() => {
        if (c.active) {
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
        if (snapshot) {
          this.store.run(
            "DELETE FROM source_records WHERE connection_id=?",
            c.id,
          );
          if (c.active) {
            for (const row of this.store.all(
              "SELECT id,value FROM source_current WHERE tenant_id=? AND namespace=?",
              c.tenantId,
              c.namespace,
            )) {
              const record = JSON.parse(row.value);
              if (
                c.airlines.includes(record.airline) &&
                c.stations.includes(record.station)
              )
                this.store.run(
                  "DELETE FROM source_current WHERE tenant_id=? AND namespace=? AND id=?",
                  c.tenantId,
                  c.namespace,
                  row.id,
                );
            }
          }
        }
        c.checkpoint = { epoch: changes.epoch, cursor: changes.cursor };
        for (const r of records) this.apply(c, r);
        if (c.active)
          this.store.run(
            "INSERT INTO source_namespaces VALUES(?,?,?,?) ON CONFLICT(tenant_id,namespace) DO UPDATE SET epoch=excluded.epoch,cursor=excluded.cursor",
            c.tenantId,
            c.namespace,
            changes.epoch,
            changes.cursor,
          );
        c.ready = true;
        c.health = {
          state: "healthy",
          failureStreak: 0,
          lastSuccessAt: this.instant(),
          upstreamObservedAt:
            records
              .map((r) => r.observedAt)
              .sort()
              .at(-1) ?? c.health.upstreamObservedAt,
        };
        this.save(c);
        this.bump(c.workspaceId, "source.synchronized", c.id);
      });
    } catch (error) {
      if (!(error instanceof HttpError)) {
        this.quarantine(expected, "SOURCE_SCHEMA_INVALID");
        this.recordSyncFailure(
          expected,
          "SOURCE_SCHEMA_INVALID",
          "unready",
          "source.quarantine",
        );
        fail(
          502,
          "SOURCE_SCHEMA_INVALID",
          "The provider response does not match the controlled contract.",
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
        );
      if (error.code === "SNAPSHOT_INCOMPLETE")
        this.recordSyncFailure(
          expected,
          error.code,
          "unready",
          "source.incomplete",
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
        );
      throw error;
    }
  }
  private activate(c: Connection, ctx: IntegrationContext) {
    this.admin(ctx);
    if (!c.ready || c.health.state !== "healthy" || c.ingestionPaused)
      fail(
        409,
        "SOURCE_NOT_READY",
        "Synchronize a complete healthy replacement before activation.",
      );
    const epoch = this.store.get(
      "SELECT epoch,cursor FROM source_namespaces WHERE tenant_id=? AND namespace=?",
      c.tenantId,
      c.namespace,
    );
    if (
      epoch &&
      (epoch.epoch !== c.checkpoint?.epoch ||
        epoch.cursor > c.checkpoint!.cursor)
    )
      fail(
        409,
        "SOURCE_CHECKPOINT_STALE",
        "Synchronize the replacement against the current source epoch.",
      );
    const w = this.ensure(c.workspaceId);
    const unresolved = this.store
      .all(
        "SELECT receipt FROM external_operations WHERE workspace_id=?",
        c.workspaceId,
      )
      .some((r) =>
        [
          "localaccepted",
          "dispatched",
          "externallyaccepted",
          "unknown",
        ].includes(JSON.parse(r.receipt).status),
      );
    if (unresolved)
      fail(
        409,
        "UNRESOLVED_OPERATIONS",
        "Reconcile original requests before transferring source ownership.",
      );
    this.store.transaction(() => {
      if (w.connection_id) {
        const old = this.connection(w.connection_id)!;
        old.active = false;
        old.dispatchPaused = true;
        this.save(old);
      }
      c.active = true;
      this.lastPoll.set(c.id, this.now());
      c.generation = w.generation + 1;
      this.save(c);
      this.store.run(
        "INSERT INTO source_namespaces VALUES(?,?,?,?) ON CONFLICT(tenant_id,namespace) DO UPDATE SET epoch=excluded.epoch,cursor=excluded.cursor",
        c.tenantId,
        c.namespace,
        c.checkpoint!.epoch,
        c.checkpoint!.cursor,
      );
      for (const current of this.store.all(
        "SELECT id,value FROM source_current WHERE tenant_id=? AND namespace=?",
        c.tenantId,
        c.namespace,
      )) {
        const record = JSON.parse(current.value);
        if (
          c.airlines.includes(record.airline) &&
          c.stations.includes(record.station) &&
          !this.store.get(
            "SELECT id FROM source_records WHERE connection_id=? AND id=?",
            c.id,
            current.id,
          )
        )
          this.store.run(
            "DELETE FROM source_current WHERE tenant_id=? AND namespace=? AND id=?",
            c.tenantId,
            c.namespace,
            current.id,
          );
      }
      for (const row of this.store.all(
        "SELECT value,revision,deleted FROM source_records WHERE connection_id=?",
        c.id,
      ))
        this.publish(c, JSON.parse(row.value), row.revision, row.deleted);
      this.store.run(
        "UPDATE source_workspaces SET generation=?,connection_id=? WHERE workspace_id=?",
        c.generation,
        c.id,
        c.workspaceId,
      );
      this.bump(c.workspaceId, "source.activated", c.id);
    });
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
  snapshot(ctx: IntegrationContext) {
    this.check(ctx);
    const w = this.ensure(ctx.workspaceId);
    const c = w.connection_id ? this.connection(w.connection_id) : undefined;
    const records = c
      ? this.store
          .all(
            "SELECT value FROM source_current WHERE tenant_id=? AND namespace=? AND deleted=0 ORDER BY id",
            c.tenantId,
            c.namespace,
          )
          .map((r) => JSON.parse(r.value) as ConnectedRecord)
          .filter(
            (r) =>
              c!.airlines.includes(r.airline) &&
              c!.stations.includes(r.station) &&
              (ctx.airlines.includes("*") ||
                ctx.airlines.includes(r.airline)) &&
              (ctx.stations.includes("*") || ctx.stations.includes(r.station)),
          )
      : [];
    const viewId = hash(
      `${ctx.tenantId}:${ctx.workspaceId}:${ctx.actorId}:${ctx.visibilityVersion ?? 0}:${[...ctx.airlines].sort()}:${[...ctx.stations].sort()}`,
    );
    const fingerprint = hash(
      canonical({
        generation: w.generation,
        records,
        ready: c?.ready ?? false,
        capabilities: c?.capabilities ?? [],
        health: { state: c?.health.state, code: c?.health.code },
        ingestionPaused: c?.ingestionPaused,
        dispatchPaused: c?.dispatchPaused,
        operations: this.operationsFor(ctx),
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
      "INSERT INTO source_views VALUES(?,?,?,?) ON CONFLICT(workspace_id,view_id) DO UPDATE SET fingerprint=excluded.fingerprint,sequence=excluded.sequence",
      ctx.workspaceId,
      viewId,
      fingerprint,
      sequence,
    );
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
      capabilities: (c?.capabilities ?? []).filter(
        (cap) =>
          cap !== "flight.setGate" ||
          (ctx.canOperate &&
            c?.ready &&
            c.capabilities.includes("operation.lookup") &&
            !c.dispatchPaused &&
            c.health.state === "healthy"),
      ),
      canOperate: ctx.canOperate,
      sourceHealth: c?.health ?? { state: "unconfigured" },
      ingestionPaused: c?.ingestionPaused ?? false,
      dispatchPaused: c?.dispatchPaused ?? true,
    };
  }
  private stream(
    req: IncomingMessage,
    res: ServerResponse,
    ctx: IntegrationContext,
  ) {
    const url = new URL(req.url!, "http://localhost");
    const requested =
      url.searchParams.get("after") ?? req.headers["last-event-id"]?.toString();
    const initial = this.snapshot(ctx);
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
    let timer: ReturnType<typeof setInterval>;
    const send = () => {
      try {
        const snap = this.snapshot(ctx);
        const id = `${snap.cursor.viewId}:${snap.generation}:${snap.cursor.sequence}`;
        const status = {
          workspaceId: snap.workspaceId,
          generation: snap.generation,
          viewId: snap.cursor.viewId,
          connectionId: snap.connectionId,
          ready: snap.ready,
          sourceHealth: snap.sourceHealth,
          ingestionPaused: snap.ingestionPaused,
          dispatchPaused: snap.dispatchPaused,
        };
        const statusFingerprint = canonical(status);
        if (id !== last) {
          const event = last ? "refreshed" : "snapshot";
          if (
            !res.write(
              `id: ${id}\nevent: ${event}\ndata: ${JSON.stringify({ snapshot: snap, operations: this.operationsFor(ctx) })}\n\n`,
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
      }
    };
    const end = () => {
      clearInterval(timer);
      this.streams.delete(end);
      res.end();
    };
    this.streams.add(end);
    timer = setInterval(send, 250);
    timer.unref();
    res.on("close", end);
    send();
  }
  private operationVisible(ctx: IntegrationContext, row: Record<string, any>) {
    const c = this.connection(row.connection_id);
    const destination = JSON.parse(row.destination);
    return (
      !!c &&
      c.tenantId === ctx.tenantId &&
      c.airlines.includes(destination.airline) &&
      c.stations.includes(destination.station) &&
      (ctx.airlines.includes("*") ||
        ctx.airlines.includes(destination.airline)) &&
      (ctx.stations.includes("*") || ctx.stations.includes(destination.station))
    );
  }
  private unresolvedOperations(ctx: IntegrationContext) {
    // Oldest unresolved evidence stays discoverable even as newer receipts arrive.
    return this.store
      .all(
        `SELECT receipt,connection_id,destination FROM external_operations
       WHERE tenant_id=? AND workspace_id=? AND (? OR actor_id=?)
       AND json_extract(receipt,'$.status') IN ('localaccepted','dispatched','externallyaccepted','unknown')
       AND (? OR json_extract(destination,'$.airline') IN (SELECT value FROM json_each(?)))
       AND (? OR json_extract(destination,'$.station') IN (SELECT value FROM json_each(?)))
       ORDER BY rowid ASC LIMIT 100`,
        ctx.tenantId,
        ctx.workspaceId,
        Number(ctx.canAdmin),
        ctx.actorId,
        Number(ctx.airlines.includes("*")),
        JSON.stringify(ctx.airlines),
        Number(ctx.stations.includes("*")),
        JSON.stringify(ctx.stations),
      )
      .filter((row) => this.operationVisible(ctx, row))
      .map((row) => JSON.parse(row.receipt));
  }
  private operationsFor(ctx: IntegrationContext) {
    return this.store
      .all(
        "SELECT receipt,connection_id,destination FROM external_operations WHERE workspace_id=? AND tenant_id=? AND actor_id=? ORDER BY rowid DESC LIMIT 100",
        ctx.workspaceId,
        ctx.tenantId,
        ctx.actorId,
      )
      .filter((row) => this.operationVisible(ctx, row))
      .map((r) => JSON.parse(r.receipt));
  }
  private accept(ctx: IntegrationContext, b: ConnectedCommand) {
    if (!ctx.canOperate)
      fail(
        403,
        "FORBIDDEN",
        "A current operational workspace grant is required.",
      );
    const old = this.store.get(
      "SELECT envelope,receipt,workspace_id,actor_id,connection_id,destination FROM external_operations WHERE tenant_id=? AND operation_id=?",
      ctx.tenantId,
      b.operationId,
    );
    if (old) {
      if (
        old.workspace_id !== ctx.workspaceId ||
        old.actor_id !== ctx.actorId ||
        old.envelope !== canonical(b)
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
    const c = w.connection_id ? this.connection(w.connection_id) : undefined;
    if (!c || !c.ready)
      fail(409, "SOURCE_NOT_READY", "The authoritative source is not ready.");
    if (c.dispatchPaused || c.health.state !== "healthy")
      fail(409, "DISPATCH_PAUSED", "New external dispatch is paused.");
    if (
      !c.capabilities.includes("flight.setGate") ||
      !c.capabilities.includes("operation.lookup")
    )
      fail(
        422,
        "CAPABILITY_UNAVAILABLE",
        "This source has no validated gate change and recovery capability.",
      );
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
      externalId: record.externalId,
      airline: record.airline,
      station: record.station,
      requestKey: hash(JSON.stringify([ctx.tenantId, b.operationId])),
    };
    this.store.transaction(() => {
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
      this.bump(ctx.workspaceId, "operation.localaccepted", c.id);
    });
    const task = setTimeout(() => {
      this.dispatching.add(b.operationId);
      this.track(
        this.dispatch(ctx, b.operationId)
          .catch(() => {})
          .finally(() => this.dispatching.delete(b.operationId)),
      );
    }, 10);
    task.unref();
    return receipt;
  }
  private setReceipt(row: Record<string, any>, receipt: ConnectedReceipt) {
    receipt.updatedAt = this.instant();
    this.store.transaction(() => {
      this.store.run(
        "UPDATE external_operations SET receipt=? WHERE tenant_id=? AND operation_id=?",
        JSON.stringify(receipt),
        row.tenant_id,
        row.operation_id,
      );
      this.bump(
        row.workspace_id,
        `operation.${receipt.status}`,
        row.connection_id,
      );
    });
  }
  private async operationRemote(
    c: Connection,
    dest: Record<string, any>,
    path: string,
    init: RequestInit = {},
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
    );
  }
  private async dispatch(ctx: IntegrationContext, id: string) {
    if (this.closing) return;
    const row = this.store.get(
      "SELECT * FROM external_operations WHERE tenant_id=? AND operation_id=?",
      ctx.tenantId,
      id,
    )!;
    const r = JSON.parse(row.receipt) as ConnectedReceipt;
    const c = this.scoped(ctx, row.connection_id);
    const b = JSON.parse(row.envelope) as ConnectedCommand;
    const dest = JSON.parse(row.destination);
    try {
      this.check(ctx);
      if (
        !ctx.canOperate ||
        !this.operationVisible(ctx, row) ||
        c.dispatchPaused ||
        !c.active ||
        c.generation !== r.generation
      )
        fail(
          403,
          "DISPATCH_FENCED",
          "Current authorization and original source ownership are required.",
        );
      // A restored locally accepted intent may already have an effect at the provider.
      const existing = await this.operationRemote(
        c,
        dest,
        `/operations/${dest.requestKey}`,
      );
      if (existing.status !== "not-found") {
        this.reconcileResult(row, r, existing, dest.requestKey);
        return;
      }
      this.check(ctx);
      const current = this.scoped(ctx, c.id);
      if (
        !this.operationVisible(ctx, row) ||
        current.dispatchPaused ||
        !current.active ||
        current.generation !== r.generation
      )
        fail(
          409,
          "DISPATCH_FENCED",
          "Source ownership changed before dispatch.",
        );
      r.status = "dispatched";
      this.setReceipt(row, r);
      const result = await this.operationRemote(c, dest, "/commands", {
        method: "POST",
        body: JSON.stringify({
          operationId: dest.requestKey,
          command: "setGate",
          externalId: dest.externalId,
          expectedRevision: b.expectedRevision,
          payload: b.payload,
        }),
      });
      this.reconcileResult(row, r, result, dest.requestKey);
    } catch (error) {
      if (this.closing) return;
      r.status =
        r.status === "localaccepted" &&
        error instanceof HttpError &&
        [
          "FORBIDDEN",
          "DISPATCH_FENCED",
          "VIEW_SCOPE_CHANGED",
          "SESSION_REQUIRED",
        ].includes(error.code)
          ? "rejected"
          : "unknown";
      r.code = error instanceof HttpError ? error.code : "SOURCE_UNAVAILABLE";
      r.message =
        r.status === "unknown"
          ? "The original provider result is uncertain. Recover this operation before issuing replacement work."
          : "Dispatch was blocked by current authorization.";
      this.setReceipt(row, r);
    }
  }
  private reconcileResult(
    row: Record<string, any>,
    r: ConnectedReceipt,
    result: any,
    requestKey: string,
  ) {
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
          gate: result.record.data?.gate,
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
    this.setReceipt(row, r);
  }
  private async lookup(ctx: IntegrationContext, id: string) {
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
    const r = JSON.parse(row!.receipt) as ConnectedReceipt;
    const c = this.scoped(ctx, row!.connection_id);
    if (!this.operationVisible(ctx, row!))
      fail(
        404,
        "OPERATION_NOT_FOUND",
        "This operation is outside the current view.",
      );
    if (
      !this.dispatching.has(id) &&
      ["unknown", "dispatched", "externallyaccepted"].includes(r.status) &&
      c.capabilities.includes("operation.lookup")
    ) {
      try {
        const dest = JSON.parse(row!.destination);
        const result = await this.operationRemote(
          c,
          dest,
          `/operations/${dest.requestKey}`,
        );
        this.check(ctx);
        this.reconcileResult(row!, r, result, dest.requestKey);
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
    return r;
  }
  async close() {
    this.closing = true;
    clearInterval(this.pollingTimer);
    for (const end of [...this.streams]) end();
    await Promise.allSettled([...this.pending]);
  }
}
