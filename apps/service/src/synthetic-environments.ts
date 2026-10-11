import { randomUUID } from "node:crypto";
import { HttpError } from "./auth.js";
import type { Store } from "./store.js";
import type { Tenancy, TenantSession } from "./tenancy.js";

export type EnvironmentParticipation = "observer" | "airport-agent" | "facilitator";
export interface SyntheticEnvironment {
  id: string; tenantId: string; workspaceId: string; name: string;
  lifecycle: "autonomous" | "scenario"; carrier: string; profile: string;
  seed: number; referenceTime: string; currentRunId: string | null; generation: number;
  desiredClockState: "running" | "paused"; maintenance: boolean;
}

/** Durable environment identity and deliberate participation, separate from membership. */
export class SyntheticEnvironments {
  constructor(readonly store: Store, private readonly tenancy: Tenancy, private readonly now = Date.now) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS synthetic_environments(
      id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL REFERENCES tenants(id),workspace_id TEXT UNIQUE NOT NULL REFERENCES operational_workspaces(id),
      name TEXT NOT NULL,lifecycle TEXT NOT NULL,carrier TEXT NOT NULL,profile TEXT NOT NULL,seed INTEGER NOT NULL,reference_time TEXT NOT NULL,
      current_run_id TEXT REFERENCES runs(id),generation INTEGER NOT NULL DEFAULT 0,desired_clock_state TEXT NOT NULL,maintenance INTEGER NOT NULL DEFAULT 0,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS environment_participations(
      environment_id TEXT NOT NULL REFERENCES synthetic_environments(id),actor_id TEXT NOT NULL,role TEXT NOT NULL,revoked INTEGER NOT NULL DEFAULT 0,version INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY(environment_id,actor_id));
      CREATE TABLE IF NOT EXISTS environment_bindings(
      environment_id TEXT NOT NULL REFERENCES synthetic_environments(id),generation INTEGER NOT NULL,run_id TEXT UNIQUE NOT NULL REFERENCES runs(id),created INTEGER NOT NULL,
      PRIMARY KEY(environment_id,generation));`);
  }
  environment(id: string): SyntheticEnvironment {
    const row = this.store.get("SELECT * FROM synthetic_environments WHERE id=?", id);
    if (!row) throw new HttpError(404, "ENVIRONMENT_NOT_FOUND", "This synthetic environment was not found.");
    return { id: row.id, tenantId: row.tenant_id, workspaceId: row.workspace_id, name: row.name, lifecycle: row.lifecycle, carrier: row.carrier, profile: row.profile,
      seed: row.seed, referenceTime: row.reference_time, currentRunId: row.current_run_id, generation: row.generation, desiredClockState: row.desired_clock_state, maintenance: !!row.maintenance };
  }
  create(input: Omit<SyntheticEnvironment, "id" | "currentRunId" | "generation" | "maintenance">, actor: TenantSession) {
    const workspace = this.tenancy.access(input.workspaceId, actor, "admin");
    if (workspace.tenantId !== input.tenantId || workspace.mode !== "demo" || !workspace.airlines.includes(input.carrier))
      throw new HttpError(422, "ENVIRONMENT_SCOPE_INVALID", "Use the declared carrier inside a synthetic demo workspace.");
    const id = randomUUID();
    this.store.transaction(() => {
      this.tenancy.access(input.workspaceId, actor, "admin");
      this.store.run("INSERT INTO synthetic_environments(id,tenant_id,workspace_id,name,lifecycle,carrier,profile,seed,reference_time,desired_clock_state,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        id, input.tenantId, input.workspaceId, input.name, input.lifecycle, input.carrier, input.profile, input.seed, input.referenceTime, input.desiredClockState, this.now());
      this.tenancy.audit(input.tenantId, input.workspaceId, "offline-provisioning", "environment.created", id);
    });
    return this.environment(id);
  }
  setParticipation(environmentId: string, actorId: string, role: EnvironmentParticipation, administrator: TenantSession, revoked = false) {
    const environment = this.environment(environmentId);
    this.tenancy.access(environment.workspaceId, administrator, "admin");
    this.tenancy.requireActor(actorId);
    if (!revoked) {
      const access = this.tenancy.access(environment.workspaceId, { actor_id: actorId, staff: 0 });
      if (role !== "observer" && !access.canOperate || role === "facilitator" && access.role !== "facilitator")
        throw new HttpError(422, "ENVIRONMENT_PARTICIPATION_INVALID", "Participation cannot exceed the employee's current workspace role.");
    }
    this.store.transaction(() => {
      this.tenancy.access(environment.workspaceId, administrator, "admin");
      this.store.run("INSERT INTO environment_participations(environment_id,actor_id,role,revoked) VALUES(?,?,?,?) ON CONFLICT(environment_id,actor_id) DO UPDATE SET role=excluded.role,revoked=excluded.revoked,version=environment_participations.version+1", environmentId, actorId, role, revoked ? 1 : 0);
      this.tenancy.audit(environment.tenantId, environment.workspaceId, administrator.actor_id, revoked ? "environment.participation-revoked" : "environment.participation-granted", actorId);
    });
  }
  participation(environmentId: string, actor: TenantSession): EnvironmentParticipation | undefined {
    const environment = this.environment(environmentId);
    this.tenancy.access(environment.workspaceId, actor);
    return this.store.get("SELECT role FROM environment_participations WHERE environment_id=? AND actor_id=? AND revoked=0", environmentId, actor.actor_id)?.role;
  }
  listForActor(actor: TenantSession) {
    return this.store.all("SELECT id FROM synthetic_environments ORDER BY created,rowid").flatMap(row => {
      try { const environment = this.environment(row.id), access = this.tenancy.access(environment.workspaceId, actor);
        const participation = this.participation(environment.id, actor);
        return participation || access.canAdmin ? [{ ...environment, participation: participation ?? null }] : [];
      } catch (error) { if (error instanceof HttpError && error.status === 403) return []; throw error; }
    });
  }
}
