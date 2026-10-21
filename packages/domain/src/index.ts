import {
  nativeOperatingCarrier,
  encodeLabBcbp,
  encodeLtmBcbp,
  LAB_BCBP_PROFILE,
  LTM_BCBP_PROFILE,
  type ReadonlyOperationalState,
  type PassengerLeg,
  type BoardingDocument,
  delegatedHoldCommandSchema,
  type OperationalState,
  type Fixture,
  type Preset,
  type Outcome,
  type Flight,
  type DelegatedHoldCommandEnvelope
} from "@airline/contracts";
import { transition } from "./transition-core.ts";
import { assertInvariants, assertDisplayIdentities } from "./invariants.ts";
import { FLIGHT_MOVEMENT_SEQUENCE, type TransitionContext, type TransitionResult, reconciliation, windows, currentReadiness, diff, reject, Rejection, resolveSyntheticHold } from "./transition-support.ts";
export { transition };
// The legacy public factory always selects the linear validator.
export function prepareStoredTransition(raw: string) { return prepareStoredTransitionLinear(raw); }
import { prepareStoredTransition as prepareStoredTransitionLinear } from "./transition-core.ts";
export { assertInvariants, FLIGHT_MOVEMENT_SEQUENCE, type TransitionContext, type TransitionResult, reconciliation, windows, currentReadiness };
import { extendStationFixture, STATION_FIXTURE_ID, STATION_FLIGHT_LIMIT } from "./station-scenario.ts";
export { STATION_MOVEMENT_PROGRAM } from "./station-scenario.ts";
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
export { type FlightPreview, type AddFlightInput } from "@airline/contracts";
import {
  addFlightInputSchema,
  type AddFlightInput,
  type FlightPreview,
} from "@airline/contracts";

/** Encodes one original native issuance using its retained synthetic carrier profile. */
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

export function chooseBackgroundSeat(
  state: ReadonlyOperationalState,
  p: Readonly<Pick<PassengerLeg, 'couponId' | 'flightLegId'>>,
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
