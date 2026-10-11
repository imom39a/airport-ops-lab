import {
  parseCommand,
  nativeOperatingCarrier,
  encodeLabBcbp, encodeLtmBcbp, LAB_BCBP_PROFILE, LTM_BCBP_PROFILE,
  delegatedHoldCommandSchema,
  type CommandEnvelope,
  type OperationalState,
  type Fixture,
  type Preset,
  type Role,
  type ActorKind,
  type Outcome,
  type Changes,
  type WorkIntent,
  type PassengerLeg,
  type Flight,
  type Device,
  type BoardingDocument,
  type Bag,
  type Readiness,
  type EntityCollection,
  type EntityUpdate,
  type PrintJob,
  type DelegatedHoldCommandEnvelope,
  type Hold,
} from "@airline/contracts";
import { extendStationFixture, STATION_FIXTURE_ID, STATION_FLIGHT_LIMIT } from "./station-scenario.ts";
export { STATION_MOVEMENT_PROGRAM } from "./station-scenario.ts";
export const FLIGHT_MOVEMENT_SEQUENCE = [
  { milestone: "gate-departure", field: "actualDeparture" },
  { milestone: "takeoff", field: "actualTakeoff" },
  { milestone: "landing", field: "actualLanding" },
  { milestone: "gate-arrival", field: "actualArrival" },
] as const satisfies readonly {
  milestone: Extract<CommandEnvelope, { command: "observeFlightMovement" }>["payload"]["milestone"];
  field: keyof Pick<Flight, "actualDeparture" | "actualTakeoff" | "actualLanding" | "actualArrival">;
}[];
export interface TransitionContext {
  /** Authority-retained allocation; never a command payload. */
  bagLicensePlate?: string;
  runId: string;
  actorId: string;
  role: Role;
  actorKind: ActorKind;
  workstationId: string;
  simulationTime: string;
  wallTime: string;
}
export interface TransitionResult {
  outcome: Outcome;
  state: OperationalState;
  changes: Changes;
  workIntents: WorkIntent[];
}
export function createInitialState(
  fixture: Fixture,
  context: { runId: string; preset?: Preset; operatingCarrier?: string },
): OperationalState {
  if (context.operatingCarrier !== undefined && !/^[A-Z0-9]{2,3}$/.test(context.operatingCarrier)) throw new Error("INVALID_OPERATING_CARRIER");
  const f = structuredClone(fixture);
  if (context.preset === "station-operations") extendStationFixture(f);
  const empty = context.preset === "empty-lab";
  const state: OperationalState = {
    runId: context.runId,
    seed: f.seed,
    versions: {
      fixtureId: f.fixtureId,
      policyId: f.policyId,
      generatorVersion: f.generatorVersion,
      programId: "departure-program-v1",
    },
    stations: f.stations,
    layouts: f.layouts,
    flights: empty ? [] : f.flights,
    reservations: empty ? [] : f.reservations,
    passengers: empty ? [] : f.passengers,
    segments: empty ? [] : f.segments,
    coupons: empty ? [] : f.coupons,
    passengerLegs: empty ? [] : f.passengerLegs,
    boardingDocuments: empty
      ? []
      : f.boardingDocuments.map((d) => ({
          ...d,
          token: d.tokenTemplate.replace("{runId}", context.runId),
        })),
    bags: empty ? [] : f.bags,
    devices: empty
      ? f.devices.map((d) => {
          const { flightLegId, gate, ...rest } = d;
          return rest;
        })
      : f.devices,
    seats: [],
    printJobs: [],
    readiness: [],
    workstations: [],
    audit: [],
  };
  for (const flight of state.flights) {
    flight.operatingCarrier = context.operatingCarrier ?? nativeOperatingCarrier(flight);
    if (context.operatingCarrier !== undefined) flight.displayFlight = `${context.operatingCarrier}${flight.flightNumber}`;
    flight.departureLocalDate = localDate(
      flight.scheduledDeparture,
      state.stations.find((s) => s.code === flight.departureStation)!.timeZone,
    );
    for (const seat of state.layouts.find((l) => l.id === flight.layoutId)!
      .seats) {
      const occupants = state.passengerLegs.filter(
        (p) => p.flightLegId === flight.id && p.seat === seat.label,
      );
      if (occupants.length > 1)
        throw new Error("Fixture has duplicate seat occupancy");
      state.seats.push({
        id: `${flight.id}:seat:${seat.label}`,
        flightLegId: flight.id,
        label: seat.label,
        cabin: seat.cabin,
        passengerLegId: occupants[0]?.id ?? null,
        revision: 1,
      });
    }
  }
  if (context.preset === "core-recovery") {
    const d = state.devices.find((d) => d.id === "lobby-pass-1");
    if (d) d.failNext = true;
  }
  assertInvariants(state);
  if (context.operatingCarrier !== undefined) validateProspectivePasses(state, state, fixture.referenceTime);
  return state;
}
const localDate = (instant: string, zone: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(instant));
export function flightCounts(state: OperationalState, flightLegId: string) {
  const ps = state.passengerLegs.filter((p) => p.flightLegId === flightLegId),
    ids = new Set(ps.map((p) => p.id)),
    bs = state.bags.filter((b) => ids.has(b.passengerLegId));
  return {
    booked: ps.length,
    seatsAssigned: ps.filter((p) => p.seat).length,
    accepted: ps.filter((p) => p.accepted).length,
    boarded: ps.filter((p) => p.boarded).length,
    bagsAccepted: bs.filter((b) => b.accepted).length,
    bagsLoaded: bs.filter((b) => b.loaded).length,
  };
}
export function reconciliation(state: OperationalState, flightLegId: string) {
  const ps = state.passengerLegs.filter((p) => p.flightLegId === flightLegId);
  return {
    passengerLegs: ps.filter((p) => p.accepted && !p.boarded),
    bags: state.bags.filter(
      (b) =>
        b.accepted && !b.loaded && ps.some((p) => p.id === b.passengerLegId),
    ),
  };
}
export function windows(flight: Flight) {
  const dep = Date.parse(flight.estimatedDeparture);
  return {
    checkInOpen: new Date(dep - 240 * 60000).toISOString(),
    checkInClose: new Date(dep - 30 * 60000).toISOString(),
    boardingOpen: new Date(dep - 30 * 60000).toISOString(),
    boardingClose: new Date(dep - 5 * 60000).toISOString(),
    closeout: new Date(dep - 5 * 60000).toISOString(),
  };
}
export function chooseBackgroundSeat(
  state: OperationalState,
  p: PassengerLeg,
): string | undefined {
  const c = state.coupons.find((c) => c.id === p.couponId);
  return state.seats
    .filter(
      (s) =>
        s.flightLegId === p.flightLegId &&
        s.cabin === c?.cabin &&
        !s.passengerLegId &&
        !["20A", "20B"].includes(s.label),
    )
    .sort(
      (a, b) =>
        parseInt(a.label) - parseInt(b.label) || a.label.localeCompare(b.label),
    )[0]?.label;
}
export function currentReadiness(
  state: OperationalState,
  flight: Flight,
  workstationId: string,
  readerId: string,
): boolean {
  const r = state.readiness.find(
      (r) => r.flightLegId === flight.id && r.workstationId === workstationId,
    ),
    d = state.devices.find((d) => d.id === readerId);
  return !!(
    r &&
    d &&
    d.type === "reader" &&
    d.state === "online" &&
    d.workstationId === workstationId &&
    d.flightLegId === flight.id &&
    d.gate === flight.gate &&
    r.readerId === d.id &&
    r.readerBindingRevision === d.bindingRevision &&
    r.gate === flight.gate &&
    r.aircraftId === flight.aircraftId &&
    r.gatePrepared &&
    r.aircraftAcknowledged &&
    r.readerAcknowledged &&
    flight.readiness.crewReady
  );
}
function diff(before: OperationalState, after: OperationalState): Changes {
  const collections: EntityCollection[] = [
    "flights",
    "reservations",
    "passengers",
    "segments",
    "coupons",
    "passengerLegs",
    "boardingDocuments",
    "bags",
    "devices",
    "seats",
    "printJobs",
    "readiness",
    "workstations",
    "audit",
  ];
  const changes: Changes = { updates: [], tombstones: [] };
  for (const collection of collections) {
    const old = new Map(
      before[collection].map((x) => [x.id, JSON.stringify(x)]),
    );
    for (const entity of after[collection])
      if (old.get(entity.id) !== JSON.stringify(entity))
        changes.updates.push({ collection, entity } as EntityUpdate);
    const ids = new Set(after[collection].map((x) => x.id));
    for (const entity of before[collection])
      if (!ids.has(entity.id))
        changes.tombstones.push({ collection, id: entity.id });
  }
  return changes;
}
class Rejection extends Error {
  constructor(
    public code: string,
    message: string,
    public context: Partial<OperationalState> = {},
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}
function reject(
  code: string,
  message: string,
  context: Partial<OperationalState> = {},
  details?: Record<string, unknown>,
): never {
  throw new Rejection(code, message, context, details);
}

/** The same passenger revision and writable-flight rule serves both actor paths. */
function resolveSyntheticHold(state: OperationalState, passengerLegId: string, revision: number, capturedHold?: Hold, flightLegId?: string) {
  const passenger = state.passengerLegs.find(item => item.id === passengerLegId)
    ?? reject("PASSENGER_NOT_FOUND", "The passenger leg is not in this run.");
  if (passenger.revision !== revision)
    reject("STALE_CONTEXT", "The operation context changed. Review the current records.", { passengerLegs: [passenger] });
  const flight = state.flights.find(item => item.id === passenger.flightLegId)
    ?? reject("FLIGHT_NOT_FOUND", "The flight is not in this run.");
  if (flightLegId !== undefined && flight.id !== flightLegId)
    reject("FLIGHT_MISMATCH", "The passenger no longer belongs to the approved departure.");
  if (flight.movementStatus === "canceled" || flight.movementStatus === "diverted")
    reject("MOVEMENT_UNAVAILABLE", "The source status prevents further passenger operations.", { flights: [flight] });
  if (flight.actualDeparture || flight.actualTakeoff || flight.actualLanding || flight.actualArrival)
    reject("MOVEMENT_COMPLETE", "The aircraft movement prevents further passenger operations.", { flights: [flight] });
  if (flight.mode === "closed") reject("FLIGHT_CLOSED", "The passenger operation is closed.", { flights: [flight] });
  if (!passenger.hold) reject("NO_HOLD", "The traveller has no blocking hold.", { passengerLegs: [passenger] });
  if (capturedHold && (passenger.hold.code !== capturedHold.code || passenger.hold.kind !== capturedHold.kind || passenger.hold.reason !== capturedHold.reason))
    reject("HOLD_CHANGED", "The reviewed hold changed. Record a fresh review.", { passengerLegs: [passenger] });
  passenger.hold = null;
  passenger.revision++;
}

/** Strict compiled agent effect. It cannot accept a native workstation command. */
export function transitionDelegatedHold(initial: OperationalState, input: DelegatedHoldCommandEnvelope | unknown,
  ctx: Omit<TransitionContext, "actorKind" | "workstationId">): TransitionResult {
  const parsed = delegatedHoldCommandSchema.safeParse(input);
  if (!parsed.success) return { state: initial, outcome: { status: "rejected", code: "MALFORMED_COMMAND", message: "The delegated command format is invalid." }, changes: { updates: [], tombstones: [] }, workIntents: [] };
  const command = parsed.data;
  let state = structuredClone(initial), outcome: Outcome;
  try {
    if (ctx.runId !== initial.runId) reject("RUN_MISMATCH", "This command belongs to another demo run.");
    if (ctx.actorId !== command.executionContext.attribution.agentActorId || !["airport-agent", "facilitator"].includes(ctx.role))
      reject("FORBIDDEN", "The compiled agent requires current delegated airport authority.");
    if (!Number.isFinite(Date.parse(ctx.simulationTime)) || !Number.isFinite(Date.parse(ctx.wallTime)))
      reject("INVALID_TIME", "The authority supplied an invalid time.");
    resolveSyntheticHold(state, command.payload.passengerLegId, command.expected.passengerLegRevision,
      command.executionContext.capturedHold, command.executionContext.flightLegId);
    assertInvariants(state);
    outcome = { status: "committed", code: "COMPLETED", message: "Operation completed." };
  } catch (error) {
    if (!(error instanceof Rejection)) throw error;
    state = structuredClone(initial);
    outcome = { status: "rejected", code: error.code, message: error.message, context: error.context, details: error.details };
  }
  state.audit.push({ id: `audit-${command.operationId}`, operationId: command.operationId, command: "resolveHold",
    actorId: ctx.actorId, actorKind: "agent", agentExecution: command.executionContext.attribution,
    simulationTime: ctx.simulationTime, wallTime: ctx.wallTime, outcome,
    ...(outcome.status === "committed" ? { priorHold: initial.passengerLegs.find(item => item.id === command.payload.passengerLegId)?.hold ?? undefined } : {}) });
  state.audit = state.audit.slice(-200);
  return { state, outcome, changes: diff(initial, state), workIntents: [] };
}
export function transition(
  initial: OperationalState,
  input: CommandEnvelope | unknown,
  ctx: TransitionContext,
): TransitionResult {
  const parsed = (() => {
    try {
      return parseCommand(input);
    } catch {
      return null;
    }
  })();
  if (!parsed)
    return {
      outcome: {
        status: "rejected",
        code: "MALFORMED_COMMAND",
        message: "The command format is invalid.",
      },
      state: initial,
      changes: { updates: [], tombstones: [] },
      workIntents: [],
    };
  if (ctx.actorKind === "agent") return {
    state: initial, outcome: { status: "rejected", code: "FORBIDDEN", message: "Use the compiled delegated effect boundary." },
    changes: { updates: [], tombstones: [] }, workIntents: [],
  };
  const command = parsed;
  let state = structuredClone(initial);
  let workIntents: WorkIntent[] = [];
  let outcome: Outcome;
  try {
    if (ctx.runId !== initial.runId)
      reject("RUN_MISMATCH", "This command belongs to another demo run.");
    if (command.workstationId !== ctx.workstationId)
      reject("WORKSTATION_MISMATCH", "Use the authorized workstation.");
    if (
      !Number.isFinite(Date.parse(ctx.simulationTime)) ||
      !Number.isFinite(Date.parse(ctx.wallTime))
    )
      reject("INVALID_TIME", "The authority supplied an invalid time.");
    if (ctx.role === "observer")
      reject("FORBIDDEN", "Observers cannot perform operations.");
    if (
      (ctx.actorKind === "device" && command.command !== "completePrintJob") ||
      (ctx.actorKind === "ramp" && command.command !== "observeBagLoaded") ||
      (ctx.actorKind === "simulator" &&
        ![
          "assignSeat",
          "checkIn",
          "acceptBag",
          "printDocument",
          "boardPassenger",
          "changeGate",
          "delayFlight",
          "changeGateAndDelay",
          "observeFlightMovement",
        ].includes(command.command))
    )
      reject("FORBIDDEN", "The generated actor cannot perform this command.");
    if (ctx.actorKind === "simulator" && ["acceptBag","printDocument"].includes(command.command) && (state.versions.residentPolicy !== "ltm-operations-v1" || !ctx.workstationId.startsWith("synthetic-servicing:"))) reject("FORBIDDEN", "Generated bag acceptance requires the configured Operations servicing policy.");
    const workstation =
      state.workstations.find((w) => w.id === ctx.workstationId) ??
      (ctx.workstationId === "simulator" &&
      ctx.actorKind !== "employee" &&
      ctx.actorKind !== "device" &&
      [
        "assignSeat",
        "checkIn",
        "changeGate",
        "delayFlight",
        "changeGateAndDelay",
        "observeFlightMovement",
        "observeBagLoaded",
      ].includes(command.command)
        ? {
            id: "simulator",
            mode: "lobby" as const,
            station: "",
            deviceIds: [],
          }
        : undefined);
    if (!workstation)
      reject("WORKSTATION_UNKNOWN", "Register a workstation before operating.");
    const flight = (id: string): Flight =>
      state.flights.find((f) => f.id === id) ??
      reject("FLIGHT_NOT_FOUND", "The flight is not in this run.");
    const passenger = (id: string): PassengerLeg =>
      state.passengerLegs.find((p) => p.id === id) ??
      reject("PASSENGER_NOT_FOUND", "The passenger leg is not in this run.");
    const device = (id: string, type?: Device["type"]): Device => {
      const d = state.devices.find((d) => d.id === id);
      if (!d || (type && d.type !== type))
        reject("DEVICE_NOT_FOUND", "Choose a matching virtual device.");
      if (
        !workstation.deviceIds.includes(id) ||
        (d.workstationId && d.workstationId !== workstation.id)
      )
        reject(
          "DEVICE_UNAUTHORIZED",
          "The virtual device belongs to another workstation.",
        );
      if (d.state !== "online")
        reject("DEVICE_OFFLINE", "The virtual device is offline.");
      return d;
    };
    const writable = (f: Flight) => {
      if (f.movementStatus === "canceled" || f.movementStatus === "diverted")
        reject("MOVEMENT_UNAVAILABLE", "The source status prevents further passenger operations.", { flights: [f] });
      if (f.actualDeparture || f.actualTakeoff || f.actualLanding || f.actualArrival)
        reject("MOVEMENT_COMPLETE", "The aircraft movement prevents further passenger operations.", { flights: [f] });
      if (f.mode === "closed")
        reject("FLIGHT_CLOSED", "The passenger operation is closed.", {
          flights: [f],
        });
    };
    const expected = (
      actual: number,
      wanted: number | undefined,
      context: Partial<OperationalState>,
    ) => {
      if (actual !== wanted)
        reject(
          "STALE_CONTEXT",
          "The operation context changed. Review the current records.",
          context,
        );
    };
    const requirePassenger = (p: PassengerLeg, wanted: number) => {
      expected(p.revision, wanted, { passengerLegs: [p] });
      writable(flight(p.flightLegId));
    };
    const coupon = (p: PassengerLeg) => {
      const c = state.coupons.find((c) => c.id === p.couponId);
      if (!c || c.status !== "usable" || c.segmentId !== p.segmentId)
        reject(
          "COUPON_UNUSABLE",
          "A usable coupon for this journey is required.",
          { passengerLegs: [p], coupons: c ? [c] : [] },
        );
      return c;
    };
    const eligibility = (p: PassengerLeg) => {
      coupon(p);
      if (p.hold)
        reject(
          "ELIGIBILITY_HOLD",
          "Resolve the review hold before travel acceptance.",
          { passengerLegs: [p] },
        );
      if (
        !p.seat ||
        !state.seats.some(
          (s) =>
            s.flightLegId === p.flightLegId &&
            s.label === p.seat &&
            s.passengerLegId === p.id,
        )
      )
        reject("SEAT_REQUIRED", "Assign a compatible seat first.", {
          passengerLegs: [p],
        });
    };
    const gate = (f: Flight, readerId: string, bindingRevision?: number) => {
      if (workstation.mode !== "gate")
        reject("GATE_WORKSTATION_REQUIRED", "Use a Gate workstation.");
      if (workstation.station !== f.departureStation)
        reject("WRONG_STATION", "Use the departure station workstation.");
      const d = device(readerId, "reader");
      if (bindingRevision !== undefined)
        expected(d.bindingRevision ?? 1, bindingRevision, { devices: [d] });
      if (d.flightLegId !== f.id || d.gate !== f.gate)
        reject(
          "READER_NOT_BOUND",
          "Bind the reader to the current flight and gate.",
          { flights: [f], devices: [d] },
        );
      return d;
    };
    const boardingWindow = (f: Flight) => {
      const w = windows(f),
        now = Date.parse(ctx.simulationTime);
      if (
        now < Date.parse(w.boardingOpen) ||
        now >= Date.parse(w.boardingClose)
      )
        reject(
          "BOARDING_WINDOW_CLOSED",
          "Boarding is allowed from T−30 through strictly before T−5.",
          { flights: [f] },
          { windows: w },
        );
    };
    const ready = (f: Flight, readerId: string) => {
      gate(f, readerId);
      if (!currentReadiness(state, f, ctx.workstationId, readerId))
        reject(
          "READINESS_REQUIRED",
          "Acknowledge the current gate, aircraft, and reader.",
          {
            flights: [f],
            readiness: state.readiness.filter(
              (r) =>
                r.flightLegId === f.id && r.workstationId === ctx.workstationId,
            ),
            devices: state.devices.filter((d) => d.id === readerId),
          },
        );
    };
    const issue = (p: PassengerLeg): BoardingDocument => {
      const id = p.boardingDocumentId ?? `pass-${p.id}`;
      let d = state.boardingDocuments.find((d) => d.id === id);
      if (d) {
        d.revision++;
        d.seat = p.seat!;
        d.outputState = "issued";
        d.token = `SIM:${ctx.runId}:${d.id}:${d.revision}`;
        d.tokenTemplate = `SIM:{runId}:${d.id}:${d.revision}`;
      } else {
        d = {
          id,
          passengerLegId: p.id,
          revision: 1,
          seat: p.seat!,
          token: `SIM:${ctx.runId}:${id}:1`,
          outputState: "issued",
          synthetic: true,
        };
        state.boardingDocuments.push(d);
      }
      p.boardingDocumentId = id;
      return d;
    };
    const output = (
      documentId: string,
      kind: "pass" | "bag",
      deviceId: string,
      documentRevision: number,
    ) => {
      const d =
        kind === "pass"
          ? state.boardingDocuments.find((d) => d.id === documentId)
          : state.bags.find((b) => b.id === documentId);
      if (!d)
        reject("DOCUMENT_NOT_FOUND", "The issued document is not in this run.");
      expected(
        d.revision,
        documentRevision,
        kind === "pass"
          ? { boardingDocuments: [d as BoardingDocument] }
          : { bags: [d as Bag] },
      );
      const p = passenger(d.passengerLegId);
      writable(flight(p.flightLegId));
      if (kind === "pass" && (!p.accepted || p.boardingDocumentId !== d.id))
        reject(
          "DOCUMENT_NOT_CURRENT",
          "Output the current accepted passenger document.",
        );
      if (kind === "bag" && !(d as Bag).accepted)
        reject("BAG_NOT_ACCEPTED", "Only an accepted bag has a tag.");
      const printer = device(
        deviceId,
        kind === "pass" ? "passPrinter" : "bagTagPrinter",
      );
      const job: PrintJob = {
        id: `print-${command.operationId}`,
        documentId,
        documentKind: kind,
        documentRevision: d.revision,
        deviceId,
        workstationId: ctx.workstationId,
        state: "pending",
        revision: 1,
        requestedAt: ctx.wallTime,
        failurePlanned: !!printer.failNext,
      };
      printer.failNext = false;
      state.printJobs.push(job);
      if (kind === "pass") (d as BoardingDocument).outputState = "pending";
      else (d as Bag).tagOutputState = "pending";
      workIntents.push({
        id: `work-${job.id}`,
        kind: "print",
        dueTime: new Date(Date.parse(ctx.wallTime) + 500).toISOString(),
        timeBasis: "wall",
        payload: { printJobId: job.id },
        workstationId: ctx.workstationId,
      });
      return job;
    };
    switch (command.command) {
      case "assignSeat": {
        const p = passenger(command.payload.passengerLegId);
        requirePassenger(p, command.expected.passengerLegRevision);
        const c = coupon(p);
        if (p.boarded)
          reject(
            "ALREADY_BOARDED",
            "A boarded passenger retains the assigned seat.",
            { passengerLegs: [p] },
          );
        const target = state.seats.find(
          (s) =>
            s.flightLegId === p.flightLegId && s.label === command.payload.seat,
        );
        if (!target)
          reject("SEAT_NOT_FOUND", "Choose a seat from this flight layout.");
        expected(target.revision, command.expected.targetSeatRevision, {
          passengerLegs: [p],
          seats: [target],
        });
        if (target.cabin !== c.cabin)
          reject("CABIN_MISMATCH", "Choose a seat in the coupon cabin.", {
            seats: [target],
            coupons: [c],
          });
        if (target.passengerLegId && target.passengerLegId !== p.id)
          reject("SEAT_OCCUPIED", "Another passenger occupies this seat.", {
            seats: [target],
            passengerLegs: state.passengerLegs.filter(
              (x) => x.id === target.passengerLegId || x.id === p.id,
            ),
          });
        if (p.seat === target.label) break;
        const old = state.seats.find(
          (s) => s.flightLegId === p.flightLegId && s.label === p.seat,
        );
        if (old) {
          old.passengerLegId = null;
          old.revision++;
        }
        target.passengerLegId = p.id;
        target.revision++;
        p.seat = target.label;
        p.revision++;
        if (p.accepted) issue(p);
        break;
      }
      case "resolveHold": {
        if (ctx.actorKind !== "employee")
          reject("FORBIDDEN", "An airport agent must resolve the review hold.");
        resolveSyntheticHold(state, command.payload.passengerLegId, command.expected.passengerLegRevision);
        break;
      }
      case "checkIn": {
        const p = passenger(command.payload.passengerLegId);
        requirePassenger(p, command.expected.passengerLegRevision);
        if (p.accepted)
          reject("ALREADY_ACCEPTED", "The traveller is already accepted.", {
            passengerLegs: [p],
          });
        eligibility(p);
        const f = flight(p.flightLegId),
          w = windows(f),
          t = Date.parse(ctx.simulationTime);
        if (t < Date.parse(w.checkInOpen) || t >= Date.parse(w.checkInClose))
          reject(
            "CHECK_IN_WINDOW_CLOSED",
            "Check-in is open from T−240 through strictly before T−30.",
            { flights: [f], passengerLegs: [p] },
            { windows: w },
          );
        p.accepted = true;
        p.acceptedAt = ctx.simulationTime;
        p.revision++;
        issue(p);
        break;
      }
      case "acceptBag": {
        const p = passenger(command.payload.passengerLegId);
        requirePassenger(p, command.expected.passengerLegRevision);
        if (!p.accepted)
          reject(
            "PASSENGER_NOT_ACCEPTED",
            "Accept the traveller before accepting a bag.",
            { passengerLegs: [p] },
          );
        if (
          Date.parse(ctx.simulationTime) >=
          Date.parse(windows(flight(p.flightLegId)).checkInClose)
        )
          reject(
            "BAG_WINDOW_CLOSED",
            "Bag acceptance closes strictly at T−30.",
          );
        if (command.payload.weightKg > 23)
          reject("BAG_OVERWEIGHT", "The demo permits a bag up to 23 kg.");
        if (state.bags.some((b) => b.passengerLegId === p.id && b.accepted))
          reject(
            "BAG_LIMIT_REACHED",
            "The demo permits one accepted bag per traveller.",
            { bags: state.bags.filter((b) => b.passengerLegId === p.id) },
          );
        if (ctx.bagLicensePlate !== undefined && !/^\d{10}$/.test(ctx.bagLicensePlate)) reject("BAG_ALLOCATION_INVALID", "Use the authority-retained tag allocation.");
        const b: Bag = {
          id: `bag-${p.id}`,
          passengerLegId: p.id,
          licensePlate: ctx.bagLicensePlate ?? String(
            9000000000 +
              state.passengerLegs.findIndex((x) => x.id === p.id) +
              1,
          ),
          weightKg: command.payload.weightKg,
          accepted: true,
          loaded: false,
          revision: 1,
          tagOutputState: "issued",
          synthetic: true,
          acceptedAt: ctx.simulationTime,
        };
        state.bags.push(b);
        p.revision++;
        output(b.id, "bag", command.payload.deviceId, b.revision);
        break;
      }
      case "printDocument":
      case "reprintDocument":
        output(
          command.payload.documentId,
          command.payload.documentKind,
          command.payload.deviceId,
          command.expected.documentRevision,
        );
        break;
      case "completePrintJob": {
        if (ctx.actorKind !== "device")
          reject(
            "FORBIDDEN",
            "Only the virtual device records output completion.",
          );
        const j = state.printJobs.find(
          (j) => j.id === command.payload.printJobId,
        );
        if (!j)
          reject("PRINT_JOB_NOT_FOUND", "The print job is not in this run.");
        if (j.workstationId !== ctx.workstationId)
          reject(
            "DEVICE_UNAUTHORIZED",
            "The output job belongs to another workstation.",
          );
        expected(j.revision, command.expected.printJobRevision, {
          printJobs: [j],
        });
        if (j.state !== "pending")
          reject("PRINT_JOB_COMPLETED", "This output job already completed.", {
            printJobs: [j],
          });
        j.state = command.payload.success ? "succeeded" : "failed";
        j.completedAt = ctx.wallTime;
        j.failureReason = command.payload.success
          ? undefined
          : (command.payload.reason ?? "Virtual output failed");
        j.revision++;
        if (j.documentKind === "pass") {
          const d = state.boardingDocuments.find((d) => d.id === j.documentId)!;
          if (
            d.revision === j.documentRevision &&
            state.printJobs
              .filter(
                (x) =>
                  x.documentId === j.documentId && x.documentKind === "pass",
              )
              .at(-1)?.id === j.id
          )
            d.outputState = j.state;
        } else {
          const b = state.bags.find((b) => b.id === j.documentId)!;
          if (
            state.printJobs
              .filter(
                (x) =>
                  x.documentId === j.documentId && x.documentKind === "bag",
              )
              .at(-1)?.id === j.id
          )
            b.tagOutputState = j.state;
        }
        break;
      }
      case "bindReader": {
        const f = flight(command.payload.flightLegId);
        writable(f);
        expected(f.revision, command.expected.flightRevision, { flights: [f] });
        if (workstation.mode !== "gate")
          reject("GATE_WORKSTATION_REQUIRED", "Use a Gate workstation.");
        if (workstation.station !== f.departureStation)
          reject("WRONG_STATION", "Use the departure station workstation.");
        const d = device(command.payload.readerId, "reader");
        expected(
          d.bindingRevision ?? 1,
          command.expected.readerBindingRevision,
          { devices: [d] },
        );
        d.flightLegId = f.id;
        d.gate = f.gate;
        d.bindingRevision = (d.bindingRevision ?? 1) + 1;
        const r = state.readiness.find(
          (r) =>
            r.flightLegId === f.id && r.workstationId === ctx.workstationId,
        );
        if (r) {
          r.readerAcknowledged = false;
          r.readerId = d.id;
          r.readerBindingRevision = d.bindingRevision;
          r.revision++;
        }
        break;
      }
      case "acknowledgeReadiness": {
        const f = flight(command.payload.flightLegId);
        writable(f);
        expected(f.revision, command.expected.flightRevision, { flights: [f] });
        const d = gate(
          f,
          command.payload.readerId,
          command.expected.readerBindingRevision,
        );
        let r = state.readiness.find(
          (r) =>
            r.flightLegId === f.id && r.workstationId === ctx.workstationId,
        );
        if (!r) {
          r = {
            id: `ready-${f.id}-${ctx.workstationId}`,
            flightLegId: f.id,
            workstationId: ctx.workstationId,
            revision: 1,
            gate: f.gate,
            aircraftId: f.aircraftId,
            readerId: d.id,
            readerBindingRevision: d.bindingRevision!,
            gatePrepared: false,
            aircraftAcknowledged: false,
            readerAcknowledged: false,
          };
          state.readiness.push(r);
        }
        if (r.gate !== f.gate || r.aircraftId !== f.aircraftId) {
          r.gatePrepared = false;
          r.aircraftAcknowledged = false;
          r.readerAcknowledged = false;
        }
        if (
          r.readerId !== d.id ||
          r.readerBindingRevision !== d.bindingRevision
        )
          r.readerAcknowledged = false;
        r.gate = f.gate;
        r.aircraftId = f.aircraftId;
        r.readerId = d.id;
        r.readerBindingRevision = d.bindingRevision!;
        r[command.payload.task] = true;
        r.revision++;
        break;
      }
      case "startBoarding": {
        const f = flight(command.payload.flightLegId);
        writable(f);
        expected(f.revision, command.expected.flightRevision, { flights: [f] });
        boardingWindow(f);
        ready(f, command.payload.readerId);
        f.mode = "boarding";
        f.revision++;
        break;
      }
      case "pauseBoarding": {
        const f = flight(command.payload.flightLegId);
        writable(f);
        expected(f.revision, command.expected.flightRevision, { flights: [f] });
        f.mode = "paused";
        f.revision++;
        break;
      }
      case "boardPassenger": {
        const f = flight(command.payload.flightLegId);
        writable(f);
        const token = command.payload.token;
        const parts = token.split(":");
        if (
          parts.length !== 4 ||
          parts[0] !== "SIM" ||
          parts[1] !== ctx.runId ||
          !/^\d+$/.test(parts[3]!)
        )
          reject(
            "INVALID_DOCUMENT",
            "Use a current virtual pass from this demo run.",
          );
        const d = state.boardingDocuments.find((d) => d.id === parts[2]);
        if (!d) reject("INVALID_DOCUMENT", "The virtual pass is unknown.");
        const p = passenger(d.passengerLegId);
        if (p.flightLegId !== f.id)
          reject("WRONG_FLIGHT", "This pass belongs to another dated flight.", {
            flights: [flight(p.flightLegId)],
            passengerLegs: [p],
            boardingDocuments: [d],
          });
        if (
          +parts[3] !== d.revision ||
          d.token !== token ||
          d.seat !== p.seat ||
          p.boardingDocumentId !== d.id
        )
          reject(
            "DOCUMENT_OUTDATED",
            "Output the revised pass for the current seat.",
            { passengerLegs: [p], boardingDocuments: [d] },
          );
        if (p.boarded)
          reject("ALREADY_BOARDED", "This traveller is already boarded.", {
            passengerLegs: [p],
          });
        if (p.hold)
          reject(
            "ELIGIBILITY_HOLD",
            "Resolve the review hold before boarding.",
            { passengerLegs: [p] },
          );
        expected(p.revision, command.expected.passengerLegRevision, {
          passengerLegs: [p],
        });
        expected(d.revision, command.expected.documentRevision, {
          boardingDocuments: [d],
        });
        if (!p.accepted)
          reject("PASSENGER_NOT_ACCEPTED", "Check in this traveller first.", {
            passengerLegs: [p],
          });
        eligibility(p);
        boardingWindow(f);
        if (f.mode !== "boarding")
          reject("BOARDING_NOT_ACTIVE", "Start boarding before scanning.", {
            flights: [f],
          });
        gate(
          f,
          command.payload.readerId,
          command.expected.readerBindingRevision,
        );
        ready(f, command.payload.readerId);
        p.boarded = true;
        p.boardedAt = ctx.simulationTime;
        p.revision++;
        for (const b of state.bags.filter(
          (b) => b.passengerLegId === p.id && b.accepted && !b.loaded,
        ))
          workIntents.push({
            id: `load-${b.id}`,
            kind: "bag-load",
            dueTime: new Date(
              Date.parse(ctx.simulationTime) + 30000,
            ).toISOString(),
            timeBasis: "simulation",
            payload: { bagId: b.id },
            workstationId: ctx.workstationId,
          });
        break;
      }
      case "observeBagLoaded": {
        if (ctx.actorKind !== "ramp")
          reject("FORBIDDEN", "Only the virtual ramp records loading.");
        const b = state.bags.find((b) => b.id === command.payload.bagId);
        if (!b) reject("BAG_NOT_FOUND", "The bag is not in this run.");
        expected(b.revision, command.expected.bagRevision, { bags: [b] });
        writable(flight(passenger(b.passengerLegId).flightLegId));
        if (!b.accepted || !passenger(b.passengerLegId).boarded)
          reject(
            "BAG_LOAD_NOT_READY",
            "The accepted bag needs a boarded traveller.",
            { bags: [b], passengerLegs: [passenger(b.passengerLegId)] },
          );
        if (b.loaded)
          reject("BAG_ALREADY_LOADED", "The bag loading is already observed.", {
            bags: [b],
          });
        b.loaded = true;
        b.loadedAt = ctx.simulationTime;
        b.revision++;
        break;
      }
      case "closeoutFlight": {
        const f = flight(command.payload.flightLegId);
        writable(f);
        expected(f.revision, command.expected.flightRevision, { flights: [f] });
        if (Date.parse(ctx.simulationTime) < Date.parse(windows(f).closeout))
          reject(
            "CLOSEOUT_TOO_EARLY",
            "Closeout is available at T−5 or later.",
            { flights: [f] },
          );
        if (f.mode === "boarding")
          reject("BOARDING_ACTIVE", "Stop boarding before closeout.", {
            flights: [f],
          });
        ready(f, command.payload.readerId);
        const blockers = reconciliation(state, f.id);
        if (blockers.passengerLegs.length || blockers.bags.length)
          reject(
            "RECONCILIATION_REQUIRED",
            "Board all accepted travellers and load their accepted bags.",
            blockers,
          );
        for (const p of state.passengerLegs.filter(
          (p) => p.flightLegId === f.id && !p.accepted,
        )) {
          p.noShowObservedAt = ctx.simulationTime;
          p.revision++;
        }
        f.mode = "closed";
        f.closedAt = ctx.simulationTime;
        f.revision++;
        break;
      }
      case "changeGate":
      case "delayFlight":
      case "changeGateAndDelay": {
        if (
          ctx.role !== "facilitator" ||
          !["employee", "simulator"].includes(ctx.actorKind)
        )
          reject("FORBIDDEN", "A staff facilitator controls schedule changes.");
        const f = flight(command.payload.flightLegId);
        writable(f);
        expected(f.revision, command.expected.flightRevision, { flights: [f] });
        if ("gate" in command.payload) {
          f.gate = command.payload.gate;
          for (const r of state.readiness.filter(
            (r) => r.flightLegId === f.id,
          )) {
            r.gatePrepared = false;
            r.aircraftAcknowledged = false;
            r.readerAcknowledged = false;
            r.revision++;
          }
          f.readiness.gatePrepared = false;
          f.readiness.aircraftAcknowledged = false;
          f.readiness.readerAcknowledged = false;
          f.mode = "paused";
        }
        if ("delayMinutes" in command.payload) {
          f.estimatedDeparture = new Date(
            Date.parse(f.estimatedDeparture) +
              command.payload.delayMinutes * 60000,
          ).toISOString();
          f.estimatedArrival = new Date(
            Date.parse(f.estimatedArrival) +
              command.payload.delayMinutes * 60000,
          ).toISOString();
          for (const r of state.readiness.filter(
            (r) => r.flightLegId === f.id,
          )) {
            r.gatePrepared = false;
            r.aircraftAcknowledged = false;
            r.readerAcknowledged = false;
            r.revision++;
          }
          if (f.mode === "boarding") {
            const w = windows(f),
              t = Date.parse(ctx.simulationTime);
            if (
              t < Date.parse(w.boardingOpen) ||
              t >= Date.parse(w.boardingClose)
            )
              f.mode = "paused";
          }
        }
        f.revision++;
        break;
      }
      case "observeFlightMovement": {
        if (ctx.role !== "facilitator" || !["employee", "simulator"].includes(ctx.actorKind))
          reject("FORBIDDEN", "A staff facilitator records aircraft observations.");
        const f = flight(command.payload.flightLegId);
        if (ctx.actorKind === "employee" && workstation.station !== f.departureStation)
          reject("WRONG_STATION", "Record aircraft observations from the authorized departure station.");
        expected(f.revision, command.expected.flightRevision, { flights: [f] });
        const payload = command.payload;
        if (f.movementStatus === "canceled")
          reject("MOVEMENT_UNAVAILABLE", "Correct the canceled source status before recording an aircraft movement.");
        if (Date.parse(payload.observedAt) > Date.parse(ctx.simulationTime))
          reject("MOVEMENT_NOT_OBSERVED", "An actual observation cannot occur after simulation time.");
        if (payload.milestone === "gate-arrival") {
          if (!payload.station || !state.stations.some((station) => station.code === payload.station))
            reject("ARRIVAL_STATION_REQUIRED", "Record the actual arrival station.");
        } else if (payload.station || payload.gate)
          reject("MOVEMENT_CONTEXT_INVALID", "Station and gate context belong to gate arrival.");
        const field = FLIGHT_MOVEMENT_SEQUENCE.find((movement) => movement.milestone === payload.milestone)!.field;
        const instants = FLIGHT_MOVEMENT_SEQUENCE.map(({ field: name }) => name === field ? payload.observedAt : f[name]).filter((value): value is string => !!value);
        if (instants.some((value, index) => index > 0 && Date.parse(value) < Date.parse(instants[index - 1]!)))
          reject("MOVEMENT_CHRONOLOGY_INVALID", "Gate and runway observations must follow their physical order.");
        f[field] = payload.observedAt;
        if (f.mode === "boarding") f.mode = "paused";
        if (payload.milestone === "gate-arrival") {
          f.actualArrivalStation = payload.station;
          if (payload.station !== f.arrivalStation) delete f.arrivalGate;
          else if (payload.gate) f.arrivalGate = payload.gate;
        }
        f.movementObservations = [...(f.movementObservations ?? []), { operationId: command.operationId, milestone: payload.milestone, observedAt: payload.observedAt, recordedAt: ctx.wallTime, actorId: ctx.actorId, ...(payload.station ? { station: payload.station } : {}), ...(payload.gate ? { gate: payload.gate } : {}) }].slice(-32);
        f.revision++;
        break;
      }
      case "failNextOutput": {
        if (ctx.role !== "facilitator")
          reject("FORBIDDEN", "A staff facilitator controls output faults.");
        const d = state.devices.find((d) => d.id === command.payload.deviceId);
        if (!d || d.type === "reader")
          reject("DEVICE_NOT_FOUND", "Choose a virtual printer.");
        d.failNext = true;
        d.revision = (d.revision ?? 1) + 1;
        break;
      }
      default:
        reject(
          "SERVICE_COMMAND",
          "This command is handled by the run authority.",
        );
    }
    assertInvariants(state);
    outcome = {
      status: "committed",
      code: "OK",
      message:
        command.command === "completePrintJob"
          ? "Virtual output completed."
          : command.command === "closeoutFlight"
            ? "Passenger operation closed."
            : "Operation completed.",
    };
  } catch (error) {
    if (!(error instanceof Rejection)) throw error;
    state = structuredClone(initial);
    workIntents = [];
    outcome = {
      status: "rejected",
      code: error.code,
      message: error.message,
      context: error.context,
      details: error.details,
    };
  }
  const audit = {
    id: `audit-${command.operationId}`,
    operationId: command.operationId,
    command: command.command,
    actorId: ctx.actorId,
    actorKind: ctx.actorKind,
    workstationId: ctx.workstationId,
    simulationTime: ctx.simulationTime,
    wallTime: ctx.wallTime,
    outcome,
    ...(command.command === "resolveHold" && outcome.status === "committed"
      ? {
          priorHold:
            initial.passengerLegs.find(
              (p) => p.id === command.payload.passengerLegId,
            )?.hold ?? undefined,
        }
      : {}),
  };
  state.audit.push(audit);
  state.audit = state.audit.slice(-200);
  return { outcome, state, changes: diff(initial, state), workIntents };
}
export function assertInvariants(s: OperationalState): void {
  if (!Number.isSafeInteger(s.seed) || s.seed < 0)
    throw new Error("Invalid fixture seed");
  for (const collection of [
    "layouts",
    "flights",
    "reservations",
    "passengers",
    "segments",
    "coupons",
    "passengerLegs",
    "boardingDocuments",
    "bags",
    "devices",
    "seats",
    "printJobs",
    "readiness",
    "workstations",
    "audit",
  ] as const) {
    const ids = new Set<string>();
    for (const entity of s[collection]) {
      if (ids.has(entity.id))
        throw new Error(`Duplicate ${collection} identity`);
      ids.add(entity.id);
    }
  }
  const stations = new Set<string>();
  for (const station of s.stations) {
    if (stations.has(station.code)) throw new Error("Duplicate station identity");
    stations.add(station.code);
  }
  assertDisplayIdentities(s);
  const layouts = new Map(s.layouts.map((x) => [x.id, x]));
  const flights = new Map(s.flights.map((x) => [x.id, x]));
  const reservations = new Map(s.reservations.map((x) => [x.id, x]));
  const passengers = new Map(s.passengers.map((x) => [x.id, x]));
  const segments = new Map(s.segments.map((x) => [x.id, x]));
  const coupons = new Map(s.coupons.map((x) => [x.id, x]));
  const legs = new Map(s.passengerLegs.map((x) => [x.id, x]));
  const documents = new Map(s.boardingDocuments.map((x) => [x.id, x]));
  const bags = new Map(s.bags.map((x) => [x.id, x]));
  const devices = new Map(s.devices.map((x) => [x.id, x]));
  const workstations = new Map(s.workstations.map((x) => [x.id, x]));
  for (const layout of s.layouts) {
    const labels = new Set<string>();
    const coordinates = new Set<string>();
    for (const seat of layout.seats) {
      const coordinate = JSON.stringify([seat.row, seat.column]);
      if (labels.has(seat.label) || coordinates.has(coordinate))
        throw new Error("Duplicate layout seat identity");
      labels.add(seat.label);
      coordinates.add(coordinate);
    }
    if (layout.capacity !== layout.seats.length)
      throw new Error("Layout capacity differs from seat inventory");
  }
  const inventory = new Set<string>();
  for (const seat of s.seats) {
    const flight = flights.get(seat.flightLegId);
    const layoutSeat = flight &&
      layouts.get(flight.layoutId)?.seats.find((x) => x.label === seat.label);
    if (!layoutSeat || layoutSeat.cabin !== seat.cabin)
      throw new Error("Seat layout identity mismatch");
    const key = JSON.stringify([seat.flightLegId, seat.label]);
    if (inventory.has(key)) throw new Error("Duplicate flight seat identity");
    inventory.add(key);
  }
  if (s.flights.length > (s.versions.residentPolicy === "ltm-operations-v1" ? 48 : s.versions.fixtureId === STATION_FIXTURE_ID ? STATION_FLIGHT_LIMIT : 3)) throw new Error("Flight limit exceeded");
  for (const f of s.flights) {
    if (!/^[A-Z0-9]{2,3}$/.test(nativeOperatingCarrier(f))) throw new Error("Flight carrier identity invalid");
    const layout = layouts.get(f.layoutId);
    if (
      !layout ||
      s.passengerLegs.filter((p) => p.flightLegId === f.id).length >
        Math.min(200, layout.capacity)
    )
      throw new Error("Manifest exceeds layout capacity");
    if (
      !stations.has(f.departureStation) ||
      !stations.has(f.arrivalStation) ||
      f.departureStation === f.arrivalStation
    )
      throw new Error("Flight station identity mismatch");
    if (
      s.seats.filter((x) => x.flightLegId === f.id).length !==
      layout.seats.length
    )
      throw new Error("Flight seat inventory incomplete");
  }
  for (const reservation of s.reservations) {
    const members = new Set<string>();
    for (const passengerId of reservation.passengerIds) {
      if (
        members.has(passengerId) ||
        passengers.get(passengerId)?.reservationId !== reservation.id
      )
        throw new Error("Reservation passenger identity mismatch");
      members.add(passengerId);
    }
  }
  for (const p of s.passengers) {
    const reservation = reservations.get(p.reservationId);
    if (!reservation?.passengerIds.includes(p.id))
      throw new Error("Reservation passenger identity mismatch");
  }
  for (const segment of s.segments) {
    const passenger = passengers.get(segment.passengerId);
    if (
      !passenger ||
      passenger.reservationId !== segment.reservationId ||
      !reservations.has(segment.reservationId) ||
      !flights.has(segment.flightLegId)
    )
      throw new Error("Segment journey identity mismatch");
  }
  for (const coupon of s.coupons)
    if (!segments.has(coupon.segmentId))
      throw new Error("Coupon segment identity mismatch");
  const participation = new Set<string>();
  for (const leg of s.passengerLegs) {
    const segment = segments.get(leg.segmentId);
    if (
      !segment ||
      !passengers.has(leg.passengerId) ||
      segment.passengerId !== leg.passengerId ||
      segment.flightLegId !== leg.flightLegId ||
      !flights.has(leg.flightLegId)
    )
      throw new Error("Passenger segment identity mismatch");
    const key = JSON.stringify([leg.passengerId, leg.flightLegId]);
    if (participation.has(key))
      throw new Error("Duplicate passenger flight participation");
    participation.add(key);
    if (leg.boardingDocumentId !== null) {
      const document = documents.get(leg.boardingDocumentId);
      if (!document || document.passengerLegId !== leg.id)
        throw new Error("Passenger boarding document identity mismatch");
    }
    if (leg.accepted) {
      const document = documents.get(leg.boardingDocumentId!);
      if (
        !document ||
        document.passengerLegId !== leg.id ||
        document.seat !== leg.seat ||
        !document.token.startsWith(`SIM:${s.runId}:`)
      )
        throw new Error("Accepted passenger document mismatch");
    }
  }
  for (const document of s.boardingDocuments) {
    if (!legs.has(document.passengerLegId))
      throw new Error("Boarding document passenger identity mismatch");
    if (document.token !== `SIM:${s.runId}:${document.id}:${document.revision}`)
      throw new Error("Boarding document token identity mismatch");
  }
  const occupied = new Set<string>();
  for (const p of s.passengerLegs) {
    if (p.boarded && (!p.accepted || !p.seat))
      throw new Error("Boarded traveller must retain acceptance and seat");
    if (p.seat) {
      const key = `${p.flightLegId}:${p.seat}`;
      if (occupied.has(key)) throw new Error("Double seat occupancy");
      occupied.add(key);
      if (
        !s.seats.some(
          (x) =>
            x.flightLegId === p.flightLegId &&
            x.label === p.seat &&
            x.passengerLegId === p.id,
        )
      )
        throw new Error("Seat assignment mismatch");
    }
    const coupon = coupons.get(p.couponId);
    if (!coupon || coupon.segmentId !== p.segmentId)
      throw new Error("Passenger coupon identity mismatch");
  }
  for (const seat of s.seats)
    if (
      seat.passengerLegId &&
      !s.passengerLegs.some(
        (p) =>
          p.id === seat.passengerLegId &&
          p.seat === seat.label &&
          p.flightLegId === seat.flightLegId,
      )
    )
      throw new Error("Seat occupant mismatch");
  for (const b of s.bags) {
    const passengerLeg = legs.get(b.passengerLegId);
    if (!passengerLeg || (b.accepted && !passengerLeg.accepted))
      throw new Error("Bag passenger acceptance identity mismatch");
    if (b.loaded && (!b.accepted || !passengerLeg.boarded))
      throw new Error("Bag loading requires boarded passenger");
  }
  for (const workstation of s.workstations) {
    if (!stations.has(workstation.station))
      throw new Error("Workstation station identity mismatch");
    const assigned = new Set<string>();
    for (const deviceId of workstation.deviceIds) {
      const device = devices.get(deviceId);
      if (
        !device ||
        assigned.has(deviceId) ||
        (device.workstationId && device.workstationId !== workstation.id)
      )
        throw new Error("Workstation device identity mismatch");
      assigned.add(deviceId);
    }
  }
  for (const device of s.devices) {
    if (device.flightLegId && !flights.has(device.flightLegId))
      throw new Error("Device flight identity mismatch");
    if (
      device.workstationId &&
      !workstations.get(device.workstationId)?.deviceIds.includes(device.id)
    )
      throw new Error("Device workstation identity mismatch");
  }
  for (const job of s.printJobs) {
    const document = job.documentKind === "pass"
      ? documents.get(job.documentId)
      : bags.get(job.documentId);
    const device = devices.get(job.deviceId);
    const workstation = workstations.get(job.workstationId);
    // Pending and completed output can refer to an older document revision.
    if (
      !document ||
      job.documentRevision > document.revision ||
      !device ||
      device.type !== (job.documentKind === "pass"
        ? "passPrinter" : "bagTagPrinter") ||
      !workstation?.deviceIds.includes(job.deviceId) ||
      (device.workstationId && device.workstationId !== workstation.id)
    )
      throw new Error("Print job output identity mismatch");
  }
  const readinessContexts = new Set<string>();
  for (const readiness of s.readiness) {
    const workstation = workstations.get(readiness.workstationId);
    const reader = devices.get(readiness.readerId);
    const key = JSON.stringify([readiness.flightLegId, readiness.workstationId]);
    // Old gate, aircraft, and reader acknowledgements remain as stale context.
    if (
      !flights.has(readiness.flightLegId) ||
      !workstation ||
      workstation.mode !== "gate" ||
      !reader ||
      reader.type !== "reader" ||
      !workstation.deviceIds.includes(reader.id) ||
      reader.workstationId !== workstation.id ||
      readinessContexts.has(key)
    )
      throw new Error("Readiness context identity mismatch");
    readinessContexts.add(key);
  }
}

export { type FlightPreview, type AddFlightInput } from "@airline/contracts";
import {
  addFlightInputSchema,
  type AddFlightInput,
  type FlightPreview,
} from "@airline/contracts";

function assertDisplayIdentities(
  records: Pick<OperationalState, "bags" | "reservations" | "coupons" | "segments">,
) {
  const plates = new Set<string>();
  for (const bag of records.bags) {
    if (plates.has(bag.licensePlate)) throw new Error("Duplicate bag license plate");
    plates.add(bag.licensePlate);
  }
  const locators = new Set<string>();
  for (const reservation of records.reservations) {
    const locator = reservation.locator.toUpperCase();
    if (locators.has(locator)) throw new Error("Duplicate reservation locator");
    locators.add(locator);
  }
  const passengersBySegment = new Map(records.segments.map(s => [s.id, s.passengerId]));
  const ticketOwners = new Map<string, string>();
  for (const coupon of records.coupons) {
    const passengerId = passengersBySegment.get(coupon.segmentId);
    if (!passengerId) throw new Error("Coupon segment identity mismatch");
    const owner = ticketOwners.get(coupon.displayTicketNumber);
    if (owner && owner !== passengerId)
      throw new Error("Ticket identity shared by different passengers");
    ticketOwners.set(coupon.displayTicketNumber, passengerId);
  }
}

/** Encodes one original native issuance using its retained synthetic carrier profile. */
export function encodeNativeBoardingDocument(state: OperationalState, document: BoardingDocument, simulationTime: string, issuanceReference: string) {
  const leg = state.passengerLegs.find(p => p.id === document.passengerLegId);
  const passenger = state.passengers.find(p => p.id === leg?.passengerId);
  const flight = state.flights.find(f => f.id === leg?.flightLegId);
  const reservation = state.reservations.find(r => r.id === passenger?.reservationId);
  if (!leg || !passenger || !flight || !reservation) throw new Error("PREVIEW_GRAPH_INVALID");
  const operatingCarrier = nativeOperatingCarrier(flight);
  const input = { passengerName: `${passenger.familyName}/${passenger.givenName}`.toUpperCase(), reservationLocator: reservation.locator,
    departureAirport: flight.departureStation, arrivalAirport: flight.arrivalStation, flightNumber: flight.flightNumber,
    flightDate: flight.originDate, compartmentCode: state.coupons.find(c => c.id === leg.couponId)?.cabin === "Premium" ? "J" : "Y",
    seatNumber: document.seat, checkInSequenceNumber: String(state.passengerLegs.filter(p => p.flightLegId === flight.id).findIndex(p => p.id === leg.id) + 1),
    issuanceDate: simulationTime.slice(0, 10), issuanceReference };
  return operatingCarrier === "LAB"
    ? { profile: LAB_BCBP_PROFILE, rawPayload: encodeLabBcbp(input) }
    : { profile: LTM_BCBP_PROFILE, rawPayload: encodeLtmBcbp({ ...input, operatingCarrier }) };
}

/** Validate the complete generated graph and prospective pass fields before admission. */
function validateGeneratedRecords(initial: OperationalState, records: FlightPreview["records"], simulationTime: string) {
  const candidate = structuredClone(initial);
  for (const key of Object.keys(records) as (keyof FlightPreview["records"])[]) (candidate[key] as unknown[]).push(...structuredClone(records[key]));
  assertInvariants(candidate);
  validateProspectivePasses(candidate, records, simulationTime);
  return candidate;
}

function validateProspectivePasses(candidate: OperationalState, records: FlightPreview["records"], simulationTime: string) {
  if (records.reservations.some(r => !/^[A-Z0-9]{6}$/.test(r.locator))) throw new Error("PREVIEW_LOCATOR_INVALID");
  for (const leg of records.passengerLegs) {
    const flight = records.flights.find(f => f.id === leg.flightLegId)!;
    const cabin = records.coupons.find(c => c.id === leg.couponId)?.cabin;
    const seat = leg.seat ?? candidate.layouts.find(l => l.id === flight.layoutId)?.seats.find(s => s.cabin === cabin)?.label;
    if (!seat) throw new Error("PREVIEW_GRAPH_INVALID");
    encodeNativeBoardingDocument(candidate, { id: "validation", passengerLegId: leg.id, revision: 1, seat, token: "validation", outputState: "issued", synthetic: true }, simulationTime, "00000000000000000000000000000000");
  }
}

function validatePreviewIdentities(state: OperationalState, records: FlightPreview["records"]) {
  try {
    assertDisplayIdentities({
      bags: [...state.bags, ...records.bags],
      reservations: [...state.reservations, ...records.reservations],
      coupons: [...state.coupons, ...records.coupons],
      segments: [...state.segments, ...records.segments],
    });
  } catch {
    throw new Error("PREVIEW_IDENTITY_COLLISION");
  }
}

function previewIdentityNamespace(previewId: string): number {
  // Reserve namespace zero for fixture and employee-created tags. Each preview
  // has 1,000 numeric slots, more than the run's 200-passenger per-leg bound.
  // Full-ID hashing is deterministic. Commit rejects the rare bounded-namespace
  // collision instead of changing the records that the facilitator reviewed.
  let hash = 2166136261;
  for (const character of previewId)
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619) >>> 0;
  return hash % 999999 + 1;
}

export function localTimeToInstant(
  date: string,
  time: string,
  zone: string,
): string {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)
  )
    throw new Error("INVALID_LOCAL_TIME");
  const [y, m, d] = date.split("-").map(Number) as [number, number, number],
    [hh, mm] = time.split(":").map(Number) as [number, number];
  const base = Date.UTC(y, m - 1, d, hh, mm);
  if (new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) !== date)
    throw new Error("INVALID_LOCAL_DATE");
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const matches: number[] = [];
  for (let offset = -14 * 60; offset <= 14 * 60; offset += 15) {
    const candidate = base + offset * 60000;
    const p = Object.fromEntries(
      fmt.formatToParts(new Date(candidate)).map((p) => [p.type, p.value]),
    );
    if (
      `${p.year}-${p.month}-${p.day}` === date &&
      `${p.hour}:${p.minute}` === time
    )
      matches.push(candidate);
  }
  if (matches.length === 0) throw new Error("NONEXISTENT_LOCAL_TIME");
  if (matches.length !== 1) throw new Error("AMBIGUOUS_LOCAL_TIME");
  return new Date(matches[0]!).toISOString();
}
function validateFlightAddition(
  state: OperationalState,
  input: AddFlightInput,
  departure: string,
  simulationTime: string,
  count: number,
) {
  if (state.flights.length >= 3) throw new Error("FLIGHT_LIMIT_REACHED");
  if (input.departureStation === input.arrivalStation)
    throw new Error("DIFFERENT_STATIONS_REQUIRED");
  if (
    !state.stations.some((s) => s.code === input.departureStation) ||
    !state.stations.some((s) => s.code === input.arrivalStation)
  )
    throw new Error("STATION_NOT_FOUND");
  if (Date.parse(departure) < Date.parse(simulationTime) + 45 * 60000)
    throw new Error("DEPARTURE_TOO_SOON");
  if (!Number.isFinite(Date.parse(simulationTime)))
    throw new Error("INVALID_TIME");
  const layout = state.layouts.find((l) => l.id === input.layoutId);
  if (!layout) throw new Error("LAYOUT_NOT_FOUND");
  if (count > 200 || count > layout.capacity)
    throw new Error("MANIFEST_OVER_CAPACITY");
  if (
    state.flights.some(
      (f) =>
        nativeOperatingCarrier(f) === (input.operatingCarrier ?? "LAB") &&
        f.flightNumber === input.flightNumber &&
        (f.departureLocalDate ?? f.originDate) === input.departureLocalDate &&
        f.departureStation === input.departureStation,
    )
  )
    throw new Error("DUPLICATE_FLIGHT");
}
export function createFlightPreview(
  rawInput: AddFlightInput,
  state: OperationalState,
  simulationTime: string,
  context: { previewId: string; wallTime: string; seed?: number },
): FlightPreview {
  const input = addFlightInputSchema.parse(rawInput);
  const station = state.stations.find((s) => s.code === input.departureStation);
  if (!station) throw new Error("STATION_NOT_FOUND");
  const departure = localTimeToInstant(
      input.departureLocalDate,
      input.departureLocalTime,
      station.timeZone,
    ),
    arrival = new Date(
      Date.parse(departure) + input.durationMinutes * 60000,
    ).toISOString();
  const count = input.profile === "standard" ? 96 : 18;
  validateFlightAddition(state, input, departure, simulationTime, count);
  if (!Number.isFinite(Date.parse(context.wallTime)))
    throw new Error("INVALID_TIME");
  const layout = state.layouts.find((l) => l.id === input.layoutId)!;
  const key = `added-${context.previewId}`;
  const legId = `${key}-leg`;
  const flight: Flight = {
    id: legId,
    flightNumber: input.flightNumber,
    operatingCarrier: input.operatingCarrier ?? "LAB",
    displayFlight: `${input.operatingCarrier ?? "LAB"}${input.flightNumber}`,
    originDate: input.departureLocalDate,
    departureLocalDate: input.departureLocalDate,
    departureStation: input.departureStation,
    arrivalStation: input.arrivalStation,
    scheduledDeparture: departure,
    estimatedDeparture: departure,
    scheduledArrival: arrival,
    estimatedArrival: arrival,
    gate: input.gate,
    layoutId: input.layoutId,
    aircraftId: `DEMO-${input.flightNumber}-${context.previewId.slice(0, 8)}`,
    mode: "preparation",
    revision: 1,
    readiness: {
      crewReady: true,
      gatePrepared: false,
      aircraftAcknowledged: false,
      readerAcknowledged: false,
    },
  };
  const records: FlightPreview["records"] = {
    flights: [flight],
    reservations: [],
    passengers: [],
    segments: [],
    coupons: [],
    passengerLegs: [],
    boardingDocuments: [],
    bags: [],
    seats: layout.seats.map((s) => ({
      id: `${legId}:seat:${s.label}`,
      flightLegId: legId,
      label: s.label,
      cabin: s.cabin,
      passengerLegId: null,
      revision: 1,
    })),
  };
  const seated = count === 96 ? 80 : 12,
    accepted = count === 96 ? 56 : 6,
    bagCount = count === 96 ? 48 : 6;
  const seatOrder = layout.seats.filter(
    (s) => !["20A", "20B"].includes(s.label),
  );
  const seed = context.seed ?? state.seed;
  const identityNamespace = previewIdentityNamespace(context.previewId);
  const displayOffset = identityNamespace * 1000;
  const schedule: FlightPreview["schedule"] = [];
  for (let i = 0; i < count; i++) {
    const n = String(i + 1).padStart(3, "0"),
      party = String(Math.floor(i / 2) + 1).padStart(3, "0"),
      pnrId = `${key}-pnr-${party}`,
      paxId = `${key}-pax-${n}`,
      segmentId = `${key}-seg-${n}`,
      couponId = `${key}-coupon-${n}`,
      paxLegId = `${key}-paxleg-${n}`;
    if (i % 2 === 0)
      records.reservations.push({
        id: pnrId,
        locator: (displayOffset + Math.floor(i / 2) + 1).toString(36).toUpperCase().padStart(6, "0"),
        passengerIds: [],
        synthetic: true,
        revision: 1,
      });
    records.reservations.at(-1)!.passengerIds.push(paxId);
    const names = [
      "Avery",
      "Jordan",
      "Morgan",
      "Casey",
      "Taylor",
      "Riley",
      "Parker",
      "Quinn",
    ];
    records.passengers.push({
      id: paxId,
      reservationId: pnrId,
      givenName: names[(i + seed) % names.length]!,
      familyName: `Demo${party}`,
      type: "adult",
      synthetic: true,
      ssrs: [],
    });
    records.segments.push({
      id: segmentId,
      reservationId: pnrId,
      passengerId: paxId,
      flightLegId: legId,
      bookingStatus: "confirmed",
    });
    const chosen = seatOrder[i];
    const cabin = chosen?.cabin ?? "Main";
    records.coupons.push({
      id: couponId,
      segmentId,
      displayTicketNumber: String(9100000000000 + displayOffset + i + 1),
      status: "usable",
      cabin,
    });
    const p: PassengerLeg = {
      id: paxLegId,
      passengerId: paxId,
      segmentId,
      couponId,
      flightLegId: legId,
      seat: i < seated ? chosen!.label : null,
      accepted: i < accepted,
      boarded: false,
      hold: null,
      boardingDocumentId: i < accepted ? `${key}-pass-${n}` : null,
      revision: 1,
    };
    records.passengerLegs.push(p);
    if (p.seat)
      records.seats.find((s) => s.label === p.seat)!.passengerLegId = p.id;
    if (p.accepted)
      records.boardingDocuments.push({
        id: p.boardingDocumentId!,
        passengerLegId: p.id,
        seat: p.seat!,
        revision: 1,
        token: `SIM:${state.runId}:${p.boardingDocumentId}:1`,
        outputState: "fixture-delivered",
        synthetic: true,
      });
    if (i < bagCount)
      records.bags.push({
        id: `${key}-bag-${n}`,
        passengerLegId: p.id,
        licensePlate: String(9000000000 + displayOffset + i + 1),
        weightKg: 18 + (i % 5),
        accepted: true,
        loaded: false,
        revision: 1,
        tagOutputState: "fixture-delivered",
        synthetic: true,
      });
    if (!p.accepted)
      schedule.push({
        workId: `${key}-checkin-${n}`,
        passengerLegId: p.id,
        kind: "check-in",
        dueTime: new Date(
          Date.parse(departure) -
            44 * 60000 +
            (i - accepted) * (count === 96 ? 20 : 30) * 1000,
        ).toISOString(),
      });
  }
  validatePreviewIdentities(state, records);
  validateGeneratedRecords(state, records, simulationTime);
  return {
    id: context.previewId,
    expiresAt: new Date(
      Date.parse(context.wallTime) + 15 * 60000,
    ).toISOString(),
    seed,
    versions: {
      ...state.versions,
      generatorVersion: "curated-lab-add-flight-v3",
    },
    input,
    records,
    counts: {
      booked: count,
      seatsAssigned: seated,
      accepted,
      boarded: 0,
      bagsAccepted: bagCount,
      bagsLoaded: 0,
    },
    schedule,
    departureLocalTime: `${input.departureLocalDate}T${input.departureLocalTime}`,
    departureUtc: departure,
    arrivalUtc: arrival,
  };
}
export function commitFlightPreview(
  initial: OperationalState,
  preview: FlightPreview,
  simulationTime: string,
  wallTime: string,
): TransitionResult {
  try {
    if (Date.parse(wallTime) >= Date.parse(preview.expiresAt))
      throw new Error("PREVIEW_EXPIRED");
    validateFlightAddition(
      initial,
      preview.input,
      preview.departureUtc,
      simulationTime,
      preview.counts.booked,
    );
    if (
      preview.records.boardingDocuments.some(
        (d) => !d.token.startsWith(`SIM:${initial.runId}:`),
      )
    )
      throw new Error("PREVIEW_RUN_MISMATCH");
    validatePreviewIdentities(initial, preview.records);
    const state = validateGeneratedRecords(initial, preview.records, simulationTime);
    return {
      state,
      outcome: {
        status: "committed",
        code: "OK",
        message: "The previewed synthetic flight was added.",
      },
      changes: diff(initial, state),
      workIntents: [],
    };
  } catch (e) {
    return {
      state: initial,
      outcome: {
        status: "rejected",
        code: e instanceof Error ? e.message : "INVALID_PREVIEW",
        message: "Create a fresh valid flight preview.",
      },
      changes: { updates: [], tombstones: [] },
      workIntents: [],
    };
  }
}

export * from "./rolling-generation.js";
