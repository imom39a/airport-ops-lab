import { operationalStateSchema, stationBoardEnvelopeSchema } from "@airline/contracts";

/** Fixed synthetic display fixtures. Catalog actions never use operational APIs. */
export const catalogState = operationalStateSchema.parse({
  runId: "catalog-run", seed: 1,
  versions: { fixtureId: "catalog", policyId: "catalog", generatorVersion: "catalog", programId: "catalog" },
  stations: [{ code: "JFK", name: "Synthetic departure station", timeZone: "America/New_York" }, { code: "BOS", name: "Synthetic arrival station", timeZone: "America/New_York" }],
  layouts: [{ id: "catalog-layout", name: "Synthetic two-seat layout", capacity: 2, aisleAfterColumn: "A", seats: [{ label: "12A", row: 12, column: "A", cabin: "Main" }, { label: "12B", row: 12, column: "B", cabin: "Main" }] }],
  flights: [{ id: "catalog-flight", flightNumber: "123", displayFlight: "LAB123", originDate: "2026-10-10", departureLocalDate: "2026-10-10", departureStation: "JFK", arrivalStation: "BOS", scheduledDeparture: "2026-10-10T16:00:00.000Z", estimatedDeparture: "2026-10-10T16:15:00.000Z", scheduledArrival: "2026-10-10T17:15:00.000Z", estimatedArrival: "2026-10-10T17:30:00.000Z", gate: "B12", layoutId: "catalog-layout", aircraftId: "SYNTHETIC-01", mode: "boarding", revision: 1, readiness: { crewReady: true, gatePrepared: true, readerAcknowledged: true, aircraftAcknowledged: true } }],
  reservations: [{ id: "catalog-reservation", locator: "LAB123", passengerIds: ["catalog-passenger-1", "catalog-passenger-2"], synthetic: true, revision: 1 }],
  passengers: [{ id: "catalog-passenger-1", reservationId: "catalog-reservation", givenName: "Avery", familyName: "Example", type: "adult", synthetic: true, ssrs: [] }, { id: "catalog-passenger-2", reservationId: "catalog-reservation", givenName: "Sam", familyName: "Sample", type: "adult", synthetic: true, ssrs: [] }],
  segments: [1, 2].map(index => ({ id: `catalog-segment-${index}`, reservationId: "catalog-reservation", passengerId: `catalog-passenger-${index}`, flightLegId: "catalog-flight", bookingStatus: "confirmed" })),
  coupons: [1, 2].map(index => ({ id: `catalog-coupon-${index}`, segmentId: `catalog-segment-${index}`, displayTicketNumber: `SYNTHETIC-${index}`, status: "usable", cabin: "Main" })),
  passengerLegs: [1, 2].map(index => ({ id: `catalog-leg-${index}`, passengerId: `catalog-passenger-${index}`, segmentId: `catalog-segment-${index}`, couponId: `catalog-coupon-${index}`, flightLegId: "catalog-flight", seat: index === 1 ? "12A" : null, accepted: index === 1, boarded: false, hold: null, boardingDocumentId: null, revision: 1 })),
  bags: [{ id: "catalog-bag", passengerLegId: "catalog-leg-1", licensePlate: "0000000001", weightKg: 12, accepted: true, loaded: false, revision: 1, tagOutputState: "fixture-delivered", synthetic: true }],
  seats: [{ id: "catalog-seat-1", flightLegId: "catalog-flight", label: "12A", cabin: "Main", passengerLegId: "catalog-leg-1", revision: 1 }, { id: "catalog-seat-2", flightLegId: "catalog-flight", label: "12B", cabin: "Main", passengerLegId: null, revision: 1 }],
  boardingDocuments: [], devices: [], printJobs: [], readiness: [], workstations: [], audit: [],
});
export const catalogFlight = catalogState.flights[0]!;
export const catalogReservation = catalogState.reservations[0]!;

export const catalogStationView = stationBoardEnvelopeSchema.parse({
  contractVersion: 1, workspaceId: "catalog-workspace", sourceMode: "emulator", contextId: "catalog-context", generation: 1, runId: "catalog-run",
  station: { code: "JFK", timeZone: "America/New_York" }, stations: [{ code: "JFK", timeZone: "America/New_York" }],
  clock: { basis: "simulation", time: "2026-10-10T15:00:00.000Z", state: "paused" },
  query: { contractVersion: 1, station: "JFK", direction: "both", mode: "calendar", date: "2026-10-10", hours: 4, limit: 100 },
  rows: ["departures", "arrivals"].map((direction, index) => ({
    reference: { workspaceId: "catalog-workspace", namespace: "synthetic:catalog", recordId: `catalog-movement-${index}`, externalId: `LAB${index + 123}`, contextId: "catalog-context", runId: "catalog-run" }, direction, group: "dated",
    flight: { operatingCarrier: "LAB", operatingFlightNumber: String(index + 123), displayFlight: `LAB${index + 123}`, originDate: "2026-10-10", departureStation: direction === "departures" ? "JFK" : "BOS", arrivalStation: direction === "departures" ? "BOS" : "JFK", aircraftId: "SYNTHETIC-01" },
    movement: { semantics: "gate", scheduled: "2026-10-10T16:00:00.000Z", estimated: "2026-10-10T16:15:00.000Z", actual: null, gate: "B12", scheduleDate: "2026-10-10", local: { date: "2026-10-10", time: "12:15", offset: "-04:00" }, effective: "2026-10-10T16:15:00.000Z", effectiveBasis: "estimated", varianceMinutes: 15, varianceBasis: "estimated", status: "scheduled" },
    source: { connectionId: "catalog-source", namespace: "synthetic:catalog", mappingVersion: 1, configurationVersion: 1, observedAt: "2026-10-10T15:00:00.000Z", ingestedAt: "2026-10-10T15:00:00.000Z", revision: 1, ordering: "per-entity" }, workflows: { gate: false, lobby: false },
  })),
  collection: { complete: true, total: 2, matchedTotal: 2, unavailableTotal: 0 },
  coverage: { state: "complete", bindings: ["departures", "arrivals"].map(direction => ({ connectionId: "catalog-source", namespace: "synthetic:catalog", airline: "LAB", station: "JFK", direction, interval: { start: "2026-10-10T04:00:00.000Z", end: "2026-10-11T04:00:00.000Z" }, mappingVersion: 1, configurationVersion: 1, declaredCoverage: "complete", state: "complete", ready: true, ingestionPaused: false, health: { state: "healthy", code: null, lastSuccessAt: "2026-10-10T15:00:00.000Z", upstreamObservedAt: "2026-10-10T15:00:00.000Z" }, freshness: { ageMs: 0, maximumAgeMs: 60000, stale: false } })), interval: { start: "2026-10-10T04:00:00.000Z", end: "2026-10-11T04:00:00.000Z" }, airlines: ["LAB"], directions: ["departures", "arrivals"] },
});
