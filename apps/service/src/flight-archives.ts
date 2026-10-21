import {RunPersistence} from './run-persistence.js';
import { decodeRetainedPending, decodeRetainedWork } from "./retained-work.js";
import { createHash, randomUUID } from "node:crypto";
import { FLIGHT_MOVEMENT_SEQUENCE, assertInvariants } from "@airline/domain";
import { snapshotSchema, type OperationalState, type EntityCollection, type Snapshot, type CommandEnvelope, type Receipt } from "@airline/contracts";
import type { Authority, Work } from "./authority.js";
import type { Store } from "./store.js";
import { syntheticSource } from "./synthetic-source.js";
import type { EntityReference } from "../../../packages/contracts/src/customer-schema.js";
import { canonical, HttpError } from "./auth.js";
const day = 86400000;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const terminal = (work: Work) => work.status === "done" || work.status === "cancelled" || work.status === "failed";
/** Cold evidence is separate from resident state and replay. One writer owns both. */
export class FlightArchives {
  private readonly backfillAccepted: boolean;
  constructor(private readonly store: Store, private readonly now: () => number) {
    this.backfillAccepted = !store.get("SELECT name FROM sqlite_master WHERE type='table' AND name='accepted_work_dependencies'");
    if (this.backfillAccepted && store.get("SELECT name FROM sqlite_master WHERE type='table' AND name='flight_archives'")) throw new HttpError(409, "DEPENDENCY_INTERPRETATION_CHANGED", "Current archival storage cannot omit accepted dependency interpretation.");
    store.db.exec(`CREATE TABLE IF NOT EXISTS flight_movement_programs(run_id TEXT NOT NULL REFERENCES runs(id),flight_id TEXT NOT NULL,version TEXT NOT NULL,program TEXT NOT NULL,PRIMARY KEY(run_id,flight_id));
      CREATE TABLE IF NOT EXISTS accepted_work_dependencies(run_id TEXT NOT NULL REFERENCES runs(id),work_id TEXT NOT NULL,origin_actor_id TEXT NOT NULL,origin_operation_id TEXT NOT NULL,interpretation TEXT NOT NULL,PRIMARY KEY(run_id,work_id));
      CREATE TABLE IF NOT EXISTS historical_work(run_id TEXT NOT NULL REFERENCES runs(id),work_id TEXT NOT NULL,flight_id TEXT NOT NULL,record TEXT NOT NULL,PRIMARY KEY(run_id,work_id));
      CREATE TABLE IF NOT EXISTS flight_archives(run_id TEXT NOT NULL REFERENCES runs(id),flight_id TEXT NOT NULL,retired_at INTEGER NOT NULL,history_until INTEGER NOT NULL,graph TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(run_id,flight_id));
      CREATE TABLE IF NOT EXISTS archived_entities(run_id TEXT NOT NULL,collection TEXT NOT NULL,entity_id TEXT NOT NULL,flight_id TEXT NOT NULL,PRIMARY KEY(run_id,collection,entity_id,flight_id),FOREIGN KEY(run_id,flight_id) REFERENCES flight_archives(run_id,flight_id));
      CREATE TABLE IF NOT EXISTS archived_typed_entities(run_id TEXT NOT NULL,kind TEXT NOT NULL,entity_id TEXT NOT NULL,flight_id TEXT NOT NULL,PRIMARY KEY(run_id,kind,entity_id),FOREIGN KEY(run_id,flight_id) REFERENCES flight_archives(run_id,flight_id));
      CREATE INDEX IF NOT EXISTS historical_work_flight ON historical_work(run_id,flight_id);`);
  }
  declare(authority: Authority, runId: string, pendingWorkLimit: number) {
    if (!authority.effectsAllowed(runId)) return;
    this.store.transaction(() => {
      authority.assertEffect(runId);
      const state = authority.snapshot(runId).state,
        work = authority.pending(runId);
      const missing = state.flights.filter(flight => !this.store.get("SELECT 1 FROM flight_movement_programs WHERE run_id=? AND flight_id=?", runId, flight.id));
      if (work.filter(item => !terminal(item)).length + missing.length * 4 > pendingWorkLimit) return;
      let order = work.reduce((n, w) => Math.max(n, w.order + 1), 0),
        changed = false;
      for (const flight of missing) {
        const declarations = FLIGHT_MOVEMENT_SEQUENCE.map(({
          milestone
        }) => ({
          milestone,
          workId: randomUUID(),
          operationId: randomUUID()
        }));
        this.store.run("INSERT INTO flight_movement_programs VALUES(?,?,?,?)", runId, flight.id, "ltm-movement-v1", JSON.stringify({
          version: "ltm-movement-v1",
          flightLegId: flight.id,
          scheduledDeparture: flight.scheduledDeparture,
          scheduledArrival: flight.scheduledArrival,
          declarations
        }));
        for (const declared of declarations) work.push({
          id: declared.workId,
          operationId: declared.operationId,
          kind: "flight-movement",
          dueTime: this.movementTime(flight, declared.milestone),
          timeBasis: "simulation",
          order: order++,
          status: "pending",
          attempt: 0,
          payload: {
            flightLegId: flight.id,
            milestone: declared.milestone
          },
          workstationId: "simulator"
        });
        changed = true;
      }
      if (changed) new RunPersistence(this.store).write({kind:'pending',id:runId,pending:work});
    });
  }
  movementTime(flight: Readonly<Pick<OperationalState['flights'][number], 'estimatedDeparture' | 'estimatedArrival'>>, milestone: string) {
    const departure = Date.parse(flight.estimatedDeparture),
      arrival = Date.parse(flight.estimatedArrival!);
    const time = milestone === "gate-departure" ? departure : milestone === "takeoff" ? departure + 10 * 60000 : milestone === "landing" ? Math.max(departure + 10 * 60000, arrival - 10 * 60000) : arrival;
    return new Date(time).toISOString();
  }
  workFlights(state: OperationalState, work: Work[]) {
    const legs = new Map(state.passengerLegs.map(p => [p.id, p.flightLegId])),
      bags = new Map(state.bags.map(b => [b.id, legs.get(b.passengerLegId)])),
      documents = new Map(state.boardingDocuments.map(d => [d.id, legs.get(d.passengerLegId)])),
      jobs = new Map(state.printJobs.map(j => [j.id, (j.documentKind === "pass" ? documents : bags).get(j.documentId)]));
    return new Map(work.map(w => [w.id, w.payload.flightLegId ?? legs.get(w.payload.passengerLegId) ?? bags.get(w.payload.bagId) ?? jobs.get(w.payload.printJobId)]));
  }
  /** Exact linked graph for one flight. Shared passengers/reservations fence removal. */
  partition(state: OperationalState, flightId: string, runId?: string): OperationalState {
    const graph = structuredClone(state),
      legs = state.passengerLegs.filter(p => p.flightLegId === flightId),
      people = new Set(legs.map(p => p.passengerId)),
      reservations = new Set(state.passengers.filter(p => people.has(p.id)).map(p => p.reservationId)),
      segments = new Set(legs.map(p => p.segmentId)),
      coupons = new Set(legs.map(p => p.couponId)),
      ids = new Set(legs.map(p => p.id));
    graph.flights = graph.flights.filter(f => f.id === flightId);
    graph.passengerLegs = legs;
    graph.passengers = graph.passengers.filter(p => people.has(p.id));
    graph.reservations = graph.reservations.filter(r => reservations.has(r.id));
    graph.segments = graph.segments.filter(s => segments.has(s.id));
    graph.coupons = graph.coupons.filter(c => coupons.has(c.id));
    graph.seats = graph.seats.filter(s => s.flightLegId === flightId);
    graph.boardingDocuments = graph.boardingDocuments.filter(d => ids.has(d.passengerLegId));
    graph.bags = graph.bags.filter(b => ids.has(b.passengerLegId));
    const documents = new Set([...graph.boardingDocuments, ...graph.bags].map(d => d.id));
    graph.printJobs = graph.printJobs.filter(j => documents.has(j.documentId));
    graph.readiness = graph.readiness.filter(r => r.flightLegId === flightId);
    graph.devices = graph.devices.filter(d => !d.flightLegId || d.flightLegId === flightId);
    const devices = new Set(graph.devices.map(d => d.id));
    graph.workstations = graph.workstations.map(w => ({
      ...w,
      deviceIds: w.deviceIds.filter(id => devices.has(id))
    }));
    graph.audit = runId ? this.flightAudit(runId, graph) : [];
    return graph;
  }
  private flightAudit(runId: string, graph: OperationalState) {
    const collections = ["flights", "passengerLegs", "passengers", "reservations", "segments", "coupons", "seats", "boardingDocuments", "bags", "printJobs", "readiness"] as const;
    const ids = new Map<string, Set<string>>(collections.map(collection => [collection, new Set(graph[collection].map(entity => entity.id))]));
    return graph.audit.filter(audit => {
      const row = this.store.get("SELECT envelope,receipt FROM receipts WHERE run_id=? AND actor_id=? AND operation_id=?", runId, audit.actorId, audit.operationId);
      if (!row) return false;
      const envelope = JSON.parse(row.envelope),
        receipt = JSON.parse(row.receipt),
        payload = envelope.payload;
      if (!receipt.changes.updates.some((update: any) => update.collection === "audit" && canonical(update.entity) === canonical(audit))) return false;
      const targets = [["flightLegId", "flights"], ["passengerLegId", "passengerLegs"], ["bagId", "bags"], ["documentId", payload.documentKind === "bag" ? "bags" : "boardingDocuments"], ["printJobId", "printJobs"]];
      return targets.some(([field, collection]) => typeof payload[field] === "string" && ids.get(collection)?.has(payload[field])) || receipt.changes.updates.some((update: any) => ids.get(update.collection)?.has(update.entity.id));
    });
  }
  maintain(authority: Authority, runId: string) {
    if (!authority.effectsAllowed(runId)) return;
    this.store.transaction(() => {
      authority.assertEffect(runId);
      const snapshot = authority.snapshot(runId),
        state = snapshot.state,
        work = authority.pending(runId),
        flights = this.workFlights(state, work);
      let changed = false;
      for (const item of work) {
        const observed = item.kind === "flight-movement" ? state.flights.find(f => f.id === flights.get(item.id)) : undefined;
        const field = FLIGHT_MOVEMENT_SEQUENCE.find(m => m.milestone === item.payload.milestone)?.field;
        if (!terminal(item) && observed && field && observed[field]) {
          item.status = "done";
          delete item.retryAt;
          delete item.blockedContext;
          changed = true;
        }
        const flight = state.flights.find(f => f.id === flights.get(item.id));
        if (!terminal(item) && flight?.actualDeparture && ["check-in", "pass-output", "bag-accept", "boarding", "gate-change"].includes(item.kind)) {
          // Only simulator intentions live here. Accepted print output and scanner
          // originals remain independent dependencies and cannot be cancelled.
          item.status = "cancelled";
          item.terminalReason = "ORIGIN_SERVICING_ENDED";
          item.terminalAt = snapshot.clock.simulationTime;
          delete item.retryAt;
          delete item.blockedContext;
          changed = true;
        }
        if (terminal(item)) this.store.run("INSERT OR IGNORE INTO historical_work VALUES(?,?,?,?)", runId, item.id, flights.get(item.id) ?? "", JSON.stringify(item));
      }
      const changes: {
        updates: any[];
        tombstones: {
          collection: EntityCollection;
          id: string;
        }[];
      } = {
        updates: [],
        tombstones: []
      };
      for (const flight of [...state.flights]) {
        if (!flight.actualArrival || !flight.actualDeparture || !flight.actualTakeoff || !flight.actualLanding) continue;
        const program = this.store.get("SELECT program FROM flight_movement_programs WHERE run_id=? AND flight_id=?", runId, flight.id);
        if (!program) continue;
        const dependencies = work.filter(w => flights.get(w.id) === flight.id);
        if (dependencies.some(w => !terminal(w))) continue;
        const graph = this.partition(state, flight.id, runId),
          legIds = new Set(graph.passengerLegs.map(p => p.id)),
          people = new Set(graph.passengers.map(p => p.id)),
          reservations = new Set(graph.reservations.map(r => r.id));
        if (state.passengerLegs.some(p => p.flightLegId !== flight.id && people.has(p.passengerId)) || state.passengers.some(p => reservations.has(p.reservationId) && !people.has(p.id))) continue;
        if (graph.printJobs.some(j => j.state === "pending")) continue;
        const uncertain = this.store.all("SELECT actor_id,operation_envelope,record FROM scanner_attempts WHERE run_id=? AND terminal=0", runId).some(row => {
          const scan = JSON.parse(row.record);
          if (scan.flightLegId !== flight.id) return false;
          const envelope = row.operation_envelope ? JSON.parse(row.operation_envelope) : null;
          return !envelope || !authority.lookup(runId, row.actor_id, envelope.operationId);
        });
        if (uncertain) continue;
        const encoded = JSON.stringify(graph),
          retired = this.now();
        assertInvariants(graph);
        this.store.run("INSERT INTO flight_archives VALUES(?,?,?,?,?,?)", runId, flight.id, retired, retired + 30 * day, encoded, digest(encoded));
        const scope = this.store.get("SELECT tenant_id,workspace_id FROM run_scopes WHERE run_id=?", runId);
        if (!scope) throw Error("Archived tenant scope missing");
        const projection = syntheticSource({
          ...snapshot,
          state: graph
        }, {
          tenantId: scope.tenant_id,
          workspaceId: scope.workspace_id,
          actorId: "internal:archive",
          canAdmin: false,
          canOperate: false,
          airlines: ["*"],
          stations: ["*"],
          authorize: () => true
        });
        for (const record of projection.records) this.store.run("INSERT INTO archived_typed_entities VALUES(?,?,?,?)", runId, record.kind, record.id, flight.id);
        for (const collection of ["flights", "passengerLegs", "passengers", "reservations", "segments", "coupons", "seats", "boardingDocuments", "bags", "printJobs", "readiness", "audit"] as EntityCollection[]) {
          const removed = new Set(graph[collection].map(entity => entity.id));
          for (const entity of graph[collection]) {
            this.store.run("INSERT INTO archived_entities VALUES(?,?,?,?)", runId, collection, entity.id, flight.id);
            changes.tombstones.push({
              collection,
              id: entity.id
            });
          }
          (state[collection] as {
            id: string;
          }[]) = (state[collection] as {
            id: string;
          }[]).filter(entity => !removed.has(entity.id));
        }
        // Preserve shared device identities; retire only the live flight binding.
        for (const device of state.devices) if (device.flightLegId === flight.id) {
          delete device.flightLegId;
          device.bindingRevision = (device.bindingRevision ?? 0) + 1;
          changes.updates.push({
            collection: "devices",
            entity: device
          });
        }
        changed = true;
      }
      const hot = work.filter(w => !terminal(w));
      if (changed || hot.length !== work.length) {
        authority.saveArchiveRetirement(runId, state, snapshot.clock, hot, changes);
        if (changes.tombstones.length) authority.occupancy(runId, state);
        this.store.afterCommit(() => authority.onCommit(runId));
      }
    });
  }
  backfillAcceptedOrigins(authority: Authority) {
    if (!this.backfillAccepted) return;
    this.store.transaction(() => {
      for (const row of this.store.all("SELECT id FROM runs")) {
        const state = authority.snapshot(row.id).state;
        for (const item of authority.pending(row.id).filter(item => item.kind === "print" || item.kind === "bag-load")) {
          const job = item.kind === "print" ? state.printJobs.find(j => j.id === item.payload.printJobId) : undefined,
            bag = item.kind === "bag-load" ? state.bags.find(b => b.id === item.payload.bagId) : undefined;
          const origin = job ? this.store.get("SELECT actor_id,operation_id FROM receipts WHERE run_id=? AND operation_id=? AND json_extract(receipt,'$.outcome.status')='committed'", row.id, job.id.slice("print-".length)) : bag ? this.store.get("SELECT r.actor_id,r.operation_id FROM receipts r,json_each(r.receipt,'$.changes.updates') u WHERE r.run_id=? AND json_extract(r.receipt,'$.command')='boardPassenger' AND json_extract(r.receipt,'$.outcome.status')='committed' AND json_extract(u.value,'$.collection')='passengerLegs' AND json_extract(u.value,'$.entity.id')=? AND json_extract(u.value,'$.entity.boarded')=1 ORDER BY r.rowid DESC LIMIT 1", row.id, bag.passengerLegId) : undefined;
          if (!origin) throw new HttpError(409, "DEPENDENCY_INTERPRETATION_CHANGED", "Legacy accepted work requires its exact committed native original.");
          this.retainAccepted(row.id, item, origin.actor_id, origin.operation_id);
          this.acceptedDependency(authority, row.id, item);
        }
      }
    });
  }
  dependencyInterpretation(item: Work) {
    return JSON.stringify({
      id: item.id,
      kind: item.kind,
      dueTime: item.dueTime,
      timeBasis: item.timeBasis,
      order: item.order,
      payload: item.payload,
      workstationId: item.workstationId
    });
  }
  retainAccepted(runId: string, item: Work, actorId: string, operationId: string) {
    const prior = this.store.get("SELECT * FROM accepted_work_dependencies WHERE run_id=? AND work_id=?", runId, item.id),
      interpretation = this.dependencyInterpretation(item);
    if (prior && (prior.interpretation !== interpretation || prior.origin_actor_id !== actorId || prior.origin_operation_id !== operationId)) throw new HttpError(409, "DEPENDENCY_INTERPRETATION_CHANGED", "Accepted work retains its exact native origin and interpretation.");
    if (!prior) this.store.run("INSERT INTO accepted_work_dependencies VALUES(?,?,?,?,?)", runId, item.id, actorId, operationId, interpretation);
  }
  acceptedDependency(authority: Authority, runId: string, item: Work) {
    const retained = this.store.get("SELECT * FROM accepted_work_dependencies WHERE run_id=? AND work_id=?", runId, item.id);
    if (!retained || retained.interpretation !== this.dependencyInterpretation(item)) throw new HttpError(409, "DEPENDENCY_INTERPRETATION_CHANGED", "Retained accepted work must match its immutable origin.");
    const origin = authority.lookup(runId, retained.origin_actor_id, retained.origin_operation_id);
    const request = this.store.get("SELECT envelope FROM receipts WHERE run_id=? AND actor_id=? AND operation_id=?", runId, retained.origin_actor_id, retained.origin_operation_id);
    if (!request || JSON.parse(request.envelope).workstationId !== item.workstationId) throw new HttpError(409, "DEPENDENCY_INTERPRETATION_CHANGED", "Accepted work retains its original workstation.");
    if (origin?.outcome.status !== "committed") throw new HttpError(409, "DEPENDENCY_INTERPRETATION_CHANGED", "Accepted work requires its known committed native original.");
    if (item.kind === "bag-load") {
      const state = authority.snapshot(runId).state,
        graph = state.bags.some(b => b.id === item.payload.bagId) ? state : this.resolve(runId, "bags", item.payload.bagId, true),
        bag = graph?.bags.find(b => b.id === item.payload.bagId),
        leg = bag && graph?.passengerLegs.find(p => p.id === bag.passengerLegId);
      if (!bag || !leg || origin.command !== "boardPassenger" || item.id !== `load-${bag.id}` || item.timeBasis !== "simulation" || Date.parse(item.dueTime) !== Date.parse(origin.simulationTime) + 30000 || !origin.changes.updates.some(update => update.collection === "passengerLegs" && update.entity.id === leg.id && update.entity.boarded)) throw new HttpError(409, "DEPENDENCY_INTERPRETATION_CHANGED", "Ramp dependency must match the actual accepted boarding original.");
    } else if (item.kind === "print") {
      const update = origin.changes.updates.find(update => update.collection === "printJobs" && update.entity.id === item.payload.printJobId),
        job = update?.collection === "printJobs" ? update.entity : undefined;
      // The accepted job owns its output due time. Receipt serialization can
      // sample the real wall clock later without changing that original intent.
      if (!job || item.id !== `work-${item.payload.printJobId}` || item.timeBasis !== "wall" || Date.parse(item.dueTime) !== Date.parse(job.requestedAt) + 500) throw new HttpError(409, "DEPENDENCY_INTERPRETATION_CHANGED", "Output dependency must match its accepted native job.");
    }
    return retained;
  }
  rampWork(authority: Authority, runId: string, flightId: string) {
    const state = authority.snapshot(runId).state,
      work = authority.pending(runId),
      flights = this.workFlights(state, work);
    return work.filter(w => w.kind === "bag-load" && flights.get(w.id) === flightId).map(item => {
      const row = item.attempt > 0 ? this.store.get("SELECT envelope,receipt FROM receipts WHERE run_id=? AND actor_id=?", runId, `internal:${item.id}:${item.attempt - 1}`) : undefined;
      return {
        work: item,
        rejection: row ? {
          envelope: JSON.parse(row.envelope),
          receipt: JSON.parse(row.receipt)
        } : null
      };
    });
  }
  resolveRamp(authority: Authority, runId: string, actorId: string, role: string, envelope: Extract<CommandEnvelope, {
    command: "resolveRampWork";
  }>, actorKind: string, admit?: () => void) {
    if (role !== "facilitator" || actorKind !== "employee") throw new HttpError(403, "FORBIDDEN", "A current scoped facilitator resolves known rejected ramp work.");
    const snapshot = authority.snapshot(runId),
      state = snapshot.state,
      work = authority.pending(runId),
      item = work.find(w => w.id === envelope.payload.workId),
      bag = state.bags.find(b => b.id === envelope.payload.bagId),
      leg = bag && state.passengerLegs.find(p => p.id === bag.passengerLegId),
      flight = state.flights.find(f => f.id === envelope.payload.flightLegId);
    const row = item && item.attempt > 0 ? this.store.get("SELECT envelope,receipt FROM receipts WHERE run_id=? AND actor_id=? AND operation_id=?", runId, `internal:${item.id}:${item.attempt - 1}`, envelope.payload.rejectedOperationId) : undefined;
    const original = row ? JSON.parse(row.envelope) : null,
      receipt = row ? JSON.parse(row.receipt) : null;
    if (!item || item.kind !== "bag-load" || item.status !== "blocked" || item.attempt !== envelope.payload.attempt || item.operationId !== envelope.payload.workOperationId || item.payload.bagId !== bag?.id || leg?.flightLegId !== flight?.id || !bag?.accepted || bag.loaded || !leg?.boarded || !flight?.actualDeparture || !flight.actualTakeoff || !flight.actualLanding || !flight.actualArrival || flight.revision !== envelope.expected.flightRevision || bag.revision !== envelope.expected.bagRevision || original?.command !== "observeBagLoaded" || original.payload.bagId !== bag.id || receipt?.outcome.status !== "rejected" || receipt.outcome.code !== "MOVEMENT_COMPLETE") throw new HttpError(409, "RAMP_RESOLUTION_CONTEXT_CHANGED", "Resolve only this exact known no-effect ramp rejection with current bag and actual flight facts.");
    this.acceptedDependency(authority, runId, item);
    item.status = "failed";
    item.terminalReason = "RAMP_LOADING_REJECTED";
    item.terminalAt = snapshot.clock.simulationTime;
    item.resolution = {
      operationId: envelope.operationId,
      actorId,
      reason: envelope.payload.reason,
      rejectedOperationId: envelope.payload.rejectedOperationId,
      rejectedAttempt: item.attempt - 1
    };
    delete item.retryAt;
    delete item.blockedContext;
    const audit = {
      id: `audit-${envelope.operationId}`,
      operationId: envelope.operationId,
      command: envelope.command,
      actorId,
      actorKind: "employee" as const,
      workstationId: envelope.workstationId,
      simulationTime: snapshot.clock.simulationTime,
      wallTime: new Date(this.now()).toISOString(),
      outcome: {
        status: "committed" as const,
        code: "RAMP_FAILURE_RESOLVED",
        message: "Known rejected loading retained as terminal failure; bag remains unloaded."
      }
    };
    state.audit.push(audit);
    state.audit = state.audit.slice(-200);
    const changes = {
      updates: [{
        collection: "audit" as const,
        entity: audit
      }],
      tombstones: []
    };
    const result = {
      schemaVersion: 1 as const,
      runId,
      operationId: envelope.operationId,
      command: envelope.command,
      outcome: audit.outcome,
      changes,
      committedCursor: snapshot.cursor,
      simulationTime: snapshot.clock.simulationTime,
      wallTime: audit.wallTime
    };
    authority.save(runId, state, snapshot.clock, work, "operation.committed", envelope.operationId, changes, audit.outcome, {
      actorId,
      envelope,
      value: result,
      admit
    });
    authority.onCommit(runId);
    return result;
  }
  allWork(authority: Authority, runId: string): Work[] {
    return [...authority.pending(runId), ...this.store.all("SELECT record FROM historical_work WHERE run_id=?", runId).map(row => JSON.parse(row.record))];
  }
  list(runId: string, before?: number, access?: {
    airlines: string[];
    stations: string[];
  }, limit = 100, beforeFlight?: string) {
    const rows = this.store.all("SELECT flight_id,retired_at,history_until FROM flight_archives WHERE run_id=? AND history_until>=? AND (retired_at<? OR (retired_at=? AND flight_id>?)) AND (? OR json_extract(graph,'$.flights[0].operatingCarrier') IN (SELECT value FROM json_each(?))) AND (? OR json_extract(graph,'$.flights[0].departureStation') IN (SELECT value FROM json_each(?))) ORDER BY retired_at DESC,flight_id ASC LIMIT ?", runId, this.now(), before ?? Number.MAX_SAFE_INTEGER, beforeFlight ? before : -1, beforeFlight ?? "", !access || access.airlines.includes("*") ? 1 : 0, JSON.stringify(access?.airlines ?? []), !access || access.stations.includes("*") ? 1 : 0, JSON.stringify(access?.stations ?? []), limit + 1);
    const page = rows.slice(0, limit),
      last = page.at(-1);
    return {
      entries: page.map(row => ({
        flightLegId: row.flight_id,
        readOnly: true,
        retiredAt: new Date(row.retired_at).toISOString(),
        historyUntil: new Date(row.history_until).toISOString()
      })),
      nextBefore: rows.length > limit && last ? {
        retiredAt: last.retired_at,
        flightLegId: last.flight_id
      } : null
    };
  }
  read(runId: string, flightId: string, includeExpired = false) {
    const row = this.store.get("SELECT * FROM flight_archives WHERE run_id=? AND flight_id=?", runId, flightId);
    if (!row) throw new HttpError(404, "ARCHIVE_NOT_FOUND", "Choose a retained dated flight.");
    if (!includeExpired && row.history_until < this.now()) throw new HttpError(410, "HISTORY_EXPIRED", "This history display interval ended; original identity protection remains.");
    return {
      flightLegId: flightId,
      readOnly: true,
      retiredAt: new Date(row.retired_at).toISOString(),
      historyUntil: new Date(row.history_until).toISOString(),
      state: JSON.parse(row.graph) as OperationalState,
      work: this.store.all("SELECT record FROM historical_work WHERE run_id=? AND flight_id=? ORDER BY work_id", runId, flightId).map(row => JSON.parse(row.record) as Work)
    };
  }
  resolve(runId: string, collection: string, id: string, includeExpired = true) {
    const row = this.store.get("SELECT flight_id FROM archived_entities WHERE run_id=? AND collection=? AND entity_id=?", runId, collection, id);
    return row ? this.graph(runId, row.flight_id, includeExpired) : undefined;
  }
  private graph(runId: string, flightId: string, includeExpired = true): OperationalState {
    const row = this.store.get("SELECT graph,history_until FROM flight_archives WHERE run_id=? AND flight_id=?", runId, flightId);
    if (!row) throw new HttpError(404, "ARCHIVE_NOT_FOUND", "Choose a retained dated flight.");
    if (!includeExpired && row.history_until < this.now()) throw new HttpError(410, "HISTORY_EXPIRED", "This history display interval ended; original identity protection remains.");
    return JSON.parse(row.graph);
  }
  resolveTyped(runId: string, entity: EntityReference) {
    const scope = this.store.get("SELECT tenant_id FROM run_scopes WHERE run_id=?", runId);
    if (scope?.tenant_id !== entity.tenantId || entity.namespace !== `synthetic:${runId}`) return undefined;
    const row = this.store.get("SELECT flight_id FROM archived_typed_entities WHERE run_id=? AND kind=? AND entity_id=?", runId, entity.kind, entity.id);
    return row ? this.graph(runId, row.flight_id) : undefined;
  }
  target(runId: string, envelope: CommandEnvelope) {
    const payload = envelope.payload as Record<string, unknown>;
    for (const [field, collection] of [["flightLegId", "flights"], ["passengerLegId", "passengerLegs"], ["bagId", "bags"], ["documentId", payload.documentKind === "bag" ? "bags" : "boardingDocuments"], ["printJobId", "printJobs"]] as const) {
      const id = payload[field];
      if (typeof id === "string") {
        const graph = this.resolve(runId, collection, id);
        if (graph) return graph;
      }
    }
    return undefined;
  }
  /** Every historical graph disclosed by one unchanged native result. */
  receiptFlights(runId: string, envelope: CommandEnvelope, receipt: Receipt) {
    const flights = new Map(this.replayFlights(runId, receipt.changes, envelope.payload).map(flight => [flight.id, flight]));
    for (const flight of receipt.outcome.context?.flights ?? []) flights.set(flight.id, flight);
    return [...flights.values()];
  }
  historyFlight(runId: string, flightId: string) {
    const row = this.store.get("SELECT json_extract(graph,'$.flights[0]') AS flight,history_until FROM flight_archives WHERE run_id=? AND flight_id=?", runId, flightId);
    return row ? {
      flight: JSON.parse(row.flight) as OperationalState["flights"][number],
      visible: row.history_until >= this.now()
    } : undefined;
  }
  replayFlights(runId: string, changes: {
    updates: {
      collection: string;
      entity: any;
    }[];
    tombstones: {
      collection: string;
      id: string;
    }[];
  }, payload?: Record<string, unknown>) {
    const references = [...changes.updates.map(update => ({
      collection: update.collection,
      id: update.entity.id
    })), ...changes.tombstones];
    const targets = (payload: Record<string, unknown>) => {
      if (typeof payload.token === "string") {
        const token = payload.token.split(":");
        if (token.length === 4 && token[0] === "SIM" && token[1] === runId && /^[1-9]\d*$/.test(token[3] ?? "")) references.push({
          collection: "boardingDocuments",
          id: token[2]!
        });
      }
      for (const [field, collection] of [["flightLegId", "flights"], ["passengerLegId", "passengerLegs"], ["bagId", "bags"], ["documentId", payload.documentKind === "bag" ? "bags" : "boardingDocuments"], ["printJobId", "printJobs"]]) if (typeof payload[field] === "string") references.push({
        collection,
        id: payload[field]
      });
    };
    if (payload) targets(payload);
    for (const update of changes.updates.filter(update => update.collection === "audit")) {
      const row = this.store.get("SELECT envelope FROM receipts WHERE run_id=? AND actor_id=? AND operation_id=?", runId, update.entity.actorId, update.entity.operationId);
      if (row) targets(JSON.parse(row.envelope).payload);
    }
    const flights = new Map<string, OperationalState["flights"][number]>();
    for (const reference of references) {
      const rows = this.store.all("SELECT a.flight_id,json_extract(a.graph,'$.flights[0]') AS flight FROM archived_entities e JOIN flight_archives a ON a.run_id=e.run_id AND a.flight_id=e.flight_id WHERE e.run_id=? AND e.collection=? AND e.entity_id=?", runId, reference.collection, reference.id);
      for (const row of rows) if (!flights.has(row.flight_id)) flights.set(row.flight_id, JSON.parse(row.flight));
    }
    return [...flights.values()];
  }
  retained(runId: string) {
    return {
      dependencies: this.store.all("SELECT * FROM accepted_work_dependencies WHERE run_id=? ORDER BY work_id", runId),
      programs: this.store.all("SELECT * FROM flight_movement_programs WHERE run_id=? ORDER BY flight_id", runId),
      archives: this.store.all("SELECT * FROM flight_archives WHERE run_id=? ORDER BY flight_id", runId),
      typedEntities: this.store.all("SELECT * FROM archived_typed_entities WHERE run_id=? ORDER BY kind,entity_id", runId),
      entities: this.store.all("SELECT * FROM archived_entities WHERE run_id=? ORDER BY collection,entity_id,flight_id", runId),
      work: this.store.all("SELECT * FROM historical_work WHERE run_id=? ORDER BY work_id", runId)
    };
  }
  retentionReady(authority: Authority, runId: string) {
    const retained = new RunPersistence(this.store).read({kind:'pending',id:runId});
    if (!retained || typeof retained.pending !== "string") throw Error("Invalid retained work.");
    const current = decodeRetainedPending(retained.pending),
      historical = this.store.all("SELECT work_id,record FROM historical_work WHERE run_id=?", runId).map(row => {
        if (typeof row.record !== "string") throw Error("Invalid retained work.");
        const item = decodeRetainedWork(row.record);
        if (item.id !== row.work_id) throw Error("Invalid retained work projection.");
        return item;
      });
    const verified = new Set<Work>();
    const verifyTerminal = (item: Work) => {
      const flightId = this.workFlights(authority.snapshot(runId).state, [item]).get(item.id)
        ?? this.store.get("SELECT flight_id FROM historical_work WHERE run_id=? AND work_id=?", runId, item.id)?.flight_id;
      if (typeof flightId !== "string") throw Error("Retained terminal work changed");
      this.verifyTerminalWork(authority, runId, item, flightId);
      verified.add(item);
    };
    const acceptedReady = this.store.all("SELECT work_id FROM accepted_work_dependencies WHERE run_id=?", runId).map(dependency => {
      const matches = [...current, ...historical].filter(item => item.id === dependency.work_id);
      if (matches.length === 0) return false; // Missing originals never authorize deletion.
      if (matches.length !== 1) throw Error("Retained accepted work must match its immutable origin.");
      const item = matches[0]!;
      this.acceptedDependency(authority, runId, item);
      if (!terminal(item)) return false;
      verifyTerminal(item);
      return true;
    }).every(ready => ready);
    // Unaccepted nonterminal generation may expire. A terminal claim still needs
    // its genuine source interpretation, not merely a forged status string.
    for (const item of [...current, ...historical]) if (terminal(item) && !verified.has(item)) verifyTerminal(item);
    return acceptedReady;
  }
  verifyTerminalWork(authority: Authority, runId: string, item: Work, flightId: string) {
    const resident = authority.snapshot(runId);
    if (!terminal(item) || (item.status === "cancelled" || item.status === "failed") && (typeof item.terminalAt !== "string" || !Number.isFinite(Date.parse(item.terminalAt)) || !item.terminalReason) || item.status !== "cancelled" && item.status !== "failed" && (item.terminalAt || item.terminalReason)) throw Error("Retained terminal work changed");
    const graph = resident.state.flights.some(flight => flight.id === flightId) ? resident.state : this.graph(runId, flightId);
    if (item.status === "cancelled") {
      const flight = graph.flights.find(flight => flight.id === flightId),
        prefix = `internal:${item.id}:`;
      if (!flight?.actualDeparture || !["check-in", "pass-output", "bag-accept", "boarding", "gate-change"].includes(item.kind) || item.terminalReason !== "ORIGIN_SERVICING_ENDED" || Date.parse(item.terminalAt!) < Date.parse(flight.actualDeparture) || Date.parse(item.terminalAt!) > Date.parse(resident.clock.simulationTime) || this.store.get("SELECT 1 FROM receipts WHERE run_id=? AND substr(actor_id,1,?)=? AND json_extract(receipt,'$.outcome.status')='committed' LIMIT 1", runId, prefix.length, prefix)) throw Error("Unused servicing cancellation interpretation changed");
    }
    if (item.status === "done" && (item.kind === "bag-load" && !graph.bags.some(bag => bag.id === item.payload.bagId && bag.loaded) || item.kind === "print" && !graph.printJobs.some(job => job.id === item.payload.printJobId && job.state !== "pending"))) throw Error("Accepted dependency completion changed");
    if (item.status === "failed") {
      const proof = item.resolution,
        original = proof ? authority.lookup(runId, `internal:${item.id}:${proof.rejectedAttempt}`, proof.rejectedOperationId) : undefined,
        resolved = proof ? authority.lookup(runId, proof.actorId, proof.operationId) : undefined;
      const resolutionRow = proof ? this.store.get("SELECT envelope FROM receipts WHERE run_id=? AND actor_id=? AND operation_id=?", runId, proof.actorId, proof.operationId) : undefined,
        resolutionRequest = resolutionRow ? JSON.parse(resolutionRow.envelope) : undefined,
        rejectionRow = proof ? this.store.get("SELECT envelope FROM receipts WHERE run_id=? AND actor_id=? AND operation_id=?", runId, `internal:${item.id}:${proof.rejectedAttempt}`, proof.rejectedOperationId) : undefined,
        rejectionRequest = rejectionRow ? JSON.parse(rejectionRow.envelope) : undefined;
      if (!proof || resolutionRequest?.command !== "resolveRampWork" || resolutionRequest.payload.workId !== item.id || resolutionRequest.payload.bagId !== item.payload.bagId || resolutionRequest.payload.flightLegId !== flightId || resolutionRequest.payload.attempt !== item.attempt || resolutionRequest.payload.workOperationId !== item.operationId || resolutionRequest.payload.rejectedOperationId !== proof.rejectedOperationId || resolutionRequest.payload.reason !== proof.reason || rejectionRequest?.command !== "observeBagLoaded" || rejectionRequest.payload.bagId !== item.payload.bagId || rejectionRequest.workstationId !== item.workstationId) throw Error("Ramp original interpretation changed");
      if (item.kind !== "bag-load" || item.terminalReason !== "RAMP_LOADING_REJECTED" || !proof || proof.rejectedAttempt !== item.attempt - 1 || original?.command !== "observeBagLoaded" || original.outcome.status !== "rejected" || original.outcome.code !== "MOVEMENT_COMPLETE" || resolved?.command !== "resolveRampWork" || resolved.outcome.status !== "committed" || item.terminalAt !== resolved.simulationTime) throw Error("Known ramp resolution changed");
    } else if (item.resolution) throw Error("Unexpected ramp resolution");
    if (item.status === "done" && (item.kind === "print" || item.kind === "bag-load")) {
      const actorId = `internal:${item.id}:${item.attempt}`,
        original = authority.lookup(runId, actorId, item.operationId),
        row = this.store.get("SELECT envelope FROM receipts WHERE run_id=? AND actor_id=? AND operation_id=?", runId, actorId, item.operationId),
        request = row ? JSON.parse(row.envelope) : undefined,
        command = item.kind === "print" ? "completePrintJob" : "observeBagLoaded";
      if (original?.outcome.status !== "committed" || original.command !== command || request?.command !== command || request.workstationId !== item.workstationId || (item.kind === "print" ? request.payload.printJobId !== item.payload.printJobId : request.payload.bagId !== item.payload.bagId)) throw Error("Accepted dependency completion interpretation changed");
    }
  }
  verify(authority: Authority, runId: string) {
    const resident = authority.snapshot(runId),
      retained = this.retained(runId),
      seen = new Set(resident.state.flights.map(f => f.id));
    for (const row of retained.archives) {
      if (digest(row.graph) !== row.digest || row.history_until - row.retired_at < 30 * day || seen.has(row.flight_id)) throw Error("Archive interpretation changed");
      const state = snapshotSchema.parse({
        ...resident,
        state: JSON.parse(row.graph)
      }).state;
      assertInvariants(state);
      if (this.flightAudit(runId, state).length !== state.audit.length) throw Error("Archived audit target interpretation changed");
      if (state.flights.length !== 1 || state.flights[0]!.id !== row.flight_id || !state.flights[0]!.actualArrival) throw Error("Archive movement changed");
      seen.add(row.flight_id);
    }
    const expectedEntities: string[] = [],
      expectedTyped: string[] = [],
      scope = this.store.get("SELECT tenant_id,workspace_id FROM run_scopes WHERE run_id=?", runId);
    for (const row of retained.archives) {
      const state = this.graph(runId, row.flight_id);
      for (const collection of ["flights", "passengerLegs", "passengers", "reservations", "segments", "coupons", "seats", "boardingDocuments", "bags", "printJobs", "readiness", "audit"] as EntityCollection[]) for (const entity of state[collection]) expectedEntities.push(JSON.stringify([collection, entity.id, row.flight_id]));
      if (!scope) throw Error("Archived tenant scope missing");
      for (const record of syntheticSource({
        ...resident,
        state
      }, {
        tenantId: scope.tenant_id,
        workspaceId: scope.workspace_id,
        actorId: "internal:archive",
        canAdmin: false,
        canOperate: false,
        airlines: ["*"],
        stations: ["*"],
        authorize: () => true
      }).records) expectedTyped.push(JSON.stringify([record.kind, record.id, row.flight_id]));
    }
    const actualEntities = retained.entities.map(row => JSON.stringify([row.collection, row.entity_id, row.flight_id])),
      actualTyped = retained.typedEntities.map(row => JSON.stringify([row.kind, row.entity_id, row.flight_id]));
    if (JSON.stringify(expectedEntities.sort()) !== JSON.stringify(actualEntities.sort()) || JSON.stringify(expectedTyped.sort()) !== JSON.stringify(actualTyped.sort())) throw Error("Archive target interpretation changed");
    for (const row of retained.work) {
      const item = JSON.parse(row.record) as Work;
      if (item.id !== row.work_id) throw Error("Retained terminal work changed");
      this.verifyTerminalWork(authority, runId, item, row.flight_id);
    }
    const work = this.allWork(authority, runId),
      workById = new Map(work.map(item => [item.id, item]));
    for (const item of work.filter(item => item.kind === "print" || item.kind === "bag-load")) this.acceptedDependency(authority, runId, item);
    if (retained.dependencies.length !== work.filter(item => item.kind === "print" || item.kind === "bag-load").length) throw Error("Accepted dependency membership changed");
    if (new Set(work.map(w => w.id)).size !== work.length) throw Error("Duplicate retained work");
    for (const row of retained.programs) {
      const program = JSON.parse(row.program);
      const original = JSON.parse(authority.record(runId).initial_state).flights.find((flight: {
        id: string;
      }) => flight.id === row.flight_id) ?? JSON.parse(this.store.get("SELECT admission FROM generation_legs WHERE run_id=? AND flight_id=?", runId, row.flight_id)?.admission ?? "null")?.records?.flights[0];
      if (row.version !== "ltm-movement-v1" || program.version !== row.version || program.flightLegId !== row.flight_id || program.scheduledDeparture !== original?.scheduledDeparture || program.scheduledArrival !== original?.scheduledArrival || program.declarations.length !== 4 || !seen.has(row.flight_id) || program.declarations.some((declaration: {
        milestone: string;
      }, index: number) => declaration.milestone !== FLIGHT_MOVEMENT_SEQUENCE[index]!.milestone) || new Set(program.declarations.map((declaration: {
        workId: string;
      }) => declaration.workId)).size !== 4 || new Set(program.declarations.map((declaration: {
        operationId: string;
      }) => declaration.operationId)).size !== 4) throw Error("Movement program changed");
      for (const declared of program.declarations) {
        const item = workById.get(declared.workId);
        if (!item || item.kind !== "flight-movement" || item.payload.flightLegId !== row.flight_id || item.payload.milestone !== declared.milestone || item.attempt === 0 && item.operationId !== declared.operationId) throw Error("Movement dependency changed");
      }
    }
  }
}
