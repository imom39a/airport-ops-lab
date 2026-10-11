import { commandEnvelopeSchema, receiptSchema, type Role, type Preset, type RollingTimetable } from "@airline/contracts";
import { RollingTimetablePlanner } from "./rolling-timetable.js";
import type { Authority } from "./authority.js";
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
  readonly timetable: RollingTimetablePlanner;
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
    store.db.exec(`CREATE TABLE IF NOT EXISTS environment_lifecycle_policy(
      environment_id TEXT NOT NULL REFERENCES synthetic_environments(id),run_id TEXT PRIMARY KEY REFERENCES runs(id),binding_generation INTEGER NOT NULL,
      revision INTEGER NOT NULL,source_operation_id TEXT,source_sequence INTEGER,diagnostic TEXT,adopted INTEGER NOT NULL);`);
    store.db.exec(`CREATE TABLE IF NOT EXISTS environment_restore_markers(environment_id TEXT PRIMARY KEY REFERENCES synthetic_environments(id),restore_id TEXT NOT NULL,bindings TEXT NOT NULL,created INTEGER NOT NULL,verified_id TEXT);`);
    this.timetable = new RollingTimetablePlanner(store, tenancy, now);
  }
  configureTimetable(environmentId:string,configuration:RollingTimetable) { this.timetable.configure(environmentId,configuration); }
  replenish(runId:string,authority:Authority) { const binding=this.bindingForRun(runId); if(binding){const rolling=this.timetable.configuration(binding.environment.id);if(rolling&&binding.environment.currentRunId===runId&&!binding.environment.maintenance){authority.archives.declare(authority,runId,rolling.pendingWorkLimit);authority.archives.maintain(authority,runId);}this.timetable.replenish(binding.environment,runId,authority);if(rolling&&binding.environment.currentRunId===runId&&!binding.environment.maintenance)authority.archives.declare(authority,runId,rolling.pendingWorkLimit);} }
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
  forWorkspace(workspaceId: string): SyntheticEnvironment | undefined {
    const row = this.store.get("SELECT id FROM synthetic_environments WHERE workspace_id=?", workspaceId);
    return row ? this.environment(row.id) : undefined;
  }
  bindingForRun(runId: string) {
    const row = this.store.get("SELECT environment_id,generation FROM environment_bindings WHERE run_id=?", runId);
    return row ? { environment: this.environment(row.environment_id), generation: row.generation as number, runId } : undefined;
  }
  persistentRun(runId: string) { return this.bindingForRun(runId)?.environment.lifecycle === "autonomous"; }
  retentionProtectedRun(runId:string) { const binding=this.bindingForRun(runId);return binding?.environment.lifecycle==="autonomous"||!!binding?.environment.maintenance; }
  attachAuthority(authority: Authority) {
    this.adoptLegacyControls();
    authority.lifecycle = {
      prepareWork: runId => {const binding=this.bindingForRun(runId);if(binding&&this.timetable.configuration(binding.environment.id)&&binding.environment.currentRunId===runId&&!binding.environment.maintenance)authority.archives.maintain(authority,runId);},
      effectsAllowed: runId => !this.bindingForRun(runId)?.environment.maintenance,
      autonomous: runId => this.persistentRun(runId),
      desired: runId => this.bindingForRun(runId)!.environment.desiredClockState,
      commitControl: (runId, envelope, receipt) => {
        const binding = this.bindingForRun(runId);
        if (binding?.environment.lifecycle === "autonomous" && binding.environment.currentRunId === runId && ["pause", "resume", "step", "advance"].includes(envelope.command)) {
          this.store.run("UPDATE synthetic_environments SET desired_clock_state=? WHERE id=?", envelope.command === "pause" ? "paused" : "running", binding.environment.id);
          if (["step","advance"].includes(envelope.command)) this.store.run("UPDATE synthetic_environments SET desired_clock_state='paused' WHERE id=?",binding.environment.id);
          this.store.run("UPDATE environment_lifecycle_policy SET revision=revision+1,source_operation_id=?,source_sequence=?,diagnostic=NULL WHERE run_id=?",envelope.operationId,receipt.committedCursor.sequence,runId);
        }
      },
    };
  }
  private adoptLegacyControls() {
    for (const row of this.store.all("SELECT b.run_id FROM environment_bindings b JOIN synthetic_environments e ON e.id=b.environment_id WHERE e.lifecycle='autonomous' AND e.current_run_id=b.run_id")) this.adoptLegacyControl(row.run_id);
  }
  private adoptLegacyControl(runId:string) {
    if(this.store.get("SELECT run_id FROM environment_lifecycle_policy WHERE run_id=?",runId))return;
    const binding=this.bindingForRun(runId)!;
    let desired=binding.environment.desiredClockState, latest:{operationId:string;sequence:number;command:string}|undefined, diagnostic:string|null=null;
    try {
      const sequences=new Set<number>();
      for(const row of this.store.all("SELECT envelope,receipt FROM receipts WHERE run_id=?",runId)) {
        const raw=JSON.parse(row.envelope);
        if(!["pause","resume","step","advance"].includes(raw.command))continue;
        const envelope=commandEnvelopeSchema.parse(raw), receipt=receiptSchema.parse(JSON.parse(row.receipt));
        if(receipt.runId!==runId||receipt.operationId!==envelope.operationId||receipt.command!==envelope.command||receipt.committedCursor.runId!==runId||receipt.outcome.status!=="committed"||receipt.committedCursor.sequence<1)throw Error("Invalid retained native clock control.");
        const candidate={operationId:envelope.operationId,sequence:receipt.committedCursor.sequence,command:envelope.command};
        if(sequences.has(candidate.sequence))throw Error("Ambiguous retained native control order.");
        sequences.add(candidate.sequence);
        if(!latest||candidate.sequence>latest.sequence)latest=candidate;
      }
      if(latest)desired=latest.command==="resume"?"running":"paused";
    } catch {desired="paused";diagnostic="Retained clock intent could not be verified. Operations stays paused.";}
    this.store.transaction(()=>{
      this.store.run("UPDATE synthetic_environments SET desired_clock_state=? WHERE id=?",desired,binding.environment.id);
      this.store.run("INSERT INTO environment_lifecycle_policy VALUES(?,?,?,?,?,?,?,?)",binding.environment.id,runId,binding.generation,1,latest?.operationId??null,latest?.sequence??null,diagnostic,this.now());
    });
  }
  health(environmentId: string, runId: string, authority: Authority, schedulerFaulted: boolean) {
    const environment = this.environment(environmentId), binding = this.bindingForRun(runId);
    if (binding?.environment.id !== environmentId) throw new HttpError(409, "ENVIRONMENT_BINDING_REQUIRED", "Inspect the exact selected environment execution.");
    if(authority.metadata(runId).status!=="active"||environment.lifecycle==="autonomous"&&(environment.currentRunId!==runId||environment.generation!==binding.generation))throw new HttpError(409,"ENVIRONMENT_EXECUTION_REPLACED","Select the current exact environment execution for health.");
    const snapshot = authority.snapshot(runId), work = authority.pending(runId), wall = this.now(), simulation = Date.parse(snapshot.clock.simulationTime);
    const departures = snapshot.state.flights.map(flight => Date.parse(flight.estimatedDeparture));
    return {environmentId,workspaceId:environment.workspaceId,runId,bindingGeneration:binding.generation,cursor:snapshot.cursor,
      clock:{basis:"committed-simulation",referenceTime:environment.referenceTime,simulationTime:snapshot.clock.simulationTime,observedWallTime:new Date(wall).toISOString(),simulationMinusWallMs:simulation-wall,desiredState:environment.lifecycle === "autonomous" ? environment.desiredClockState : snapshot.clock.state,effectiveState:environment.maintenance ? "paused" : snapshot.clock.state,speed:snapshot.clock.speed,reason:environment.maintenance ? "Restore maintenance" : this.store.get("SELECT diagnostic FROM environment_lifecycle_policy WHERE run_id=?",runId)?.diagnostic ?? snapshot.clock.reason ?? null},
      maintenance:{active:environment.maintenance,restoreId:this.store.get("SELECT restore_id FROM environment_restore_markers WHERE environment_id=?",environmentId)?.restore_id??null,verificationId:this.store.get("SELECT verified_id FROM environment_restore_markers WHERE environment_id=?",environmentId)?.verified_id??null},
      generation:this.timetable.health(environmentId,runId),
      observedFlights:{latestDeparture:departures.length ? new Date(Math.max(...departures)).toISOString() : null,futureLegs:departures.filter(value=>value>simulation).length},
      work:{pending:work.filter(item=>item.status==="pending").length,blocked:work.filter(item=>item.status==="blocked").length,due:work.filter(item=>item.status!=="done"&&item.status!=="cancelled"&&item.status!=="failed"&&Date.parse(item.retryAt??item.dueTime)<=(item.timeBasis==="wall"?wall:simulation)).length,rejected:this.store.get("SELECT COUNT(*) AS total FROM receipts WHERE run_id=? AND actor_id LIKE 'internal:%' AND json_extract(receipt,'$.outcome.status')='rejected'",runId)!.total},scheduler:{faulted:schedulerFaulted}};
  }
  /** Current participation attenuates native authority. Administrator reads do not enroll. */
  authority(environmentId: string, actor: TenantSession, effect = false) {
    const environment = this.environment(environmentId), access = this.tenancy.access(environment.workspaceId, actor);
    const row = this.store.get<{role: EnvironmentParticipation; version: number}>("SELECT role,version FROM environment_participations WHERE environment_id=? AND actor_id=? AND revoked=0", environmentId, actor.actor_id);
    if (!row && !access.canAdmin) throw new HttpError(403, "ENVIRONMENT_PARTICIPATION_REQUIRED", "Current explicit environment participation is required.");
    const role: Role = !row || row.role === "observer" || access.role === "observer" || access.role === "administrator" ? "observer"
      : row.role === "facilitator" && access.role === "facilitator" ? "facilitator" : "airport-agent";
    if (effect && (role === "observer" || !access.canOperate)) throw new HttpError(403, "ENVIRONMENT_OPERATION_DENIED", "Current environment and workspace operating authority is required.");
    return { environment, role, participation: row?.role ?? null, participationVersion: row?.version ?? 0 };
  }
  stamp(runId: string, actor: TenantSession) {
    const binding = this.bindingForRun(runId);
    if (!binding) return null;
    const admission = this.authority(binding.environment.id, actor);
    return { id: binding.environment.id, name: binding.environment.name, lifecycle: binding.environment.lifecycle, bindingGeneration: binding.generation,
      participationVersion: admission.participationVersion, participation: admission.participation, role: admission.role };
  }
  private bind(environment: SyntheticEnvironment, runId: string) {
    const generation = environment.generation + 1;
    this.store.run("INSERT INTO environment_bindings VALUES(?,?,?,?)", environment.id, generation, runId, this.now());
    this.store.run("UPDATE synthetic_environments SET generation=?,current_run_id=CASE WHEN lifecycle='autonomous' THEN ? ELSE current_run_id END WHERE id=?", generation, runId, environment.id);
    this.tenancy.audit(environment.tenantId, environment.workspaceId, "synthetic-policy", "environment.execution-bound", JSON.stringify({ environmentId: environment.id, generation, runId }));
    return { runId, bindingGeneration: generation };
  }
  private initialise(environment: SyntheticEnvironment, authority: Authority, preset: Preset = "normal") {
    if(environment.maintenance)throw new HttpError(409,"ENVIRONMENT_MAINTENANCE","Verify this restored environment before creating or replacing its execution.");
    const workspace = this.tenancy.workspace(environment.workspaceId);
    const snapshot = authority.createEnvironment({ environmentId: environment.id, carrier: environment.carrier, seed: environment.seed, referenceTime: environment.referenceTime, preset }, state => this.tenancy.assertRunStateScope({ id: workspace.id, airlines: JSON.parse(workspace.airlines), stations: JSON.parse(workspace.stations) }, state));
    this.tenancy.attachRun(snapshot.runId, environment.workspaceId);
    const binding=this.bind(environment,snapshot.runId);
    if(environment.lifecycle==="autonomous"){this.adoptLegacyControl(snapshot.runId);authority.activateAutonomous(snapshot.runId);this.replenish(snapshot.runId,authority);}
    return { snapshot:environment.lifecycle==="autonomous"?authority.snapshot(snapshot.runId):snapshot, ...binding };
  }
  initialiseOperationsEnvironment(environmentId: string, authority: Authority) {
    return this.store.transaction(() => {
      const environment = this.environment(environmentId);
      if (environment.lifecycle !== "autonomous" || environment.currentRunId !== null || environment.generation !== 0) throw new HttpError(409, "ENVIRONMENT_PLAN_CHANGED", "Initialize only the exact unopened Operations environment.");
      return this.initialise(environment, authority);
    });
  }
  initialiseOperations(authority: Authority) {
    for (const row of this.store.all("SELECT id FROM synthetic_environments WHERE lifecycle='autonomous' AND current_run_id IS NULL AND maintenance=0"))
      this.initialiseOperationsEnvironment(row.id, authority);
  }
  createScenario(environmentId: string, actor: TenantSession, authority: Authority, preset: Preset) {
    return this.store.transaction(() => {
      const current = this.authority(environmentId, actor, true);
      if (current.environment.lifecycle !== "scenario" || current.role !== "facilitator") throw new HttpError(403, "SCENARIO_FACILITATOR_REQUIRED", "An explicit Scenario facilitator can create an isolated execution.");
      const result = this.initialise(current.environment, authority, preset);
      this.store.run("INSERT INTO memberships(run_id,actor_id,role) VALUES(?,?,?)", result.runId, actor.actor_id, current.role);
      return result.snapshot;
    });
  }
  replaceOperations(environmentId: string, expectedRunId: string, expectedGeneration: number, actor: TenantSession, authority: Authority) {
    const result = this.store.transaction(() => {
      const environment = this.environment(environmentId);
      this.tenancy.access(environment.workspaceId, actor, "admin");
      if (environment.lifecycle !== "autonomous" || environment.currentRunId !== expectedRunId || environment.generation !== expectedGeneration)
        throw new HttpError(409, "ENVIRONMENT_PLAN_CHANGED", "The planned exact shared execution changed.");
      const next = this.initialise(environment, authority);
      this.store.run("UPDATE runs SET status='replaced',replacement=? WHERE id=? AND status='active'", next.runId, expectedRunId);
      const previous = authority.snapshot(expectedRunId);
      authority.save(expectedRunId, previous.state, { ...previous.clock, state: "paused" }, authority.pending(expectedRunId), "run.replaced", randomUUID(),
        { updates: [], tombstones: [] }, { status: "committed", code: "RUN_REPLACED", message: "Select the shared environment's exact replacement.", details: { replacementRunId: next.runId } });
      return next;
    });
    authority.onCommit(expectedRunId);
    return result;
  }
  select(environmentId: string, actor: TenantSession, runId?: string) {
    return this.store.transaction(() => {
      const admission = this.authority(environmentId, actor), environment = admission.environment;
      const selected = environment.lifecycle === "autonomous" ? environment.currentRunId : runId;
      if (!selected) throw new HttpError(422, "RUN_SELECTION_REQUIRED", "Select an exact isolated Scenario execution.");
      const binding = this.bindingForRun(selected), run = this.store.get("SELECT status FROM runs WHERE id=?", selected);
      if (binding?.environment.id !== environment.id || run?.status !== "active") throw new HttpError(409, "ENVIRONMENT_EXECUTION_REPLACED", "Select the current exact environment execution.");
      if (environment.lifecycle === "scenario" && admission.participation) {
        const existing = this.store.get("SELECT revoked FROM memberships WHERE run_id=? AND actor_id=?", selected, actor.actor_id);
        if (existing?.revoked) throw new HttpError(403, "MEMBERSHIP_REVOKED", "This exact execution assignment was revoked.");
        this.store.run("INSERT INTO memberships(run_id,actor_id,role) VALUES(?,?,?) ON CONFLICT(run_id,actor_id) DO NOTHING", selected, actor.actor_id, admission.role);
      }
      return { environmentId, workspaceId: environment.workspaceId, runId: selected, bindingGeneration: binding.generation, participationVersion: admission.participationVersion, role: admission.role };
    });
  }
  listForActor(actor: TenantSession) {
    return this.store.all("SELECT id FROM synthetic_environments ORDER BY created,rowid").flatMap(row => {
      try { const environment = this.environment(row.id), access = this.tenancy.access(environment.workspaceId, actor);
        const participation = this.participation(environment.id, actor);
        return participation || access.canAdmin ? [{ ...environment, participation: participation ?? null, participationVersion: this.authority(environment.id, actor).participationVersion, executions: this.store.all("SELECT b.run_id AS runId,b.generation AS bindingGeneration,r.status FROM environment_bindings b JOIN runs r ON r.id=b.run_id WHERE b.environment_id=? ORDER BY b.generation DESC", environment.id) }] : [];
      } catch (error) { if (error instanceof HttpError && error.status === 403) return []; throw error; }
    });
  }
}
