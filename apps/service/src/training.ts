import { trainingFlightInputSchema as importedFlight } from "../../../packages/contracts/src/platform.js";
import type { OperationalState, CommandEnvelope } from "@airline/contracts";
import type { ConnectedRecord } from "../../../packages/contracts/src/integrations.js";
import { HttpError } from "./auth.js";
export interface TrainingImport {
  importedFlight: ConnectedRecord;
  sourceGeneration: number;
  syntheticFlightId: string;
}
export function trainingComparison(training: TrainingImport, current: ConnectedRecord | null, state: OperationalState) {
  const sourceFacts = (record: ConnectedRecord) => {
    const value = (key: string) => typeof record.data[key] === "string" ? record.data[key] as string : null;
    const count = (key: string) => typeof record.data[key] === "number" ? record.data[key] as number : null;
    return {
      recordId: record.id,
      observedAt: record.provenance.sourceObservedAt,
      gate: value("gate"), aircraftId: value("aircraftId"),
      scheduledDeparture: value("scheduledDeparture"), scheduledArrival: value("scheduledArrival"),
      estimatedDeparture: value("estimatedDeparture"), estimatedArrival: value("estimatedArrival"),
      counts: { booked: count("bookedCount"), accepted: count("acceptedCount"), boarded: count("boardedCount") },
    };
  };
  const flight = state.flights.find((value) => value.id === training.syntheticFlightId);
  const legs = state.passengerLegs.filter((leg) => leg.flightLegId === training.syntheticFlightId);
  const ids = new Set(legs.map((leg) => leg.id));
  const bags = state.bags.filter((bag) => ids.has(bag.passengerLegId));
  return {
    imported: sourceFacts(training.importedFlight),
    current: current ? sourceFacts(current) : null,
    synthetic: flight ? {
      flightLegId: flight.id,
      gate: flight.gate, aircraftId: flight.aircraftId,
      scheduledDeparture: flight.scheduledDeparture, scheduledArrival: flight.scheduledArrival,
      estimatedDeparture: flight.estimatedDeparture, estimatedArrival: flight.estimatedArrival,
      counts: { booked: legs.length, accepted: legs.filter((leg) => leg.accepted).length, boarded: legs.filter((leg) => leg.boarded).length, bagsAccepted: bags.filter((bag) => bag.accepted).length, bagsLoaded: bags.filter((bag) => bag.loaded).length },
    } : null,
  };
}
export function seedTraining(state: OperationalState, record: ConnectedRecord) {
  const parsed = importedFlight.safeParse(record.data);
  if (!parsed.success)
    throw new HttpError(
      422,
      "TRAINING_IMPORT_UNSUPPORTED",
      "Import requires complete flight times, supported stations, gate, and the synthetic 120-seat layout.",
    );
  const data = parsed.data,
    flight = state.flights[0];
  if (!flight)
    throw new HttpError(
      422,
      "TRAINING_PRESET_UNSUPPORTED",
      "Import a flight into Normal or Core recovery training.",
    );
  const supported = [
    ...state.stations,
    { code: "LAX", name: "Los Angeles", timeZone: "America/Los_Angeles" },
  ];
  const departureStation = supported.find(
      (s) => s.code === data.departureStation,
    ),
    arrivalStation = supported.find((s) => s.code === data.arrivalStation);
  if (
    !departureStation ||
    !arrivalStation ||
    data.departureStation !== record.station ||
    data.departureStation === data.arrivalStation ||
    Date.parse(data.scheduledArrival) <= Date.parse(data.scheduledDeparture) ||
    Date.parse(data.estimatedArrival) <= Date.parse(data.estimatedDeparture)
  )
    throw new HttpError(
      422,
      "TRAINING_IMPORT_UNSUPPORTED",
      "The imported flight must have supported, consistent stations and a valid arrival after departure.",
    );
  const legIds = new Set(
    state.passengerLegs
      .filter((p) => p.flightLegId === flight.id)
      .map((p) => p.id),
  );
  state.passengerLegs = state.passengerLegs.filter((p) => legIds.has(p.id));
  const passengerIds = new Set(state.passengerLegs.map((p) => p.passengerId)),
    segmentIds = new Set(state.passengerLegs.map((p) => p.segmentId)),
    couponIds = new Set(state.passengerLegs.map((p) => p.couponId));
  state.passengers = state.passengers.filter((p) => passengerIds.has(p.id));
  const reservationIds = new Set(state.passengers.map((p) => p.reservationId));
  state.reservations = state.reservations
    .filter((r) => reservationIds.has(r.id))
    .map((r) => ({
      ...r,
      passengerIds: r.passengerIds.filter((id) => passengerIds.has(id)),
    }));
  state.segments = state.segments.filter((s) => segmentIds.has(s.id));
  state.coupons = state.coupons.filter((c) => couponIds.has(c.id));
  state.boardingDocuments = state.boardingDocuments.filter((d) =>
    legIds.has(d.passengerLegId),
  );
  state.bags = state.bags.filter((b) => legIds.has(b.passengerLegId));
  state.seats = state.seats.filter((s) => s.flightLegId === flight.id);
  state.devices = state.devices.map((d) =>
    d.flightLegId && d.flightLegId !== flight.id
      ? { ...d, flightLegId: undefined, gate: undefined }
      : d.flightLegId === flight.id
        ? { ...d, gate: data.gate }
        : d,
  );
  state.flights = [
    {
      ...flight,
      ...data,
      operatingCarrier: record.airline,
      displayFlight: `${record.airline}${data.flightNumber}`,
      originDate: data.scheduledDeparture.slice(0, 10),
      departureLocalDate: new Intl.DateTimeFormat("en-CA", {
        timeZone: departureStation.timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date(data.scheduledDeparture)),
      aircraftId: `synthetic-${data.aircraftId ?? "training"}`,
      mode: "preparation",
      revision: 1,
    },
  ];
  if (!state.stations.some((s) => s.code === arrivalStation.code))
    state.stations.push(arrivalStation);
  return {
    state,
    simulationTime: new Date(
      Date.parse(data.estimatedDeparture) - 105 * 60000,
    ).toISOString(),
  };
}
export function importedChange(
  training: TrainingImport,
  current: ConnectedRecord,
  state: OperationalState,
) {
  const previous = importedFlight.safeParse(training.importedFlight.data),
    next = importedFlight.safeParse(current.data);
  if (!previous.success || !next.success)
    throw new HttpError(
      422,
      "TRAINING_IMPORT_UNSUPPORTED",
      "The current external flight is not a supported training import.",
    );
  const before = previous.data,
    after = next.data;
  if (
    training.importedFlight.id !== current.id ||
    [
      "flightNumber",
      "departureStation",
      "arrivalStation",
      "scheduledDeparture",
      "scheduledArrival",
      "layoutId",
      "aircraftId",
    ].some(
      (key) =>
        before[key as keyof typeof before] !== after[key as keyof typeof after],
    )
  )
    throw new HttpError(
      422,
      "TRAINING_CHANGE_REQUIRES_NEW_RUN",
      "Aircraft, layout, identity, and scheduled-time changes require a new coherent training run.",
    );
  const flight = state.flights.find(
    (f) => f.id === training.syntheticFlightId,
  )!;
  const delayMinutes =
    (Date.parse(after.estimatedDeparture) -
      Date.parse(flight.estimatedDeparture)) /
    60000;
  const arrivalMinutes =
    (Date.parse(after.estimatedArrival) - Date.parse(flight.estimatedArrival)) /
    60000;
  if (
    !Number.isInteger(delayMinutes) ||
    delayMinutes < 0 ||
    delayMinutes > 180 ||
    delayMinutes !== arrivalMinutes
  )
    throw new HttpError(
      422,
      "TRAINING_CHANGE_REQUIRES_NEW_RUN",
      "Only a matching positive departure and arrival delay of up to 180 minutes can be applied.",
    );
  if (!delayMinutes && flight.gate === after.gate)
    throw new HttpError(
      422,
      "IMPORT_UNCHANGED",
      "The synthetic flight already matches these imported gate and time facts.",
    );
  return {
    command: delayMinutes ? "changeGateAndDelay" : "changeGate",
    payload: {
      flightLegId: flight.id,
      gate: after.gate,
      ...(delayMinutes ? { delayMinutes } : {}),
    },
  } as Pick<CommandEnvelope, "command" | "payload">;
}
