import { createHash } from "node:crypto";
import { z } from "zod";
import { snapshotSchema, receiptSchema, commandEnvelopeSchema, delegatedHoldCommandSchema, originalLocalEditResultSchema, environmentRestoreVerifyRequestSchema, environmentRestoreResumeRequestSchema, environmentRestoreResumeReceiptSchema } from "@airline/contracts";
import { scannerAttemptSchema, issuedPassSchema } from "@airline/contracts/scanner";
import { canonical, HttpError } from "./auth.js";
import type { Authority } from "./authority.js";
import type { CredentialAuthority } from "./credential-authority.js";
import type { DeploymentOperators } from "./deployment-operators.js";
import type { Store } from "./store.js";
import type { SyntheticEnvironments } from "./synthetic-environments.js";
import type { Tenancy } from "./tenancy.js";
/** Narrow exact restore operations; deployment authority never grants passenger work. */
export class EnvironmentRestore {
  constructor(private readonly store: Store, private readonly environments: SyntheticEnvironments, private readonly authority: Authority, private readonly tenancy: Tenancy, private readonly operators: DeploymentOperators, private readonly now: () => number, private readonly recoveryFailed: (runId: string) => void) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS environment_restore_actions(environment_id TEXT NOT NULL REFERENCES synthetic_environments(id),actor_id TEXT NOT NULL,request_id TEXT NOT NULL,action TEXT NOT NULL,envelope TEXT NOT NULL,receipt TEXT NOT NULL,PRIMARY KEY(environment_id,actor_id,request_id));`);
  }
  private verifyRetention(runId: string) {
    try {
      const snapshot = snapshotSchema.parse(this.authority.snapshot(runId)),
        state = snapshot.state;
      this.environments.timetable.verify(this.environments.bindingForRun(runId)!.environment,runId,this.authority);
      const collections = [state.flights, state.reservations, state.passengers, state.segments, state.coupons, state.passengerLegs, state.boardingDocuments, state.bags, state.devices, state.seats, state.printJobs, state.readiness, state.workstations];
      for (const rows of collections) if (new Set(rows.map(row => row.id)).size !== rows.length) throw new HttpError(409, "RESTORE_DATA_INVALID", "Retained entity identities must be unique.");
      const flights = new Set(state.flights.map(row => row.id)),
        passengers = new Set(state.passengers.map(row => row.id)),
        reservations = new Set(state.reservations.map(row => row.id)),
        segments = new Set(state.segments.map(row => row.id)),
        coupons = new Set(state.coupons.map(row => row.id)),
        legs = new Set(state.passengerLegs.map(row => row.id)),
        documents = new Set(state.boardingDocuments.map(row => row.id)),
        devices = new Set(state.devices.map(row => row.id)),
        bags = new Set(state.bags.map(row => row.id));
      const fail = () => {
        throw new HttpError(409, "RESTORE_DATA_INVALID", "Retained operational relationships must agree before resume.");
      };
      const segmentById = new Map(state.segments.map(row => [row.id, row])),
        couponById = new Map(state.coupons.map(row => [row.id, row])),
        passengerById = new Map(state.passengers.map(row => [row.id, row]));
      for (const passenger of state.passengers) if (!reservations.has(passenger.reservationId)) fail();
      for (const leg of state.passengerLegs) {
        const segment = segmentById.get(leg.segmentId),
          coupon = couponById.get(leg.couponId),
          passenger = passengerById.get(leg.passengerId);
        if (!flights.has(leg.flightLegId) || !passenger || !coupon || !segment || segment.passengerId !== leg.passengerId || segment.flightLegId !== leg.flightLegId || segment.reservationId !== passenger.reservationId || coupon.segmentId !== leg.segmentId) fail();
        if (leg.boardingDocumentId && !state.boardingDocuments.some(doc => doc.id === leg.boardingDocumentId && doc.passengerLegId === leg.id && doc.seat === leg.seat)) fail();
        if (leg.boarded && !leg.accepted) fail();
      }
      for (const segment of state.segments) if (!flights.has(segment.flightLegId) || !reservations.has(segment.reservationId) || !passengers.has(segment.passengerId) || passengerById.get(segment.passengerId)?.reservationId !== segment.reservationId) fail();
      for (const coupon of state.coupons) if (!segments.has(coupon.segmentId)) fail();
      for (const doc of state.boardingDocuments) if (!legs.has(doc.passengerLegId)) fail();
      for (const bag of state.bags) if (!legs.has(bag.passengerLegId)) fail();
      for (const job of state.printJobs) if (!devices.has(job.deviceId) || !(job.documentKind === "pass" ? documents : bags).has(job.documentId)) fail();
      for (const seat of state.seats) if (!flights.has(seat.flightLegId) || seat.passengerLegId && !state.passengerLegs.some(leg => leg.id === seat.passengerLegId && leg.flightLegId === seat.flightLegId && leg.seat === seat.label)) fail();
      const occupied = state.passengerLegs.filter(leg => leg.seat).map(leg => `${leg.flightLegId}:${leg.seat}`);
      if (new Set(occupied).size !== occupied.length) fail();
      for (const row of this.store.all("SELECT operation_id,envelope,receipt FROM receipts WHERE run_id=?", runId)) {
        const raw = JSON.parse(row.envelope),
          envelope = "executionContext" in raw ? delegatedHoldCommandSchema.parse(raw) : commandEnvelopeSchema.parse(raw),
          receipt = receiptSchema.parse(JSON.parse(row.receipt));
        if (envelope.operationId !== row.operation_id || receipt.operationId !== envelope.operationId || receipt.command !== envelope.command || receipt.runId !== runId || receipt.committedCursor.runId !== runId || receipt.committedCursor.sequence > snapshot.cursor.sequence) fail();
      }
      const beatSchema = z.strictObject({
        workId: z.string().min(1),
        status: z.string().min(1),
        attempt: z.number().int().nonnegative(),
        simulationTime: z.iso.datetime()
      });
      for (const row of this.store.all("SELECT * FROM intents WHERE run_id=?", runId)) {
        const envelope = commandEnvelopeSchema.parse(JSON.parse(row.envelope));
        if (!["step", "advance"].includes(envelope.command) || envelope.operationId !== row.operation_id || !Number.isFinite(Date.parse(row.target))) fail();
        const beats = z.array(beatSchema).parse(JSON.parse(row.result));
        for (const beat of beats) if (Date.parse(beat.simulationTime) > Date.parse(row.target)) fail();
      }
      const workSchema = z.strictObject({
        id: z.string().min(1),
        kind: z.enum(["pass-output", "bag-accept", "check-in", "boarding", "gate-change", "flight-movement", "print", "bag-load"]),
        dueTime: z.iso.datetime(),
        timeBasis: z.enum(["simulation", "wall"]),
        order: z.number().int().nonnegative(),
        status: z.enum(["pending", "blocked", "done", "cancelled", "failed"]),
        terminalReason:z.enum(["ORIGIN_SERVICING_ENDED","RAMP_LOADING_REJECTED"]).optional(),terminalAt:z.iso.datetime().optional(),
        resolution:z.strictObject({operationId:z.uuid(),actorId:z.string().min(1),reason:z.string().min(1).max(500),rejectedOperationId:z.uuid(),rejectedAttempt:z.number().int().nonnegative()}).optional(),
        attempt: z.number().int().nonnegative(),
        operationId: z.uuid(),
        payload: z.record(z.string(), z.unknown()),
        workstationId: z.string().min(1),
        blockedContext: z.string().optional(),
        retryAt: z.iso.datetime().optional()
      });
      const work = z.array(workSchema).parse(this.authority.archives.allWork(this.authority,runId));
      if (new Set(work.map(item => item.id)).size !== work.length) fail();
      for (const row of this.store.all("SELECT * FROM scanner_attempts WHERE run_id=?", runId)) {
        const attempt = scannerAttemptSchema.parse(JSON.parse(row.record));
        if (attempt.runId !== runId || attempt.actorId !== row.actor_id || attempt.scanId !== row.scan_id || attempt.pairingId !== row.pairing_id) fail();
        if (row.operation_envelope) {
          const envelope = commandEnvelopeSchema.parse(JSON.parse(row.operation_envelope));
          if (envelope.operationId !== attempt.operationId || envelope.command !== "boardPassenger") fail();
        }
      }
      for (const document of state.boardingDocuments) if (!this.store.get("SELECT reference FROM scanner_issuances WHERE run_id=? AND document_id=? AND document_revision=? AND token=?", runId, document.id, document.revision, document.token)) fail();
      for(const row of this.authority.archives.retained(runId).archives){const retained=JSON.parse(row.graph);for(const leg of retained.passengerLegs)legs.add(leg.id);for(const doc of retained.boardingDocuments){documents.add(doc.id);if(!this.store.get("SELECT reference FROM scanner_issuances WHERE run_id=? AND document_id=? AND document_revision=? AND token=?",runId,doc.id,doc.revision,doc.token))fail();}}
      for(const item of work)if((item.status==="cancelled"||item.status==="failed")&&(!item.terminalAt||!item.terminalReason)||item.status!=="cancelled"&&item.status!=="failed"&&(item.terminalAt||item.terminalReason))fail();
      for (const row of this.store.all("SELECT * FROM scanner_issuances WHERE run_id=?", runId)) {
        const facts = JSON.parse(row.facts);
        if (row.encoding_error) {
          if (facts.rawPayload !== "" || !legs.has(facts.passengerLegId) || facts.runId !== runId) fail();
        } else {
          const issuance = issuedPassSchema.parse(facts);
          if (issuance.runId !== runId || issuance.issuedReference !== row.reference || issuance.documentId !== row.document_id || issuance.documentRevision !== row.document_revision || !documents.has(issuance.documentId)) fail();
        }
      }
      for (const row of this.store.all("SELECT * FROM customer_edit_receipts WHERE tenant_id=? AND environment='synthetic' AND json_extract(envelope,'$.scope.runId')=?", this.environments.bindingForRun(runId)!.environment.tenantId, runId)) {
        const {
          request,
          receipt
        } = originalLocalEditResultSchema.parse({
          actorId: row.actor_id,
          request: JSON.parse(row.envelope),
          receipt: JSON.parse(row.receipt)
        });
        if (request.operationId !== row.operation_id || receipt.operationId !== request.operationId || canonical(receipt.entity) !== canonical(request.entity) || canonical(receipt.scope) !== canonical(request.scope) || canonical(receipt.changes) !== canonical(request.changes)) fail();
      }
      for (const item of work) if (!Number.isFinite(Date.parse(item.dueTime)) || !Number.isInteger(item.attempt) || item.attempt < 0 || !Number.isInteger(item.order) || !["simulation", "wall"].includes(item.timeBasis) || !["pending", "blocked", "done", "cancelled", "failed"].includes(item.status)) fail();
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(409, "RESTORE_DATA_INVALID", "Retained data could not be verified before resume.");
    }
  }
  private fingerprint(environmentId: string) {
    const runs = this.store.all("SELECT r.*,s.value AS state,i.value AS initial_state FROM runs r LEFT JOIN run_payloads s ON s.run_id=r.id AND s.kind='state' LEFT JOIN run_payloads i ON i.run_id=r.id AND i.kind='initial' JOIN environment_bindings b ON b.run_id=r.id WHERE b.environment_id=? ORDER BY b.generation", environmentId);
    const bindings = this.store.all("SELECT * FROM environment_bindings WHERE environment_id=? ORDER BY generation", environmentId);
    const originals = runs.map(run => ({
      runId: run.id,
      receipts: this.store.all("SELECT actor_id,operation_id,envelope,receipt FROM receipts WHERE run_id=? ORDER BY actor_id,operation_id", run.id),
      generation: this.environments.timetable.retained(environmentId,run.id),
      archival:this.authority.archives.retained(run.id),
      intents: this.store.all("SELECT * FROM intents WHERE run_id=? ORDER BY actor_id,operation_id", run.id)
    }));
    const devices = runs.map(run => ({
      runId: run.id,
      attempts: this.store.all("SELECT * FROM scanner_attempts WHERE run_id=? ORDER BY actor_id,scan_id", run.id),
      issuances: this.store.all("SELECT * FROM scanner_issuances WHERE run_id=? ORDER BY reference", run.id),
      gates: this.store.all("SELECT * FROM scanner_gates WHERE run_id=? ORDER BY id", run.id),
      pairings: this.store.all("SELECT * FROM scanner_pairings WHERE run_id=? ORDER BY id", run.id),
      fences: this.store.all("SELECT * FROM scanner_fences WHERE run_id=? ORDER BY actor_id,scan_id", run.id),
      slots: this.store.all("SELECT * FROM scanner_slots WHERE run_id=? ORDER BY reader_id", run.id),
      contexts: this.store.all("SELECT c.* FROM scanner_client_contexts c JOIN scanner_pairings p ON p.id=c.pairing_id WHERE p.run_id=? ORDER BY c.arm_id", run.id)
    }));
    const environment = this.environments.environment(environmentId);
    const installationId = `${environment.tenantId}:synthetic:simulator`;
    const localOriginals = this.store.all("SELECT e.* FROM customer_edit_receipts e WHERE e.tenant_id=? AND e.installation_id=? AND e.environment='synthetic' AND EXISTS (SELECT 1 FROM environment_bindings b WHERE b.environment_id=? AND b.run_id=json_extract(e.envelope,'$.scope.runId')) ORDER BY e.actor_id,e.operation_id", environment.tenantId, installationId, environmentId);
    // Releases interpret retained typed originals; current grants and contributions
    // determine their applicable visibility and state. Audit activity elsewhere
    // does not change this environment's verified interpretation.
    const fields = {
      grants: this.store.all("SELECT * FROM customer_schema_installation_grants WHERE tenant_id=? AND workspace_id=? AND installation_id=? AND environment='synthetic' ORDER BY actor_id", environment.tenantId, environment.workspaceId, installationId),
      releases: this.store.all("SELECT * FROM customer_schema_releases WHERE tenant_id=? AND installation_id=? AND environment='synthetic' ORDER BY revision", environment.tenantId, installationId),
      active: this.store.all("SELECT * FROM customer_schema_active WHERE tenant_id=? AND installation_id=? AND environment='synthetic'", environment.tenantId, installationId),
      contributions: this.store.all("SELECT c.* FROM customer_contributions c WHERE c.tenant_id=? AND json_extract(c.scope_key,'$.installationId')=? AND json_extract(c.scope_key,'$.environment')='synthetic' AND (json_extract(c.scope_key,'$.workspaceId') IS NULL OR json_extract(c.scope_key,'$.workspaceId')=?) AND EXISTS (SELECT 1 FROM environment_bindings b WHERE b.environment_id=? AND b.run_id=json_extract(c.scope_key,'$.runId')) ORDER BY c.scope_key,c.entity_id", environment.tenantId, installationId, environment.workspaceId, environmentId)
    };
    const authority = this.store.all("SELECT * FROM workspace_grants WHERE workspace_id=? ORDER BY actor_id", environment.workspaceId);
    const participation = this.store.all("SELECT * FROM environment_participations WHERE environment_id=? ORDER BY actor_id", environmentId);
    return createHash("sha256").update(canonical({
      environment,
      timetable: this.environments.timetable.configuration(environmentId) ?? null,
      bindings,
      runs,
      payloads: this.store.all("SELECT p.* FROM run_payloads p JOIN environment_bindings b ON b.run_id=p.run_id WHERE b.environment_id=? ORDER BY b.generation,p.kind",environmentId),
      workOrders:this.store.all("SELECT w.* FROM run_work_order w JOIN environment_bindings b ON b.run_id=w.run_id WHERE b.environment_id=? ORDER BY b.generation,w.ordinal",environmentId),
      workValues:this.store.all("SELECT w.* FROM run_work_values w JOIN environment_bindings b ON b.run_id=w.run_id WHERE b.environment_id=? ORDER BY b.generation,w.occurrence",environmentId),
      originals,
      devices,
      localOriginals,
      fields,
      authority,
      participation
    })).digest("hex");
  }
  execute(environmentId: string, action: "verify" | "resume", credential: CredentialAuthority, input: unknown) {
    const envelope = action === "verify" ? environmentRestoreVerifyRequestSchema.parse(input) : environmentRestoreResumeRequestSchema.parse(input);
    return this.store.transaction(() => {
      const actor = this.operators.require(credential),
        environment = this.environments.environment(environmentId);
      this.tenancy.access(environment.workspaceId, actor, "admin");
      const operator = this.store.get("SELECT version FROM deployment_operators WHERE actor_id=? AND revoked=0", actor.actor_id)!;
      const account = this.store.get("SELECT authorization_revision FROM product_actor_directory WHERE actor_id=? AND enabled=1", actor.actor_id)!;
      const marker = this.store.get("SELECT * FROM environment_restore_markers WHERE environment_id=?", environmentId);
      if (marker?.restore_id !== envelope.restoreId) throw new HttpError(409, "RESTORE_BINDING_CHANGED", "Use the exact retained restore identity.");
      const old = this.store.get("SELECT * FROM environment_restore_actions WHERE environment_id=? AND actor_id=? AND request_id=?", environmentId, actor.actor_id, envelope.requestId);
      if (old) {
        if (old.action !== action || old.envelope !== canonical(envelope)) throw new HttpError(409, "RESTORE_REQUEST_REUSED", "Recover the unchanged original restore action.");
        return JSON.parse(old.receipt);
      }
      // Originals are immutable decisions. A later execution does not reinterpret
      // an exact empty-environment resume; it also cannot cross a newer restore.
      if (envelope.runId === null) {
        const active = this.store.get("SELECT 1 FROM environment_bindings b JOIN runs r ON r.id=b.run_id WHERE b.environment_id=? AND r.status='active'", environmentId);
        if (active || environment.generation !== envelope.bindingGeneration || environment.lifecycle === "autonomous" && (environment.currentRunId !== null || environment.generation !== 0)) throw new HttpError(409, "RESTORE_BINDING_CHANGED", "Use an exact environment generation with no active execution.");
      } else {
        const binding = this.environments.bindingForRun(envelope.runId);
        if (binding?.environment.id !== environmentId || binding.generation !== envelope.bindingGeneration || this.authority.metadata(envelope.runId).status !== "active" || environment.lifecycle === "autonomous" && (environment.currentRunId !== envelope.runId || environment.generation !== envelope.bindingGeneration)) throw new HttpError(409, "RESTORE_BINDING_CHANGED", "Use the exact retained restore and current execution binding.");
      }
      if (!environment.maintenance) throw new HttpError(409, "RESTORE_NOT_IN_MAINTENANCE", "This restore already resumed. Recover its original action.");
      let receipt: Record<string, unknown>;
      if (action === "verify") {
        for (const row of this.store.all("SELECT run_id FROM environment_bindings WHERE environment_id=?", environmentId)) this.verifyRetention(row.run_id);
        receipt = {
          status: "verified",
          verificationId: envelope.requestId,
          ...envelope,
          fingerprint: this.fingerprint(environmentId),
          operatorVersion: operator.version,
          accountRevision: account.authorization_revision,
          generation: envelope.runId === null ? {availability:this.environments.timetable.configuration(environmentId)?"configured-uninitialized":"unavailable"} : this.environments.timetable.health(environmentId,envelope.runId),
          observedAt: new Date(this.now()).toISOString()
        };
        this.store.run("UPDATE environment_restore_markers SET verified_id=? WHERE environment_id=?", envelope.requestId, environmentId);
      } else {
        const verificationId = (envelope as z.infer<typeof environmentRestoreResumeRequestSchema>).verificationId;
        const verification = this.store.get("SELECT receipt FROM environment_restore_actions WHERE environment_id=? AND actor_id=? AND request_id=? AND action='verify'", environmentId, actor.actor_id, verificationId);
        const checked = verification ? JSON.parse(verification.receipt) : undefined;
        if (marker.verified_id !== verificationId || checked?.restoreId !== envelope.restoreId || checked?.runId !== envelope.runId || checked?.bindingGeneration !== envelope.bindingGeneration || checked?.fingerprint !== this.fingerprint(environmentId) || checked?.operatorVersion !== operator.version || checked?.accountRevision !== account.authorization_revision) throw new HttpError(409, "RESTORE_VERIFICATION_REQUIRED", "Verify the unchanged retained restore with current operator authority before explicit resume.");
        this.store.run("UPDATE synthetic_environments SET maintenance=0 WHERE id=?", environmentId);
        let initialized: {
          runId: string;
          bindingGeneration: number;
          simulationTime: string;
        } | undefined;
        if (environment.lifecycle === "autonomous") {
          if (envelope.runId === null) {
            // First real execution creation is part of the same transaction. Any
            // initialization failure retains maintenance and no resume original.
            const created = this.environments.initialiseOperationsEnvironment(environmentId, this.authority);
            initialized = {
              runId: created.runId,
              bindingGeneration: created.bindingGeneration,
              simulationTime: created.snapshot.clock.simulationTime
            };
          } else {
            const runId = envelope.runId;
            this.store.afterCommit(() => {
              void this.authority.queue(runId, async () => {
                await this.authority.settleAcceptedDependencies(runId);
                this.authority.activateAutonomous(runId);
              }).catch(() => this.recoveryFailed(runId));
            });
          }
        } else {
          for (const row of this.store.all("SELECT b.run_id FROM environment_bindings b JOIN runs r ON r.id=b.run_id WHERE b.environment_id=? AND r.status='active'", environmentId)) {
            const snapshot = this.authority.snapshot(row.run_id);
            this.authority.save(row.run_id, null, {
              ...snapshot.clock,
              state: "paused",
              reason: "Paused after restored Scenario verification"
            }, null, "clock.changed", envelope.requestId, {
              updates: [],
              tombstones: []
            });
          }
        }
        receipt = environmentRestoreResumeReceiptSchema.parse({
          status: "resumed",
          ...envelope,
          simulationTime: envelope.runId === null ? initialized?.simulationTime ?? null : this.authority.clock(envelope.runId).simulationTime,
          desiredState: environment.desiredClockState,
          ...(initialized ? {
            initializedExecution: initialized
          } : {})
        });
      }
      this.store.run("INSERT INTO environment_restore_actions VALUES(?,?,?,?,?,?)", environmentId, actor.actor_id, envelope.requestId, action, canonical(envelope), JSON.stringify(receipt));
      return receipt;
    });
  }
}
