import {RunPersistence} from './run-persistence.js';
import { inspectOperationalSchema } from "./operational-schema.js";
import { nativeOperatingCarrier } from "@airline/contracts";
import type { OperationalState } from "@airline/contracts";
import { randomUUID } from "node:crypto";
import type {
  PlatformContext,
  WorkspaceContext,
  WorkspaceRole,
} from "../../../packages/contracts/src/platform.js";
import {
  grantInputSchema,
  tenantInputSchema,
  tenantMembershipInputSchema,
  workspaceInputSchema,
  workspaceInvitationInputSchema,
} from "../../../packages/contracts/src/platform.js";
import { Store } from "./store.js";
import { digest, HttpError, opaque } from "./auth.js";
import { deploymentConfig, type DeploymentConfig } from "./deployment-config.js";
import { manifestFor } from "./integrations/adapters/index.js";
export const DEMO_TENANT = "demo-tenant";
export const DEMO_WORKSPACE = "demo-workspace";
/** Keep the newest 1,000 committed audit mutations per tenant, in insertion order. */
export const TENANT_AUDIT_RETENTION_LIMIT = 1000;
export interface TenantSession {
  actor_id: string;
  staff: number;
}
export interface WorkspaceAccess extends WorkspaceContext {
  actorId: string;
  canAdmin: boolean;
  canOperate: boolean;
  visibilityVersion: number;
}
const allowed = (parent: string[], children: string[]) =>
  parent.includes("*") || children.every((value) => parent.includes(value));
export class Tenancy {
  constructor(
    readonly store: Store,
    readonly now: () => number,
    readonly deployment: DeploymentConfig = { mode: "shared" },
    private readonly namedActorExists: (actorId: string) => boolean = () => false,
  ) {
    deploymentConfig(deployment);
    const admitted = inspectOperationalSchema(store.db);
    if (admitted.empty) throw new Error("Unsupported operational schema.");
    store.transaction(() => {
      const locked = inspectOperationalSchema(store.db);
      if (locked.empty || locked.version !== admitted.version) throw new Error("Unsupported operational schema.");
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS tenants(id TEXT PRIMARY KEY,name TEXT NOT NULL,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS tenant_memberships(tenant_id TEXT NOT NULL REFERENCES tenants(id),actor_id TEXT NOT NULL,role TEXT NOT NULL,revoked INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(tenant_id,actor_id));
      CREATE TABLE IF NOT EXISTS operational_workspaces(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL REFERENCES tenants(id),name TEXT NOT NULL,mode TEXT NOT NULL,airlines TEXT NOT NULL,stations TEXT NOT NULL,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS workspace_grants(workspace_id TEXT NOT NULL REFERENCES operational_workspaces(id),actor_id TEXT NOT NULL,role TEXT NOT NULL,airlines TEXT NOT NULL,stations TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,revoked INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(workspace_id,actor_id));
      CREATE TABLE IF NOT EXISTS run_scopes(run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,tenant_id TEXT NOT NULL REFERENCES tenants(id),workspace_id TEXT NOT NULL REFERENCES operational_workspaces(id));
      CREATE TABLE IF NOT EXISTS workspace_invitations(token_hash TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,workspace_id TEXT NOT NULL,issuer_id TEXT NOT NULL,role TEXT NOT NULL,airlines TEXT NOT NULL,stations TEXT NOT NULL,expires INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS training_imports(run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS training_apply_requests(run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,actor_id TEXT NOT NULL,operation_id TEXT NOT NULL,request TEXT NOT NULL,envelope TEXT NOT NULL,PRIMARY KEY(run_id,actor_id,operation_id));
      CREATE TABLE IF NOT EXISTS tenant_audit(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,workspace_id TEXT,actor_id TEXT NOT NULL,action TEXT NOT NULL,subject TEXT NOT NULL,created INTEGER NOT NULL);
    `);
    for (const table of ["workspace_grants", "workspace_invitations"])
      if (!store.all(`PRAGMA table_info(${table})`).some((column) => column.name === "capabilities"))
        store.db.exec(`ALTER TABLE ${table} ADD COLUMN capabilities TEXT`);
      const identity = deployment.mode === "dedicated" ? `dedicated:${deployment.tenantId}` : "shared";
      const previous = store.get("SELECT value FROM metadata WHERE key='deployment'")?.value;
      if ((previous && previous !== identity) || (!previous && deployment.mode === "dedicated" && store.get("SELECT 1 FROM runs LIMIT 1")))
        throw new Error("Deployment identity cannot change on an existing operational store. Use a separate customer store.");
      store.run("INSERT OR IGNORE INTO metadata VALUES('deployment',?)", identity);
      if (deployment.mode === "dedicated") {
        if (store.get("SELECT 1 FROM tenants WHERE id<>? LIMIT 1", deployment.tenantId))
          throw new Error("A dedicated deployment requires a store containing only its customer tenant.");
        store.run("INSERT INTO tenants VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name", deployment.tenantId, deployment.tenantName, now());

        store.run("UPDATE metadata SET value=? WHERE key='schema'",admitted.version);
        this.pruneTenantHistory(deployment.tenantId);
        return;
      }
      store.run(
        "INSERT OR IGNORE INTO tenants VALUES(?,?,?)",
        DEMO_TENANT,
        "Airline Ops Lab",
        now(),
      );
      store.run(
        "INSERT OR IGNORE INTO operational_workspaces VALUES(?,?,?,?,?,?,?)",
        DEMO_WORKSPACE,
        DEMO_TENANT,
        "Public demo",
        "demo",
        '["*"]',
        '["*"]',
        now(),
      );
      store.run(
        "INSERT OR IGNORE INTO run_scopes SELECT id,?,? FROM runs",
        DEMO_TENANT,
        DEMO_WORKSPACE,
      );

      store.run("UPDATE metadata SET value=? WHERE key='schema'",admitted.version);
      for (const tenant of store.all("SELECT id FROM tenants"))
        this.pruneTenantHistory(tenant.id);
    });
  }
  audit(
    tenantId: string,
    workspaceId: string | null,
    actorId: string,
    action: string,
    subject: string,
  ) {
    this.store.transaction(() => {
      this.store.run(
        "INSERT INTO tenant_audit VALUES(?,?,?,?,?,?,?)",
        randomUUID(),
        tenantId,
        workspaceId,
        actorId,
        action,
        subject,
        this.now(),
      );
      this.pruneTenantHistory(tenantId);
    });
  }
  /**
   * Sweep disposable history on startup and each successful tenant mutation.
   * Current grants and unresolved operational requests have separate lifetimes.
   */
  private pruneTenantHistory(tenantId: string) {
    this.store.run(
      "DELETE FROM tenant_audit WHERE tenant_id=? AND id NOT IN (SELECT id FROM tenant_audit WHERE tenant_id=? ORDER BY rowid DESC LIMIT ?)",
      tenantId,
      tenantId,
      TENANT_AUDIT_RETENTION_LIMIT,
    );
    this.store.run(
      "DELETE FROM workspace_invitations WHERE tenant_id=? AND (used=1 OR expires<=?)",
      tenantId,
      this.now(),
    );
  }
  tenantAdmin(tenantId: string, actorId: string) {
    this.requireTenant(tenantId);
    return !!this.store.get(
      "SELECT 1 FROM tenant_memberships WHERE tenant_id=? AND actor_id=? AND role=? AND revoked=0",
      tenantId,
      actorId,
      "tenant-admin",
    );
  }
  requireAdmin(tenantId: string, actorId: string) {
    if (!this.tenantAdmin(tenantId, actorId))
      throw new HttpError(
        403,
        "TENANT_ADMIN_REQUIRED",
        "A current tenant administration grant is required.",
      );
  }
  workspace(id: string) {
    if (this.deployment.mode === "dedicated" && id === DEMO_WORKSPACE)
      throw new HttpError(403, "DEPLOYMENT_SCOPE_REQUIRED", "The public demo is unavailable in this customer deployment.");
    const w = this.store.get(
      "SELECT * FROM operational_workspaces WHERE id=?",
      id,
    );
    if (!w)
      throw new HttpError(
        404,
        "WORKSPACE_NOT_FOUND",
        "This workspace was not found.",
      );
    this.requireTenant(w.tenant_id);
    return w;
  }
  requireTenant(tenantId: string) {
    if (this.deployment.mode === "dedicated" && tenantId !== this.deployment.tenantId)
      throw new HttpError(403, "DEPLOYMENT_SCOPE_REQUIRED", "This tenant is outside the configured customer deployment.");
  }
  bootstrapOperator(s: TenantSession) {
    if (this.deployment.mode !== "dedicated" || !s.staff) return;
    const tenantId = this.deployment.tenantId;
    if (this.store.get("SELECT 1 FROM tenant_memberships WHERE tenant_id=? AND actor_id=?", tenantId, s.actor_id)) return;
    this.store.transaction(() => {
      this.store.run("INSERT INTO tenant_memberships VALUES(?,?,?,0)", tenantId, s.actor_id, "tenant-admin");
      this.audit(tenantId, null, s.actor_id, "membership.bootstrap", s.actor_id);
    });
  }
  /** Explicit offline initial grant. Named login never calls this method. */
  provisionDedicatedAdministrator(actorId: string) {
    if (this.deployment.mode !== "dedicated") throw new Error("Initial tenant administration requires the configured dedicated deployment.");
    this.requireActor(actorId);
    const tenantId = this.deployment.tenantId;
    const marker = `named-tenant-bootstrap:${tenantId}`;
    const assigned = this.store.get("SELECT value FROM metadata WHERE key=?", marker)?.value;
    if (assigned) {
      const membership = this.store.get("SELECT role,revoked FROM tenant_memberships WHERE tenant_id=? AND actor_id=?", tenantId, actorId);
      if (assigned === actorId && membership?.role === "tenant-admin" && !membership.revoked)
        return { action: "bootstrap-tenant-admin", actorId, tenantId, role: "tenant-admin", status: "already-provisioned" };
      throw new Error("Initial administration was already provisioned. Use explicit tenant administration to change existing grants.");
    }
    if (this.store.get("SELECT 1 FROM tenant_memberships WHERE tenant_id=? AND role='tenant-admin' LIMIT 1", tenantId))
      throw new Error("Initial administration was already provisioned. Use explicit tenant administration to change existing grants.");
    this.store.transaction(() => {
      this.store.run("INSERT INTO metadata VALUES(?,?)", marker, actorId);
      this.store.run("INSERT INTO tenant_memberships VALUES(?,?,?,0) ON CONFLICT(tenant_id,actor_id) DO UPDATE SET role=excluded.role,revoked=0", tenantId, actorId, "tenant-admin");
      this.audit(tenantId, null, "offline-provisioning", "membership.provisioned-offline", actorId);
    });
    return { action: "bootstrap-tenant-admin", actorId, tenantId, role: "tenant-admin", status: "provisioned" };
  }
  auditEntries(tenantId: string, actorId: string) {
    this.requireAdmin(tenantId, actorId);
    return { entries: this.store.all(
      "SELECT workspace_id AS workspaceId,actor_id AS actorId,action,subject,created FROM tenant_audit WHERE tenant_id=? ORDER BY created DESC,rowid DESC LIMIT 100",
      tenantId,
    ) };
  }
  access(
    workspaceId: string,
    s: TenantSession,
    action: "read" | "operate" | "admin" = "read",
  ): WorkspaceAccess {
    const w = this.workspace(workspaceId);
    if (workspaceId === DEMO_WORKSPACE) {
      if (action === "admin")
        throw new HttpError(
          403,
          "DEMO_CONFIGURATION_FIXED",
          "The public demo configuration is fixed.",
        );
      return {
        id: w.id,
        tenantId: w.tenant_id,
        name: w.name,
        mode: w.mode,
        role: s.staff ? "facilitator" : "visitor-agent",
        airlines: ["*"],
        stations: ["*"],
        sourceGeneration: 0,
        actorId: s.actor_id,
        canAdmin: false,
        canOperate: true,
        visibilityVersion: 0,
      };
    }
    const member = this.store.get(
      "SELECT role FROM tenant_memberships WHERE tenant_id=? AND actor_id=? AND revoked=0",
      w.tenant_id,
      s.actor_id,
    );
    if (!member)
      throw new HttpError(
        403,
        "TENANT_SCOPE_REQUIRED",
        "Join this tenant before opening its workspace.",
      );
    const grant = this.store.get(
      "SELECT * FROM workspace_grants WHERE workspace_id=? AND actor_id=? AND revoked=0",
      workspaceId,
      s.actor_id,
    );
    const canAdmin =
      member.role === "tenant-admin" || grant?.role === "administrator";
    if (!grant && !canAdmin)
      throw new HttpError(
        403,
        "WORKSPACE_SCOPE_REQUIRED",
        "A current workspace grant is required.",
      );
    const canOperate =
      !!grant && ["airport-agent", "facilitator"].includes(grant.role);
    if (
      (action === "operate" && !canOperate) ||
      (action === "admin" && !canAdmin)
    )
      throw new HttpError(
        403,
        "FORBIDDEN",
        "Your current workspace role does not allow this action.",
      );
    return {
      id: w.id,
      tenantId: w.tenant_id,
      name: w.name,
      mode: w.mode,
      role: grant?.role ?? "administrator",
      airlines: JSON.parse(
        action === "admin" && member.role === "tenant-admin"
          ? w.airlines
          : (grant?.airlines ?? w.airlines),
      ),
      stations: JSON.parse(
        action === "admin" && member.role === "tenant-admin"
          ? w.stations
          : (grant?.stations ?? w.stations),
      ),
      sourceGeneration: 0,
      actorId: s.actor_id,
      canAdmin,
      canOperate,
      visibilityVersion: grant?.version ?? 0,
      capabilities: action === "admin" && member.role === "tenant-admin"
        ? manifestFor().supportedCapabilities
        : this.capabilities(grant?.role ?? "administrator", grant?.capabilities),
    };
  }
  context(s: TenantSession, includePublicDemo = true): PlatformContext {
    const tenants = this.store.all(
      "SELECT t.id,t.name,m.role FROM tenants t JOIN tenant_memberships m ON m.tenant_id=t.id WHERE m.actor_id=? AND m.revoked=0",
      s.actor_id,
    ) as PlatformContext["tenants"];
    const workspaces: WorkspaceContext[] = includePublicDemo && this.deployment.mode === "shared" ? [this.access(DEMO_WORKSPACE, s)] : [];
    for (const w of this.store.all(
      "SELECT w.id FROM operational_workspaces w JOIN tenant_memberships m ON m.tenant_id=w.tenant_id WHERE m.actor_id=? AND m.revoked=0",
      s.actor_id,
    )) {
      if (!includePublicDemo && w.id === DEMO_WORKSPACE) continue;
      try {
        workspaces.push(
          this.access(
            w.id,
            s,
            this.tenantAdmin(this.workspace(w.id).tenant_id, s.actor_id)
              ? "admin"
              : "read",
          ),
        );
      } catch {
        /* No current workspace grant. */
      }
    }
    return {
      operator: !!s.staff,
      tenants: [
        ...(includePublicDemo && this.deployment.mode === "shared" ? [{ id: DEMO_TENANT, name: "Airline Ops Lab", role: "visitor" as const }] : []),
        ...tenants,
      ],
      workspaces,
    };
  }
  createTenant(s: TenantSession, input: unknown) {
    return this.createTenantAuthorized(s, input, () => {
      if (!s.staff) throw new HttpError(403, "OPERATOR_REQUIRED", "Configured platform operator access is required.");
      return s;
    });
  }
  /** One tenant-creation effect shared by explicit demo and named operator authority. */
  createTenantAuthorized(s: TenantSession, input: unknown, authorizeOperator: () => TenantSession, performedBy = s.actor_id) {
    if (this.deployment.mode === "dedicated")
      throw new HttpError(403, "DEDICATED_PROVISIONING_FIXED", "This deployment serves its configured customer tenant.");
    const current = () => {
      if (authorizeOperator().actor_id !== s.actor_id) throw new HttpError(409, "ACTOR_CHANGED", "The admitted actor changed. Start a new request.");
    };
    current();
    const b = tenantInputSchema.parse(input),
      id = randomUUID(),
      actorId = b.administratorActorId ?? s.actor_id;
    this.requireActor(actorId);
    this.store.transaction(() => {
      current();
      this.store.run(
        "INSERT INTO tenants VALUES(?,?,?)",
        id,
        b.name,
        this.now(),
      );
      this.store.run(
        "INSERT INTO tenant_memberships VALUES(?,?,?,0)",
        id,
        actorId,
        "tenant-admin",
      );
      this.audit(id, null, performedBy, "tenant.created", actorId);
    });
    return { id, name: b.name };
  }
  requireActor(actorId: string) {
    if (!this.namedActorExists(actorId) &&
      !this.store.get(
        "SELECT actor_id FROM sessions WHERE actor_id=? AND expires>?",
        actorId,
        this.now(),
      )
    )
      throw new HttpError(
        422,
        "ACTOR_NOT_FOUND",
        "Use a provisioned employee, current participant identity or scoped invitation.",
      );
  }
  createWorkspace(tenantId: string, s: TenantSession, input: unknown) {
    return this.createWorkspaceAuthorized(tenantId, s, input, () => s);
  }
  createWorkspaceAuthorized(tenantId: string, s: TenantSession, input: unknown, authorize: () => TenantSession, performedBy = s.actor_id) {
    const current = () => {
      const actor = authorize();
      if (actor.actor_id !== s.actor_id) throw new HttpError(409, "ACTOR_CHANGED", "The admitted actor changed. Start a new request.");
      this.requireAdmin(tenantId, actor.actor_id);
      return actor;
    };
    current();
    const b = workspaceInputSchema.parse(input);
    const id = randomUUID();
    this.store.transaction(() => {
      current();
      this.store.run(
        "INSERT INTO operational_workspaces VALUES(?,?,?,?,?,?,?)",
        id,
        tenantId,
        b.name,
        b.mode,
        JSON.stringify(b.airlines),
        JSON.stringify(b.stations),
        this.now(),
      );
      this.audit(tenantId, id, performedBy, "workspace.created", id);
    });
    return this.access(id, current(), "admin");
  }
  private currentActor(s: TenantSession, authorize: () => TenantSession) {
    const actor = authorize();
    if (actor.actor_id !== s.actor_id) throw new HttpError(409, "ACTOR_CHANGED", "The admitted actor changed. Start a new request.");
    return actor;
  }
  memberships(tenantId: string, s: TenantSession, authorize: () => TenantSession = () => s) {
    const current = () => this.requireAdmin(tenantId, this.currentActor(s, authorize).actor_id);
    current();
    const memberships = this.store.all("SELECT actor_id AS actorId,role,revoked FROM tenant_memberships WHERE tenant_id=?", tenantId);
    current(); return { memberships };
  }
  grants(workspaceId: string, s: TenantSession, authorize: () => TenantSession = () => s) {
    const current = () => this.access(workspaceId, this.currentActor(s, authorize), "admin");
    current();
    const grants = this.store.all("SELECT actor_id AS actorId,role,airlines,stations,capabilities,version,revoked FROM workspace_grants WHERE workspace_id=?", workspaceId).map(grant => ({
      ...grant, airlines: JSON.parse(grant.airlines), stations: JSON.parse(grant.stations), capabilities: grant.capabilities == null ? undefined : JSON.parse(grant.capabilities),
    }));
    current(); return { grants };
  }
  capabilityCatalog(workspaceId: string, s: TenantSession, authorize: () => TenantSession = () => s) {
    const access = this.access(workspaceId, this.currentActor(s, authorize), "admin"), manifest = manifestFor();
    const capabilities = manifest.supportedCapabilities.filter(id => access.capabilities?.includes(id)).map(id => ({ id, kind: id in manifest.actions ? "action" : "read" }));
    this.access(workspaceId, this.currentActor(s, authorize), "admin");
    return { capabilities };
  }
  setMembership(tenantId: string, s: TenantSession, input: unknown, authorize: () => TenantSession = () => s, performedBy = s.actor_id) {
    const current = () => this.requireAdmin(tenantId, this.currentActor(s, authorize).actor_id);
    current();
    const b = tenantMembershipInputSchema.parse(input);
    this.requireActor(b.actorId);
    this.store.transaction(() => {
      current();
      this.store.run(
        "INSERT INTO tenant_memberships VALUES(?,?,?,0) ON CONFLICT(tenant_id,actor_id) DO UPDATE SET role=excluded.role,revoked=0",
        tenantId,
        b.actorId,
        b.role,
      );
      this.audit(tenantId, null, performedBy, "membership.granted", b.actorId);
    });
    this.currentActor(s, authorize); return b;
  }
  setGrant(workspaceId: string, s: TenantSession, input: unknown, authorize: () => TenantSession = () => s, performedBy = s.actor_id) {
    const current = () => this.access(workspaceId, this.currentActor(s, authorize), "admin");
    const admin = current(),
      b = grantInputSchema.parse(input);
    this.requireActor(b.actorId);
    if (
      !this.store.get(
        "SELECT 1 FROM tenant_memberships WHERE tenant_id=? AND actor_id=? AND revoked=0",
        admin.tenantId,
        b.actorId,
      )
    )
      throw new HttpError(
        422,
        "TENANT_MEMBERSHIP_REQUIRED",
        "Grant a tenant membership before workspace access.",
      );
    this.validateDelegatedScope(admin, b.airlines, b.stations, b.role, b.capabilities);
    this.store.transaction(() => {
      this.validateDelegatedScope(current(), b.airlines, b.stations, b.role, b.capabilities);
      this.writeGrant(workspaceId, b.actorId, b.role, b.airlines, b.stations, b.capabilities);
      this.audit(
        admin.tenantId,
        workspaceId,
        performedBy,
        "workspace.granted",
        b.actorId,
      );
    });
    this.currentActor(s, authorize);
    return this.access(workspaceId, { actor_id: b.actorId, staff: 0 });
  }
  assertDelegatedScope(administrator: WorkspaceAccess, input: Omit<ReturnType<typeof grantInputSchema.parse>, "actorId">) {
    this.validateDelegatedScope(administrator, input.airlines, input.stations, input.role, input.capabilities);
  }
  private validateDelegatedScope(
    administrator: WorkspaceAccess,
    airlines: string[],
    stations: string[],
    role?: WorkspaceRole,
    capabilities?: string[],
  ) {
    const w = this.workspace(administrator.id);
    if (
      !allowed(JSON.parse(w.airlines), airlines) ||
      !allowed(JSON.parse(w.stations), stations)
    )
      throw new HttpError(
        422,
        "SCOPE_EXCEEDS_WORKSPACE",
        "The grant must stay inside the workspace airline and station scope.",
      );
    if (
      !allowed(administrator.airlines, airlines) ||
      !allowed(administrator.stations, stations)
    )
      throw new HttpError(
        403,
        "SCOPE_EXCEEDS_ADMINISTRATOR",
        "Assign only airlines and stations in your current administration scope.",
      );
    if (role) {
      const requested = this.capabilities(role, capabilities === undefined ? undefined : JSON.stringify(capabilities));
      const known = manifestFor();
      if (requested.some((capability) => !known.supportedCapabilities.includes(capability)))
        throw new HttpError(422, "CAPABILITY_UNAVAILABLE", "Choose capabilities declared by the approved product adapter.");
      if (role === "observer" && requested.some((capability) => capability in known.actions))
        throw new HttpError(422, "OBSERVER_CAPABILITY_INVALID", "Observers cannot receive transaction capabilities.");
      if (requested.some((capability) => !administrator.capabilities?.includes(capability)))
        throw new HttpError(403, "CAPABILITY_EXCEEDS_ADMINISTRATOR", "Delegate only capabilities in your current administration scope.");
    }
  }
  private capabilities(role: string, stored?: string | null): string[] {
    if (stored != null) return JSON.parse(stored);
    const manifest = manifestFor();
    return role === "observer"
      ? manifest.supportedCapabilities.filter((capability) => !(capability in manifest.actions))
      : [...manifest.supportedCapabilities];
  }
  writeGrant(
    workspaceId: string,
    actorId: string,
    role: WorkspaceRole,
    airlines: string[],
    stations: string[],
    capabilities?: string[],
  ) {
    this.store.run(
      "INSERT INTO workspace_grants(workspace_id,actor_id,role,airlines,stations,capabilities) VALUES(?,?,?,?,?,?) ON CONFLICT(workspace_id,actor_id) DO UPDATE SET role=excluded.role,airlines=excluded.airlines,stations=excluded.stations,capabilities=excluded.capabilities,version=workspace_grants.version+1,revoked=0",
      workspaceId,
      actorId,
      role,
      JSON.stringify(airlines),
      JSON.stringify(stations),
      capabilities === undefined ? null : JSON.stringify(capabilities),
    );
  }
  revokeWorkspace(workspaceId: string, actorId: string, s: TenantSession, authorize: () => TenantSession = () => s, performedBy = s.actor_id) {
    const current = () => this.access(workspaceId, this.currentActor(s, authorize), "admin"), admin = current();
    this.store.transaction(() => {
      current();
      this.store.run(
        "UPDATE workspace_grants SET revoked=1,version=version+1 WHERE workspace_id=? AND actor_id=?",
        workspaceId,
        actorId,
      );
      this.audit(
        admin.tenantId,
        workspaceId,
        performedBy,
        "workspace.revoked",
        actorId,
      );
    });
    this.currentActor(s, authorize);
  }
  revokeMembership(tenantId: string, actorId: string, s: TenantSession, authorize: () => TenantSession = () => s, performedBy = s.actor_id) {
    const current = () => this.requireAdmin(tenantId, this.currentActor(s, authorize).actor_id);
    current();
    this.store.transaction(() => {
      current();
      this.store.run(
        "UPDATE tenant_memberships SET revoked=1 WHERE tenant_id=? AND actor_id=?",
        tenantId,
        actorId,
      );
      this.store.run(
        "UPDATE workspace_grants SET revoked=1,version=version+1 WHERE actor_id=? AND workspace_id IN (SELECT id FROM operational_workspaces WHERE tenant_id=?)",
        actorId,
        tenantId,
      );
      this.audit(tenantId, null, performedBy, "membership.revoked", actorId);
    });
    this.currentActor(s, authorize);
  }
  invite(workspaceId: string, s: TenantSession, input: unknown, authorize: () => TenantSession = () => s) {
    const current = () => this.access(workspaceId, this.currentActor(s, authorize), "admin");
    const admin = current(),
      b = workspaceInvitationInputSchema.parse(input);
    this.validateDelegatedScope(admin, b.airlines, b.stations, b.role, b.capabilities);
    const token = opaque(),
      expires = this.now() + 900000;
    this.store.transaction(() => {
      this.validateDelegatedScope(current(), b.airlines, b.stations, b.role, b.capabilities);
      this.store.run(
      "INSERT INTO workspace_invitations(token_hash,tenant_id,workspace_id,issuer_id,role,airlines,stations,expires,capabilities) VALUES(?,?,?,?,?,?,?,?,?)",
      digest(token),
      admin.tenantId,
      workspaceId,
      s.actor_id,
      b.role,
      JSON.stringify(b.airlines),
      JSON.stringify(b.stations),
      expires,
      b.capabilities === undefined ? null : JSON.stringify(b.capabilities),
    );
      this.audit(
      admin.tenantId,
      workspaceId,
      s.actor_id,
      "workspace.invited",
      b.role,
      );
    });
    this.currentActor(s, authorize);
    return {
      token,
      expiresAt: new Date(expires).toISOString(),
      workspaceId,
      role: b.role,
    };
  }
  redeem(s: TenantSession, token: string, authorize: () => TenantSession = () => s) {
    this.currentActor(s, authorize);
    const i = this.store.get(
      "SELECT * FROM workspace_invitations WHERE token_hash=?",
      digest(token),
    );
    if (!i || i.used || i.expires <= this.now())
      throw new HttpError(
        422,
        "INVITATION_INVALID",
        "The invitation expired or was already used.",
      );
    const issuer = this.access(
      i.workspace_id,
      { actor_id: i.issuer_id, staff: 0 },
      "admin",
    );
    const airlines = JSON.parse(i.airlines) as string[],
      stations = JSON.parse(i.stations) as string[];
    const capabilities = i.capabilities == null ? undefined : JSON.parse(i.capabilities) as string[];
    this.validateDelegatedScope(issuer, airlines, stations, i.role, capabilities);
    this.store.transaction(() => {
      this.currentActor(s, authorize);
      const currentIssuer = this.access(i.workspace_id, { actor_id: i.issuer_id, staff: 0 }, "admin");
      this.validateDelegatedScope(currentIssuer, airlines, stations, i.role, capabilities);
      this.store.run(
        "UPDATE workspace_invitations SET used=1 WHERE token_hash=?",
        i.token_hash,
      );
      this.store.run(
        "INSERT INTO tenant_memberships VALUES(?,?,?,0) ON CONFLICT(tenant_id,actor_id) DO NOTHING",
        i.tenant_id,
        s.actor_id,
        "member",
      );
      const member = this.store.get(
        "SELECT revoked FROM tenant_memberships WHERE tenant_id=? AND actor_id=?",
        i.tenant_id,
        s.actor_id,
      );
      if (member?.revoked)
        throw new HttpError(
          403,
          "MEMBERSHIP_REVOKED",
          "A tenant administrator must restore your membership.",
        );
      this.writeGrant(
        i.workspace_id,
        s.actor_id,
        i.role,
        airlines,
        stations,
        capabilities,
      );
      this.audit(
        i.tenant_id,
        i.workspace_id,
        s.actor_id,
        "invitation.redeemed",
        i.role,
      );
    });
    this.currentActor(s, authorize);
    return { workspaceId: i.workspace_id, tenantId: i.tenant_id, role: i.role };
  }
  attachRun(runId: string, workspaceId = DEMO_WORKSPACE) {
    const w = this.workspace(workspaceId);
    this.store.run(
      "INSERT INTO run_scopes VALUES(?,?,?)",
      runId,
      w.tenant_id,
      workspaceId,
    );
  }
  runAccess(runId: string, s: TenantSession, operate = false) {
    const access = this.runMovementAccess(runId, s, operate);
    const row = new RunPersistence(this.store).read({kind:'state',id:runId});
    this.assertRunStateScope(access, row ? JSON.parse(row.state) : undefined);
    return access;
  }
  /** The same whole-flight check also admits a generated run before its first insert. */
  assertRunStateScope(access: Pick<WorkspaceAccess, "id" | "airlines" | "stations">, state: Pick<OperationalState, "flights"> | undefined) {
    if (access.id !== DEMO_WORKSPACE) {
      for (const flight of state?.flights ?? []) {
        const airline = nativeOperatingCarrier(flight);
        if (
          (!access.airlines.includes("*") &&
            !access.airlines.includes(airline)) ||
          (!access.stations.includes("*") &&
            !access.stations.includes(flight.departureStation))
        )
          throw new HttpError(
            403,
            "OPERATIONAL_SCOPE_REQUIRED",
            "This run includes operations outside your airline or station grant.",
          );
      }
    }
  }
  /** This permission permits only the separately filtered movement projection. */
  runMovementAccess(runId: string, s: TenantSession, operate = false) {
    const scope = this.store.get(
      "SELECT workspace_id FROM run_scopes WHERE run_id=?",
      runId,
    );
    if (!scope)
      throw new HttpError(
        403,
        "RUN_SCOPE_REQUIRED",
        "This run has no workspace scope.",
      );
    const access = this.access(
      scope.workspace_id,
      s,
      operate ? "operate" : "read",
    );
    return access;
  }
}
