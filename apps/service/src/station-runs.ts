import {RunPersistence} from './run-persistence.js';
import { nativeOperatingCarrier } from "@airline/contracts";
import type { OperationalState, Clock } from "@airline/contracts";
import { productStationRunsSchema } from "@airline/contracts";
import { HttpError } from "./auth.js";
import type { SyntheticEnvironments } from "./synthetic-environments.js";
import type { RunRecord } from "./authority.js";
import type { Store } from "./store.js";
import type { CredentialAuthority } from "./credential-authority.js";
import { Tenancy, DEMO_WORKSPACE, type TenantSession } from "./tenancy.js";

/** Canonical emulator reads stay explicit and never expose a passenger snapshot. */
export class StationRuns {
  constructor(private readonly store: Store, private readonly tenancy: Tenancy, private readonly now: () => number, private readonly environments?: SyntheticEnvironments) {}
  private scope(runId: string, actor: TenantSession, workspaceId?: string, credential?: CredentialAuthority) {
    const run = new RunPersistence(this.store).read({kind:'record',id:runId});
    if (!run) throw new HttpError(404, "RUN_NOT_FOUND", "This run was not found.");
    if (run.status !== "active") throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Choose a retained active run. Replaced runs cannot be reused.");
    if (!this.environments?.retentionProtectedRun(runId) && (run.retained_until <= this.now() || run.kind === "visitor" && (this.now() - run.activity >= 3600000 || this.now() - run.created >= 86400000)))
      throw new HttpError(403, "RUN_EXPIRED", "This run has expired.");
    const binding = this.environments?.bindingForRun(runId);
    if (binding) this.environments!.authority(binding.environment.id, actor);
    const access = this.tenancy.runMovementAccess(runId, actor);
    if (access.id === DEMO_WORKSPACE && credential?.reference.realm !== "legacy" || access.mode === "connected" || workspaceId && access.id !== workspaceId)
      throw new HttpError(403, "RUN_SCOPE_REQUIRED", "Choose an explicitly authorized synthetic run in this workspace.");
    if (access.capabilities && !access.capabilities.includes("*") && !access.capabilities.includes("flight.read"))
      throw new HttpError(403, "FLIGHT_READ_REQUIRED", "Station movement reads require flight.read permission.");
    const state: OperationalState = JSON.parse(run.state);
    if (!state.flights.some(flight => (access.airlines.includes("*") || access.airlines.includes(nativeOperatingCarrier(flight))) && (access.stations.includes("*") || access.stations.includes(flight.departureStation) || access.stations.includes(flight.arrivalStation))))
      throw new HttpError(403, "OPERATIONAL_SCOPE_REQUIRED", "This run has no movements in your current airline and station scope.");
    return { run, access };
  }
  authorize(runId: string, credential: CredentialAuthority, workspaceId: string) {
    const actor = credential.current(), current = this.scope(runId, actor, workspaceId, credential);
    const binding = this.environments?.bindingForRun(runId);
    const environmentAccess = binding ? this.environments!.authority(binding.environment.id, actor) : undefined;
    if (!this.store.get("SELECT 1 FROM memberships WHERE run_id=? AND actor_id=? AND revoked=0", runId, actor.actor_id) && !(environmentAccess && (binding!.environment.lifecycle === "autonomous" || environmentAccess.participation === null)))
      throw new HttpError(403, "RUN_SCOPE_REQUIRED", "This credential must be assigned to the exact run.");
    credential.current();
    return current;
  }
  assignObserver(runId: string, actorId: string) {
    return this.store.transaction(() => {
      const { access } = this.scope(runId, { actor_id: actorId, staff: 0 });
      const existing = this.store.get("SELECT role,revoked FROM memberships WHERE run_id=? AND actor_id=?", runId, actorId);
      if (existing && existing.role !== "observer") throw new HttpError(409, "RUN_ROLE_CONFLICT", "This account already has another run role. Observer assignment cannot replace it.");
      if (!existing || existing.revoked) {
        this.store.run("INSERT INTO memberships(run_id,actor_id,role,revoked) VALUES(?,?,'observer',0) ON CONFLICT(run_id,actor_id) DO UPDATE SET revoked=0", runId, actorId);
        this.tenancy.audit(access.tenantId, access.id, "local-operator", "run.observer.assigned", JSON.stringify({ actorId, runId, role: "observer" }));
      }
      return { actorId, runId, tenantId: access.tenantId, workspaceId: access.id, role: "observer" as const };
    });
  }
  list(credential: CredentialAuthority, workspaceId: string) {
    const actor = credential.current();
    const runs = this.store.all<{ run_id: string }>("SELECT DISTINCT r.id AS run_id FROM runs r JOIN run_scopes s ON s.run_id=r.id LEFT JOIN memberships m ON m.run_id=r.id AND m.actor_id=? LEFT JOIN environment_bindings b ON b.run_id=r.id WHERE s.workspace_id=? AND (m.revoked=0 OR b.run_id IS NOT NULL) ORDER BY r.created DESC,r.id LIMIT 200", actor.actor_id, workspaceId).flatMap(({ run_id }) => {
      try {
        const { run } = this.authorize(run_id, credential, workspaceId), clock: Clock = JSON.parse(run.clock);
        return [{ runId: run.id, preset: run.preset, kind: run.kind, clock: { basis: "simulation" as const, time: clock.simulationTime, state: clock.state === "running" ? "running" as const : "paused" as const } }];
      } catch (error) { if (error instanceof HttpError && [403, 404, 409].includes(error.status)) return []; throw error; }
    });
    credential.current();
    return productStationRunsSchema.parse({ contractVersion: 1, workspaceId, runs });
  }
}
