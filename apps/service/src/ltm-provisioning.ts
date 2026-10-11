import { createHash } from "node:crypto";
import { z } from "zod";
import { rollingTimetableSchema } from "@airline/contracts";
import { grantInputSchema } from "../../../packages/contracts/src/platform.js";
import { labBcbpInputSchema } from "../../../packages/contracts/src/boarding-pass.js";
import type { Store } from "./store.js";
import type { ProductIdentity } from "./product-identity.js";
import type { Tenancy } from "./tenancy.js";
import { SyntheticEnvironments } from "./synthetic-environments.js";
import { manifestFor } from "./integrations/adapters/index.js";

const stations = ["JFK", "BOS", "ORD", "ATL"];
const assignmentSchema = grantInputSchema.omit({ actorId: true }).extend({
  environment: z.enum(["operations", "scenarios"]), participation: z.enum(["observer", "airport-agent", "facilitator"]).optional(),
});
const manifestSchema = z.strictObject({
  version: z.literal(1), key: z.string().regex(/^[a-z0-9][a-z0-9-]{2,79}$/), carrier: z.literal("LTM"), profile: z.literal("ltm-domestic-adults-v1"),
  rollingTimetable: rollingTimetableSchema.optional(),
  referenceTime: z.iso.datetime(), seed: z.number().int().min(0).max(2147483647),
  employees: z.array(z.strictObject({ username: z.string().regex(/^[a-z0-9_.]{3,30}$/), actorId: z.uuid(), expectedRevision: z.number().int().positive(),
    tenantRole: z.enum(["tenant-admin", "member"]), workspaces: z.array(assignmentSchema).max(2) })).min(1).max(16),
});
type Manifest = z.infer<typeof manifestSchema>;
interface Provisioned {
  key: string; digest: string; status: "incomplete" | "complete"; tenantId: string | null;
  workspaces: Record<string, { workspaceId: string; environmentId: string }>;
  employees: { actorId: string; username: string }[]; steps: string[];
  receipts: { step: string; tenantId: string | null; workspaces: Provisioned["workspaces"] }[];
}

/** Offline initial bootstrap. No runtime HTTP route exposes this authority. */
export class LtmProvisioning {
  private readonly environments: SyntheticEnvironments;
  constructor(private readonly store: Store, private readonly tenancy: Tenancy, private readonly identity: ProductIdentity) {
    this.environments = new SyntheticEnvironments(store, tenancy);
    store.db.exec("CREATE TABLE IF NOT EXISTS ltm_provisioning(key TEXT PRIMARY KEY,digest TEXT NOT NULL,manifest TEXT NOT NULL,result TEXT NOT NULL); CREATE TABLE IF NOT EXISTS ltm_provisioning_steps(key TEXT NOT NULL REFERENCES ltm_provisioning(key),step TEXT NOT NULL,receipt TEXT NOT NULL,PRIMARY KEY(key,step)); CREATE TABLE IF NOT EXISTS ltm_provisioning_pending_access(key TEXT NOT NULL REFERENCES ltm_provisioning(key),actor_id TEXT NOT NULL,precondition TEXT NOT NULL,PRIMARY KEY(key,actor_id));");
  }
  private parse(input: unknown): Manifest {
    const manifest = manifestSchema.parse(input);
    const reference = Date.parse(manifest.referenceTime), horizon = reference + 48 * 60 * 60 * 1000;
    if (![reference, horizon].every(time => Number.isFinite(time) && labBcbpInputSchema.shape.flightDate.safeParse(new Date(time).toISOString().slice(0, 10)).success))
      throw new Error("Reference time and its initial 48-hour horizon must fit the declared boarding-pass calendar.");
    if (!manifest.employees.some(employee => employee.tenantRole === "tenant-admin")) throw new Error("Declare a named tenant administrator.");
    const actors = new Set<string>(), usernames = new Set<string>();
    for (const employee of manifest.employees) {
      if (actors.has(employee.actorId) || usernames.has(employee.username)) throw new Error("Declare each named employee once.");
      actors.add(employee.actorId); usernames.add(employee.username);
      const environments = new Set<string>();
      for (const grant of employee.workspaces) {
        if (environments.has(grant.environment)) throw new Error("Declare each employee workspace once.");
        environments.add(grant.environment);
        if (grant.airlines.some(a => a !== "LTM") || grant.stations.some(s => !stations.includes(s))) throw new Error("Employee access must stay inside the LTM pilot scope.");
        const adapter = manifestFor();
        if (grant.capabilities?.some(capability => !adapter.supportedCapabilities.includes(capability) || grant.role === "observer" && capability in adapter.actions))
          throw new Error("Use native capabilities within the declared workspace role.");
        if (grant.participation && (grant.participation !== "observer" && !["airport-agent", "facilitator"].includes(grant.role) || grant.participation === "facilitator" && grant.role !== "facilitator")) throw new Error("Participation cannot exceed workspace authority.");
      }
    }
    return manifest;
  }
  private digest(manifest: Manifest) { return createHash("sha256").update(JSON.stringify(manifest)).digest("hex"); }
  private original(manifest: Manifest) {
    const row = this.store.get("SELECT digest,result FROM ltm_provisioning WHERE key=?", manifest.key);
    if (row && row.digest !== this.digest(manifest)) throw new Error("Provisioning key already binds a different manifest. Review a distinct configuration plan.");
    return row ? JSON.parse(row.result) as Provisioned : undefined;
  }
  private validateAccounts(manifest: Manifest, original?: Provisioned) {
    const administrator = manifest.employees.find(employee => employee.tenantRole === "tenant-admin")!;
    for (const employee of manifest.employees) {
      const completed = original?.steps.includes(`employee:${employee.actorId}`);
      if (completed && employee.actorId !== administrator.actorId) continue;
      const account = this.identity.account(employee.username), current = account && this.identity.namedAccount(account.actorId);
      if (!account || account.actorId !== employee.actorId || !current?.enabled || !completed && current.authorizationRevision !== employee.expectedRevision)
        throw new Error("A named employee identity or account revision changed. Review a fresh exact plan.");
    }
    if (original?.tenantId) this.tenancy.requireAdmin(original.tenantId, administrator.actorId);
  }
  private nativeAccess(result: Provisioned, actorId: string) {
    return JSON.stringify({
      membership: result.tenantId ? this.store.get("SELECT role,revoked FROM tenant_memberships WHERE tenant_id=? AND actor_id=?", result.tenantId, actorId) ?? null : null,
      workspaces: Object.entries(result.workspaces).map(([name, workspace]) => ({ name,
        grant: this.store.get("SELECT role,airlines,stations,capabilities,version,revoked FROM workspace_grants WHERE workspace_id=? AND actor_id=?", workspace.workspaceId, actorId) ?? null,
        participation: this.store.get("SELECT role,revoked,version FROM environment_participations WHERE environment_id=? AND actor_id=?", workspace.environmentId, actorId) ?? null,
      })),
    });
  }
  private validateNativeAccess(manifest: Manifest, result: Provisioned) {
    for (const employee of manifest.employees) {
      if (result.steps.includes(`employee:${employee.actorId}`)) continue;
      const retained = this.store.get("SELECT precondition FROM ltm_provisioning_pending_access WHERE key=? AND actor_id=?", result.key, employee.actorId);
      if (!retained || retained.precondition !== this.nativeAccess(result, employee.actorId))
        throw new Error("Pending employee native access changed or has no retained precondition. Review a fresh exact administration plan.");
    }
  }
  private retainNativeAccess(manifest: Manifest, result: Provisioned) {
    for (const employee of manifest.employees) {
      if (result.steps.includes(`employee:${employee.actorId}`)) continue;
      this.store.run("INSERT INTO ltm_provisioning_pending_access VALUES(?,?,?) ON CONFLICT(key,actor_id) DO UPDATE SET precondition=excluded.precondition", result.key, employee.actorId, this.nativeAccess(result, employee.actorId));
    }
  }
  private effectsComplete(manifest: Manifest, original?: Provisioned) {
    const steps = ["tenant", "workspace:operations", "workspace:scenarios", ...manifest.employees.map(employee => `employee:${employee.actorId}`)];
    return !!original && original.steps.length === steps.length && steps.every(step => original.steps.includes(step));
  }
  plan(input: unknown) {
    const manifest = this.parse(input), original = this.original(manifest);
    if (original?.status !== "complete" && !this.effectsComplete(manifest, original)) {
      this.validateAccounts(manifest, original);
      if (original) this.validateNativeAccess(manifest, original);
    }
    if (!original && this.store.get("SELECT 1 FROM tenants WHERE name='LTM Airlines' LIMIT 1")) throw new Error("LTM Airlines already exists outside this provisioning key. Resolve it through explicit administration.");
    return { key: manifest.key, digest: this.digest(manifest), effectsApplied: false, tenant: { name: "LTM Airlines" }, carrier: manifest.carrier, profile: manifest.profile,
      seed: manifest.seed, referenceTime: manifest.referenceTime, ...(manifest.rollingTimetable ? { rollingTimetable: manifest.rollingTimetable } : {}),
      workspaces: [{ name: "LTM Operations", mode: "demo", lifecycle: "autonomous" }, { name: "LTM Scenarios", mode: "demo", lifecycle: "scenario" }], employees: manifest.employees, original: original ?? null };
  }
  apply(input: unknown, approvedDigest: string, maxSteps = Infinity): Provisioned {
    const manifest = this.parse(input), digest = this.digest(manifest);
    if (approvedDigest !== digest) throw new Error("The approved digest does not match this exact manifest.");
    const original = this.original(manifest);
    if (original?.status === "complete") return original;
    this.plan(manifest);
    const result: Provisioned = original ?? { key: manifest.key, digest, status: "incomplete", tenantId: null, workspaces: {}, employees: manifest.employees.map(e => ({ actorId: e.actorId, username: e.username })), steps: [], receipts: [] };
    if (!original) this.store.transaction(() => {
      this.store.run("INSERT INTO ltm_provisioning VALUES(?,?,?,?)", manifest.key, digest, JSON.stringify(manifest), JSON.stringify(result));
      this.retainNativeAccess(manifest, result);
    });
    const administrator = manifest.employees.find(e => e.tenantRole === "tenant-admin")!;
    const actor = { actor_id: administrator.actorId, staff: 0 };
    let applied = 0;
    const step = (id: string, effect: () => void) => {
      if (result.steps.includes(id) || applied >= maxSteps) return;
      this.validateAccounts(manifest, result);
      this.validateNativeAccess(manifest, result);
      this.store.transaction(() => {
        effect(); result.steps.push(id);
        this.retainNativeAccess(manifest, result);
        const receipt = { step: id, tenantId: result.tenantId, workspaces: structuredClone(result.workspaces) };
        result.receipts.push(receipt);
        this.store.run("INSERT INTO ltm_provisioning_steps VALUES(?,?,?)", manifest.key, id, JSON.stringify(receipt));
        this.store.run("UPDATE ltm_provisioning SET result=? WHERE key=?", JSON.stringify(result), manifest.key);
      });
      applied++;
    };
    step("tenant", () => { result.tenantId = this.tenancy.createTenantAuthorized(actor, { name: "LTM Airlines", administratorActorId: actor.actor_id }, () => actor, "offline-provisioning").id; });
    for (const [name, label, lifecycle] of [["operations", "LTM Operations", "autonomous"], ["scenarios", "LTM Scenarios", "scenario"]] as const) {
      step(`workspace:${name}`, () => {
        const workspace = this.tenancy.createWorkspaceAuthorized(result.tenantId!, actor, { name: label, mode: "demo", airlines: ["LTM"], stations }, () => actor, "offline-provisioning");
        const environment = this.environments.create({ tenantId: result.tenantId!, workspaceId: workspace.id, name: label, lifecycle, carrier: manifest.carrier, profile: manifest.profile, seed: manifest.seed, referenceTime: manifest.referenceTime, desiredClockState: lifecycle === "autonomous" ? "running" : "paused" }, actor);
        if (lifecycle === "autonomous" && manifest.rollingTimetable) this.environments.configureTimetable(environment.id, manifest.rollingTimetable);
        result.workspaces[name] = { workspaceId: workspace.id, environmentId: environment.id };
      });
    }
    for (const employee of manifest.employees) step(`employee:${employee.actorId}`, () => {
      if (employee.actorId !== actor.actor_id) this.tenancy.setMembership(result.tenantId!, actor, { actorId: employee.actorId, role: employee.tenantRole }, () => actor, "offline-provisioning");
      for (const grant of employee.workspaces) {
        const { environment, participation, ...access } = grant, workspace = result.workspaces[environment]!;
        this.tenancy.setGrant(workspace.workspaceId, actor, { ...access, actorId: employee.actorId }, () => actor, "offline-provisioning");
        if (participation) this.environments.setParticipation(workspace.environmentId, employee.actorId, participation, actor);
      }
    });
    if (this.effectsComplete(manifest, result) && applied < maxSteps) {
      result.status = "complete";
      this.store.transaction(() => this.store.run("UPDATE ltm_provisioning SET result=? WHERE key=?", JSON.stringify(result), manifest.key));
    }
    return result;
  }
}
