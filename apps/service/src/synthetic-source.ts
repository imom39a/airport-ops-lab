import { nativeOperatingCarrier } from "@airline/contracts";
import type { Snapshot } from "@airline/contracts";
import type { ConnectedRecord, SourceRecord } from "../../../packages/contracts/src/integrations.js";
import { manifestFor, operatingSubjectIdentity, relationshipIdentities, sourceIdentity } from "./integrations/adapters/index.js";
import type { IntegrationContext, IntegrationRuntime } from "./integrations/runtime.js";

/** Project simulator facts through the same typed read surface as connected data. */
export function syntheticSource(snapshot: Snapshot, ctx: IntegrationContext, movementOnly = false): ReturnType<IntegrationRuntime["snapshot"]> {
  ctx.authorize?.();
  const state = snapshot.state;
  const namespace = `synthetic:${snapshot.runId}`;
  const observedAt = snapshot.clock.simulationTime;
  const records: ConnectedRecord[] = [];
  const flightFor = (id: string) => state.flights.find((flight) => flight.id === id);
  const first = state.flights[0];
  const manifest = manifestFor();
  const add = (kind: SourceRecord["kind"], externalId: string, data: Record<string, unknown>, flightId?: string, revision = 1) => {
    const flight = flightId ? flightFor(flightId) : first;
    if (!flight) return;
    const airline = nativeOperatingCarrier(flight);
    if (movementOnly && kind !== "flightLeg") return;
    const visibleStation = ctx.stations.includes("*") || ctx.stations.includes(flight.departureStation) || movementOnly && ctx.stations.includes(flight.arrivalStation);
    if ((!ctx.airlines.includes("*") && !ctx.airlines.includes(airline)) || !visibleStation) return;
    if (ctx.capabilities && !ctx.capabilities.includes("*") && !ctx.capabilities.some((capability) => manifest.reads[capability]?.includes(kind))) return;
    const source: SourceRecord = { kind, externalId, data, airline, station: flight.departureStation, revision, observedAt };
    records.push({
      id: sourceIdentity(ctx.tenantId, namespace, kind, externalId), externalId, kind, airline, station: source.station, data,
      relationships: relationshipIdentities(ctx.tenantId, namespace, source),
      operatingSubject: operatingSubjectIdentity(ctx.tenantId, source),
      provenance: { connectionId: namespace, namespace, configurationVersion: 1, mappingVersion: 1, sourceRevision: revision, sourceEpoch: snapshot.runId, sourceObservedAt: observedAt, ingestedAt: observedAt },
    });
  };
  for (const f of state.flights) {
    const data: Record<string, unknown> = {
    operatingCarrier: nativeOperatingCarrier(f), operatingFlightNumber: f.flightNumber,
    displayFlight: f.displayFlight, originDate: f.originDate, departureLocalDate: f.departureLocalDate,
    departureStation: f.departureStation, arrivalStation: f.arrivalStation, scheduledDeparture: f.scheduledDeparture,
    scheduledArrival: f.scheduledArrival, estimatedDeparture: f.estimatedDeparture, estimatedArrival: f.estimatedArrival,
    gate: f.gate, arrivalGate: f.arrivalGate, aircraftId: f.aircraftId, layoutId: f.layoutId,
    actualDeparture: f.actualDeparture, actualTakeoff: f.actualTakeoff, actualLanding: f.actualLanding,
    actualArrival: f.actualArrival, actualArrivalStation: f.actualArrivalStation, movementStatus: f.movementStatus,
    };
    for (const field of f.stationUnavailable ?? []) delete data[field];
    add("flightLeg", f.id, data, f.id, f.revision);
  }
  for (const p of state.passengers) {
    const leg = state.passengerLegs.find((l) => l.passengerId === p.id);
    add("passenger", p.id, { givenName: p.givenName, familyName: p.familyName, passengerType: p.type }, leg?.flightLegId);
    add("reservationMembership", `${p.reservationId}:${p.id}`, { passengerId: p.id, reservationId: p.reservationId, status: "active" }, leg?.flightLegId);
  }
  for (const r of state.reservations) add("reservation", r.id, { reservationSystem: "synthetic", locator: r.locator, passengerIds: r.passengerIds, itinerarySegmentIds: state.segments.filter((s) => s.reservationId === r.id).map((s) => s.id) }, state.passengerLegs.find((l) => r.passengerIds.includes(l.passengerId))?.flightLegId, r.revision);
  for (const s of state.segments) add("itinerarySegment", s.id, { reservationId: s.reservationId, passengerId: s.passengerId, operatingLegId: s.flightLegId }, s.flightLegId);
  for (const c of state.coupons) {
    const segment = state.segments.find((s) => s.id === c.segmentId);
    if (segment) add("entitlement", c.id, { passengerId: segment.passengerId, itinerarySegmentId: segment.id, type: "ticket-coupon", ticketNumber: c.displayTicketNumber, status: c.status === "usable" ? "valid" : "invalid" }, segment.flightLegId);
  }
  for (const p of state.passengerLegs) {
    const person = state.passengers.find((person) => person.id === p.passengerId);
    add("passengerLeg", p.id, { passengerId: p.passengerId, operatingLegId: p.flightLegId, ...(person ? { reservationId: person.reservationId } : {}), itinerarySegmentId: p.segmentId, entitlementId: p.couponId }, p.flightLegId, p.revision);
    add("acceptance", `acceptance:${p.id}`, { passengerLegId: p.id, status: p.accepted ? "accepted" : "not-accepted", ...(p.acceptedAt ? { acceptedAt: p.acceptedAt } : {}) }, p.flightLegId, p.revision);
    add("boarding", `boarding:${p.id}`, { passengerLegId: p.id, status: p.boarded ? "boarded" : "not-boarded", ...(p.boardedAt ? { boardedAt: p.boardedAt } : {}) }, p.flightLegId, p.revision);
  }
  for (const s of state.seats) add("seat", s.id, { operatingLegId: s.flightLegId, label: s.label, status: s.passengerLegId ? "assigned" : "available", ...(s.passengerLegId ? { passengerLegId: s.passengerLegId } : {}) }, s.flightLegId, s.revision);
  for (const d of state.boardingDocuments) add("document", d.id, { passengerLegId: d.passengerLegId, documentType: "boarding-pass", status: "issued" }, state.passengerLegs.find((p) => p.id === d.passengerLegId)?.flightLegId, d.revision);
  // The simulator's bag print documentId names a bag, unlike a pass print.
  // A print request establishes a logical tag; output completion never implies loading.
  const bagTags = new Map<string, { id: string; passengerLegId: string; flightId: string; issuedAt: string; revision: number }>();
  for (const job of state.printJobs.filter((job) => job.documentKind === "bag")) {
    const bag = state.bags.find((bag) => bag.id === job.documentId);
    const passenger = state.passengerLegs.find((passenger) => passenger.id === bag?.passengerLegId);
    if (!bag || !passenger || !flightFor(passenger.flightLegId)) continue;
    const prior = bagTags.get(bag.id);
    bagTags.set(bag.id, { id: `bag-tag:${bag.id}`, passengerLegId: bag.passengerLegId, flightId: passenger.flightLegId, issuedAt: prior && prior.issuedAt < job.requestedAt ? prior.issuedAt : job.requestedAt, revision: Math.max(prior?.revision ?? 0, job.documentRevision) });
  }
  for (const tag of bagTags.values()) add("document", tag.id, { passengerLegId: tag.passengerLegId, documentType: "bag-tag", status: "issued", issuedAt: tag.issuedAt }, tag.flightId, tag.revision);
  for (const job of state.printJobs) {
    const tag = job.documentKind === "bag" ? bagTags.get(job.documentId) : undefined;
    const pass = job.documentKind === "pass" ? state.boardingDocuments.find((document) => document.id === job.documentId) : undefined;
    const flightId = tag?.flightId ?? state.passengerLegs.find((passenger) => passenger.id === pass?.passengerLegId)?.flightLegId;
    const documentId = tag?.id ?? pass?.id;
    if (!documentId || !flightId || !flightFor(flightId)) continue;
    add("output", job.id, { documentId, status: job.state === "succeeded" ? "acknowledged" : job.state === "failed" ? "failed" : "queued", deviceId: job.deviceId, ...(job.completedAt && job.state === "succeeded" ? { acknowledgedAt: job.completedAt } : {}) }, flightId, job.revision);
  }
  for (const b of state.bags) {
    const flightId = state.passengerLegs.find((p) => p.id === b.passengerLegId)?.flightLegId;
    add("bag", b.id, { passengerLegId: b.passengerLegId, tag: b.licensePlate, acceptanceStatus: b.accepted ? "accepted" : "not-accepted", ...(b.acceptedAt ? { acceptedAt: b.acceptedAt } : {}) }, flightId, b.revision);
    if (flightId) add("loading", `loading:${b.id}`, { bagId: b.id, operatingLegId: flightId, status: b.loaded ? "loaded" : "not-loaded", ...(b.loadedAt ? { observedAt: b.loadedAt } : {}) }, flightId, b.revision);
  }
  for (const f of state.flights) add("closeout", `closeout:${f.id}`, { operatingLegId: f.id, status: f.mode === "closed" ? "closed" : "open", ...(f.closedAt ? { closedAt: f.closedAt } : {}) }, f.id, f.revision);
  records.sort((a, b) => a.id.localeCompare(b.id));
  return {
    workspaceId: ctx.workspaceId, generation: 0, ready: snapshot.run.status === "active", connectionId: null, records,
    cursor: { generation: 0, sequence: snapshot.cursor.sequence, viewId: sourceIdentity(ctx.tenantId, namespace, "flightLeg", `${ctx.actorId}:${ctx.visibilityVersion ?? 0}`) },
    bindings: [], capabilities: (ctx.capabilities ?? Object.keys(manifest.reads)).filter((cap) => cap.endsWith(".read")),
    canAdmin: false, canOperate: false, sourceHealth: { state: "healthy", ageMs: 0, maximumAgeMs: 60000, stale: false, backlog: 0 }, ingestionPaused: snapshot.clock.state !== "running", dispatchPaused: true,
  };
}
