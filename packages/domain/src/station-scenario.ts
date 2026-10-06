import type { Fixture, Flight, CommandEnvelope } from "@airline/contracts";

export const STATION_FIXTURE_ID = "station-movements-v1";
export const STATION_FLIGHT_LIMIT = 16;
export const STATION_MOVEMENT_PROGRAM: Extract<CommandEnvelope, { command: "observeFlightMovement" }>["payload"][] = [
  { flightLegId: "leg-610-20261004", milestone: "landing", observedAt: "2026-10-04T18:00:00Z" },
  { flightLegId: "leg-610-20261004", milestone: "gate-arrival", observedAt: "2026-10-04T18:10:00Z", station: "JFK", gate: "B6" },
];

/** Curated operations reuse the validated compact fixture's linked records. */
function appendFlight(fixture: Fixture, flight: Flight) {
  const templateId = "leg-204-20261004";
  const legs = fixture.passengerLegs.filter((leg) => leg.flightLegId === templateId);
  const passengerIds = new Set(legs.map((leg) => leg.passengerId));
  const passengers = fixture.passengers.filter((passenger) => passengerIds.has(passenger.id));
  const reservationIds = new Set(passengers.map((passenger) => passenger.reservationId));
  const reservations = fixture.reservations.filter((reservation) => reservationIds.has(reservation.id));
  const segments = fixture.segments.filter((segment) => segment.flightLegId === templateId);
  const segmentIds = new Set(segments.map((segment) => segment.id));
  const coupons = fixture.coupons.filter((coupon) => segmentIds.has(coupon.segmentId));
  const legIds = new Set(legs.map((leg) => leg.id));
  const documents = fixture.boardingDocuments.filter((document) => legIds.has(document.passengerLegId));
  const bags = fixture.bags.filter((bag) => legIds.has(bag.passengerLegId));
  const prefix = `station-${flight.flightNumber}-${flight.originDate.replaceAll("-", "")}`;
  const id = (original: string) => `${prefix}-${original}`;
  fixture.flights.push(flight);
  fixture.reservations.push(...reservations.map((reservation, index) => ({
    ...structuredClone(reservation), id: id(reservation.id), locator: `S${flight.flightNumber}${String(index + 1).padStart(2, "0")}`,
    passengerIds: reservation.passengerIds.map(id),
  })));
  fixture.passengers.push(...passengers.map((passenger) => ({ ...structuredClone(passenger), id: id(passenger.id), reservationId: id(passenger.reservationId) })));
  fixture.segments.push(...segments.map((segment) => ({ ...structuredClone(segment), id: id(segment.id), passengerId: id(segment.passengerId), reservationId: id(segment.reservationId), flightLegId: flight.id })));
  fixture.coupons.push(...coupons.map((coupon, index) => ({ ...structuredClone(coupon), id: id(coupon.id), segmentId: id(coupon.segmentId), displayTicketNumber: String(9101000000000 + Number(flight.flightNumber) * 1000 + index) })));
  fixture.passengerLegs.push(...legs.map((leg) => ({ ...structuredClone(leg), id: id(leg.id), passengerId: id(leg.passengerId), segmentId: id(leg.segmentId), couponId: id(leg.couponId), flightLegId: flight.id, boardingDocumentId: leg.boardingDocumentId ? id(leg.boardingDocumentId) : null,
    ...(flight.closedAt ? leg.accepted ? { boarded: true, acceptedAt: new Date(Date.parse(flight.scheduledDeparture) - 60 * 60000).toISOString(), boardedAt: new Date(Date.parse(flight.scheduledDeparture) - 20 * 60000).toISOString() } : { noShowObservedAt: flight.closedAt } : {}),
  })));
  fixture.boardingDocuments.push(...documents.map((document) => ({ ...structuredClone(document), id: id(document.id), passengerLegId: id(document.passengerLegId), tokenTemplate: `SIM:{runId}:${id(document.id)}:1` })));
  fixture.bags.push(...bags.map((bag, index) => ({ ...structuredClone(bag), id: id(bag.id), passengerLegId: id(bag.passengerLegId), licensePlate: String(9001000000 + Number(flight.flightNumber) * 1000 + index), ...(flight.closedAt ? { loaded: true, loadedAt: flight.closedAt } : {}) })));
}

export function extendStationFixture(fixture: Fixture) {
  const template = fixture.flights.find((flight) => flight.id === "leg-204-20261004");
  if (!template) throw new Error("The Station fixture requires the original compact departure.");
  fixture.fixtureId = STATION_FIXTURE_ID;
  fixture.generatorVersion = "curated-station-linked-v1";
  appendFlight(fixture, {
    ...structuredClone(template), id: "leg-610-20261004", flightNumber: "610", displayFlight: "LAB610", originDate: "2026-10-04",
    departureStation: "BOS", arrivalStation: "JFK", scheduledDeparture: "2026-10-04T16:50:00Z", estimatedDeparture: "2026-10-04T16:55:00Z",
    scheduledArrival: "2026-10-04T18:05:00Z", estimatedArrival: "2026-10-04T18:10:00Z", gate: "C4", arrivalGate: "B6", aircraftId: "DEMO-610",
    mode: "closed", closedAt: "2026-10-04T16:45:00Z", actualDeparture: "2026-10-04T16:55:00Z", actualTakeoff: "2026-10-04T17:05:00Z",
  });
  appendFlight(fixture, {
    ...structuredClone(template), id: "leg-612-20261004", flightNumber: "612", displayFlight: "LAB612", originDate: "2026-10-04",
    departureStation: "JFK", arrivalStation: "BOS", scheduledDeparture: "2026-10-05T03:50:00Z", estimatedDeparture: "2026-10-05T04:20:00Z",
    scheduledArrival: "2026-10-05T05:05:00Z", estimatedArrival: "2026-10-05T05:35:00Z", gate: "B8", arrivalGate: "C8", aircraftId: "DEMO-612",
  });
  appendFlight(fixture, {
    ...structuredClone(template), id: "leg-613-20261004", flightNumber: "613", displayFlight: "LAB613", originDate: "2026-10-04",
    departureStation: "BOS", arrivalStation: "JFK", scheduledDeparture: "2026-10-05T03:40:00Z", estimatedDeparture: "2026-10-05T03:40:00Z",
    scheduledArrival: "2026-10-05T05:05:00Z", estimatedArrival: "2026-10-05T05:05:00Z", gate: "C7", arrivalGate: "B7", aircraftId: "DEMO-613",
  });
  appendFlight(fixture, {
    ...structuredClone(template), id: "leg-611-20261004", flightNumber: "611", displayFlight: "LAB611", originDate: "2026-10-04",
    departureStation: "ATL", arrivalStation: "JFK", scheduledDeparture: "2026-10-04T14:50:00Z", estimatedDeparture: "2026-10-04T14:55:00Z",
    scheduledArrival: "2026-10-04T16:30:00Z", estimatedArrival: "2026-10-04T16:30:00Z", gate: "A3", arrivalGate: "B3", aircraftId: "DEMO-611",
    mode: "closed", closedAt: "2026-10-04T14:45:00Z", actualDeparture: "2026-10-04T14:56:00Z", actualTakeoff: "2026-10-04T15:10:00Z",
    actualLanding: "2026-10-04T16:18:00Z", actualArrival: "2026-10-04T16:25:00Z", actualArrivalStation: "JFK",
  });
  appendFlight(fixture, {
    ...structuredClone(template), id: "leg-614-20261004", flightNumber: "614", displayFlight: "LAB614", originDate: "2026-10-04",
    departureStation: "JFK", arrivalStation: "ATL", scheduledDeparture: "2026-10-04T18:50:00Z", estimatedDeparture: "2026-10-04T18:50:00Z",
    scheduledArrival: "2026-10-04T21:15:00Z", estimatedArrival: "2026-10-04T21:15:00Z", gate: "B4", arrivalGate: "A4", aircraftId: "DEMO-614",
    stationUnavailable: ["estimatedDeparture", "estimatedArrival"],
  });
  appendFlight(fixture, {
    ...structuredClone(template), id: "leg-617-20261004", flightNumber: "617", displayFlight: "LAB617", originDate: "2026-10-04",
    departureStation: "JFK", arrivalStation: "BOS", scheduledDeparture: "2026-10-04T16:50:00Z", estimatedDeparture: "2026-10-04T17:00:00Z",
    scheduledArrival: "2026-10-04T18:05:00Z", estimatedArrival: "2026-10-04T18:15:00Z", gate: "B17", arrivalGate: "C17", aircraftId: "DEMO-617",
  });
  appendFlight(fixture, {
    ...structuredClone(template), id: "leg-619-20261004", flightNumber: "619", displayFlight: "LAB619", originDate: "2026-10-04",
    departureStation: "JFK", arrivalStation: "ORD", scheduledDeparture: "2026-10-05T00:00:00Z", estimatedDeparture: "2026-10-05T00:00:00Z",
    scheduledArrival: "2026-10-05T02:20:00Z", estimatedArrival: "2026-10-05T02:20:00Z", gate: "B19", arrivalGate: "H19", aircraftId: "DEMO-619",
  });
  appendFlight(fixture, {
    ...structuredClone(template), id: "leg-615-20261004", flightNumber: "615", displayFlight: "LAB615", originDate: "2026-10-04",
    departureStation: "JFK", arrivalStation: "ORD", scheduledDeparture: "2026-10-04T19:05:00Z", estimatedDeparture: "2026-10-04T19:05:00Z",
    scheduledArrival: "2026-10-04T21:25:00Z", estimatedArrival: "2026-10-04T21:25:00Z", gate: "B15", aircraftId: "DEMO-615",
    mode: "paused", movementStatus: "canceled",
  });
  appendFlight(fixture, {
    ...structuredClone(template), id: "leg-616-20261004", flightNumber: "616", displayFlight: "LAB616", originDate: "2026-10-04",
    departureStation: "ATL", arrivalStation: "JFK", scheduledDeparture: "2026-10-04T14:55:00Z", estimatedDeparture: "2026-10-04T14:55:00Z",
    scheduledArrival: "2026-10-04T17:20:00Z", estimatedArrival: "2026-10-04T17:30:00Z", gate: "A16", aircraftId: "DEMO-616",
    mode: "closed", closedAt: "2026-10-04T14:50:00Z", movementStatus: "diverted", actualDeparture: "2026-10-04T14:57:00Z",
    actualTakeoff: "2026-10-04T15:08:00Z", actualLanding: "2026-10-04T16:50:00Z", actualArrival: "2026-10-04T17:00:00Z", actualArrivalStation: "BOS",
  });
  appendFlight(fixture, {
    ...structuredClone(template), id: "leg-618-20261004", flightNumber: "618", displayFlight: "LAB618", originDate: "2026-10-04",
    departureStation: "BOS", arrivalStation: "JFK", scheduledDeparture: "2026-10-04T18:55:00Z", estimatedDeparture: "2026-10-04T18:55:00Z",
    scheduledArrival: "2026-10-04T20:10:00Z", estimatedArrival: "2026-10-04T20:10:00Z", gate: "C18", aircraftId: "DEMO-618",
    stationUnavailable: ["scheduledArrival", "estimatedArrival", "arrivalGate"],
  });
  appendFlight(fixture, {
    ...structuredClone(template), id: "leg-621-20261101", flightNumber: "621", displayFlight: "LAB621", originDate: "2026-11-01",
    departureStation: "JFK", arrivalStation: "BOS", scheduledDeparture: "2026-11-01T05:30:00Z", estimatedDeparture: "2026-11-01T05:30:00Z",
    scheduledArrival: "2026-11-01T06:45:00Z", estimatedArrival: "2026-11-01T06:45:00Z", gate: "B21", arrivalGate: "C21", aircraftId: "DEMO-621",
  });
  appendFlight(fixture, {
    ...structuredClone(template), id: "leg-622-20261101", flightNumber: "622", displayFlight: "LAB622", originDate: "2026-11-01",
    departureStation: "JFK", arrivalStation: "BOS", scheduledDeparture: "2026-11-01T06:30:00Z", estimatedDeparture: "2026-11-01T06:30:00Z",
    scheduledArrival: "2026-11-01T07:45:00Z", estimatedArrival: "2026-11-01T07:45:00Z", gate: "B22", arrivalGate: "C22", aircraftId: "DEMO-622",
  });
  appendFlight(fixture, {
    ...structuredClone(template), id: "leg-623-20260308", flightNumber: "623", displayFlight: "LAB623", originDate: "2026-03-08",
    departureStation: "JFK", arrivalStation: "BOS", scheduledDeparture: "2026-03-09T03:30:00Z", estimatedDeparture: "2026-03-09T03:30:00Z",
    scheduledArrival: "2026-03-09T04:45:00Z", estimatedArrival: "2026-03-09T04:45:00Z", gate: "B23", arrivalGate: "C23", aircraftId: "DEMO-623",
    mode: "closed", closedAt: "2026-03-09T03:25:00Z", actualDeparture: "2026-03-09T03:30:00Z", actualTakeoff: "2026-03-09T03:41:00Z",
    actualLanding: "2026-03-09T04:36:00Z", actualArrival: "2026-03-09T04:45:00Z", actualArrivalStation: "BOS",
  });
}
