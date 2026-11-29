import {WorkLedger} from './work-ledger.js';
import { prepareStoredTransition } from "@airline/domain/stored-node";
import {RunPersistence} from './run-persistence.js';
import { CurrentState, type ScannerCommitDecisions } from "./current-state.js";
import { FlightArchives } from "./flight-archives.js";
import { randomUUID } from "node:crypto";
import { setImmediate as yieldToIO } from "node:timers/promises";
import { readFileSync } from "node:fs";
import {
  createInitialState,
  STATION_MOVEMENT_PROGRAM,
  FLIGHT_MOVEMENT_SEQUENCE,
  transitionDelegatedHold,
  chooseBackgroundSeat,
  currentReadiness,
  windows,
} from "@airline/domain";
import type {
  Clock,
  CommandEnvelope,
  Fixture,
  JournalEvent,
  OperationalState,
  ReadonlyOperationalState,
  Preset,
  Receipt,
  Role,
  Snapshot,
  WorkIntent,
  DelegatedHoldCommandEnvelope,
} from "@airline/contracts";
import { Store } from "./store.js";
import { canonical, HttpError } from "./auth.js";
const readFixture = (name: string) => JSON.parse(
  readFileSync(
    new URL(
      `../../../docs/specifications/fixtures/${name}.json`,
      import.meta.url,
    ),
    "utf8",
  ),
) as Fixture;
// New runs start from the current fixture. A retained run keeps the state it was created with.
const fixture = readFixture("domestic-departure-v2");
// Earlier fixture versions stay recognizable, so a retained run without a stored seed can still be backfilled.
const knownFixtures = [fixture, readFixture("domestic-departure-v1")];
interface ScenarioProgram {
  schema: string;
  programId: string;
  clock: {
    initialState: Clock["state"];
    defaultSpeed: Clock["speed"];
    visitorSpeeds: number[];
    staffSpeeds: number[];
    inactivityPauseMinutes: number;
  };
  backgroundCheckIn: {
    startsMinutesBeforeEstimatedDeparture: number;
    mainCadenceSimulationSeconds: number;
    companionCadenceSimulationSeconds: number;
    excludePassengerIds: string[];
    reservedPresentationSeats: string[];
  };
  backgroundBoarding: {
    cadenceSimulationSeconds: number;
    excludePassengerIds: string[];
    requiresEmployeeStartedBoarding: boolean;
    autoCloseout: boolean;
  };
  virtualRamp: { loadDelayAfterPassengerBoardsSimulationSeconds: number };
  presets: {
    "core-recovery": {
      faults: (
        | {
            kind: "gate-and-delay-change";
            flightLegId: string;
            dueMinutesBeforeOriginalDeparture: number;
            gate: string;
            delayMinutes: number;
          }
        | { kind: "fail-next-output"; deviceId: string }
      )[];
    };
  };
}
const program = JSON.parse(
  readFileSync(
    new URL(
      "../../../docs/specifications/fixtures/departure-program-v1.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as ScenarioProgram;
const coreGateChange = program.presets["core-recovery"].faults.find(
  (
    fault,
  ): fault is Extract<
    ScenarioProgram["presets"]["core-recovery"]["faults"][number],
    { kind: "gate-and-delay-change" }
  > => fault.kind === "gate-and-delay-change",
);
if (
  program.schema !== "airline-ops-lab-scenario-program/v1" ||
  program.programId !== "departure-program-v1" ||
  !coreGateChange ||
  program.backgroundBoarding.requiresEmployeeStartedBoarding !== true ||
  program.backgroundBoarding.autoCloseout !== false
)
  throw new Error(
    "The scenario program does not match this operational authority version.",
  );
export interface Work {
  id: string;
  kind: "check-in" | "pass-output" | "bag-accept" | "boarding" | "gate-change" | "flight-movement" | "print" | "bag-load";
  dueTime: string;
  timeBasis: "simulation" | "wall";
  order: number;
  status: "pending" | "blocked" | "done" | "cancelled" | "failed";
  terminalReason?: "ORIGIN_SERVICING_ENDED" | "RAMP_LOADING_REJECTED";
  resolution?: { operationId:string; actorId:string; reason:string; rejectedOperationId:string; rejectedAttempt:number };
  terminalAt?: string;
  attempt: number;
  operationId: string;
  payload: Record<string, any>;
  workstationId: string;
  blockedContext?: string;
  retryAt?: string;
}
export interface RunRecord {
  id: string;
  preset: Preset;
  kind: "visitor" | "staff";
  status: "active" | "replaced" | "expired";
  replacement?: string;
  created: number;
  activity: number;
  retained_until: number;
  sequence: number;
  state: string;
  initial_state: string;
  clock: string;
  pending: string;
}
export type RunMetadata = Omit<
  RunRecord,
  "state" | "initial_state" | "clock" | "pending"
>;
const iso = (ms: number) => new Date(ms).toISOString();
const emptyChanges = () => ({ updates: [], tombstones: [] });
export class Authority {
  readonly runs: RunPersistence;
  private readonly ordinaryRunWrites = {
    write:(change:Extract<Parameters<RunPersistence['write']>[0],{kind:'operation'}>) =>
      this.runs.write(change),
  };
  private readonly archiveRunWrites = {
    write:(change:Extract<Parameters<RunPersistence['write']>[0],{kind:'operation'}>) =>
      this.runs.writeArchiveRetirement(change),
  };
  private readonly workLedger: WorkLedger;
  private autonomousPulsesStopped = false;
  /** Stop only unaccepted autonomous catch-up, between committed work beats. */
  stopAutonomousPulses() { this.autonomousPulsesStopped = true; }
  readonly archives: FlightArchives;
  private readonly currentState: CurrentState;
  lifecycle?: {
    prepareWork?(runId:string):void;
    effectsAllowed(runId: string): boolean;
    autonomous(runId: string): boolean;
    desired(runId: string): "running" | "paused";
    commitControl(runId: string, envelope: CommandEnvelope, receipt: Receipt): void;
  };
  effectsAllowed(runId:string) { return this.lifecycle?.effectsAllowed(runId) ?? true; }
  assertEffect(runId:string) { if(!this.effectsAllowed(runId))throw new HttpError(409,"ENVIRONMENT_MAINTENANCE","This restored environment needs verified explicit resume before operational effects."); }
  activateAutonomous(runId: string) {
    const snapshot = this.snapshot(runId);
    const clock = { ...snapshot.clock, state: this.lifecycle!.desired(runId), speed: 1 as const, reason: undefined };
    this.save(runId, null, clock, null, "clock.changed", randomUUID(), emptyChanges());
    this.store.afterCommit(() => this.anchors.set(runId, { wall: this.now(), simulation: Date.parse(clock.simulationTime) }));
  }
  queues = new Map<string, Promise<unknown>>();
  anchors = new Map<string, { wall: number; simulation: number }>();
  onCommit: (runId: string) => void = () => {};
  onPersistedState: (runId: string, state: OperationalState, simulationTime: string) => void = () => {};
  constructor(
    readonly store: Store,
    readonly now: () => number = Date.now,
    readonly log: (entry: Record<string, unknown>) => void = () => {},
    readonly options: { captureCommittedClock?: boolean } = {},
  ) {this.workLedger=new WorkLedger(store,now);this.runs=new RunPersistence(store);this.currentState=new CurrentState(store);this.archives=new FlightArchives(store,now);store.db.exec("CREATE TABLE IF NOT EXISTS generation_work_execution(run_id TEXT NOT NULL REFERENCES runs(id),work_id TEXT NOT NULL,interpretation TEXT NOT NULL,PRIMARY KEY(run_id,work_id))");}
  /** Backfill from retained provenance, never from a presentation label. */
  backfillNativeCarriers() {
    this.store.transaction(() => {
      for (const row of this.runs.read({kind:"records",status:"all"})) {
        const importedRow = this.store.get("SELECT value FROM training_imports WHERE run_id=?", row.id);
        const imported = importedRow ? JSON.parse(importedRow.value) : undefined;
        const current = JSON.parse(row.state) as OperationalState;
        const initial = JSON.parse(row.initial_state) as OperationalState;
        let changed = false;
        for (const state of [current, initial]) for (const flight of state.flights) {
          if (flight.operatingCarrier !== undefined) continue;
          const carrier = imported?.syntheticFlightId === flight.id ? imported.importedFlight?.airline : "LAB";
          if (typeof carrier !== "string" || !/^[A-Z0-9]{2,3}$/.test(carrier)) throw new Error(`Run ${row.id} has invalid retained carrier provenance.`);
          flight.operatingCarrier = carrier; changed = true;
        }
        if (changed) this.runs.write({kind:"backfill",id:row.id,state:current,initial});
      }
    });
  }
  backfillFixtureSeeds() {
    this.store.transaction(() => {
      for (const row of this.runs.read({kind:"records",status:"all"})) {
        const current = JSON.parse(row.state),
          initial = JSON.parse(row.initial_state);
        let changed = false;
        for (const state of [current, initial]) {
          if (state.seed !== undefined) {
            if (!Number.isSafeInteger(state.seed) || state.seed < 0)
              throw new Error(
                `Run ${row.id} has an invalid stored fixture seed.`,
              );
            continue;
          }
          const versions = state.versions;
          const origin = knownFixtures.find(known =>
            versions?.fixtureId === known.fixtureId &&
            versions?.generatorVersion === known.generatorVersion &&
            versions?.policyId === known.policyId);
          if (!origin || versions?.programId !== program.programId)
            throw new Error(
              `Cannot backfill a missing seed for unrecognized run ${row.id}.`,
            );
          state.seed = origin.seed;
          changed = true;
        }
        if (changed)
          this.runs.write({kind:"backfill",id:row.id,state:current,initial});
      }
    });
  }
  queue<T>(runId: string, fn: () => Promise<T> | T): Promise<T> {
    const prior = this.queues.get(runId) ?? Promise.resolve();
    const result = prior
      .catch(() => {})
      .then(async () => {
        if (this.effectsAllowed(runId))
        for (const accepted of this.store.all(
          "SELECT * FROM intents WHERE run_id=? ORDER BY rowid",
          runId,
        ))
          await this.finishIntent(
            runId,
            accepted.actor_id,
            JSON.parse(accepted.envelope),
            accepted.target,
          );
        return fn();
      });
    this.queues.set(runId, result);
    void result
      .finally(() => {
        if (this.queues.get(runId) === result) this.queues.delete(runId);
      })
      .catch(() => {});
    return result;
  }
  record(id: string): RunRecord {
    const row = this.runs.read({kind:"record",id});
    if (!row)
      throw new HttpError(404, "RUN_NOT_FOUND", "This run was not found.");
    return row;
  }
  metadata(id: string): RunMetadata {
    const row = this.runs.read({kind:'metadata',id});
    if (!row)
      throw new HttpError(404, "RUN_NOT_FOUND", "This run was not found.");
    return row;
  }
  clock(id: string): Clock {
    const row = this.runs.read({kind:'clock',id});
    if (!row)
      throw new HttpError(404, "RUN_NOT_FOUND", "This run was not found.");
    return JSON.parse(row.clock);
  }
  pending(id: string): Work[] {
    const row = this.runs.read({kind:"pending",id});
    if (!row)
      throw new HttpError(404, "RUN_NOT_FOUND", "This run was not found.");
    return JSON.parse(row.pending);
  }
  private settlePending(id:string,target:number,acceptedOnly:boolean):Work[] {
    if(acceptedOnly)return this.pending(id);
    const captured=this.workLedger.capture({kind:'settle',runId:id,target});
    if(!captured)throw new HttpError(404,'RUN_NOT_FOUND','This run was not found.');
    return captured.detached ?? JSON.parse(captured.raw);
  }
  snapshot(id: string): Snapshot {
    const r = this.runs.read({kind:"snapshot",id});
    if (!r)
      throw new HttpError(404, "RUN_NOT_FOUND", "This run was not found.");
    return {
      schemaVersion: 1,
      runId: id,
      cursor: { runId: id, sequence: r.sequence },
      clock: JSON.parse(r.clock),
      state: JSON.parse(r.state),
      run: {
        id,
        preset: r.preset,
        kind: r.kind,
        status: r.status,
        ...(r.replacement ? { replacementRunId: r.replacement } : {}),
      },
    };
  }
  withScannerCommitDecisions(id: string, use: (decisions: ScannerCommitDecisions) => void): void {
    this.currentState.withScannerCommitDecisions(id, use);
  }
  create(
    preset: Preset,
    kind: "visitor" | "staff",
    actorId: string,
    initialise?: (state: OperationalState) => {
      state: OperationalState;
      simulationTime?: string;
    },
  ): Snapshot {
    const id = randomUUID();
    const initial = initialise?.(
      createInitialState(fixture, { runId: id, preset }),
    );
    const state =
      initial?.state ?? createInitialState(fixture, { runId: id, preset });
    const now = this.now();
    const clock: Clock = {
      state: program.clock.initialState,
      simulationTime: initial?.simulationTime ?? fixture.referenceTime,
      speed: program.clock.defaultSpeed,
    };
    this.store.transaction(() => {
      this.runs.write({kind:'create',run:{id,preset,kind,status:'active',created:now,activity:now,retained_until:now + (kind === 'staff' ? 7 * 86400000 : 86400000)},state,clock,seedPending:()=>this.seedWork(state,preset)});
      this.store.run(
        "INSERT INTO memberships(run_id,actor_id,role) VALUES(?,?,?)",
        id,
        actorId,
        kind === "staff" ? "facilitator" : "visitor-agent",
      );
      this.occupancy(id, state);
      this.onPersistedState(id, state, clock.simulationTime);
    });
    return this.snapshot(id);
  }
  /** Initial canonical graph is policy-owned, never owned by the first browser. */
  createEnvironment(input: { environmentId: string; carrier: string; seed: number; referenceTime: string; preset: Preset }, validate: (state: OperationalState) => void): Snapshot {
    const shifted = structuredClone(fixture);
    const offset = Date.parse(input.referenceTime) - Date.parse(fixture.referenceTime);
    const shift = (value: unknown): unknown => {
      if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:/.test(value)) return new Date(Date.parse(value) + offset).toISOString();
      if (Array.isArray(value)) return value.map(shift);
      if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shift(item)]));
      return value;
    };
    const source = shift(shifted) as Fixture;
    source.seed = input.seed; source.referenceTime = input.referenceTime;
    return this.store.transaction(() => {
      const owner = `synthetic-environment:${input.environmentId}`;
      const snapshot = this.create(input.preset, "staff", owner, original => {
        const state = createInitialState(source, { runId: original.runId, preset: input.preset, operatingCarrier: input.carrier });
        for (const flight of state.flights) flight.originDate = flight.departureLocalDate!;
        validate(state);
        return { state, simulationTime: input.referenceTime };
      });
      // Simulator policy needs no human membership. Named participation is separate.
      this.store.run("DELETE FROM memberships WHERE run_id=? AND actor_id=?", snapshot.runId, owner);
      return snapshot;
    });
  }
  seedWork(state: OperationalState, preset: Preset): Work[] {
    const work: Work[] = [];
    let order = 0;
    const add = (
      kind: Work["kind"],
      due: number,
      payload: Record<string, any>,
    ) =>
      work.push({
        id: randomUUID(),
        kind,
        dueTime: iso(due),
        timeBasis: "simulation",
        order: order++,
        status: "pending",
        attempt: 0,
        operationId: randomUUID(),
        payload,
        workstationId: "simulator",
      });
    for (const f of state.flights) {
      if (f.mode === "closed" || f.actualDeparture || f.actualArrival || f.movementStatus === "canceled" || f.movementStatus === "diverted") continue;
      const legs = state.passengerLegs.filter(
        (p) =>
          p.flightLegId === f.id &&
          !program.backgroundCheckIn.excludePassengerIds.includes(
            p.passengerId,
          ),
      );
      const needs = legs.filter((p) => !p.accepted);
      const start =
        Date.parse(f.estimatedDeparture) -
        program.backgroundCheckIn.startsMinutesBeforeEstimatedDeparture * 60000;
      needs.forEach((p, i) =>
        add(
          "check-in",
          start +
            i *
              (f.id === coreGateChange!.flightLegId
                ? program.backgroundCheckIn.mainCadenceSimulationSeconds
                : program.backgroundCheckIn.companionCadenceSimulationSeconds) *
              1000,
          { passengerLegId: p.id },
        ),
      );
      add("boarding", Date.parse(windows(f).boardingOpen), {
        flightLegId: f.id,
      });
    }
    if (preset === "core-recovery") {
      const fault = coreGateChange!;
      const flight = state.flights.find((f) => f.id === fault.flightLegId);
      if (flight)
        add(
          "gate-change",
          Date.parse(flight.scheduledDeparture) -
            fault.dueMinutesBeforeOriginalDeparture * 60000,
          {
            flightLegId: flight.id,
            gate: fault.gate,
            delayMinutes: fault.delayMinutes,
          },
        );
    }
    if (preset === "station-operations")
      for (const observation of STATION_MOVEMENT_PROGRAM)
        add("flight-movement", Date.parse(observation.observedAt), { ...observation });
    return work;
  }
  occupancy(id: string, state: OperationalState) {
    this.store.run("DELETE FROM seat_occupancy WHERE run_id=?", id);
    for (const p of state.passengerLegs)
      if (p.seat)
        this.store.run(
          "INSERT INTO seat_occupancy VALUES(?,?,?,?)",
          id,
          p.flightLegId,
          p.seat,
          p.id,
        );
  }
  save(
    id: string,
    state: OperationalState | null,
    clock: Clock,
    pending: Work[] | null,
    eventType: JournalEvent["type"],
    operationId: string,
    changes: JournalEvent["changes"],
    outcome?: JournalEvent["outcome"],
    receipt?: { actorId: string; envelope: CommandEnvelope | DelegatedHoldCommandEnvelope; value: Receipt; admit?: () => void },
  ) {
    return this.saveUsing(this.ordinaryRunWrites,id,state,clock,pending,eventType,operationId,changes,outcome,receipt);
  }

  /** One archive event and its pending replacement share an owned rollback boundary. */
  saveArchiveRetirement(id:string,state:OperationalState,clock:Clock,pending:Work[],changes:JournalEvent["changes"]) {
    return this.saveUsing(this.archiveRunWrites,id,state,clock,pending,"operation.committed",randomUUID(),changes,{
      status:"committed",code:"HISTORY_RETAINED",
      message:"Terminal simulator work and completed aircraft graphs were retained separately.",
    });
  }

  private saveUsing(
    publication:{write(change:Extract<Parameters<RunPersistence['write']>[0],{kind:'operation'}>):void},
    id: string,
    state: OperationalState | null,
    clock: Clock,
    pending: Work[] | null,
    eventType: JournalEvent["type"],
    operationId: string,
    changes: JournalEvent["changes"],
    outcome?: JournalEvent["outcome"],
    receipt?: { actorId: string; envelope: CommandEnvelope | DelegatedHoldCommandEnvelope; value: Receipt; admit?: () => void },
  ) {
    return this.store.transaction(() => {
      receipt?.admit?.();
      const r = this.metadata(id),
        sequence = r.sequence + 1;
      const wallTime = iso(this.now());
      const event: JournalEvent = {
        schemaVersion: 1,
        runId: id,
        sequence,
        simulationTime: clock.simulationTime,
        wallTime,
        operationId,
        type: eventType,
        changes,
        clock,
        outcome,
      };
      if (state === null || pending === null) {
        if (
          state !== null ||
          pending !== null ||
          eventType !== "clock.changed" ||
          changes.updates.length ||
          changes.tombstones.length ||
          receipt
        )
          throw new Error(
            "Only clock checkpoints may retain state and pending work.",
          );
        this.runs.write({kind:'checkpoint',id,clock,sequence});
      } else
        publication.write({kind:'operation',id,state,clock,pending,sequence});
      if (changes.updates.some((update) => update.collection === "seats"))
        this.occupancy(id, state!);
      if (state) this.onPersistedState(id, state, clock.simulationTime);
      if (eventType === "run.replaced")
        event.run = {
          id,
          preset: r.preset,
          kind: r.kind,
          status: r.status,
          ...(r.replacement ? { replacementRunId: r.replacement } : {}),
        };
      if (receipt) {
        receipt.value.committedCursor = { runId: id, sequence };
        this.store.run(
          "INSERT INTO receipts VALUES(?,?,?,?,?,?)",
          id,
          receipt.actorId,
          receipt.envelope.operationId,
          canonical(receipt.envelope),
          JSON.stringify(receipt.value),
          this.now(),
        );
        if (!("executionContext" in receipt.envelope)) this.lifecycle?.commitControl(id, receipt.envelope, receipt.value);
      }
      this.store.run(
        "INSERT INTO journal VALUES(?,?,?,?)",
        id,
        sequence,
        this.now(),
        JSON.stringify(event),
      );
      if (!this.options.captureCommittedClock) this.store.afterCommit(() => this.log({
        runId:id, operationId, type:eventType, outcome:outcome?.code, cursor:sequence, simulationTime:clock.simulationTime,
      }));
      else {
      const committedClock = {...clock};
      this.store.afterCommitSnapshot(`native-clock:${id}`,
        () => this.store.get<{simulationTime:string;state:string;speed:number}>("SELECT json_extract(clock, '$.simulationTime') AS simulationTime,json_extract(clock, '$.state') AS state,json_extract(clock, '$.speed') AS speed FROM runs WHERE id=? AND length(CAST(clock AS BLOB))<=512", id),
        committedClockWitness => this.log({
          committedClockWitness,
          runId: id,
          operationId,
          type: eventType,
          outcome: outcome?.code,
          cursor: sequence,
          simulationTime: committedClock.simulationTime,
          clockState: committedClock.state,
          clockSpeed: committedClock.speed,
        }),
      );
      }
      this.store.run(
        "DELETE FROM journal WHERE run_id=? AND (created<? OR sequence<=?)",
        id,
        this.now() - 86400000,
        sequence - 10000,
      );
      return event;
    });
  }
  lookup(id: string, actorId: string, operationId: string): Receipt | undefined {
    const receipt = this.store.get(
      "SELECT receipt FROM receipts WHERE run_id=? AND actor_id=? AND operation_id=?",
      id,
      actorId,
      operationId,
    );
    if (receipt) return JSON.parse(receipt.receipt) as Receipt;
    const intent = this.store.get(
      "SELECT envelope,target FROM intents WHERE run_id=? AND actor_id=? AND operation_id=?",
      id,
      actorId,
      operationId,
    );
    if (intent) {
      const e = JSON.parse(intent.envelope);
      const metadata = this.metadata(id),
        clock = this.clock(id);
      return {
        schemaVersion: 1,
        runId: id,
        operationId,
        command: e.command,
        outcome: {
          status: "pending",
          code: "CLOCK_CONTROL_PENDING",
          message: "Accepted clock target is being processed.",
          details: { target: intent.target },
        },
        committedCursor: { runId: id, sequence: metadata.sequence },
        changes: emptyChanges(),
        simulationTime: clock.simulationTime,
        wallTime: iso(this.now()),
      };
    }
    return undefined;
  }
  existing(id: string, actorId: string, envelope: CommandEnvelope | DelegatedHoldCommandEnvelope) {
    const found =
      this.store.get(
        "SELECT envelope,receipt FROM receipts WHERE run_id=? AND actor_id=? AND operation_id=?",
        id,
        actorId,
        envelope.operationId,
      ) ??
      this.store.get(
        "SELECT envelope FROM intents WHERE run_id=? AND actor_id=? AND operation_id=?",
        id,
        actorId,
        envelope.operationId,
      );
    if (found) {
      if (found.envelope !== canonical(envelope))
        throw new HttpError(
          409,
          "OPERATION_ID_REUSED",
          "This operation identity belongs to a different request.",
        );
      return this.lookup(id, actorId, envelope.operationId);
    }
  }
  addIntents(work: Work[], intents: WorkIntent[],runId:string,actorId:string,originOperationId:string) {
    for (const i of intents)
      if (!work.some((w) => w.id === i.id)) {
        const accepted:Work={
          ...i,
          kind: i.kind === "bag-load" ? "bag-load" : "print",
          order: 10000 + work.length,
          status: "pending",
          attempt: 0,
          operationId: randomUUID(),
        };work.push(accepted);this.archives.retainAccepted(runId,accepted,actorId,originOperationId);
      }
  }
  operational(
    id: string,
    actorId: string,
    role: Role,
    envelope: CommandEnvelope,
    actorKind: "employee" | "simulator" | "device" | "ramp" = "employee",
    work?: Work[],
    admit?: () => void,
  ): Receipt {
    return this.store.transaction(() => {
      this.assertEffect(id);
      if(envelope.command === "resolveRampWork") return this.archives.resolveRamp(this,id,actorId,role,envelope,actorKind,admit);
      const row = this.runs.read({kind:"snapshot",id});
      if (!row) throw new HttpError(404, "RUN_NOT_FOUND", "This run was not found.");
      const snap = {
        schemaVersion: 1, runId: id, cursor: {runId: id, sequence: row.sequence},
        clock: JSON.parse(row.clock), prepared: prepareStoredTransition(row.state),
        run: {id, preset: row.preset, kind: row.kind, status: row.status,
          ...(row.replacement ? {replacementRunId: row.replacement} : {})},
      };
      const pending = work ?? this.pending(id);
      const result = snap.prepared.evaluate(envelope, {
        runId: id,
        actorId,
        role,
        actorKind,
        workstationId: envelope.workstationId,
        simulationTime: snap.clock.simulationTime,
        wallTime: iso(this.now()),
        ...(envelope.command === "acceptBag" && snap.prepared.residentPolicy() === "ltm-operations-v1" ? {bagLicensePlate:this.store.get("SELECT license_plate FROM generation_baggage WHERE run_id=? AND passenger_leg_id=?",id,envelope.payload.passengerLegId)?.license_plate} : {}),
      });
      this.addIntents(pending, result.workIntents,id,actorId,envelope.operationId);
      const receipt: Receipt = {
        schemaVersion: 1,
        runId: id,
        operationId: envelope.operationId,
        command: envelope.command,
        outcome: result.outcome,
        changes: result.changes,
        committedCursor: snap.cursor,
        simulationTime: snap.clock.simulationTime,
        wallTime: iso(this.now()),
      };
      this.save(
        id,
        result.state,
        snap.clock,
        pending,
        result.outcome.status === "committed"
          ? "operation.committed"
          : "operation.rejected",
        envelope.operationId,
        result.changes,
        result.outcome,
        { actorId, envelope, value: receipt, admit },
      );
      this.store.afterCommit(() =>
        this.log({
          runId: id,
          operationId: envelope.operationId,
          command: envelope.command,
          actorKind,
          workId: actorId.startsWith("internal:")
            ? actorId.split(":")[1]
            : undefined,
          attempt: actorId.startsWith("internal:")
            ? Number(actorId.split(":")[2])
            : undefined,
          outcome: result.outcome.code,
          cursor: receipt.committedCursor.sequence,
          simulationTime: snap.clock.simulationTime,
        }),
      );
      this.store.afterCommit(() => this.onCommit(id));
      return receipt;
    });
  }
  /** Synchronous local agent operation. OperatingApplication supplies the final witness. */
  operationalDelegatedHold(id: string, actorId: string, role: Role, envelope: DelegatedHoldCommandEnvelope, admit: () => void): Receipt {
    this.assertEffect(id);
    const snap = this.snapshot(id);
    const result = transitionDelegatedHold(snap.state, envelope, { runId: id, actorId, role,
      simulationTime: snap.clock.simulationTime, wallTime: iso(this.now()) });
    const receipt: Receipt = { schemaVersion: 1, runId: id, operationId: envelope.operationId, command: "resolveHold",
      outcome: result.outcome, changes: result.changes, committedCursor: snap.cursor,
      simulationTime: snap.clock.simulationTime, wallTime: iso(this.now()), agentExecution: envelope.executionContext.attribution };
    this.save(id, result.state, snap.clock, this.pending(id), result.outcome.status === "committed" ? "operation.committed" : "operation.rejected",
      envelope.operationId, result.changes, result.outcome, { actorId, envelope, value: receipt, admit });
    this.onCommit(id);
    return receipt;
  }
  async pulse(id: string) {
    if (this.autonomousPulsesStopped && this.lifecycle?.autonomous(id)) return;
    if(!this.effectsAllowed(id))return;
    const clock = this.clock(id),
      pending = this.pending(id);
    const target = this.currentTarget(id),
      wall = this.now();
    let generatedState: ReadonlyOperationalState | undefined;
    const due = pending.some(
      (work) =>
        work.status !== "done" && work.status !== "cancelled" && work.status !== "failed" &&
        (work.status !== "blocked" ||
          (work.retryAt && Date.parse(work.retryAt) <= target) ||
          ((["check-in","pass-output","bag-accept","flight-movement"].includes(work.kind)||(work.kind==="boarding"&&String(work.payload.flightLegId).startsWith("generated-"))) && (generatedState ??= this.currentState.read(id).state).versions.residentPolicy === "ltm-operations-v1" && work.blockedContext !== this.workContext(generatedState,clock,work))) &&
        (work.timeBasis === "wall" ? wall : target) >=
          Date.parse(work.retryAt ?? work.dueTime),
    );
    if (
      due ||
      (clock.state === "running" &&
        target - Date.parse(clock.simulationTime) >= 750 * clock.speed)
    )
      await this.settle(id, target, false, undefined, this.lifecycle?.autonomous(id) ? "autonomous-pulse" : "all");
  }
  currentTarget(id: string) {
    const clock = this.clock(id),
      a = this.anchors.get(id);
    return this.effectsAllowed(id) && clock.state === "running" && a
      ? Math.max(
          Date.parse(clock.simulationTime),
          a.simulation + (this.now() - a.wall) * clock.speed,
        )
      : Date.parse(clock.simulationTime);
  }
  checkpoint(id: string, target: number, reason?: string) {
    const current = this.clock(id);
    if (target < Date.parse(current.simulationTime))
      throw new Error("Clock regression");
    const clock = {
      ...current,
      simulationTime: iso(target),
      ...(reason ? { reason } : {}),
    };
    this.save(
      id,
      null,
      clock,
      null,
      "clock.changed",
      randomUUID(),
      emptyChanges(),
    );
    this.onCommit(id);
  }
  internal(
    id: string,
    w: Work,
    command: any,
    expected: any,
    payload: any,
    actorKind: "simulator" | "device" | "ramp" = "simulator",
  ) {
    const envelope = {
      operationId: w.operationId,
      command,
      expected,
      payload,
      workstationId: w.workstationId,
    } as CommandEnvelope;
    const existing = this.existing(
      id,
      `internal:${w.id}:${w.attempt}`,
      envelope,
    );
    return (
      existing ??
      this.operational(
        id,
        `internal:${w.id}:${w.attempt}`,
        "facilitator",
        envelope,
        actorKind,
        this.pending(id),
      )
    );
  }
  workContext(state: ReadonlyOperationalState, clock: Clock, w: Work): string {
    const passenger = state.passengerLegs.find(
      (p) => p.id === w.payload.passengerLegId,
    );
    const flight = state.flights.find(
      (f) => f.id === (w.payload.flightLegId ?? passenger?.flightLegId),
    );
    const time = Date.parse(clock.simulationTime);
    const phase = (open: string, close: string) =>
      time < Date.parse(open)
        ? "before"
        : time >= Date.parse(close)
          ? "closed"
          : "open";
    if ((w.kind === "check-in" || w.kind === "pass-output" || w.kind === "bag-accept") && passenger && flight) {
      const limits = windows(flight);
      return canonical({
        passenger,
        ...(w.kind === "pass-output" ? {document:state.boardingDocuments.find(d=>d.id===passenger.boardingDocumentId),device:state.devices.find(d=>d.id===w.payload.deviceId)} : {}),
        ...(w.kind === "bag-accept" ? {bags:state.bags.filter(b=>b.passengerLegId===passenger.id),device:state.devices.find(d=>d.id===w.payload.deviceId)} : {}),
        coupon: state.coupons.find((c) => c.id === passenger.couponId),
        flight: { mode: flight.mode, departure: flight.estimatedDeparture },
        phase: phase(limits.checkInOpen, limits.checkInClose),
        freeSeats: passenger.seat
          ? undefined
          : state.seats
              .filter((s) => s.flightLegId === flight.id && !s.passengerLegId)
              .map((s) => [s.id, s.revision]),
      });
    }
    if (w.kind === "boarding" && flight) {
      const limits = windows(flight);
      return canonical({
        flight,
        phase: phase(limits.boardingOpen, limits.boardingClose),
        passengers: state.passengerLegs
          .filter((p) => p.flightLegId === flight.id && !p.boarded)
          .map((p) => [p.id, p.revision, p.accepted, p.hold]),
        readiness: state.readiness.filter((r) => r.flightLegId === flight.id),
        readers: state.devices.filter(
          (d) => d.type === "reader" && d.flightLegId === flight.id,
        ),
      });
    }
    if (w.kind === "bag-load") {
      const bag = state.bags.find((b) => b.id === w.payload.bagId);
      return canonical({
        bag,
        passenger: state.passengerLegs.find(
          (p) => p.id === bag?.passengerLegId,
        ),
      });
    }
    if (w.kind === "flight-movement") return canonical({ flight });
    return "";
  }
  /** Accepted device/ramp work keeps its known origin and declared time basis. */
  async settleAcceptedDependencies(id: string) {
    return this.settle(id, Date.parse(this.clock(id).simulationTime), false, undefined, "accepted-dependencies");
  }
  async settle(
    id: string,
    target: number,
    includeBlocked = false,
    intent?: { actorId: string; operationId: string },
    mode: "all" | "autonomous-pulse" | "accepted-dependencies" = "all",
  ): Promise<Record<string, unknown>[]> {
    const outcomes: Record<string, unknown>[] = [];
    if(!this.effectsAllowed(id))return outcomes;
    const tried = new Map<string, number>();
    const accepted = mode === "accepted-dependencies" ? new Set(this.pending(id)
      .filter(work => this.store.get("SELECT 1 FROM accepted_work_dependencies WHERE run_id=? AND work_id=?", id, work.id))
      .map(work => work.id)) : undefined;
    for (let count = 0; ; count++) {
      // Accepted intents use the separate uninterrupted settlement path. A
      // stopped pulse retains its remaining work and never checkpoints over it.
      if (mode === "autonomous-pulse" && this.autonomousPulsesStopped) return outcomes;
      if(!this.effectsAllowed(id))return outcomes;
      if (mode !== "accepted-dependencies") this.lifecycle?.prepareWork?.(id);
      const clock = this.clock(id),
        pending = this.settlePending(id,target,mode==='accepted-dependencies');
      let state: ReadonlyOperationalState | undefined;
      const due = pending
        .filter(
          (w) =>
            w.status !== "done" && w.status !== "cancelled" && w.status !== "failed" &&
            (!accepted || accepted.has(w.id)) &&
            (!tried.has(w.id) ||
              (w.timeBasis === "simulation" &&
                w.retryAt &&
                Date.parse(w.retryAt) > tried.get(w.id)!)) &&
            (w.status !== "blocked" ||
              (w.retryAt && Date.parse(w.retryAt) <= target) ||
              ((includeBlocked || ((w.kind === "flight-movement" || w.kind === "bag-accept" || w.kind === "pass-output" || w.kind === "check-in" || (w.kind === "boarding" && String(w.payload.flightLegId).startsWith("generated-"))) && (state ??= this.currentState.read(id).state).versions.residentPolicy === "ltm-operations-v1")) &&
                w.blockedContext !==
                  this.workContext(
                    (state ??= this.currentState.read(id).state),
                    clock,
                    w,
                  ))) &&
            (w.timeBasis === "wall" ? this.now() : target) >=
              Date.parse(w.dueTime),
        )
        .sort(
          (a, b) =>
            Date.parse(a.retryAt ?? a.dueTime) -
              Date.parse(b.retryAt ?? b.dueTime) ||
            a.order - b.order ||
            a.id.localeCompare(b.id),
        )[0];
      if (!due) break;
      if (accepted) this.archives.acceptedDependency(this, id, due);
      if (due.timeBasis === "simulation")
        this.checkpoint(
          id,
          Math.max(
            Date.parse(clock.simulationTime),
            Math.min(target, Date.parse(due.retryAt ?? due.dueTime)),
          ),
        );
      // A future opening can retry within this captured target. The same
      // blocked work cannot repeat at an unchanged simulation instant.
      tried.set(due.id, Date.parse(this.clock(id).simulationTime));
      const beat = this.store.transaction(() => {
        this.assertEffect(id);
        const status = this.executeWork(id, due);
        const result = {
          workId: due.id,
          status,
          attempt: due.attempt,
          simulationTime: this.clock(id).simulationTime,
        };
        if (intent) {
          const row = this.store.get(
            "SELECT result FROM intents WHERE run_id=? AND actor_id=? AND operation_id=?",
            id,
            intent.actorId,
            intent.operationId,
          );
          if (row) {
            const completed = JSON.parse(row.result);
            completed.push(result);
            this.store.run(
              "UPDATE intents SET result=? WHERE run_id=? AND actor_id=? AND operation_id=?",
              JSON.stringify(completed),
              id,
              intent.actorId,
              intent.operationId,
            );
          }
        }
        this.store.afterCommit(() =>
          this.log({
            runId: id,
            workId: due.id,
            attempt: due.attempt,
            status,
            simulationTime: result.simulationTime,
            cursor: this.metadata(id).sequence,
          }),
        );
        return result;
      });
      this.onCommit(id);
      outcomes.push(beat);
      // Rolling graphs can make a single beat expensive. Release IO after each
      // committed beat so provider deadlines and employee reads remain responsive.
      if (this.currentState.read(id).state.versions.residentPolicy === "ltm-operations-v1" || count % 8 === 7) await yieldToIO();
    }
    if (target > Date.parse(this.clock(id).simulationTime))
      this.checkpoint(id, target);
    return outcomes;
  }
  executeWork(id: string, w: Work): string {
    let s = this.currentState.read(id),
      status: "done" | "blocked" = "done",
      next: Work | undefined,
      issued = false;
    const p = s.state.passengerLegs.find(
      (p) => p.id === w.payload.passengerLegId,
    );
    if (w.kind === "check-in" && p && !p.accepted) {
      const flight = s.state.flights.find((f) => f.id === p.flightLegId);
      const window = flight ? windows(flight) : undefined;
      const coupon = s.state.coupons.find((c) => c.id === p.couponId);
      if (!flight || flight.mode === "closed") status = "done";
      else if (
        p.hold ||
        coupon?.status !== "usable" ||
        !window ||
        Date.parse(s.clock.simulationTime) < Date.parse(window.checkInOpen) ||
        Date.parse(s.clock.simulationTime) >= Date.parse(window.checkInClose)
      )
        status = "blocked";
      else {
        if (!p.seat) {
          const seatLabel = chooseBackgroundSeat(s.state, p);
          const seat = s.state.seats.find(
            (x) => x.flightLegId === p.flightLegId && x.label === seatLabel,
          );
          if (!seat) status = "blocked";
          else {
            issued = true;
            this.internal(
              id,
              w,
              "assignSeat",
              {
                passengerLegRevision: p.revision,
                targetSeatRevision: seat.revision,
              },
              { passengerLegId: p.id, seat: seat.label },
            );
            w = { ...w, attempt: w.attempt + 1, operationId: randomUUID() };
            s = this.currentState.read(id);
          }
        }
        if (status !== "blocked") {
          const current = s.state.passengerLegs.find((x) => x.id === p.id)!;
          issued = true;
          const r = this.internal(
            id,
            w,
            "checkIn",
            { passengerLegRevision: current.revision },
            { passengerLegId: p.id },
          ) as Receipt;
          if (r.outcome.status !== "committed") status = "blocked";
        }
      }
    } else if(w.kind === "pass-output" && p) {
      const document=s.state.boardingDocuments.find(d=>d.id===p.boardingDocumentId);
      if(!p.accepted||!document)status="blocked";
      else if(document.outputState!=="issued")status="done";
      else {issued=true;const result=this.internal(id,w,"printDocument",{documentRevision:document.revision},{documentKind:"pass",documentId:document.id,deviceId:w.payload.deviceId}) as Receipt;if(result.outcome.status!=="committed")status="blocked";}
    } else if (w.kind === "bag-accept" && p) {
      if (s.state.bags.some(b=>b.passengerLegId===p.id&&b.accepted)) status="done";
      else if (!p.accepted) status="blocked";
      else {
        issued=true;
        const result=this.internal(id,w,"acceptBag",{passengerLegRevision:p.revision},{passengerLegId:p.id,weightKg:w.payload.weightKg,deviceId:w.payload.deviceId}) as Receipt;
        if(result.outcome.status!=="committed")status="blocked";
      }
    } else if (w.kind === "boarding") {
      const f = s.state.flights.find((f) => f.id === w.payload.flightLegId);
      const passengers = s.state.passengerLegs.filter(
        (p) =>
          p.flightLegId === f?.id &&
          !p.boarded &&
          !program.backgroundBoarding.excludePassengerIds.includes(
            p.passengerId,
          ),
      );
      if (passengers.length) {
        const ready = s.state.readiness.find(
          (r) =>
            f &&
            r.flightLegId === f.id &&
            currentReadiness(s.state, f, r.workstationId, r.readerId),
        );
        const reader = s.state.devices.find(
          (d) =>
            d.id === ready?.readerId &&
            d.gate === f?.gate &&
            d.flightLegId === f?.id,
        );
        const pax = passengers.find((p) => p.accepted && !p.hold);
        if (
          f?.mode !== "boarding" ||
          !reader ||
          !ready ||
          !pax ||
          Date.parse(s.clock.simulationTime) <
            Date.parse(windows(f).boardingOpen) ||
          Date.parse(s.clock.simulationTime) >=
            Date.parse(windows(f).boardingClose)
        )
          status = "blocked";
        else {
          const doc = s.state.boardingDocuments.find(
            (d) => d.id === pax.boardingDocumentId,
          )!;
          w.workstationId = ready.workstationId;
          issued = true;
          const r = this.internal(
            id,
            w,
            "boardPassenger",
            {
              passengerLegRevision: pax.revision,
              documentRevision: doc.revision,
              readerBindingRevision: reader.bindingRevision,
            },
            { flightLegId: f.id, readerId: reader.id, token: doc.token },
          ) as Receipt;
          if (r.outcome.status !== "committed") status = "blocked";
          else
            next = {
              ...w,
              id: randomUUID(),
              operationId: randomUUID(),
              attempt: 0,
              status: "pending",
              dueTime: iso(
                Date.parse(s.clock.simulationTime) +
                  program.backgroundBoarding.cadenceSimulationSeconds * 1000,
              ),
            };
        }
      }
    } else if (w.kind === "flight-movement") {
      const f = s.state.flights.find((flight) => flight.id === w.payload.flightLegId);
      const field = FLIGHT_MOVEMENT_SEQUENCE.find((movement) => movement.milestone === w.payload.milestone)!.field;
      if (f && !f[field] && f.movementStatus !== "canceled") {
        const rolling=!!this.store.get("SELECT 1 FROM flight_movement_programs WHERE run_id=? AND flight_id=?",id,f.id);
        const due=rolling?this.archives.movementTime(f,w.payload.milestone):w.dueTime;
        if (rolling && Date.parse(s.clock.simulationTime)<Date.parse(due)) {status="blocked";w.retryAt=due;}
        else if (w.payload.station && w.payload.station !== f.arrivalStation) status = "blocked";
        else {
          issued = true;
          const payload=rolling?{flightLegId:f.id,milestone:w.payload.milestone,observedAt:due,...(w.payload.milestone==="gate-arrival"?{station:f.arrivalStation}:{} )}:w.payload;
          const receipt = this.internal(id, w, "observeFlightMovement", { flightRevision: f.revision }, payload) as Receipt;
          if (receipt.outcome.status !== "committed") status = "blocked";
        }
      }
    } else if (w.kind === "gate-change") {
      const f = s.state.flights.find((f) => f.id === w.payload.flightLegId);
      if (f) {
        issued = true;
        this.internal(
          id,
          w,
          "changeGateAndDelay",
          { flightRevision: f.revision },
          {
            flightLegId: f.id,
            gate: w.payload.gate ?? coreGateChange!.gate,
            delayMinutes:
              w.payload.delayMinutes ?? coreGateChange!.delayMinutes,
          },
        );
      }
    } else if (w.kind === "print") {
      const job = s.state.printJobs.find((j) => j.id === w.payload.printJobId);
      if (job?.state === "pending") {
        issued = true;
        this.internal(
          id,
          w,
          "completePrintJob",
          { printJobRevision: job.revision },
          {
            printJobId: job.id,
            success: !job.failurePlanned,
            ...(job.failurePlanned
              ? { reason: "The virtual output failed." }
              : {}),
          },
          "device",
        );
      }
    } else if (w.kind === "bag-load") {
      const bag = s.state.bags.find((b) => b.id === w.payload.bagId);
      if (bag && !bag.loaded) {
        issued = true;
        const r = this.internal(
          id,
          w,
          "observeBagLoaded",
          { bagRevision: bag.revision },
          { bagId: bag.id },
          "ramp",
        ) as Receipt;
        if (r.outcome.status !== "committed") status = "blocked";
      }
    }
    // Blocked context callbacks and issued internal commands may expose earlier
    // payload aliases to lifecycle hooks. Both use the full original adapter.
    // A skipped done branch still takes a fresh FULL final read.
    const finalCapture=status==='done'&&!issued?this.workLedger.capture({kind:'final',runId:id,earlier:w}):undefined;
    const pending:Work[]=finalCapture?(finalCapture.detached??JSON.parse(finalCapture.raw)):this.pending(id);
    const stored = pending.find((x) => x.id === w.id);
    if (stored) {
      Object.assign(stored, w, { status });
      if (status === "blocked") {
        const current = this.snapshot(id);
        stored.blockedContext = this.workContext(
          current.state,
          current.clock,
          stored,
        );
        const passenger =
          stored.kind === "check-in"
            ? current.state.passengerLegs.find(
                (p) => p.id === stored.payload.passengerLegId,
              )
            : undefined;
        const flight = current.state.flights.find(
          (f) =>
            f.id ===
            (stored.kind === "check-in"
              ? passenger?.flightLegId
              : stored.payload.flightLegId),
        );
        const nextWindow =
          stored.kind === "boarding" && flight
            ? windows(flight).boardingOpen
            : stored.kind === "check-in" && flight
              ? windows(flight).checkInOpen
              : undefined;
        stored.retryAt =
          (stored.kind==="flight-movement" && w.retryAt && Date.parse(w.retryAt)>Date.parse(current.clock.simulationTime))?w.retryAt:nextWindow &&
          Date.parse(nextWindow) > Date.parse(current.clock.simulationTime)
            ? nextWindow
            : undefined;
      } else {
        stored.blockedContext = undefined;
        stored.retryAt = undefined;
      }
      if (status === "blocked" && issued) {
        stored.attempt++;
        stored.operationId = randomUUID();
      }
    }
    if (next) pending.push(next);
    if(stored&&this.store.get("SELECT 1 FROM generation_work_execution WHERE run_id=? AND work_id=?",id,stored.id))this.store.run("UPDATE generation_work_execution SET interpretation=? WHERE run_id=? AND work_id=?",JSON.stringify({operationId:stored.operationId,workstationId:stored.workstationId,attempt:stored.attempt}),id,stored.id);
    this.store.transaction(() =>
      finalCapture?.detached?this.workLedger.publish({kind:'finish',runId:id,earlier:w,pending}):this.runs.write({kind:'pending',id,pending}),
    );
    return status === "blocked" ? "blocked" : issued ? "executed" : "skipped";
  }
  async clockControl(
    id: string,
    actorId: string,
    role: Role,
    envelope: CommandEnvelope,
    admit?: () => void,
  ): Promise<any> {
    this.assertEffect(id);
    const s = this.snapshot(id),
      r = this.metadata(id),
      clock = { ...s.clock };
    let target = Date.parse(clock.simulationTime);
    const cmd = envelope.command;
    if (this.lifecycle?.autonomous(id) && (cmd === "step" || cmd === "advance" || cmd === "setSpeed" && (envelope.payload as any).speed !== 1))
      throw new HttpError(409, "AUTONOMOUS_CLOCK_POLICY", "Operations runs at 1×. Use an isolated Scenario for accelerated controls.");
    if (cmd === "setSpeed") {
      const speed = (envelope.payload as any).speed;
      if (speed === 16 && role !== "facilitator")
        throw new HttpError(403, "FORBIDDEN", "Only staff can use 16× speed.");
      clock.speed = speed;
    }
    if (cmd === "resume") {
      clock.state = "running";
      clock.reason = undefined;
    }
    if (cmd === "pause") clock.state = "paused";
    if (cmd === "step") {
      const pending = this.pending(id);
      const next = pending
        .filter(
          (w) =>
            w.timeBasis === "simulation" &&
            (w.status === "pending" || (w.status === "blocked" && w.retryAt)),
        )
        .sort(
          (a, b) =>
            Date.parse(a.retryAt ?? a.dueTime) -
              Date.parse(b.retryAt ?? b.dueTime) ||
            a.order - b.order ||
            a.id.localeCompare(b.id),
        )[0];
      target = next
        ? Math.max(target, Date.parse(next.retryAt ?? next.dueTime))
        : target;
      clock.state = "paused";
    }
    if (cmd === "advance") {
      const p = envelope.payload as any,
        f = s.state.flights.find((f) => f.id === p.flightLegId);
      if (!f)
        throw new HttpError(
          422,
          "FLIGHT_NOT_FOUND",
          "Choose an existing flight.",
        );
      target = Math.max(
        target,
        Date.parse(f.estimatedDeparture) -
          (p.milestone === "check-in-close" || p.milestone === "boarding-open"
            ? 30
            : 5) *
            60000,
      );
      clock.state = "paused";
    }
    if (cmd === "step" || cmd === "advance") {
      this.store.transaction(() => {
        admit?.();
        this.store.run(
          "INSERT INTO intents VALUES(?,?,?,?,?,?)",
          id,
          actorId,
          envelope.operationId,
          canonical(envelope),
          iso(target),
          "[]",
        );
      });
      void this.queue(id, () =>
        this.finishIntent(id, actorId, envelope, iso(target), clock),
      ).catch(() => {});
      return this.lookup(id, actorId, envelope.operationId);
    }
    const receipt: Receipt = {
      schemaVersion: 1,
      runId: id,
      operationId: envelope.operationId,
      command: cmd,
      outcome: {
        status: "committed",
        code: "COMPLETED",
        message: "Run time updated.",
      },
      changes: emptyChanges(),
      committedCursor: s.cursor,
      simulationTime: clock.simulationTime,
      wallTime: iso(this.now()),
    };
    this.save(
      id,
      s.state,
      clock,
      this.pending(id),
      "clock.changed",
      envelope.operationId,
      emptyChanges(),
      receipt.outcome,
      { actorId, envelope, value: receipt, admit },
    );
    this.anchors.set(id, {
      wall: this.now(),
      simulation: Date.parse(clock.simulationTime),
    });
    this.onCommit(id);
    return receipt;
  }
  async finishIntent(
    id: string,
    actorId: string,
    envelope: CommandEnvelope,
    target: string,
    clock?: Clock,
  ) {
    if(!this.effectsAllowed(id))return this.lookup(id,actorId,envelope.operationId);
    const settled = this.store.get(
      "SELECT receipt FROM receipts WHERE run_id=? AND actor_id=? AND operation_id=?",
      id,
      actorId,
      envelope.operationId,
    );
    if (settled) {
      this.store.run(
        "DELETE FROM intents WHERE run_id=? AND actor_id=? AND operation_id=?",
        id,
        actorId,
        envelope.operationId,
      );
      return JSON.parse(settled.receipt);
    }
    await this.settle(id, Date.parse(target), true, {
      actorId,
      operationId: envelope.operationId,
    });
    const outcomes = JSON.parse(
      this.store.get(
        "SELECT result FROM intents WHERE run_id=? AND actor_id=? AND operation_id=?",
        id,
        actorId,
        envelope.operationId,
      )?.result ?? "[]",
    );
    const s = this.snapshot(id);
    const settledClock = {
      ...(clock ?? s.clock),
      state: "paused" as const,
      simulationTime: s.clock.simulationTime,
    };
    const requested =
      envelope.command === "advance" ? envelope.payload : undefined;
    const f = requested
      ? s.state.flights.find((f) => f.id === requested.flightLegId)
      : undefined;
    const currentBoundary =
      f && requested
        ? iso(
            Date.parse(f.estimatedDeparture) -
              (requested.milestone === "check-in-close" ||
              requested.milestone === "boarding-open"
                ? 30
                : 5) *
                60000,
          )
        : target;
    const receipt: Receipt = {
      schemaVersion: 1,
      runId: id,
      operationId: envelope.operationId,
      command: envelope.command,
      outcome: {
        status: "committed",
        code: "COMPLETED",
        message: "Clock target completed.",
        details: {
          target,
          beats: outcomes,
          ...(currentBoundary !== target
            ? { movedBoundary: currentBoundary }
            : {}),
        },
      },
      committedCursor: s.cursor,
      changes: emptyChanges(),
      simulationTime: s.clock.simulationTime,
      wallTime: iso(this.now()),
    };
    this.store.transaction(() => {
      this.save(
        id,
        s.state,
        settledClock,
        this.pending(id),
        "clock.changed",
        envelope.operationId,
        emptyChanges(),
        receipt.outcome,
        { actorId, envelope, value: receipt },
      );
      this.store.run(
        "DELETE FROM intents WHERE run_id=? AND actor_id=? AND operation_id=?",
        id,
        actorId,
        envelope.operationId,
      );
    });
    this.onCommit(id);
    return receipt;
  }
  private restoreCheckInRetries(id: string) {
    const snapshot = this.snapshot(id),
      pending = this.pending(id),
      simulationTime = Date.parse(snapshot.clock.simulationTime);
    let changed = false;
    for (const work of pending) {
      if (work.kind !== "check-in" || work.status !== "blocked") continue;
      const passenger = snapshot.state.passengerLegs.find(
        (p) => p.id === work.payload.passengerLegId,
      );
      const flight = snapshot.state.flights.find(
        (f) => f.id === passenger?.flightLegId,
      );
      const window = flight ? windows(flight) : undefined;
      const retryAt =
        flight?.mode !== "closed" &&
        window &&
        simulationTime < Date.parse(window.checkInClose)
          ? iso(Math.max(simulationTime, Date.parse(window.checkInOpen)))
          : undefined;
      if (work.retryAt !== retryAt) {
        work.retryAt = retryAt;
        changed = true;
      }
    }
    if (changed)
      this.store.transaction(() =>
        this.runs.write({kind:'pending',id,pending}),
      );
  }
  async recover() {
    for (const r of this.runs.read({kind:'records',status:'active'})) {
      if(!this.effectsAllowed(r.id))continue;
      // Rebuild derived window metadata before queue() resumes an accepted
      // intent, including work saved by versions without check-in retries.
      this.restoreCheckInRetries(r.id);
      await this.queue(r.id, async () => {
        for (const i of this.store.all(
          "SELECT * FROM intents WHERE run_id=?",
          r.id,
        ))
          await this.finishIntent(
            r.id,
            i.actor_id,
            JSON.parse(i.envelope),
            i.target,
          );
        const s = this.snapshot(r.id);
        const clock = {
          ...s.clock,
          state: "paused" as const,
          reason: "Paused after restart",
        };
        this.save(
          r.id,
          s.state,
          clock,
          this.pending(r.id),
          "run.recovered",
          randomUUID(),
          emptyChanges(),
        );
        if (this.lifecycle?.autonomous(r.id)) {
          // Accepted originals have already recovered through queue(). The
          // remaining autonomous graph belongs to a cancellable timer pulse.
          await this.settleAcceptedDependencies(r.id);
          this.activateAutonomous(r.id);
        } else await this.settle(r.id, Date.parse(clock.simulationTime));
      });
    }
  }
}
