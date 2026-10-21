import {
  type CommandEnvelope,
  type OperationalState,
  type ReadonlyOperationalState,
  type Role,
  type ActorKind,
  type Outcome,
  type Changes,
  type WorkIntent,
  type Flight,
  type EntityCollection,
  type EntityUpdate,
  type Hold
} from "@airline/contracts";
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
export function windows(flight: Readonly<Pick<Flight, 'estimatedDeparture'>>) {
  const dep = Date.parse(flight.estimatedDeparture);
  return {
    checkInOpen: new Date(dep - 240 * 60000).toISOString(),
    checkInClose: new Date(dep - 30 * 60000).toISOString(),
    boardingOpen: new Date(dep - 30 * 60000).toISOString(),
    boardingClose: new Date(dep - 5 * 60000).toISOString(),
    closeout: new Date(dep - 5 * 60000).toISOString(),
  };
}
export function currentReadiness(
  state: ReadonlyOperationalState,
  flight: ReadonlyOperationalState['flights'][number],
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
export function diff(before: OperationalState, after: OperationalState): Changes {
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
export class Rejection extends Error {
  constructor(
    public code: string,
    message: string,
    public context: Partial<OperationalState> = {},
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}
export function reject(
  code: string,
  message: string,
  context: Partial<OperationalState> = {},
  details?: Record<string, unknown>,
): never {
  throw new Rejection(code, message, context, details);
}

/** The same passenger revision and writable-flight rule serves both actor paths. */
export function resolveSyntheticHold(state: OperationalState, passengerLegId: string, revision: number, capturedHold?: Hold, flightLegId?: string) {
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

