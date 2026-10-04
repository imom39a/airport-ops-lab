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
  ) {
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
    store.transaction(() => {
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
      store.run("UPDATE metadata SET value='2' WHERE key='schema'");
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
    return w;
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
    };
  }
  context(s: TenantSession): PlatformContext {
    const tenants = this.store.all(
      "SELECT t.id,t.name,m.role FROM tenants t JOIN tenant_memberships m ON m.tenant_id=t.id WHERE m.actor_id=? AND m.revoked=0",
      s.actor_id,
    ) as PlatformContext["tenants"];
    const workspaces: WorkspaceContext[] = [this.access(DEMO_WORKSPACE, s)];
    for (const w of this.store.all(
      "SELECT w.id FROM operational_workspaces w JOIN tenant_memberships m ON m.tenant_id=w.tenant_id WHERE m.actor_id=? AND m.revoked=0",
      s.actor_id,
    )) {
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
        { id: DEMO_TENANT, name: "Airline Ops Lab", role: "visitor" },
        ...tenants,
      ],
      workspaces,
    };
  }
  createTenant(s: TenantSession, input: unknown) {
    if (!s.staff)
      throw new HttpError(
        403,
        "OPERATOR_REQUIRED",
        "Configured platform operator access is required.",
      );
    const b = tenantInputSchema.parse(input),
      id = randomUUID(),
      actorId = b.administratorActorId ?? s.actor_id;
    this.requireActor(actorId);
    this.store.transaction(() => {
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
      this.audit(id, null, s.actor_id, "tenant.created", actorId);
    });
    return { id, name: b.name };
  }
  requireActor(actorId: string) {
    if (
      !this.store.get(
        "SELECT actor_id FROM sessions WHERE actor_id=? AND expires>?",
        actorId,
        this.now(),
      )
    )
      throw new HttpError(
        422,
        "ACTOR_NOT_FOUND",
        "Use a current participant identity or a scoped invitation.",
      );
  }
  createWorkspace(tenantId: string, s: TenantSession, input: unknown) {
    this.requireAdmin(tenantId, s.actor_id);
    const b = workspaceInputSchema.parse(input);
    const id = randomUUID();
    this.store.transaction(() => {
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
      this.audit(tenantId, id, s.actor_id, "workspace.created", id);
    });
    return this.access(id, s, "admin");
  }
  setMembership(tenantId: string, s: TenantSession, input: unknown) {
    this.requireAdmin(tenantId, s.actor_id);
    const b = tenantMembershipInputSchema.parse(input);
    this.requireActor(b.actorId);
    this.store.transaction(() => {
      this.store.run(
        "INSERT INTO tenant_memberships VALUES(?,?,?,0) ON CONFLICT(tenant_id,actor_id) DO UPDATE SET role=excluded.role,revoked=0",
        tenantId,
        b.actorId,
        b.role,
      );
      this.audit(tenantId, null, s.actor_id, "membership.granted", b.actorId);
    });
    return b;
  }
  setGrant(workspaceId: string, s: TenantSession, input: unknown) {
    const admin = this.access(workspaceId, s, "admin"),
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
    this.validateDelegatedScope(admin, b.airlines, b.stations);
    this.store.transaction(() => {
      this.writeGrant(workspaceId, b.actorId, b.role, b.airlines, b.stations);
      this.audit(
        admin.tenantId,
        workspaceId,
        s.actor_id,
        "workspace.granted",
        b.actorId,
      );
    });
    return this.access(workspaceId, { actor_id: b.actorId, staff: 0 });
  }
  private validateDelegatedScope(
    administrator: WorkspaceAccess,
    airlines: string[],
    stations: string[],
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
  }
  writeGrant(
    workspaceId: string,
    actorId: string,
    role: WorkspaceRole,
    airlines: string[],
    stations: string[],
  ) {
    this.store.run(
      "INSERT INTO workspace_grants(workspace_id,actor_id,role,airlines,stations) VALUES(?,?,?,?,?) ON CONFLICT(workspace_id,actor_id) DO UPDATE SET role=excluded.role,airlines=excluded.airlines,stations=excluded.stations,version=workspace_grants.version+1,revoked=0",
      workspaceId,
      actorId,
      role,
      JSON.stringify(airlines),
      JSON.stringify(stations),
    );
  }
  revokeWorkspace(workspaceId: string, actorId: string, s: TenantSession) {
    const admin = this.access(workspaceId, s, "admin");
    this.store.transaction(() => {
      this.store.run(
        "UPDATE workspace_grants SET revoked=1,version=version+1 WHERE workspace_id=? AND actor_id=?",
        workspaceId,
        actorId,
      );
      this.audit(
        admin.tenantId,
        workspaceId,
        s.actor_id,
        "workspace.revoked",
        actorId,
      );
    });
  }
  revokeMembership(tenantId: string, actorId: string, s: TenantSession) {
    this.requireAdmin(tenantId, s.actor_id);
    this.store.transaction(() => {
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
      this.audit(tenantId, null, s.actor_id, "membership.revoked", actorId);
    });
  }
  invite(workspaceId: string, s: TenantSession, input: unknown) {
    const admin = this.access(workspaceId, s, "admin"),
      b = workspaceInvitationInputSchema.parse(input);
    this.validateDelegatedScope(admin, b.airlines, b.stations);
    const token = opaque(),
      expires = this.now() + 900000;
    this.store.run(
      "INSERT INTO workspace_invitations VALUES(?,?,?,?,?,?,?,?,0)",
      digest(token),
      admin.tenantId,
      workspaceId,
      s.actor_id,
      b.role,
      JSON.stringify(b.airlines),
      JSON.stringify(b.stations),
      expires,
    );
    this.audit(
      admin.tenantId,
      workspaceId,
      s.actor_id,
      "workspace.invited",
      b.role,
    );
    return {
      token,
      expiresAt: new Date(expires).toISOString(),
      workspaceId,
      role: b.role,
    };
  }
  redeem(s: TenantSession, token: string) {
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
    this.validateDelegatedScope(issuer, airlines, stations);
    this.store.transaction(() => {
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
      );
      this.audit(
        i.tenant_id,
        i.workspace_id,
        s.actor_id,
        "invitation.redeemed",
        i.role,
      );
    });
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
    if (scope.workspace_id !== DEMO_WORKSPACE) {
      const row = this.store.get("SELECT state FROM runs WHERE id=?", runId);
      const state = row ? JSON.parse(row.state) : undefined;
      for (const flight of state?.flights ?? []) {
        const airline = String(flight.displayFlight)
          .replace(/[0-9].*$/, "")
          .trim();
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
    return access;
  }
}
