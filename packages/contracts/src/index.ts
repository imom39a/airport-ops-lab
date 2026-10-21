import { connectedRecordSchema } from "./integrations.js";
import { retainedNamingSummarySchema } from "./client-naming.ts";
import { retainedLocalEditSummarySchema } from "./customer-local-original.ts";
import { retainedSourceSummarySchema } from "./source-recovery.js";
import { retainedPartySummarySchema } from "./party-original.js";
import { retainedTrainingApplySummarySchema } from "./training-original.js";
import { z } from "zod";
import { agentExecutionAttributionSchema, type AgentExecutionAttribution } from "./agents/native.js";
export * from "./boarding-pass.ts";
export * from "./customer-schema.ts";
export * from "./customer-local-original.ts";
export { operationClientAttributionSchema, clientAttributionSchema, type ClientAttribution } from "./operational-attribution.ts";
export * from "./training-original.js";
export * from "./client-naming.ts";
export * from "./station-board.ts";
export * from "./agents/authorization.ts";
export * from "./agents/administration.js";
export * from "./agents/native.js";
export * from "./agents/gate.js";

export const SCHEMA_VERSION = 1 as const;
export * from './platform.js';
export * from './integrations.js';
export * from './sources.js';
export * from './source-recovery.js';
export * from './party-original.js';
export type Role =
  | "visitor-agent"
  | "airport-agent"
  | "observer"
  | "facilitator";
export type Preset = "normal" | "core-recovery" | "empty-lab" | "station-operations";
export type ActorKind = "employee" | "simulator" | "device" | "ramp" | "agent";
export type Cabin = "Premium" | "Main";
export type OutputState =
  | "fixture-delivered"
  | "issued"
  | "pending"
  | "succeeded"
  | "failed";
export interface Station {
  code: string;
  name: string;
  timeZone: string;
}
export interface LayoutSeat {
  label: string;
  row: number;
  column: string;
  cabin: Cabin;
}
export interface Layout {
  id: string;
  name: string;
  capacity: number;
  aisleAfterColumn: string;
  seats: LayoutSeat[];
}
export interface Flight {
  id: string;
  flightNumber: string;
  displayFlight: string;
  /** Missing only on retained LAB records created before explicit carrier identity. */
  operatingCarrier?: string;
  originDate: string;
  departureLocalDate?: string;
  departureStation: string;
  arrivalStation: string;
  scheduledDeparture: string;
  scheduledArrival: string;
  estimatedDeparture: string;
  estimatedArrival: string;
  gate: string;
  arrivalGate?: string;
  actualDeparture?: string;
  actualTakeoff?: string;
  actualLanding?: string;
  actualArrival?: string;
  actualArrivalStation?: string;
  movementStatus?: "scheduled" | "canceled" | "diverted";
  stationUnavailable?: ("scheduledDeparture" | "estimatedDeparture" | "scheduledArrival" | "estimatedArrival" | "arrivalGate")[];
  movementObservations?: {
    operationId: string;
    milestone: "gate-departure" | "takeoff" | "landing" | "gate-arrival";
    observedAt: string;
    recordedAt: string;
    actorId: string;
    station?: string;
    gate?: string;
  }[];
  layoutId: string;
  aircraftId: string;
  mode: "preparation" | "boarding" | "paused" | "closed";
  revision: number;
  readiness: {
    crewReady: boolean;
    gatePrepared: boolean;
    readerAcknowledged: boolean;
    aircraftAcknowledged: boolean;
  };
  closedAt?: string;
}
export interface Reservation {
  id: string;
  locator: string;
  passengerIds: string[];
  synthetic: true;
  revision: number;
}
export interface Passenger {
  id: string;
  reservationId: string;
  givenName: string;
  familyName: string;
  type: "adult";
  synthetic: true;
  ssrs: unknown[];
}
export interface Segment {
  id: string;
  reservationId: string;
  passengerId: string;
  flightLegId: string;
  bookingStatus: "confirmed";
}
export interface Coupon {
  id: string;
  segmentId: string;
  displayTicketNumber: string;
  status: "usable" | "unusable";
  cabin: Cabin;
}
export interface Hold {
  code: string;
  kind: "synthetic";
  reason: string;
}
export interface PassengerLeg {
  id: string;
  passengerId: string;
  segmentId: string;
  couponId: string;
  flightLegId: string;
  seat: string | null;
  accepted: boolean;
  boarded: boolean;
  hold: Hold | null;
  boardingDocumentId: string | null;
  revision: number;
  acceptedAt?: string;
  boardedAt?: string;
  noShowObservedAt?: string;
}
export interface BoardingDocument {
  id: string;
  passengerLegId: string;
  revision: number;
  seat: string;
  token: string;
  tokenTemplate?: string;
  outputState: OutputState;
  synthetic: true;
}
export interface Bag {
  id: string;
  passengerLegId: string;
  licensePlate: string;
  weightKg: number;
  accepted: boolean;
  loaded: boolean;
  revision: number;
  tagOutputState: OutputState;
  synthetic: true;
  acceptedAt?: string;
  loadedAt?: string;
}
export interface Device {
  id: string;
  type: "passPrinter" | "bagTagPrinter" | "reader";
  state: "online" | "offline";
  flightLegId?: string;
  gate?: string;
  bindingRevision?: number;
  workstationId?: string;
  failNext?: boolean;
  revision?: number;
}
export interface Seat {
  id: string;
  flightLegId: string;
  label: string;
  cabin: Cabin;
  passengerLegId: string | null;
  revision: number;
}
export interface Workstation {
  id: string;
  mode: "lobby" | "gate";
  station: string;
  deviceIds: string[];
  actorId?: string;
}
export interface Readiness {
  id: string;
  flightLegId: string;
  workstationId: string;
  revision: number;
  gate: string;
  aircraftId: string;
  readerId: string;
  readerBindingRevision: number;
  gatePrepared: boolean;
  aircraftAcknowledged: boolean;
  readerAcknowledged: boolean;
}
export interface PrintJob {
  id: string;
  documentId: string;
  documentKind: "pass" | "bag";
  documentRevision: number;
  deviceId: string;
  workstationId: string;
  state: "pending" | "succeeded" | "failed";
  revision: number;
  requestedAt: string;
  completedAt?: string;
  failureReason?: string;
  failurePlanned: boolean;
}
export interface Audit {
  id: string;
  operationId: string;
  command: CommandName;
  actorId: string;
  actorKind: ActorKind;
  workstationId?: string;
  agentExecution?: AgentExecutionAttribution;
  simulationTime: string;
  wallTime: string;
  outcome: Outcome;
  priorHold?: Hold;
}
export interface Versions {
  residentPolicy?: "ltm-operations-v1";
  fixtureId: string;
  policyId: string;
  generatorVersion: string;
  programId: string;
}
export interface OperationalState {
  runId: string;
  seed: number;
  versions: Versions;
  stations: Station[];
  layouts: Layout[];
  flights: Flight[];
  reservations: Reservation[];
  passengers: Passenger[];
  segments: Segment[];
  coupons: Coupon[];
  passengerLegs: PassengerLeg[];
  boardingDocuments: BoardingDocument[];
  bags: Bag[];
  devices: Device[];
  seats: Seat[];
  printJobs: PrintJob[];
  readiness: Readiness[];
  workstations: Workstation[];
  audit: Audit[];
}
type DeepReadonly<T> = T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;
export type ReadonlyOperationalState = DeepReadonly<OperationalState>;

export interface Fixture {
  seed: number;
  fixtureId: string;
  policyId: string;
  generatorVersion: string;
  referenceTime: string;
  stations: Station[];
  layouts: Layout[];
  flights: Flight[];
  reservations: Reservation[];
  passengers: Passenger[];
  segments: Segment[];
  coupons: Coupon[];
  passengerLegs: PassengerLeg[];
  boardingDocuments: (Omit<BoardingDocument, "token"> & {
    tokenTemplate: string;
  })[];
  bags: Bag[];
  devices: Device[];
}
export interface Cursor {
  runId: string;
  sequence: number;
}
export interface Clock {
  state: "paused" | "running";
  simulationTime: string;
  speed: 1 | 4 | 8 | 16;
  reason?: string;
}
export interface RunSummary {
  id: string;
  preset: Preset;
  kind: "visitor" | "staff";
  status: "active" | "replaced" | "expired";
  replacementRunId?: string;
}
export interface Snapshot {
  schemaVersion: 1;
  runId: string;
  cursor: Cursor;
  clock: Clock;
  state: OperationalState;
  run: RunSummary;
}
export type EntityCollection =
  | "flights"
  | "reservations"
  | "passengers"
  | "segments"
  | "coupons"
  | "passengerLegs"
  | "boardingDocuments"
  | "bags"
  | "devices"
  | "seats"
  | "printJobs"
  | "readiness"
  | "workstations"
  | "audit";
export type EntityUpdate = {
  [K in EntityCollection]: {
    collection: K;
    entity: OperationalState[K][number];
  };
}[EntityCollection];
export interface Changes {
  updates: EntityUpdate[];
  tombstones: { collection: EntityCollection; id: string }[];
}
export interface Outcome {
  status: "committed" | "rejected" | "pending";
  code: string;
  message: string;
  context?: Partial<OperationalState>;
  details?: Record<string, unknown>;
}
export interface Receipt {
  schemaVersion: 1;
  runId: string;
  operationId: string;
  command: CommandName;
  outcome: Outcome;
  committedCursor: Cursor;
  changes: Changes;
  simulationTime: string;
  wallTime: string;
  agentExecution?: AgentExecutionAttribution;
}
export interface OperationalHistoryEntry {
  operationId: string;
  sequence: number;
  command: CommandName;
  actorId: string;
  actorKind: ActorKind;
  workstationId?: string;
  agentTaskId?: string;
  simulationTime: string;
  wallTime: string;
  outcome: Pick<Outcome, "status" | "code" | "message">;
  facts: { label: string; value: string }[];
}
export interface OperationalHistory {
  schemaVersion: 1;
  runId: string;
  reservationId?: string;
  flightLegId?: string;
  entries: OperationalHistoryEntry[];
  nextBefore?: number;
}
export interface JournalEvent {
  schemaVersion: 1;
  runId: string;
  sequence: number;
  simulationTime: string;
  wallTime: string;
  operationId: string;
  type:
    | "operation.committed"
    | "operation.rejected"
    | "clock.changed"
    | "run.replaced"
    | "run.recovered"
    | "workstation.registered";
  changes: Changes;
  clock?: Clock;
  run?: RunSummary;
  outcome?: Outcome;
}
export interface WorkIntent {
  id: string;
  kind: "print" | "bag-load";
  dueTime: string;
  timeBasis: "wall" | "simulation";
  payload: { printJobId?: string; bagId?: string };
  workstationId: string;
}

const id = z.string().trim().min(1).max(160);
const rev = z.number().int().positive();
const empty = z.strictObject({});
const expectedPassenger = z.strictObject({ passengerLegRevision: rev });
const expectedFlight = z.strictObject({ flightRevision: rev });
const spec = {
  assignSeat: {
    expected: z.strictObject({
      passengerLegRevision: rev,
      targetSeatRevision: rev,
    }),
    payload: z.strictObject({ passengerLegId: id, seat: id }),
  },
  resolveHold: {
    expected: expectedPassenger,
    payload: z.strictObject({
      passengerLegId: id,
      reason: z.string().trim().min(3).max(500),
    }),
  },
  checkIn: {
    expected: expectedPassenger,
    payload: z.strictObject({ passengerLegId: id }),
  },
  acceptBag: {
    expected: expectedPassenger,
    payload: z.strictObject({
      passengerLegId: id,
      weightKg: z.number().finite().positive(),
      deviceId: id,
    }),
  },
  printDocument: {
    expected: z.strictObject({ documentRevision: rev }),
    payload: z.strictObject({
      documentId: id,
      documentKind: z.enum(["pass", "bag"]),
      deviceId: id,
    }),
  },
  reprintDocument: {
    expected: z.strictObject({ documentRevision: rev }),
    payload: z.strictObject({
      documentId: id,
      documentKind: z.enum(["pass", "bag"]),
      deviceId: id,
    }),
  },
  completePrintJob: {
    expected: z.strictObject({ printJobRevision: rev }),
    payload: z.strictObject({
      printJobId: id,
      success: z.boolean(),
      reason: z.string().max(500).optional(),
    }),
  },
  bindReader: {
    expected: z.strictObject({
      readerBindingRevision: rev,
      flightRevision: rev,
    }),
    payload: z.strictObject({ flightLegId: id, readerId: id }),
  },
  acknowledgeReadiness: {
    expected: z.strictObject({
      flightRevision: rev,
      readerBindingRevision: rev,
    }),
    payload: z.strictObject({
      flightLegId: id,
      readerId: id,
      task: z.enum([
        "gatePrepared",
        "aircraftAcknowledged",
        "readerAcknowledged",
      ]),
    }),
  },
  startBoarding: {
    expected: expectedFlight,
    payload: z.strictObject({ flightLegId: id, readerId: id }),
  },
  pauseBoarding: {
    expected: expectedFlight,
    payload: z.strictObject({ flightLegId: id }),
  },
  boardPassenger: {
    expected: z.strictObject({
      passengerLegRevision: rev,
      documentRevision: rev,
      readerBindingRevision: rev,
    }),
    payload: z.strictObject({ flightLegId: id, readerId: id, token: id }),
  },
  observeBagLoaded: {
    expected: z.strictObject({ bagRevision: rev }),
    payload: z.strictObject({ bagId: id }),
  },
  closeoutFlight: {
    expected: expectedFlight,
    payload: z.strictObject({ flightLegId: id, readerId: id }),
  },
  changeGate: {
    expected: expectedFlight,
    payload: z.strictObject({ flightLegId: id, gate: id }),
  },
  observeFlightMovement: {
    expected: expectedFlight,
    payload: z.strictObject({
      flightLegId: id,
      milestone: z.enum(["gate-departure", "takeoff", "landing", "gate-arrival"]),
      observedAt: z.iso.datetime(),
      station: id.optional(),
      gate: id.optional(),
    }),
  },
  delayFlight: {
    expected: expectedFlight,
    payload: z.strictObject({
      flightLegId: id,
      delayMinutes: z.number().int().min(1).max(180),
    }),
  },
  changeGateAndDelay: {
    expected: expectedFlight,
    payload: z.strictObject({
      flightLegId: id,
      gate: id,
      delayMinutes: z.number().int().min(1).max(180),
    }),
  },
  resolveRampWork: {
    expected:z.strictObject({flightRevision:rev,bagRevision:rev}),
    payload:z.strictObject({flightLegId:id,bagId:id,workId:id,attempt:z.number().int().positive(),workOperationId:z.uuid(),rejectedOperationId:z.uuid(),reason:z.string().trim().min(1).max(500)}),
  },
  failNextOutput: {
    expected: empty,
    payload: z.strictObject({ deviceId: id }),
  },
  pause: { expected: empty, payload: empty },
  resume: { expected: empty, payload: empty },
  setSpeed: {
    expected: empty,
    payload: z.strictObject({
      speed: z.union([z.literal(1), z.literal(4), z.literal(8), z.literal(16)]),
    }),
  },
  step: { expected: empty, payload: empty },
  advance: {
    expected: empty,
    payload: z.strictObject({
      flightLegId: id,
      milestone: z.enum([
        "check-in-close",
        "boarding-open",
        "boarding-close",
        "closeout",
      ]),
    }),
  },
  reset: {
    expected: empty,
    payload: z.strictObject({
      preset: z.enum(["normal", "core-recovery", "empty-lab", "station-operations"]).optional(),
    }),
  },
  addFlight: { expected: empty, payload: z.strictObject({ previewId: id }) },
  delayLiveDelivery: {
    expected: empty,
    payload: z.strictObject({
      workstationId: id,
      delayMs: z.union([z.literal(0), z.literal(5000)]),
    }),
  },
  loseNextReply: {
    expected: empty,
    payload: z.strictObject({ workstationId: id }),
  },
  expireHistory: { expected: empty, payload: empty },
} as const;
export type CommandName = keyof typeof spec;
export type CommandEnvelope = {
  [K in CommandName]: {
    operationId: string;
    command: K;
    workstationId: string;
    expected: z.infer<(typeof spec)[K]["expected"]>;
    payload: z.infer<(typeof spec)[K]["payload"]>;
  };
}[CommandName];
export const commandEnvelopeSchema = z.discriminatedUnion(
  "command",
  Object.entries(spec).map(([command, { expected, payload }]) =>
    z.strictObject({
      operationId: z.uuid(),
      command: z.literal(command),
      workstationId: id,
      expected,
      payload,
    }),
  ) as any,
) as unknown as z.ZodType<CommandEnvelope>;
export const parseCommand = (input: unknown): CommandEnvelope =>
  commandEnvelopeSchema.parse(input);
export const cursorSchema = z.strictObject({
  runId: id,
  sequence: z.number().int().nonnegative(),
});
export const clockSchema = z.strictObject({
  state: z.enum(["paused", "running"]),
  simulationTime: z.iso.datetime(),
  speed: z.union([z.literal(1), z.literal(4), z.literal(8), z.literal(16)]),
  reason: z.string().optional(),
});
export const roleSchema = z.enum([
  "visitor-agent",
  "airport-agent",
  "observer",
  "facilitator",
]);
export const presetSchema = z.enum(["normal", "core-recovery", "empty-lab", "station-operations"]);

const str = z.string();
const bool = z.boolean();
const instant = z.iso.datetime();
const cabin = z.enum(["Premium", "Main"]);
const outputState = z.enum([
  "fixture-delivered",
  "issued",
  "pending",
  "succeeded",
  "failed",
]);
export const flightSchema = z.strictObject({
  id,
  flightNumber: str,
  displayFlight: str,
  operatingCarrier: z.string().regex(/^[A-Z0-9]{2,3}$/).optional(),
  originDate: z.iso.date(),
  departureLocalDate: z.iso.date().optional(),
  departureStation: id,
  arrivalStation: id,
  scheduledDeparture: instant,
  scheduledArrival: instant,
  estimatedDeparture: instant,
  estimatedArrival: instant,
  gate: id,
  arrivalGate: id.optional(),
  actualDeparture: instant.optional(),
  actualTakeoff: instant.optional(),
  actualLanding: instant.optional(),
  actualArrival: instant.optional(),
  actualArrivalStation: id.optional(),
  movementStatus: z.enum(["scheduled", "canceled", "diverted"]).optional(),
  stationUnavailable: z.array(z.enum(["scheduledDeparture", "estimatedDeparture", "scheduledArrival", "estimatedArrival", "arrivalGate"])).max(5).optional(),
  movementObservations: z.array(z.strictObject({
    operationId: z.uuid(),
    milestone: z.enum(["gate-departure", "takeoff", "landing", "gate-arrival"]),
    observedAt: instant,
    recordedAt: instant,
    actorId: id,
    station: id.optional(),
    gate: id.optional(),
  })).max(32).optional(),
  layoutId: id,
  aircraftId: id,
  mode: z.enum(["preparation", "boarding", "paused", "closed"]),
  revision: rev,
  readiness: z.strictObject({
    crewReady: bool,
    gatePrepared: bool,
    readerAcknowledged: bool,
    aircraftAcknowledged: bool,
  }),
  closedAt: instant.optional(),
});
export const passengerLegSchema = z.strictObject({
  id,
  passengerId: id,
  segmentId: id,
  couponId: id,
  flightLegId: id,
  seat: id.nullable(),
  accepted: bool,
  boarded: bool,
  hold: z
    .strictObject({ code: id, kind: z.literal("synthetic"), reason: str })
    .nullable(),
  boardingDocumentId: id.nullable(),
  revision: rev,
  acceptedAt: instant.optional(),
  boardedAt: instant.optional(),
  noShowObservedAt: instant.optional(),
});
export const boardingDocumentSchema = z.strictObject({
  id,
  passengerLegId: id,
  revision: rev,
  seat: id,
  token: id,
  tokenTemplate: str.optional(),
  outputState,
  synthetic: z.literal(true),
});
export const bagSchema = z.strictObject({
  id,
  passengerLegId: id,
  licensePlate: z.string().regex(/^\d{10}$/),
  weightKg: z.number().positive().max(23),
  accepted: bool,
  loaded: bool,
  revision: rev,
  tagOutputState: outputState,
  synthetic: z.literal(true),
  acceptedAt: instant.optional(),
  loadedAt: instant.optional(),
});
export const deviceSchema = z.strictObject({
  id,
  type: z.enum(["passPrinter", "bagTagPrinter", "reader"]),
  state: z.enum(["online", "offline"]),
  flightLegId: id.optional(),
  gate: id.optional(),
  bindingRevision: rev.optional(),
  workstationId: id.optional(),
  failNext: bool.optional(),
  revision: rev.optional(),
});
export const seatSchema = z.strictObject({
  id,
  flightLegId: id,
  label: id,
  cabin,
  passengerLegId: id.nullable(),
  revision: rev,
});
export const readinessSchema = z.strictObject({
  id,
  flightLegId: id,
  workstationId: id,
  revision: rev,
  gate: id,
  aircraftId: id,
  readerId: id,
  readerBindingRevision: rev,
  gatePrepared: bool,
  aircraftAcknowledged: bool,
  readerAcknowledged: bool,
});
export const workstationSchema = z.strictObject({
  id,
  mode: z.enum(["lobby", "gate"]),
  station: id,
  deviceIds: z.array(id),
  actorId: id.optional(),
});
export const printJobSchema = z.strictObject({
  id,
  documentId: id,
  documentKind: z.enum(["pass", "bag"]),
  documentRevision: rev,
  deviceId: id,
  workstationId: id,
  state: z.enum(["pending", "succeeded", "failed"]),
  revision: rev,
  requestedAt: instant,
  completedAt: instant.optional(),
  failureReason: str.optional(),
  failurePlanned: bool,
});
export const reservationSchema = z.strictObject({
  id,
  locator: id,
  passengerIds: z.array(id),
  synthetic: z.literal(true),
  revision: rev,
});
export const passengerSchema = z.strictObject({
  id,
  reservationId: id,
  givenName: id,
  familyName: id,
  type: z.literal("adult"),
  synthetic: z.literal(true),
  ssrs: z.array(z.unknown()),
});
const segmentSchema = z.strictObject({
  id,
  reservationId: id,
  passengerId: id,
  flightLegId: id,
  bookingStatus: z.literal("confirmed"),
});
const couponSchema = z.strictObject({
  id,
  segmentId: id,
  displayTicketNumber: id,
  status: z.enum(["usable", "unusable"]),
  cabin,
});
const outcomeBase = z.strictObject({
  status: z.enum(["committed", "rejected", "pending"]),
  code: id,
  message: str,
  context: z.unknown().optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});
const auditSchema: z.ZodType<Audit> = z.strictObject({
  id,
  operationId: z.uuid(),
  command: z.enum(Object.keys(spec) as [CommandName, ...CommandName[]]),
  actorId: id,
  actorKind: z.enum(["employee", "simulator", "device", "ramp", "agent"]),
  workstationId: id.optional(),
  agentExecution: agentExecutionAttributionSchema.optional(),
  simulationTime: instant,
  wallTime: instant,
  outcome: z.lazy(() => outcomeSchema),
  priorHold: z
    .strictObject({ code: id, kind: z.literal("synthetic"), reason: str })
    .optional(),
}).superRefine((value, context) => {
  if (value.actorKind === "agent" ? !!value.workstationId || !value.agentExecution || value.actorId !== value.agentExecution.agentActorId : !value.workstationId || !!value.agentExecution)
    context.addIssue({ code: "custom", message: "Audit actor authority is inconsistent." });
});
const entitySchemas = {
  flights: flightSchema,
  reservations: reservationSchema,
  passengers: passengerSchema,
  segments: segmentSchema,
  coupons: couponSchema,
  passengerLegs: passengerLegSchema,
  boardingDocuments: boardingDocumentSchema,
  bags: bagSchema,
  devices: deviceSchema,
  seats: seatSchema,
  printJobs: printJobSchema,
  readiness: readinessSchema,
  workstations: workstationSchema,
  audit: auditSchema,
};
const versionSchema = z.strictObject({
  residentPolicy: z.literal("ltm-operations-v1").optional(),
  fixtureId: id,
  policyId: id,
  generatorVersion: id,
  programId: id,
});
const operationalStateObject = z.strictObject({
  runId: id,
  seed: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  versions: versionSchema,
  stations: z.array(z.strictObject({ code: id, name: id, timeZone: id })),
  layouts: z.array(
    z.strictObject({
      id,
      name: id,
      capacity: z.number().int().positive(),
      aisleAfterColumn: id,
      seats: z.array(
        z.strictObject({ label: id, row: rev, column: id, cabin }),
      ),
    }),
  ),
  ...Object.fromEntries(
    Object.entries(entitySchemas).map(([key, schema]) => [
      key,
      z.array(schema),
    ]),
  ),
});
export const operationalStateSchema =
  operationalStateObject as unknown as z.ZodType<OperationalState>;
export const runSummarySchema = z.strictObject({
  id,
  preset: presetSchema,
  kind: z.enum(["visitor", "staff"]),
  status: z.enum(["active", "replaced", "expired"]),
  replacementRunId: id.optional(),
});
export const snapshotSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    runId: id,
    cursor: cursorSchema,
    clock: clockSchema,
    state: operationalStateSchema,
    run: runSummarySchema,
  })
  .superRefine((s, c) => {
    if (
      s.cursor.runId !== s.runId ||
      s.state.runId !== s.runId ||
      s.run.id !== s.runId
    )
      c.addIssue({ code: "custom", message: "Snapshot run identities differ" });
  }) as z.ZodType<Snapshot>;

/** Retired native graphs stay separate from resident snapshots and typed queries. */
export const archivedWorkSchema = z.object({
  id, kind: z.enum(["check-in", "pass-output", "bag-accept", "boarding", "gate-change", "flight-movement", "print", "bag-load"]),
  dueTime: z.iso.datetime(), timeBasis: z.enum(["simulation", "wall"]), order: z.number().int(),
  status: z.enum(["pending", "blocked", "done", "cancelled", "failed"]), attempt: z.number().int().nonnegative(),
  operationId: id, payload: z.record(z.string(), z.unknown()), workstationId: id,
  terminalReason: z.enum(["ORIGIN_SERVICING_ENDED", "RAMP_LOADING_REJECTED"]).optional(), terminalAt: z.iso.datetime().optional(),
  resolution: z.object({ operationId: id, actorId: id, reason: id, rejectedOperationId: id, rejectedAttempt: z.number().int().nonnegative() }).optional(),
  blockedContext: z.string().optional(), retryAt: z.iso.datetime().optional(),
});
export const flightArchiveListSchema = z.strictObject({
  entries: z.array(z.strictObject({ flightLegId: id, readOnly: z.literal(true), retiredAt: z.iso.datetime(), historyUntil: z.iso.datetime() })),
  nextBefore: z.strictObject({ retiredAt: z.number().int().nonnegative(), flightLegId: id }).nullable(),
});
export const flightArchiveSchema = z.strictObject({
  flightLegId: id, readOnly: z.literal(true), retiredAt: z.iso.datetime(), historyUntil: z.iso.datetime(), state: operationalStateSchema, work: z.array(archivedWorkSchema),
}).superRefine((value, context) => {
  if (value.state.flights.length !== 1 || value.state.flights[0]?.id !== value.flightLegId) context.addIssue({ code: "custom", message: "Retired graph must retain its exact dated flight." });
});
export type FlightArchiveList = z.infer<typeof flightArchiveListSchema>;
export type FlightArchive = z.infer<typeof flightArchiveSchema>;
export const changesSchema = z.strictObject({
  updates: z.array(
    z.discriminatedUnion(
      "collection",
      Object.entries(entitySchemas).map(([collection, entity]) =>
        z.strictObject({ collection: z.literal(collection), entity }),
      ) as any,
    ),
  ),
  tombstones: z.array(
    z.strictObject({
      collection: z.enum(
        Object.keys(entitySchemas) as [EntityCollection, ...EntityCollection[]],
      ),
      id,
    }),
  ),
}) as unknown as z.ZodType<Changes>;
export const outcomeSchema = outcomeBase.extend({
  context: operationalStateObject.partial().optional(),
}) as z.ZodType<Outcome>;
export const receiptSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    runId: id,
    operationId: z.uuid(),
    command: z.enum(Object.keys(spec) as [CommandName, ...CommandName[]]),
    outcome: outcomeSchema,
    committedCursor: cursorSchema,
    changes: changesSchema,
    simulationTime: instant,
    wallTime: instant,
    agentExecution: agentExecutionAttributionSchema.optional(),
  })
  .superRefine((r, c) => {
    if (r.runId !== r.committedCursor.runId)
      c.addIssue({ code: "custom", message: "Receipt run identities differ" });
  }) as z.ZodType<Receipt>;
export const operationalHistorySchema: z.ZodType<OperationalHistory> =
  z.strictObject({
    schemaVersion: z.literal(1),
    runId: id,
    reservationId: id.optional(),
    flightLegId: id.optional(),
    entries: z.array(z.strictObject({
      operationId: z.uuid(),
      sequence: z.number().int().positive(),
      command: z.enum(Object.keys(spec) as [CommandName, ...CommandName[]]),
      actorId: id,
      actorKind: z.enum(["employee", "simulator", "device", "ramp", "agent"]),
      workstationId: id.optional(),
      agentTaskId: id.optional(),
      simulationTime: instant,
      wallTime: instant,
      outcome: z.strictObject({
        status: z.enum(["committed", "rejected", "pending"]),
        code: id,
        message: str,
      }),
      facts: z.array(z.strictObject({ label: str, value: str })),
    })).max(100),
    nextBefore: z.number().int().positive().optional(),
  });
export const journalEventSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    runId: id,
    sequence: z.number().int().positive(),
    simulationTime: instant,
    wallTime: instant,
    operationId: id,
    type: z.enum([
      "operation.committed",
      "operation.rejected",
      "clock.changed",
      "run.replaced",
      "run.recovered",
      "workstation.registered",
    ]),
    changes: changesSchema,
    clock: clockSchema.optional(),
    run: runSummarySchema.optional(),
    outcome: outcomeSchema.optional(),
  })
  .superRefine((e, c) => {
    if (e.run && e.run.id !== e.runId)
      c.addIssue({ code: "custom", message: "Event run identities differ" });
  }) as z.ZodType<JournalEvent>;

export interface AddFlightInput {
  operatingCarrier?: string;
  flightNumber: string;
  departureStation: string;
  arrivalStation: string;
  departureLocalDate: string;
  departureLocalTime: string;
  durationMinutes: number;
  gate: string;
  layoutId: string;
  profile: "small" | "standard";
}
export const addFlightInputSchema = z.strictObject({
  operatingCarrier: z.string().regex(/^[A-Z0-9]{2,3}$/).optional(),  flightNumber: z.string().regex(/^\d{1,4}$/),
  departureStation: id,
  arrivalStation: id,
  departureLocalDate: z.iso.date(),
  departureLocalTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  durationMinutes: z.number().int().min(15).max(720),
  gate: id,
  layoutId: id,
  profile: z.enum(["small", "standard"]),
});
export interface FlightPreview {
  id: string;
  expiresAt: string;
  seed: number;
  versions: Versions;
  input: AddFlightInput;
  records: Pick<
    OperationalState,
    | "flights"
    | "reservations"
    | "passengers"
    | "segments"
    | "coupons"
    | "passengerLegs"
    | "boardingDocuments"
    | "bags"
    | "seats"
  >;
  counts: {
    booked: number;
    seatsAssigned: number;
    accepted: number;
    boarded: number;
    bagsAccepted: number;
    bagsLoaded: number;
  };
  schedule: {
    workId: string;
    passengerLegId: string;
    dueTime: string;
    kind: "check-in";
  }[];
  departureLocalTime: string;
  departureUtc: string;
  arrivalUtc: string;
}
/** Shared response decoder for the exact generated manifest reviewed before commit. */
const flightPreviewObject = z.strictObject({
  id, expiresAt: instant, seed: z.number().int().nonnegative(), versions: versionSchema, input: addFlightInputSchema,
  records: z.strictObject({ flights: z.array(flightSchema).length(1), reservations: z.array(reservationSchema), passengers: z.array(passengerSchema), segments: z.array(segmentSchema), coupons: z.array(couponSchema), passengerLegs: z.array(passengerLegSchema), boardingDocuments: z.array(boardingDocumentSchema), bags: z.array(bagSchema), seats: z.array(seatSchema) }),
  counts: z.strictObject({ booked: z.number().int().nonnegative(), seatsAssigned: z.number().int().nonnegative(), accepted: z.number().int().nonnegative(), boarded: z.number().int().nonnegative(), bagsAccepted: z.number().int().nonnegative(), bagsLoaded: z.number().int().nonnegative() }),
  schedule: z.array(z.strictObject({ workId: id, passengerLegId: id, dueTime: instant, kind: z.literal("check-in") })),
  departureLocalTime: str, departureUtc: instant, arrivalUtc: instant,
});
export const flightPreviewSchema: z.ZodType<FlightPreview> = flightPreviewObject;
export const flightPreviewReplySchema = z.strictObject({
  ...flightPreviewObject.shape,
  previewId: id, flight: flightSchema, validationFailures: z.tuple([]),
}).superRefine((preview, context) => {
  if (preview.previewId !== preview.id || JSON.stringify(preview.flight) !== JSON.stringify(preview.records.flights[0])) context.addIssue({ code: "custom", message: "The preview aliases do not match its exact flight records." });
});
export type FlightPreviewReply = z.infer<typeof flightPreviewReplySchema>;
export type { ProductModuleId, ProductWorkspaceModuleId, ProductGlobalModuleId, ModuleStatus, ProductModuleDecision, ProductWorkspace, ProductBootstrap, ProductModuleAdmission, ProductGlobalModuleAdmission, ProductInvitationAdmission, ProductAdministrationContext, ProductAdministrationWorkspace, ProductTenantCreated, ProductTenantAudit, ProductMembershipList, ProductGrantList, ProductCapabilityCatalog, ProductWorkspaceInvitation, ProductInvitationRedeemed } from "./product-platform.js";
export { demoBootstrapSchema, demoModuleAdmissionSchema, demoWorkspaceSchema } from "./demo-platform.js";
export type { DemoBootstrap, PlatformBootstrap } from "./demo-platform.js";
export { FULL_RUN_READ_CAPABILITIES, productBootstrapSchema, productModuleAdmissionSchema, productGlobalModuleAdmissionSchema, productInvitationAdmissionSchema, productAdministrationContextSchema, productAdministrationWorkspaceSchema, productTenantCreatedSchema, productTenantAuditSchema, productOperatorAuditSchema, productMembershipListSchema, productMembershipSavedSchema, productGrantListSchema, productCapabilityCatalogSchema, productWorkspaceInvitationSchema, productInvitationRedeemedSchema, productRevokedSchema } from "./product-platform.js";
export { productAccountInputSchema, productAccountActionSchema, productAccountLifecycleSchema, productAccountSchema, productAccountListSchema, productAccountQuerySchema, productAccountAuditSchema } from "./product-accounts.js";
export type { ProductAccount, ProductAccountAction, ProductAccountList, ProductAccountAudit } from "./product-accounts.js";

const trainingFactsSchema=z.object({recordId:id.optional(),observedAt:z.string().optional(),flightLegId:id.optional(),gate:z.string().nullable(),aircraftId:z.string().nullable(),scheduledDeparture:z.string().nullable(),scheduledArrival:z.string().nullable(),estimatedDeparture:z.string().nullable(),estimatedArrival:z.string().nullable(),counts:z.object({booked:z.number().nullable(),accepted:z.number().nullable(),boarded:z.number().nullable(),bagsAccepted:z.number().optional(),bagsLoaded:z.number().optional()})});
export const environmentBindingContextSchema = z.object({ id, name: id, lifecycle: z.enum(["autonomous", "scenario"]), bindingGeneration: z.number().int().positive(), participationVersion: z.number().int().nonnegative(), participation: z.enum(["observer", "airport-agent", "facilitator"]).nullable(), role: roleSchema });
export const environmentSelectionSchema = z.object({ environmentId: id, workspaceId: id, runId: id, bindingGeneration: z.number().int().positive(), participationVersion: z.number().int().nonnegative(), role: roleSchema });
export const syntheticEnvironmentSchema = z.object({ id, tenantId: id, workspaceId: id, name: id, lifecycle: z.enum(["autonomous", "scenario"]), carrier: z.string().regex(/^[A-Z0-9]{2,3}$/), profile: id, seed: z.number().int().nonnegative(), referenceTime: z.iso.datetime(), currentRunId: id.nullable(), generation: z.number().int().nonnegative(), desiredClockState: z.enum(["running", "paused"]), maintenance: z.boolean(), participation: z.enum(["observer", "airport-agent", "facilitator"]).nullable(), participationVersion: z.number().int().nonnegative(), executions: z.array(z.object({ runId: id, bindingGeneration: z.number().int().positive(), status: z.enum(["active", "replaced", "expired"]) })) });
export const syntheticEnvironmentsSchema = z.object({ environments: z.array(syntheticEnvironmentSchema) });
export type SyntheticEnvironmentSummary = z.infer<typeof syntheticEnvironmentSchema>;
export { environmentHealthSchema } from "./environment-health.js";
export type { EnvironmentHealth } from "./environment-health.js";
export const operatingContextSchema=z.object({id,workspaceId:id,tenantId:id,name:id,mode:z.enum(["demo","training","connected"]),role:z.enum(["visitor-agent","airport-agent","observer","facilitator","administrator"]),airlines:z.array(z.string()),stations:z.array(z.string()),capabilities:z.array(z.string()).optional(),visibilityVersion:z.number().int().nonnegative(),sourceGeneration:z.number().int().nonnegative(),runRole:roleSchema,environment:environmentBindingContextSchema.optional(),canAdmin:z.boolean().optional(),canOperate:z.boolean().optional(),training:z.object({importedFlight:connectedRecordSchema,syntheticFlightId:id,sourceGeneration:z.number().int().nonnegative(),currentExternalFlight:connectedRecordSchema.nullable(),overlayReady:z.boolean(),comparison:z.object({imported:trainingFactsSchema,current:trainingFactsSchema.nullable(),synthetic:trainingFactsSchema.nullable()}).optional()}).optional()});
export type OperatingContext=z.infer<typeof operatingContextSchema>;
export const operatingRunsSchema=z.object({runs:z.array(z.object({runId:id,preset:presetSchema,status:z.enum(["active","replaced"]),role:roleSchema,createdAt:z.string()}))});
export const operatingSearchSchema=z.object({flights:z.array(flightSchema),reservations:z.array(reservationSchema),passengers:z.array(passengerSchema)});
export const operatingWorkstationsSchema=z.object({workstations:z.array(z.object({workstationId:id,mode:z.enum(["lobby","gate"]),readerId:z.string().nullable().optional()}))});
/** Actual current-run rows. A stored role does not describe a peer's current workspace authority. */
export const operatingMembersSchema=z.strictObject({runId:id,workspaceId:id,members:z.array(z.strictObject({actorId:id,role:roleSchema,revoked:z.boolean()})).max(1000)});
export type OperatingMembers=z.infer<typeof operatingMembersSchema>;
/** The existing current-run DELETE acknowledges only this exact terminal status. */
export const runMembershipRevokedSchema=z.strictObject({status:z.literal("revoked")});
/** These are the two roles accepted by current-run invitation creation. */
export const runInvitationRoleSchema=z.enum(["airport-agent","observer"]);
export type RunInvitationRole=z.infer<typeof runInvitationRoleSchema>;
export const runInvitationReplySchema=z.strictObject({runId:id,role:runInvitationRoleSchema,token:id,expiresAt:instant});
export type RunInvitationReply=z.infer<typeof runInvitationReplySchema>;
export const workstationReplySchema=z.object({workstationId:id,readerId:id.optional(),workstation:workstationSchema,snapshot:snapshotSchema});
export const runJoinSchema=z.object({runId:id,role:roleSchema,snapshot:snapshotSchema});
export const rampWorkSchema = z.strictObject({
  flightLegId: id,
  entries: z.array(z.strictObject({ work: archivedWorkSchema, rejection: z.strictObject({ envelope: commandEnvelopeSchema, receipt: receiptSchema }).nullable() })),
});
export type RampWork = z.infer<typeof rampWorkSchema>;
export const originalRunResultSchema=z.object({actorId:id,workspaceId:id,runId:id,envelope:commandEnvelopeSchema,receipt:receiptSchema,clientAttribution:z.unknown().nullable()});
/** Recognized v1 rows are read only to migrate their exact intent and interpretation. */
export const retainedRunOperationSchema=z.object({
  kind:z.literal("run-command"),realm:z.enum(["named","demo"]),actorId:id,tenantId:id,workspaceId:id,runId:id,
  sourceGeneration:z.number().int().nonnegative(),envelope:commandEnvelopeSchema,
  naming:z.object({associationId:id,captureReference:id}).strict().nullable(),
  state:z.enum(["uncertain","pending","terminal"]),receipt:receiptSchema.optional(),message:z.string().nullable(),
}).strict().superRefine((record,context)=>{
  const receipt=record.receipt;
  if(receipt&&(receipt.runId!==record.runId||receipt.operationId!==record.envelope.operationId||receipt.command!==record.envelope.command))context.addIssue({code:"custom",message:"The retained result does not match its original."});
  if(record.state==="pending"&&receipt?.outcome.status!=="pending"||record.state==="terminal"&&(!receipt||receipt.outcome.status==="pending"))context.addIssue({code:"custom",message:"The retained state does not match its result."});
});
export const legacyRetainedRunIndexSchema=z.array(retainedRunOperationSchema);
/** Storage contains intent and a bounded result, never protected receipt observations. */
export const retainedRunSummarySchema=z.object({
  kind:z.literal("run-command"),realm:z.enum(["named","demo"]),actorId:id,tenantId:id,workspaceId:id,runId:id,
  sourceGeneration:z.number().int().nonnegative(),envelope:commandEnvelopeSchema,
  naming:z.object({associationId:id,captureReference:id}).strict().nullable(),
  state:z.enum(["uncertain","pending","terminal"]),
  outcome:z.object({status:z.enum(["committed","rejected","pending"])}).strict().optional(),
}).strict().superRefine((record,context)=>{
  if(record.state==="pending"&&record.outcome?.status!=="pending"||record.state==="terminal"&&(!record.outcome||record.outcome.status==="pending"))context.addIssue({code:"custom",message:"The retained state does not match its result."});
});
export const retainedRunIndexSchema=z.array(retainedRunSummarySchema);
export type RetainedRunSummary=z.infer<typeof retainedRunSummarySchema>;
/** One actor/realm index holds the developed immutable original protocols. */
export const retainedOriginalIndexSchema=z.array(z.union([retainedRunSummarySchema,retainedNamingSummarySchema,retainedLocalEditSummarySchema,retainedSourceSummarySchema,retainedPartySummarySchema,retainedTrainingApplySummarySchema]));
export * from "./agents/tasks.js";

/** Retained native records were generated under the declared LAB-only profile. */
export function nativeOperatingCarrier(flight: Pick<Flight, "operatingCarrier">): string {
  return flight.operatingCarrier ?? "LAB";
}

export * from "./environment-restore.js";

export * from "./generation.js";
