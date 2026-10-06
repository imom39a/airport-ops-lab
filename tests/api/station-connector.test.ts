import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "./helpers.js";
import { sourceProvider, sourceProfile, provisionSource, eventually } from "../support/source-lab.js";
import { snapshotProvider } from "../support/snapshot-provider.js";
import { stationBoardEnvelopeSchema } from "../../packages/contracts/src/station-board.js";

const stationBoard = {
  stations: { JFK: { timeZone: "America/New_York", departures: "complete" as const, arrivals: "complete" as const } },
  // Scope must use mapped facts before disclosure restrictions hide the route.
  fields: ["operatingCarrier", "operatingFlightNumber", "originDate", "gate", "arrivalGate", "scheduledDeparture", "scheduledArrival"] as const,
};
const controlledFlight = (externalId: string, station: string, destination: string, number: string) => ({
  externalId, kind: "flightLeg", airline: "LAB", station, revision: 1,
  observedAt: "2026-10-04T10:00:00.000Z",
  data: { operatingCarrier: "LAB", operatingFlightNumber: number, originDate: "2026-10-04", departureStation: station, arrivalStation: destination, scheduledDeparture: "2026-10-04T17:00:00.000Z", scheduledArrival: "2026-10-04T18:00:00.000Z", gate: "C1", arrivalGate: "B1" },
});
const flatFlight = (key: string, airport: string, destination: string, number: string, stand = "F1") => ({
  key, category: "flight", carrier: "LAB", airport, origin: airport, destination, flightNo: number, businessDate: "2026-10-04", stand,
});

async function replacementLab(timing: { pollIntervalMs?: number } = {}) {
  const controlled = await sourceProvider(), flat = await snapshotProvider();
  const h = await harness({ integrationProfiles: [
    sourceProfile(controlled.base, { ...timing, maxRequestsPerMinute: 300, id: "station-controlled", namespace: "station-controlled-account", capabilities: ["flight.read"], stationBoard: { ...stationBoard, fields: [...stationBoard.fields] } }),
    sourceProfile(flat.base, { ...timing, maxRequestsPerMinute: 300, id: "station-flat", adapterId: "snapshot-inventory", namespace: "station-flat-account", capabilities: ["flight.read"], secrets: { primary: "independent-inventory-secret" }, stationBoard: { ...stationBoard, fields: [...stationBoard.fields] } }),
  ] });
  try {
    const seed = (await controlled.control()).records[0];
    await controlled.control({ record: { ...seed, revision: 2, deleted: true } });
    await controlled.control({ record: controlledFlight("client-out", "JFK", "BOS", "811") });
    await controlled.control({ record: controlledFlight("client-in", "BOS", "JFK", "812") });
    await controlled.control({ record: controlledFlight("client-retired-in", "BOS", "JFK", "813") });
    const inventory = [flatFlight("client-out", "JFK", "BOS", "811"), flatFlight("client-in", "BOS", "JFK", "812", "ORIGIN-F8"), flatFlight("client-new-in", "BOS", "JFK", "814", "ORIGIN-F9")];
    await flat.control({ publication: { publicationId: "candidate-A", coverage: "partial", inventory } });
    const c = await h.client(), scope = await provisionSource(c);
    const active = (await c.request(scope.root + "/connections", { profileId: "station-controlled" })).body;
    const activePath = `${scope.root}/connections/${active.id}`;
    assert.equal((await c.request(activePath + "/sync", {})).status, 200);
    assert.equal((await c.request(activePath + "/activate", {})).status, 200);
    const candidate = (await c.request(scope.root + "/connections", { profileId: "station-flat" })).body;
    const candidatePath = `${scope.root}/connections/${candidate.id}`;
    assert.equal((await c.request(candidatePath + "/sync", {})).status, 200);
    return { h, c, ...scope, active, activePath, candidate, candidatePath, controlled, flat, inventory,
      dispose: async () => { await h.dispose(); await flat.close(); await controlled.dispose(); } };
  } catch (error) { await h.dispose(); await flat.close(); await controlled.dispose(); throw error; }
}

test("reviewed replacement accounts for declared inbound inventory before field masks while ordinary origin views stay narrow", async () => {
  const x = await replacementLab();
  try {
    const current = await x.c.request(x.root + "/station-board?station=JFK&date=2026-10-04");
    assert.equal(current.status, 200);
    const board = stationBoardEnvelopeSchema.parse(current.body);
    assert.deepEqual(board.rows.map(row => row.reference.externalId).sort(), ["client-in", "client-out", "client-retired-in"]);
    assert.equal(board.rows.find(row => row.reference.externalId === "client-in")!.flight.arrivalStation, null);
    assert.deepEqual((await x.c.request(x.root + "/snapshot")).body.records.map((record: any) => record.externalId), ["client-out"]);

    const review = (await x.c.request(x.candidatePath + "/comparison")).body;
    const independent = await x.flat.control();
    assert.deepEqual(independent.publication.inventory.map((record: any) => record.key).sort(), ["client-in", "client-new-in", "client-out"]);
    assert.deepEqual(review.coverage, { active: { flightLeg: 3 }, candidate: { flightLeg: 3 } });
    assert.deepEqual(review.identity.missing, ["flightLeg:client-retired-in"]);
    assert.deepEqual(review.identity.added, ["flightLeg:client-new-in"]);
    assert.ok(review.differences.find((difference: any) => difference.identity === "flightLeg:client-in" && difference.fields.includes("gate")));
    assert.equal(JSON.stringify(review).includes("ORIGIN-F8"), false);
    assert.deepEqual((await x.controlled.control()).effects, []);
    assert.deepEqual(independent.effects, []);
  } finally { await x.dispose(); }
});

test("a reviewed flat inventory capture cannot activate a later capture with unchanged comparison identities and field names", async () => {
  const x = await replacementLab();
  try {
    const before = (await x.c.request(x.candidatePath + "/comparison")).body;
    await x.flat.control({ publication: { publicationId: "candidate-B", coverage: "partial", inventory: x.inventory.map(record => record.key === "client-out" ? { ...record, stand: "F2" } : record) } });
    assert.equal((await x.c.request(x.candidatePath + "/sync", {})).status, 200);
    const after = (await x.c.request(x.candidatePath + "/comparison")).body;
    assert.deepEqual(after.identity, before.identity);
    assert.deepEqual(after.coverage, before.coverage);
    assert.deepEqual(after.differences, before.differences);
    const originalReview = await x.c.request(x.candidatePath + "/activate", { capabilities: ["flight.read"], replace: true, reviewFingerprint: before.reviewFingerprint });
    assert.equal(originalReview.status, 409, JSON.stringify(originalReview.body));
    assert.equal(originalReview.body.error.code, "SOURCE_REVIEW_STALE");
    assert.notEqual(after.reviewFingerprint, before.reviewFingerprint);
    assert.equal((await x.c.request(x.root + "/snapshot")).body.connectionId, x.active.id);
    const reviewed = await x.c.request(x.candidatePath + "/activate", { capabilities: ["flight.read"], replace: true, reviewFingerprint: after.reviewFingerprint });
    assert.equal(reviewed.status, 200, JSON.stringify(reviewed.body));
    assert.equal(reviewed.body.connection.ready, false);
    const board = stationBoardEnvelopeSchema.parse((await x.c.request(x.root + "/station-board?station=JFK&date=2026-10-04")).body);
    const outbound = board.rows.find(row => row.reference.externalId === "client-out")!;
    assert.equal(outbound.movement.gate, "F2");
    assert.equal(outbound.source.revision, null);
    assert.equal(outbound.source.observedAt, null);
    assert.equal(outbound.source.ordering, "none");
    assert.equal(board.coverage.state, "partial");
    assert.equal((await x.flat.control()).publication.inventory[0].stand, "F2");
    assert.deepEqual((await x.controlled.control()).effects, []);
    assert.deepEqual((await x.flat.control()).effects, []);
  } finally { await x.dispose(); }
});

test("partial candidate review admits only declared read capabilities and fences current health and ingestion state", async () => {
  const x = await replacementLab();
  try {
    const before = (await x.c.request(x.candidatePath + "/comparison")).body;
    assert.equal(before.ready, false);
    assert.deepEqual(before.activation, { mode: "observations", eligibleCapabilities: ["flight.read"], observationReady: true, coverage: "partial", health: { state: "healthy" }, ingestionPaused: false });
    await x.c.request(x.candidatePath + "/pause", { ingestionPaused: true });
    const paused = (await x.c.request(x.candidatePath + "/comparison")).body;
    assert.equal(paused.activation.mode, "unavailable");
    assert.deepEqual(paused.activation.eligibleCapabilities, []);
    assert.notEqual(paused.reviewFingerprint, before.reviewFingerprint);
    const denied = await x.c.request(x.candidatePath + "/activate", { capabilities: ["flight.read"], replace: true, reviewFingerprint: before.reviewFingerprint });
    assert.equal(denied.status, 409);
    assert.equal(denied.body.error.code, "SOURCE_NOT_READY");
    await x.c.request(x.candidatePath + "/pause", { ingestionPaused: false });
    await x.flat.control({ available: false });
    assert.equal((await x.c.request(x.candidatePath + "/sync", {})).status, 502);
    const failed = (await x.c.request(x.candidatePath + "/comparison")).body;
    assert.deepEqual(failed.activation.eligibleCapabilities, []);
    assert.equal(failed.activation.mode, "unavailable");
    assert.equal(failed.activation.health.state, "failed");
    assert.notEqual(failed.reviewFingerprint, before.reviewFingerprint);
    await x.flat.control({ available: true });
    assert.equal((await x.c.request(x.candidatePath + "/sync", {})).status, 200);
    const fresh = (await x.c.request(x.candidatePath + "/comparison")).body;
    const invalid = await x.c.request(x.candidatePath + "/activate", { capabilities: ["flight.setGate"], replace: true, reviewFingerprint: fresh.reviewFingerprint });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.error.code, "INVALID_SOURCE_BINDING");
    const active = await x.c.request(x.candidatePath + "/activate", { capabilities: ["flight.read"], replace: true, reviewFingerprint: fresh.reviewFingerprint });
    assert.equal(active.status, 200, JSON.stringify(active.body));
    assert.equal(active.body.connection.ready, false);
    assert.equal(active.body.connection.observationCoverage, "partial");
    assert.deepEqual(active.body.connection.ownedCapabilities, ["flight.read"]);
    assert.deepEqual((await x.controlled.control()).effects, []);
    assert.deepEqual((await x.flat.control()).effects, []);
  } finally { await x.dispose(); }
});

test("unlike replacement and later polling preserve partial read-only details, installation scope and the retained emulator", async () => {
  const x = await replacementLab({ pollIntervalMs: 1000 });
  try {
    const emulator = await x.c.createRun("station-operations", "staff");
    const demoContext = (await x.c.request(`/runs/${emulator.runId}/context`)).body;
    const demo = stationBoardEnvelopeSchema.parse((await x.c.request(`/platform/workspaces/${demoContext.workspaceId}/station-board?runId=${emulator.runId}&station=JFK&date=2026-10-04`)).body);
    assert.equal(demo.clock.basis, "simulation");
    assert.ok(demo.rows.some(row => row.flight.displayFlight === "LAB102"));
    const before = stationBoardEnvelopeSchema.parse((await x.c.request(x.root + "/station-board?station=JFK&date=2026-10-04")).body);
    const oldReference = before.rows.find(row => row.direction === "departures")!.reference;
    const review = (await x.c.request(x.candidatePath + "/comparison")).body;
    const activation = await x.c.request(x.candidatePath + "/activate", { capabilities: ["flight.read"], replace: true, reviewFingerprint: review.reviewFingerprint });
    assert.equal(activation.status, 200);
    assert.equal(activation.body.connection.ready, false);
    const path = x.root + "/station-board?station=JFK&date=2026-10-04";
    const current = stationBoardEnvelopeSchema.parse((await x.c.request(path)).body);
    assert.equal(current.clock.basis, "service");
    assert.equal(current.runId, undefined);
    assert.equal(current.coverage.state, "partial");
    assert.deepEqual(current.collection, { complete: true, matchedTotal: 0, unavailableTotal: 3, total: 3 });
    assert.ok(current.rows.every(row => row.source.namespace === "station-flat-account" && row.source.revision === null && row.source.observedAt === null && row.source.ordering === "none" && row.group === "date-unavailable"));
    const inbound = current.rows.find(row => row.reference.externalId === "client-in")!;
    assert.equal(inbound.movement.gate, null);
    assert.equal(inbound.movement.scheduled, null);
    assert.equal(inbound.movement.estimated, null);
    assert.equal(inbound.movement.varianceMinutes, null);
    assert.deepEqual(inbound.workflows, { gate: false, lobby: false });
    const detail = await x.c.request(`${x.root}/station-board/flights/${inbound.reference.recordId}?station=JFK&namespace=${inbound.reference.namespace}&contextId=${inbound.reference.contextId}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.movement.reference.externalId, "client-in");
    assert.deepEqual(detail.body.runway, { takeoff: null, landing: null });
    const retired = await x.c.request(`${x.root}/station-board/flights/${oldReference.recordId}?station=JFK&namespace=${oldReference.namespace}&contextId=${oldReference.contextId}`);
    assert.equal(retired.status, 404);
    const peer = await x.h.client();
    assert.equal((await peer.request(path)).status, 403);
    assert.equal((await peer.request(`${x.root}/station-board/flights/${inbound.reference.recordId}?station=JFK&namespace=${inbound.reference.namespace}&contextId=${inbound.reference.contextId}`)).status, 403);
    assert.equal((await x.c.request(x.root + "/station-board?station=BOS&date=2026-10-04")).status, 403);
    const ordinary = (await x.c.request(x.root + "/snapshot")).body;
    assert.deepEqual(ordinary.records.map((record: any) => record.externalId), ["client-out"]);

    await x.flat.control({ publication: { publicationId: "polled-candidate-C", coverage: "partial", inventory: x.inventory.map(record => record.key === "client-out" ? { ...record, stand: "F4" } : record) } });
    const updated = await eventually(() => x.c.request(path), result => result.body.rows?.some((row: any) => row.reference.externalId === "client-out" && row.movement.gate === "F4"), "Configured polling did not deliver the independent publication.");
    assert.equal(updated.body.coverage.state, "partial");
    assert.equal(updated.body.rows.find((row: any) => row.reference.externalId === "client-out").source.ordering, "none");
    const retained = await x.c.snapshot();
    assert.deepEqual(retained.state.flights, emulator.state.flights);
    assert.deepEqual(retained.state.passengerLegs, emulator.state.passengerLegs);
    assert.deepEqual(retained.state.bags, emulator.state.bags);
    const inspection = await x.flat.control();
    assert.equal(inspection.publication.inventory[0].stand, "F4");
    assert.ok(inspection.requests.every((request: any) => request.method === "GET" && ["/readiness", "/inventory"].includes(request.path)));
    assert.deepEqual(inspection.effects, []);
    assert.deepEqual((await x.controlled.control()).effects, []);
  } finally { await x.dispose(); }
});
