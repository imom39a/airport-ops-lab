import { manifestFor } from "./integrations/adapters/index.js";
import { randomUUID } from "node:crypto";
import { commitFlightPreview } from "@airline/domain";
import { OperationalAttribution } from "./operational-attribution.js";
import { FULL_RUN_READ_CAPABILITIES, delegatedHoldCommandSchema, presetSchema, type OperationalState, type Preset, type Role, type CommandEnvelope, type Receipt, type ClientAttribution, type DelegatedHoldCommandEnvelope } from "@airline/contracts";
import { Authority } from "./authority.js";
import { digest, HttpError } from "./auth.js";
import type { CredentialAuthority } from "./credential-authority.js";
import { IntegrationRuntime } from "./integrations/runtime.js";
import { Store } from "./store.js";
import { Tenancy, DEMO_WORKSPACE, type WorkspaceAccess } from "./tenancy.js";
import { seedTraining, trainingComparison, type TrainingImport } from "./training.js";
import { SyntheticEnvironments } from "./synthetic-environments.js";
import { workspaceReadContext } from "./workspace-read-context.js";

const blankChanges = () => ({ updates: [], tombstones: [] });

/** One run authority. Route adapters supply their real captured credential realm. */
export class OperatingApplication {
  constructor(
    private readonly store: Store,
    private readonly authority: Authority,
    private readonly tenancy: Tenancy,
    private readonly integrations: IntegrationRuntime,
    private readonly now: () => number,
    private readonly attribution: OperationalAttribution,
    readonly environments: SyntheticEnvironments,
    private readonly initialisePublicNormal?: (state: OperationalState) => OperationalState,
  ) {}

  workspace(credential: CredentialAuthority, workspaceId: string, action: "read" | "operate" = "read") {
    if (credential.reference.realm === "product" && workspaceId === DEMO_WORKSPACE)
      throw new HttpError(403, "WORKSPACE_SCOPE_REQUIRED", "Select your explicitly granted workspace.");
    const access = this.tenancy.access(workspaceId, credential.current(), action);
    if (credential.reference.realm === "product") this.requireFullRead(access);
    return access;
  }

  private requireFullRead(access: WorkspaceAccess) {
    if (FULL_RUN_READ_CAPABILITIES.some(capability => !access.capabilities?.includes(capability)))
      throw new HttpError(403, "FULL_RUN_READ_REQUIRED", "Your current grant does not include the complete operating view.");
  }

  membership(credential: CredentialAuthority, runId: string, movementsOnly = false): Role {
    const actor = credential.current(), run = this.authority.metadata(runId);
    const binding = this.environments.bindingForRun(runId);
    if (!this.environments.retentionProtectedRun(runId) && run.status === "active" &&
        ((run.kind === "visitor" && (this.now() - run.activity >= 3600000 || this.now() - run.created >= 86400000)) ||
         (run.kind === "staff" && run.retained_until <= this.now()))) {
      this.store.run("UPDATE runs SET status=? WHERE id=?", "expired", runId);
      run.status = "expired";
    }
    if (run.status === "expired" || !this.environments.retentionProtectedRun(runId) && run.retained_until <= this.now())
      throw new HttpError(403, "RUN_EXPIRED", "This run has expired.");
    const member = this.store.get<{role: Role}>("SELECT role FROM memberships WHERE run_id=? AND actor_id=? AND revoked=0", runId, actor.actor_id);
    const environmentAccess = binding ? this.environments.authority(binding.environment.id, actor) : undefined;
    if (!member && !(environmentAccess && (binding!.environment.lifecycle === "autonomous" || environmentAccess.participation === null)))
      throw new HttpError(403, "RUN_SCOPE_REQUIRED", "Join this run before opening it.");
    const access = movementsOnly ? this.tenancy.runMovementAccess(runId, actor) : this.tenancy.runAccess(runId, actor);
    if (credential.reference.realm === "product" && !movementsOnly) this.requireFullRead(access);
    if (environmentAccess) {
      if (member?.role === "observer") return "observer";
      return environmentAccess.role;
    }
    if (access.id !== DEMO_WORKSPACE) {
      if (access.role === "observer" || access.role === "administrator") return "observer";
      if (access.role === "airport-agent" && member!.role === "facilitator") return "airport-agent";
    }
    return member!.role;
  }

  integrationContext(credential: CredentialAuthority, workspaceId: string) {
    const current = () => this.workspace(credential, workspaceId);
    return workspaceReadContext(current(), current);
  }

  create(credential: CredentialAuthority, input: Record<string, unknown>) {
    const preset = presetSchema.parse(input.preset ?? "normal");
    if (input.kind !== undefined && input.kind !== "visitor" && input.kind !== "staff")
      throw new HttpError(400, "INVALID_RUN_KIND", "Choose a visitor or staff run.");
    const named = credential.reference.realm === "product";
    if (named && (typeof input.workspaceId !== "string" || input.kind !== "staff"))
      throw new HttpError(403, "WORKSPACE_SCOPE_REQUIRED", "Named run creation requires an explicit nonpublic staff workspace.");
    const kind = input.kind === "staff" ? "staff" : "visitor";
    if (preset === "empty-lab" && kind !== "staff")
      throw new HttpError(403, "FORBIDDEN", "Empty lab requires a staff run.");
    const workspaceId = String(input.workspaceId ?? DEMO_WORKSPACE);
    const current = () => {
      const actor = credential.current(), access = this.workspace(credential, workspaceId, "operate");
      if (named && access.role !== "facilitator")
        throw new HttpError(403, "FACILITATOR_REQUIRED", "An explicit current facilitator grant is required.");
      if ((kind === "staff" || preset === "empty-lab") && !actor.staff && workspaceId === DEMO_WORKSPACE)
        throw new HttpError(403, "FORBIDDEN", "Staff sign-in is required.");
      if (access.mode === "connected")
        throw new HttpError(422, "CONNECTED_RUN_UNAVAILABLE", "Connected workspaces use their configured source instead of a synthetic run.");
      return { actor, access };
    };
    const { access } = current();
    let imported: Omit<TrainingImport, "syntheticFlightId"> | undefined;
    if (access.mode === "training") {
      if (typeof input.importRecordId !== "string")
        throw new HttpError(422, "TRAINING_IMPORT_REQUIRED", "Select an authorized source flight snapshot for training.");
      const capture = this.integrations.captureTrainingFlight(this.integrationContext(credential, workspaceId), input.importRecordId);
      imported = { importedFlight: capture.record, sourceGeneration: capture.generation };
    } else if (input.importRecordId !== undefined) {
      throw new HttpError(422, "TRAINING_MODE_REQUIRED", "Flight imports belong to training workspaces.");
    }
    return this.store.transaction(() => {
      const { actor } = current();
      if (kind === "visitor") {
        this.store.run("UPDATE runs SET status=? WHERE kind=? AND status=? AND (activity<=? OR created<=?)",
          "expired", "visitor", "active", this.now() - 3600000, this.now() - 86400000);
        const active = this.store.get("SELECT COUNT(*) AS n FROM memberships m JOIN runs r ON r.id=m.run_id WHERE m.actor_id=? AND r.kind=? AND r.status=?", actor.actor_id, "visitor", "active")!.n;
        const global = this.store.get("SELECT COUNT(*) AS n FROM runs WHERE kind=? AND status=?", "visitor", "active")!.n;
        const hourly = this.store.get("SELECT COUNT(*) AS n FROM admissions WHERE admission_key=? AND created>?", digest(actor.actor_id), this.now() - 3600000)!.n;
        if (active >= 1 || global >= 20 || hourly >= 5)
          throw new HttpError(429, "RUN_LIMIT_REACHED", "The visitor run limit has been reached.", { retryAfterSeconds: 3600 });
        this.store.run("INSERT INTO admissions VALUES(?,?)", digest(actor.actor_id), this.now());
      }
      const environment = this.environments.forWorkspace(workspaceId);
      if (environment) {
        if (!named || environment.lifecycle !== "scenario") throw new HttpError(409, "ENVIRONMENT_SELECTION_REQUIRED", "Open the shared environment instead of creating an independent run.");
        return this.environments.createScenario(environment.id, actor, this.authority, preset);
      }
      return this.createScoped(preset, kind, credential, workspaceId, imported);
    });
  }

  createScoped(preset: Preset, kind: "visitor" | "staff", credential: CredentialAuthority, workspaceId: string, imported?: Omit<TrainingImport, "syntheticFlightId">) {
    const actor = credential.current();
    const snapshot = this.authority.create(preset, kind, actor.actor_id, state => {
      const initial = imported ? seedTraining(state, imported.importedFlight)
        : { state: this.initialisePublicNormal && preset === "normal" ? this.initialisePublicNormal(state) : state };
      // Validate generated/imported whole-flight scope before Authority inserts any run rows.
      this.tenancy.assertRunStateScope(this.workspace(credential, workspaceId, "operate"), initial.state);
      return initial;
    });
    this.tenancy.attachRun(snapshot.runId, workspaceId);
    if (imported) this.store.run("INSERT INTO training_imports VALUES(?,?)", snapshot.runId, JSON.stringify({ ...imported, syntheticFlightId: snapshot.state.flights[0]!.id }));
    this.tenancy.runAccess(snapshot.runId, credential.current(), true);
    return snapshot;
  }

  scopeStamp(credential: CredentialAuthority, runId: string) {
    const role=this.membership(credential,runId),access=this.tenancy.runAccess(runId,credential.current());
    const generation=access.mode==="demo"?0:this.integrations.getSourceContext(access.id).generation;
    return JSON.stringify([credential.reference.realm,credential.reference.actorId,credential.reference.id,access.id,access.visibilityVersion,access.role,access.airlines,access.stations,access.capabilities,generation,role,this.environments.stamp(runId,credential.current())]);
  }

  context(credential: CredentialAuthority, runId: string) {
    const runRole = this.membership(credential, runId);
    const access = this.tenancy.runAccess(runId, credential.current());
    const row = this.store.get("SELECT value FROM training_imports WHERE run_id=?", runId);
    let training;
    if (row) {
      const imported = JSON.parse(row.value) as TrainingImport;
      const overlay = this.integrations.snapshot(this.integrationContext(credential, access.id));
      const currentExternalFlight = overlay.records.find(record => record.id === imported.importedFlight.id) ?? null;
      training = { ...imported, currentExternalFlight, overlayReady: overlay.ready,
        comparison: trainingComparison(imported, currentExternalFlight, this.authority.snapshot(runId).state) };
    }
    credential.current();
    return { ...access, workspaceId: access.id, sourceGeneration: access.mode === "demo" ? 0 : this.integrations.getSourceContext(access.id).generation,
      runRole, ...(this.environments.stamp(runId, credential.current()) ? { environment: this.environments.stamp(runId, credential.current()) } : {}), ...(training ? { training } : {}) };
  }

  list(credential: CredentialAuthority, workspaceId: string) {
    this.workspace(credential,workspaceId);
    const actor=credential.current();
    return {runs:this.store.all("SELECT DISTINCT r.id AS runId,r.preset,r.status,r.created FROM runs r JOIN run_scopes w ON w.run_id=r.id LEFT JOIN memberships m ON m.run_id=r.id AND m.actor_id=? LEFT JOIN environment_bindings b ON b.run_id=r.id WHERE w.workspace_id=? AND (m.revoked=0 OR b.run_id IS NOT NULL) AND r.status IN ('active','replaced') ORDER BY r.created DESC,r.id",actor.actor_id,workspaceId).flatMap(row=>{
      try {const role=this.membership(credential,row.runId);return [{runId:row.runId,preset:row.preset,status:row.status,role,createdAt:new Date(row.created).toISOString()}];}
      catch(error){if(error instanceof HttpError&&error.status===403)return [];throw error;}
    })};
  }

  members(credential: CredentialAuthority, runId: string) {
    if (this.membership(credential, runId) !== "facilitator")
      throw new HttpError(403, "FACILITATOR_REQUIRED", "Only a current run facilitator can inspect its members.");
    const access = this.tenancy.runAccess(runId, credential.current());
    const rows = this.store.all("SELECT actor_id AS actorId,role,revoked FROM memberships WHERE run_id=? ORDER BY actor_id LIMIT 1001", runId);
    if (rows.length > 1000) throw new HttpError(503, "RUN_MEMBERS_UNAVAILABLE", "This run has too many members for the bounded Lab view.");
    return { runId, workspaceId: access.id, members: rows.map(row => ({ actorId: row.actorId as string, role: row.role as Role, revoked: row.revoked === 1 })) };
  }

  redeem(credential: CredentialAuthority, token: string) {
    const invitation=this.store.get("SELECT * FROM invitations WHERE token_hash=?",digest(token));
    if(!invitation||invitation.used||invitation.expires<=this.now()) throw new HttpError(422,"INVITATION_INVALID","The invitation expired or was already used.");
    const access=this.tenancy.runAccess(invitation.run_id,credential.current());
    if(credential.reference.realm==="product") this.requireFullRead(access);
    const run=this.authority.metadata(invitation.run_id);
    if(run.status!=="active"||!this.environments.retentionProtectedRun(run.id)&&run.retained_until<=this.now())throw new HttpError(409,"RUN_REPLACED","Request an invitation for the current run.");
    const binding = this.environments.bindingForRun(run.id);
    if (binding) this.environments.authority(binding.environment.id, credential.current());
    this.store.transaction(()=>{const actor=credential.current();this.store.run("UPDATE invitations SET used=1 WHERE token_hash=?",invitation.token_hash);this.store.run("INSERT INTO memberships(run_id,actor_id,role) VALUES(?,?,?) ON CONFLICT(run_id,actor_id) DO UPDATE SET role=excluded.role,revoked=0",run.id,actor.actor_id,invitation.role);});
    const role=this.membership(credential,run.id);
    return {runId:run.id,role,snapshot:this.snapshot(credential,run.id)};
  }

  original(credential: CredentialAuthority, runId: string, operationId: string) {
    this.membership(credential,runId);
    const actor=credential.current(),access=this.tenancy.runAccess(runId,actor);
    const receipt=this.authority.lookup(runId,actor.actor_id,operationId);
    const original=this.store.get("SELECT envelope FROM receipts WHERE run_id=? AND actor_id=? AND operation_id=?",runId,actor.actor_id,operationId)??this.store.get("SELECT envelope FROM intents WHERE run_id=? AND actor_id=? AND operation_id=?",runId,actor.actor_id,operationId);
    if(!receipt||!original)throw new HttpError(404,"OPERATION_NOT_FOUND","This original has no recorded outcome. Its absence does not prove no effect.");
    const archived=this.authority.archives.target(runId,JSON.parse(original.envelope));if(archived)this.tenancy.assertRunStateScope(access,archived);
    this.tenancy.assertRunStateScope(access, { flights: this.authority.archives.receiptFlights(runId, JSON.parse(original.envelope), receipt) });
    credential.current();return {actorId:actor.actor_id,workspaceId:access.id,runId,envelope:JSON.parse(original.envelope),receipt,clientAttribution:this.attribution.read("simulator",runId,actor.actor_id,operationId)?.clientAttribution??null};
  }

  /** Routine history projection never changes the retained original receipt. */
  readState(credential: CredentialAuthority, runId: string, state: OperationalState) {
    const access = this.tenancy.runAccess(runId, credential.current());
    this.tenancy.assertRunStateScope(access, state);
    return { ...state, audit: state.audit.filter(audit => {
      const row = this.store.get("SELECT envelope,receipt FROM receipts WHERE run_id=? AND actor_id=? AND operation_id=?", runId, audit.actorId, audit.operationId);
      if (!row) return true;
      const flights = this.authority.archives.receiptFlights(runId, JSON.parse(row.envelope), JSON.parse(row.receipt));
      if (flights.some(flight => this.authority.archives.historyFlight(runId, flight.id)?.visible === false)) return false;
      try {
        this.tenancy.assertRunStateScope(access, { flights });
        return true;
      } catch (error) {
        if (error instanceof HttpError && error.status === 403) return false;
        throw error;
      }
    }) };
  }
  snapshot(credential: CredentialAuthority, runId: string) {
    this.membership(credential, runId);
    const snapshot = this.authority.snapshot(runId);
    return { ...snapshot, state: this.readState(credential, runId, snapshot.state) };
  }
  currentAccess(credential: CredentialAuthority, runId: string, active = false) {
    const role = this.membership(credential, runId);
    if (active && this.authority.metadata(runId).status !== "active")
      throw new HttpError(409, "RUN_REPLACED", "This run was reset. Join its replacement before making changes.");
    if(active)this.authority.assertEffect(runId);
    return role;
  }

  /** Named domain policy subject, separate from the effect's agent actor. */
  delegatedAccess(ownerActorId: string, workspaceId: string, runId: string, effect = false, originalState?: Pick<OperationalState, "flights">) {
    const run = this.authority.metadata(runId);
    if ((effect || !this.environments.bindingForRun(runId)) && run.status !== "active" || !this.environments.retentionProtectedRun(runId) && run.retained_until <= this.now())
      throw new HttpError(409, "RUN_REPLACED", "The delegated run is no longer active.");
    const member = this.store.get<{ role: Role }>("SELECT role FROM memberships WHERE run_id=? AND actor_id=? AND revoked=0", runId, ownerActorId);
    const binding = this.environments.bindingForRun(runId), environmentAccess = binding ? this.environments.authority(binding.environment.id, { actor_id: ownerActorId, staff: 0 }, effect) : undefined;
    if (!member && !(environmentAccess && binding!.environment.lifecycle === "autonomous")) throw new HttpError(403, "RUN_SCOPE_REQUIRED", "Current human run membership is required.");
    // Tenancy's principal fields are policy inputs, not a session or agent identity.
    const access = this.tenancy.runAccess(runId, { actor_id: ownerActorId, staff: 0 }, effect);
    if (access.id !== workspaceId || access.id === DEMO_WORKSPACE || access.mode === "connected")
      throw new HttpError(403, "AGENT_SCOPE_REQUIRED", "Select the exact named synthetic workspace.");
    this.requireFullRead(access);
    if (originalState) this.tenancy.assertRunStateScope(access, originalState);
    const role: Role = environmentAccess?.role ?? (access.role === "observer" || access.role === "administrator" ? "observer"
      : access.role === "airport-agent" && member!.role === "facilitator" ? "airport-agent" : member!.role);
    if (effect && (!access.canOperate || !["airport-agent", "facilitator"].includes(role)))
      throw new HttpError(403, "AGENT_AUTHORITY_DENIED", "Current airport operating authority is required.");
    return { access, role, sourceGeneration: access.mode === "demo" ? 0 : this.integrations.getSourceContext(access.id).generation, environment: this.environments.stamp(runId, { actor_id: ownerActorId, staff: 0 }) };
  }

  /** Serialize with ordinary operations. No protected effect occurs during preparation. */
  async prepareDelegated<T>(runId: string, prepare: () => Promise<T>): Promise<T> {
    return this.authority.queue(runId, async () => {
      await this.authority.settle(runId, this.authority.currentTarget(runId));
      return prepare();
    });
  }

  /** The shared broker surrounds this synchronous call with action/decision accounting. */
  commitDelegatedHold(ownerActorId: string, workspaceId: string, runId: string, input: DelegatedHoldCommandEnvelope, finalWitness: () => void): Receipt {
    const envelope = delegatedHoldCommandSchema.parse(input);
    if (envelope.executionContext.attribution.delegatorActorId !== ownerActorId)
      throw new HttpError(403, "AGENT_AUTHORITY_DENIED", "This effect belongs to another human mandate.");
    return this.store.transaction(() => {
      finalWitness();
      const { role } = this.delegatedAccess(ownerActorId, workspaceId, runId, true);
      const existing = this.authority.existing(runId, envelope.executionContext.attribution.agentActorId, envelope);
      if (existing) return existing;
      return this.authority.operationalDelegatedHold(runId, envelope.executionContext.attribution.agentActorId, role, envelope, finalWitness);
    });
  }

  delegatedOriginal(runId: string, agentActorId: string, operationId: string) {
    const row = this.store.get<{ envelope: string; receipt: string }>("SELECT envelope,receipt FROM receipts WHERE run_id=? AND actor_id=? AND operation_id=?", runId, agentActorId, operationId);
    if (!row) return undefined;
    const envelope = delegatedHoldCommandSchema.parse(JSON.parse(row.envelope));
    if (envelope.executionContext.attribution.agentActorId !== agentActorId)
      throw new HttpError(409, "ORIGINAL_MISMATCH", "The delegated original principal differs.");
    return { envelope, receipt: JSON.parse(row.receipt) as Receipt };
  }

  saveNaming(runId: string, credential: CredentialAuthority, envelope: CommandEnvelope, clientAttribution: ClientAttribution | null) {
    if (!clientAttribution) return;
    const s=credential.current(), access=this.tenancy.runAccess(runId,s,true);
    if (clientAttribution.tenantId!==access.tenantId) throw new HttpError(403,"TENANT_SCOPE_REQUIRED","The original client naming belongs to another tenant.");
    if (!this.store.get("SELECT id FROM workstations WHERE id=? AND run_id=? AND actor_id=?",envelope.workstationId,runId,s.actor_id)) throw new HttpError(403,"WORKSTATION_REQUIRED","Register this workstation before acting.");
    if (clientAttribution.station!==this.authority.snapshot(runId).state.workstations.find(item=>item.id===envelope.workstationId)?.station) throw new HttpError(409,"CLIENT_STATION_CHANGED","Register an operating context at this client's current station.");
    this.attribution.save("simulator",runId,{contractVersion:1,operationId:envelope.operationId,tenantId:access.tenantId,workspaceId:access.id,runId,actorId:s.actor_id,workstationId:envelope.workstationId,clientAttribution});
  }
  async command(runId: string, credential: CredentialAuthority, e: CommandEnvelope, naming: () => ClientAttribution | null = () => null, revalidate: () => Promise<unknown> = async () => {}) {
    const s = credential.current();
    let role = this.currentAccess(credential, runId);
    return this.authority.queue(runId, async () => {
      await revalidate();
      role = this.currentAccess(credential, runId);
      const archived=this.authority.archives.target(runId,e);
      if(archived)this.tenancy.assertRunStateScope(this.tenancy.runAccess(runId,credential.current()),archived);
      const old = this.authority.existing(runId, s.actor_id, e);
      if (old) {
        this.tenancy.assertRunStateScope(this.tenancy.runAccess(runId, credential.current()), { flights: this.authority.archives.receiptFlights(runId, e, old) });
        return old;
      }
      if(archived)throw new HttpError(409,"ARCHIVED_FLIGHT_READ_ONLY","This dated flight was retired; recover an unchanged original or service a resident flight.");
      const r = this.authority.metadata(runId);
      if (r.status === "replaced")
        throw new HttpError(
          409,
          "RUN_REPLACED",
          "This run was reset. Explicitly join its replacement.",
          { replacementRunId: r.replacement },
        );
      const ws = this.store.get(
        "SELECT * FROM workstations WHERE id=? AND run_id=? AND actor_id=?",
        e.workstationId,
        runId,
        s.actor_id,
      );
      if (!ws)
        throw new HttpError(
          403,
          "WORKSTATION_REQUIRED",
          "Register this workstation before acting.",
        );
      const controls = [
        "pause",
        "resume",
        "setSpeed",
        "step",
        "advance",
        "reset",
      ];
      const staff = [
        "addFlight",
        "changeGate",
        "delayFlight",
        "changeGateAndDelay",
        "observeFlightMovement",
        "resolveRampWork",
        "failNextOutput",
        "delayLiveDelivery",
        "loseNextReply",
        "expireHistory",
      ];
      const authorize = (effectiveRole: Role) => {
        const access=this.tenancy.runAccess(runId, credential.current(), true);
        const capabilities:Record<string,string>={checkIn:"acceptance.checkIn",boardPassenger:"boarding.board",changeGate:"flight.setGate",changeGateAndDelay:"flight.setGate",resolveRampWork:"operation.lookup"};
        if(e.command==="resolveRampWork") {
          const state=this.authority.snapshot(runId).state,flight=state.flights.find(f=>f.id===e.payload.flightLegId);if(!flight)throw new HttpError(404,"FLIGHT_NOT_FOUND","Choose a resident dated flight.");
          this.tenancy.assertRunStateScope(access,this.authority.archives.partition(state,flight.id));
          if(!access.stations.includes("*")&&!access.stations.includes(flight.arrivalStation))throw new HttpError(403,"STATION_SCOPE_REQUIRED","Current arrival station authority is required for ramp resolution.");
        }
        const capability=capabilities[e.command];
        if(capability&&access.capabilities){const action=manifestFor().actions[capability];if(!access.capabilities.includes(capability)||action?.requires.some(required=>!access.capabilities!.includes(required))) throw new HttpError(403,"ACTION_CAPABILITY_REQUIRED","Your current grant does not include this action and its mandatory reads.",{effectStage:"pre-effect"});}
        if (effectiveRole === "observer")
          throw new HttpError(403, "FORBIDDEN", "Observers can read this run.");
        if (
          (controls.includes(e.command) &&
            !["facilitator", "visitor-agent"].includes(effectiveRole)) ||
          (staff.includes(e.command) && effectiveRole !== "facilitator")
        )
          throw new HttpError(
            403,
            "FORBIDDEN",
            "Your run role does not allow this action.",
          );
        if (["completePrintJob", "observeBagLoaded"].includes(e.command))
          throw new HttpError(
            403,
            "FORBIDDEN",
            "This observation belongs to a virtual device.",
          );
      };
      authorize(role);
      await this.authority.settle(runId, this.authority.currentTarget(runId));
      // Settlement yields to IO. A still-valid session may now hold a weaker grant.
      await revalidate();
      role = this.currentAccess(credential, runId, true);
      authorize(role);
      const admit = () => this.saveNaming(runId, credential, e, naming());
      if (controls.includes(e.command) && e.command !== "reset")
        return this.authority.clockControl(runId, s.actor_id, role, e, admit);
      if (e.command === "reset" && this.environments.persistentRun(runId)) throw new HttpError(409, "ENVIRONMENT_RESET_DENIED", "Shared Operations replacement requires an exact controlled environment plan.");
      if (e.command === "reset") {
        const preset = (e.payload as any).preset ?? r.preset;
        if (preset === "empty-lab" && role !== "facilitator")
          throw new HttpError(
            403,
            "FORBIDDEN",
            "Empty lab is available to staff.",
          );
        const receipt = this.store.transaction(() => {
          if (r.kind === "visitor") {
            const admission = digest(s.actor_id);
            const hourly = this.store.get(
              "SELECT COUNT(*) AS n FROM admissions WHERE admission_key=? AND created>?",
              admission,
              this.now() - 3600000,
            )!.n;
            if (hourly >= 5)
              throw new HttpError(
                429,
                "RUN_LIMIT_REACHED",
                "The visitor creation limit has been reached.",
                { retryAfterSeconds: 3600 },
              );
            this.store.run("INSERT INTO admissions VALUES(?,?)", admission, this.now());
          }
          const scope = this.tenancy.runAccess(runId, s, true);
          const importedRow = this.store.get(
            "SELECT value FROM training_imports WHERE run_id=?",
            runId,
          );
          const environment = this.environments.bindingForRun(runId)?.environment;
          const next = environment ? this.environments.createScenario(environment.id, credential.current(), this.authority, preset)
            : this.createScoped(preset, r.kind, credential, scope.id, importedRow ? JSON.parse(importedRow.value) : undefined);
          this.store.run(
            "UPDATE runs SET status=?,replacement=?,retained_until=? WHERE id=?",
            "replaced",
            next.runId,
            r.kind === "staff" ? r.retained_until : this.now() + 3600000,
            runId,
          );
          const snap = this.authority.snapshot(runId);
          const value: Receipt = {
            schemaVersion: 1,
            runId,
            operationId: e.operationId,
            command: e.command,
            outcome: {
              status: "committed",
              code: "RUN_REPLACED",
              message: "A fresh run is ready. Join it explicitly.",
              details: { replacementRunId: next.runId, snapshot: next },
            },
            changes: blankChanges(),
            committedCursor: snap.cursor,
            simulationTime: snap.clock.simulationTime,
            wallTime: new Date(this.now()).toISOString(),
          };
          this.authority.save(
            runId,
            snap.state,
            { ...snap.clock, state: "paused" },
            this.authority.pending(runId),
            "run.replaced",
            e.operationId,
            blankChanges(),
            // The owner receipt may include its new snapshot. Old subscribers
            // receive only the fencing fact until they explicitly rejoin.
            {
              ...value.outcome,
              details: { replacementRunId: next.runId },
            },
            { actorId: s.actor_id, envelope: e, value, admit },
          );
          return value;
        });
        this.authority.onCommit(runId);
        return receipt;
      }
      if (
        ["delayLiveDelivery", "loseNextReply", "expireHistory"].includes(
          e.command,
        )
      ) {
        const receipt = this.store.transaction(() => {
          const target = (e.payload as any).workstationId;
          if (
            target &&
            !this.store.get(
              "SELECT id FROM workstations WHERE id=? AND run_id=?",
              target,
              runId,
            )
          )
            throw new HttpError(
              422,
              "WORKSTATION_NOT_FOUND",
              "Choose a workstation in this run.",
            );
          if (e.command === "delayLiveDelivery")
            this.store.run(
              "UPDATE workstations SET fault_delay=? WHERE id=?",
              (e.payload as any).delayMs,
              target,
            );
          if (e.command === "loseNextReply")
            this.store.run(
              "UPDATE workstations SET lose_reply=1 WHERE id=?",
              target,
            );
          if (e.command === "expireHistory")
            this.store.run("DELETE FROM journal WHERE run_id=?", runId);
          const snap = this.authority.snapshot(runId);
          const receipt: Receipt = {
            schemaVersion: 1,
            runId,
            operationId: e.operationId,
            command: e.command,
            outcome: {
              status: "committed",
              code: "COMPLETED",
              message: "The bounded transport exercise is armed.",
            },
            changes: blankChanges(),
            committedCursor: snap.cursor,
            simulationTime: snap.clock.simulationTime,
            wallTime: new Date(this.now()).toISOString(),
          };
          this.authority.save(
            runId,
            snap.state,
            snap.clock,
            this.authority.pending(runId),
            "operation.committed",
            e.operationId,
            blankChanges(),
            receipt.outcome,
            { actorId: s.actor_id, envelope: e, value: receipt, admit },
          );
          return receipt;
        });
        this.authority.onCommit(runId);
        return receipt;
      }
      if (e.command === "addFlight") {
        const row = this.store.get(
          "SELECT * FROM previews WHERE id=? AND run_id=? AND actor_id=?",
          (e.payload as any).previewId,
          runId,
          s.actor_id,
        );
        const snap = this.authority.snapshot(runId);
        let result;
        try {
          if (!row) throw new Error("PREVIEW_NOT_FOUND");
          result = commitFlightPreview(
            snap.state,
            JSON.parse(row.preview),
            snap.clock.simulationTime,
            new Date(this.now()).toISOString(),
          );
        } catch (error) {
          result = {
            state: snap.state,
            changes: blankChanges(),
            workIntents: [],
            outcome: {
              status: "rejected" as const,
              code: error instanceof Error ? error.message : "PREVIEW_INVALID",
              message:
                "The preview cannot be committed. Create a fresh preview.",
            },
          };
        }
        if (result.outcome.status === "committed") {
          const access = this.tenancy.runAccess(runId, credential.current(), true);
          this.tenancy.assertRunStateScope(this.workspace(credential, access.id, "operate"), result.state);
        }
        const pending = this.authority.pending(runId);
        if (result.outcome.status === "committed") {
          const added = JSON.parse(row!.preview);
          result.outcome.details = {
            ...(result.outcome.details ?? {}),
            preview: {
              id: added.id,
              input: added.input,
              seed: added.seed,
              versions: added.versions,
              counts: added.counts,
              schedule: added.schedule,
              departureUtc: added.departureUtc,
              arrivalUtc: added.arrivalUtc,
              expiresAt: added.expiresAt,
            },
          };
          for (const w of added.schedule)
            pending.push({
              id: w.workId,
              kind: "check-in",
              dueTime: w.dueTime,
              timeBasis: "simulation",
              order: pending.length,
              status: "pending",
              attempt: 0,
              operationId: randomUUID(),
              payload: { passengerLegId: w.passengerLegId },
              workstationId: "simulator",
            });
          const flight = added.records.flights[0];
          pending.push({
            id: `${added.id}-boarding`,
            kind: "boarding",
            dueTime: new Date(
              Date.parse(flight.estimatedDeparture) - 30 * 60000,
            ).toISOString(),
            timeBasis: "simulation",
            order: pending.length,
            status: "pending",
            attempt: 0,
            operationId: randomUUID(),
            payload: { flightLegId: flight.id },
            workstationId: "simulator",
          });
        }
        const receipt: Receipt = {
          schemaVersion: 1,
          runId,
          operationId: e.operationId,
          command: e.command,
          outcome: result.outcome,
          changes: result.changes,
          committedCursor: snap.cursor,
          simulationTime: snap.clock.simulationTime,
          wallTime: new Date(this.now()).toISOString(),
        };
        this.authority.save(
          runId,
          result.state,
          snap.clock,
          pending,
          result.outcome.status === "committed"
            ? "operation.committed"
            : "operation.rejected",
          e.operationId,
          result.changes,
          result.outcome,
          { actorId: s.actor_id, envelope: e, value: receipt, admit },
        );
        this.authority.onCommit(runId);
        return receipt;
      }
      const result = this.authority.operational(runId, s.actor_id, role, e, "employee", undefined, admit);
      await this.authority.settle(
        runId,
        Date.parse(this.authority.clock(runId).simulationTime),
        true,
      );
      return result;
    });
  }
}
