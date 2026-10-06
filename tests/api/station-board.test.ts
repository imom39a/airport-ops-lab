import test from "node:test";
import assert from "node:assert/strict";
import { harness, LabClient, testOrigin, testPassword } from "./helpers.js";
import { sourceLab, sourceProfile, provisionSource, eventually } from "../support/source-lab.js";
import { createService } from "../../apps/service/src/server.js";
import { hashStaffPassword } from "../../apps/service/src/auth.js";
import { snapshotProvider } from "../support/snapshot-provider.js";
import { randomUUID } from "node:crypto";
import { stationBoardEnvelopeSchema } from "../../packages/contracts/src/station-board.js";
import { customerProjectionSchema } from "../../packages/contracts/src/customer-schema.js";

async function resumeSession(client: LabClient, service: Awaited<ReturnType<typeof createService>>) {
  const address = service.server.address();
  if (!address || typeof address === "string") throw new Error("The restarted HTTP service is not listening.");
  const resumed = await LabClient.create(`http://127.0.0.1:${address.port}`);
  resumed.cookie = client.cookie;
  resumed.csrf = client.csrf;
  return resumed;
}

test("the same employee station read serves emulator and independent backend flights without schema administration", async () => {
  const h = await harness();
  const x = await sourceLab();
  try {
    const c = await h.client();
    const run = await c.createRun();
    const workspaceId = (await c.request("/platform/context")).body.workspaces[0].id;
    const demo = await c.request(`/platform/workspaces/${workspaceId}/station-board?runId=${run.runId}&station=JFK&date=2026-10-04`);
    assert.equal(demo.status, 200, JSON.stringify(demo.body));
    assert.equal(demo.body.contractVersion, 1);
    assert.equal(demo.body.clock.basis, "simulation");
    assert.equal(demo.body.clock.state, "paused");
    assert.equal(demo.body.station.timeZone, "America/New_York");
    assert.equal(demo.body.rows.length, 3);
    assert.equal(demo.body.rows.find((row: any) => row.flight.displayFlight === "LAB102").movement.gate, "B12");
    assert.ok(demo.body.rows.every((row: any) => row.reference.runId === run.runId));
    assert.equal(demo.body.coverage.bindings.length, 2);
    assert.ok(demo.body.coverage.bindings.every((binding: any) => binding.namespace === `synthetic:${run.runId}` && binding.declaredCoverage === "complete" && binding.state === "complete"));
    assert.deepEqual(demo.body.coverage.airlines, ["LAB"]);

    await x.create();
    const connected = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-10-04`);
    assert.equal(connected.status, 200, JSON.stringify(connected.body));
    assert.equal(connected.body.contractVersion, 1);
    assert.equal(connected.body.clock.basis, "service");
    assert.equal(connected.body.rows.length, 1);
    assert.equal(connected.body.rows[0].movement.gate, "A12");
    assert.equal(connected.body.rows[0].reference.namespace, "controlled-account");
    assert.equal(connected.body.rows[0].reference.runId, undefined);
    assert.notEqual(connected.body.rows[0].reference.recordId, demo.body.rows[0].reference.recordId);
  } finally { await h.dispose(); await x.dispose(); }
});

test("a failed owner cannot establish a currently complete empty board from a retained earlier capture", async () => {
  const provider = await snapshotProvider();
  const h = await harness({ integrationProfiles: [sourceProfile(provider.base, { id: "empty-inventory", adapterId: "snapshot-inventory", namespace: "empty-flat-inventory", secrets: { primary: "independent-inventory-secret" }, capabilities: ["flight.read"], stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "complete", arrivals: "complete" } } } })] });
  try {
    await provider.control({ publication: { publicationId: "complete-empty", coverage: "complete", inventory: [] } });
    const c = await h.client(), scope = await provisionSource(c);
    const connection = (await c.request(`${scope.root}/connections`, { profileId: "empty-inventory" })).body;
    assert.equal((await c.request(`${scope.root}/connections/${connection.id}/sync`, {})).status, 200);
    assert.equal((await c.request(`${scope.root}/connections/${connection.id}/activate`, {})).status, 200);
    const path = `${scope.root}/station-board?station=JFK&date=2026-10-04&direction=departures`;
    assert.equal((await c.request(path)).body.coverage.state, "complete");
    await provider.control({ available: false });
    assert.equal((await c.request(`${scope.root}/connections/${connection.id}/sync`, {})).status, 502);
    const retained = await c.request(path);
    assert.equal(retained.status, 200);
    assert.equal(retained.body.rows.length, 0);
    assert.equal(retained.body.coverage.state, "partial");
    assert.equal(retained.body.coverage.bindings[0].health.state, "failed");
    assert.equal(retained.body.coverage.bindings[0].ready, false);
  } finally { await h.dispose(); await provider.close(); }
});

test("field restrictions preserve authorized collection placement and exact details without disclosing hidden route or estimate facts", async () => {
  const x = await sourceLab({ capabilities: ["flight.read"], stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "complete", arrivals: "unknown" } }, fields: ["gate", "scheduledDeparture"] } });
  try {
    await x.create();
    const response = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-10-04&direction=departures`);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.rows.length, 1);
    const row = response.body.rows[0];
    assert.equal(row.flight.departureStation, null);
    assert.equal(row.flight.aircraftId, null);
    assert.equal(row.movement.estimated, null);
    assert.equal(row.movement.gate, "A12");
    const detail = await x.c.request(`${x.root}/station-board/flights/${row.reference.recordId}?station=JFK&namespace=${row.reference.namespace}&contextId=${row.reference.contextId}`);
    assert.equal(detail.status, 200, JSON.stringify(detail.body));
    assert.equal(detail.body.movement.flight.departureStation, null);
  } finally { await x.dispose(); }
});

test("arrival validity survives hidden diversion fields on the board and exact details", async () => {
  const x = await sourceLab({ capabilities: ["flight.read"], stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "complete", arrivals: "complete" } }, fields: ["scheduledArrival", "estimatedArrival", "actualArrival", "arrivalGate"] } });
  try {
    const diverted = { externalId: "masked-diversion", kind: "flightLeg", airline: "LAB", station: "BOS", revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { operatingCarrier: "LAB", operatingFlightNumber: "744", originDate: "2026-10-04", departureStation: "BOS", arrivalStation: "JFK", scheduledArrival: "2026-10-04T17:00:00.000Z", estimatedArrival: "2026-10-04T17:20:00.000Z", actualArrival: "2026-10-04T17:30:00.000Z", movementStatus: "diverted", actualArrivalStation: "BUF", arrivalGate: "B7" } };
    await x.control({ record: diverted });
    await x.control({ record: { ...diverted, externalId: "masked-confirmed-arrival", data: { ...diverted.data, actualArrivalStation: "JFK" } } });
    await x.create();
    const response = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-10-04&direction=arrivals`);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const board = stationBoardEnvelopeSchema.parse(response.body);
    const invalid = board.rows.find((row) => row.reference.externalId === "masked-diversion")!;
    const confirmed = board.rows.find((row) => row.reference.externalId === "masked-confirmed-arrival")!;
    assert.equal(invalid.movement.actual, null);
    assert.equal(invalid.movement.varianceBasis, "estimated");
    assert.equal(invalid.movement.varianceMinutes, 20);
    assert.equal(confirmed.movement.actual, "2026-10-04T17:30:00.000Z");
    assert.equal(confirmed.movement.varianceBasis, "actual");
    for (const row of [invalid, confirmed]) {
      assert.equal(row.movement.status, null);
      assert.equal(row.flight.arrivalStation, null);
      const detail = await x.c.request(`${x.root}/station-board/flights/${row.reference.recordId}?station=JFK&namespace=${row.reference.namespace}&contextId=${row.reference.contextId}`);
      assert.equal(detail.status, 200, JSON.stringify(detail.body));
      assert.equal(detail.body.movement.movement.actual, row.movement.actual);
      assert.equal(detail.body.movement.movement.varianceBasis, row.movement.varianceBasis);
      assert.equal(detail.body.movement.movement.status, null);
      assert.equal(JSON.stringify(detail.body).includes("BUF"), false);
    }
    const provider = await x.control();
    assert.equal(provider.records.find((record: any) => record.externalId === "masked-diversion").data.actualArrivalStation, "BUF");
    assert.equal(provider.effects.length, 0);
  } finally { await x.dispose(); }
});

test("hidden cancellation and actual facts still exclude completed movements from upcoming without disclosing them", async () => {
  const x = await sourceLab({ capabilities: ["flight.read"], stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "complete", arrivals: "complete" } }, fields: ["scheduledDeparture", "estimatedDeparture", "gate", "scheduledArrival", "estimatedArrival", "arrivalGate"] } }, { now: () => Date.parse("2026-10-05T03:30:00.000Z") });
  try {
    const departure = { kind: "flightLeg", airline: "LAB", station: "JFK", revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { operatingCarrier: "LAB", operatingFlightNumber: "748", originDate: "2026-10-04", departureStation: "JFK", arrivalStation: "BOS", scheduledDeparture: "2026-10-04T16:00:00.000Z", estimatedDeparture: "2026-10-04T17:00:00.000Z", gate: "B12" } };
    const arrival = { ...departure, station: "BOS", data: { ...departure.data, departureStation: "BOS", arrivalStation: "JFK", scheduledArrival: "2026-10-04T18:00:00.000Z", estimatedArrival: "2026-10-04T18:20:00.000Z", arrivalGate: "B7" } };
    const facts = [
      { ...departure, externalId: "masked-canceled-departure", data: { ...departure.data, movementStatus: "canceled" } },
      { ...departure, externalId: "masked-completed-departure", data: { ...departure.data, actualDeparture: "2026-10-04T17:10:00.000Z" } },
      { ...arrival, externalId: "masked-canceled-arrival", data: { ...arrival.data, movementStatus: "canceled" } },
      { ...arrival, externalId: "masked-completed-arrival", data: { ...arrival.data, actualArrival: "2026-10-04T18:30:00.000Z" } },
      { ...arrival, externalId: "masked-confirmed-diversion", data: { ...arrival.data, movementStatus: "diverted", actualArrival: "2026-10-04T18:30:00.000Z", actualArrivalStation: "JFK" } },
      { ...departure, externalId: "masked-open-departure" },
      { ...arrival, externalId: "masked-open-arrival" },
      { ...arrival, externalId: "masked-unconfirmed-diversion", data: { ...arrival.data, movementStatus: "diverted", actualArrival: "2026-10-04T18:30:00.000Z", actualArrivalStation: "BUF" } },
    ];
    for (const record of facts) await x.control({ record });
    await x.create();
    const upcoming = await x.c.request(`${x.root}/station-board?station=JFK&mode=upcoming&hours=2`);
    assert.equal(upcoming.status, 200, JSON.stringify(upcoming.body));
    const visible = upcoming.body.rows.filter((row: any) => row.reference.externalId.startsWith("masked-"));
    assert.deepEqual(visible.map((row: any) => row.reference.externalId).sort(), ["masked-open-arrival", "masked-open-departure", "masked-unconfirmed-diversion"]);
    assert.ok(visible.every((row: any) => row.group === "overdue"));
    const calendar = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-10-04`);
    assert.equal(calendar.status, 200);
    const retained = calendar.body.rows.filter((row: any) => row.reference.externalId.startsWith("masked-"));
    assert.equal(retained.length, 8);
    for (const row of retained) {
      assert.equal(row.movement.status, null);
      assert.equal(row.movement.actual, null);
      const detail = await x.c.request(`${x.root}/station-board/flights/${row.reference.recordId}?station=JFK&namespace=${row.reference.namespace}&contextId=${row.reference.contextId}`);
      assert.equal(detail.status, 200);
      assert.equal(detail.body.movement.movement.status, null);
      assert.equal(detail.body.movement.movement.actual, null);
      assert.equal(JSON.stringify(detail.body).includes("BUF"), false);
    }
    const inspection = await x.control();
    assert.equal(inspection.records.find((record: any) => record.externalId === "masked-canceled-departure").data.movementStatus, "canceled");
    assert.equal(inspection.records.find((record: any) => record.externalId === "masked-completed-arrival").data.actualArrival, "2026-10-04T18:30:00.000Z");
    assert.deepEqual(inspection.effects, []);
  } finally { await x.dispose(); }
});

test("destination visibility cannot confer an undeclared origin movement collection even when the employee has both stations", async () => {
  const x = await sourceLab({ capabilities: ["flight.read"], stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "complete", arrivals: "complete" } } } }, { scope: { stations: ["JFK", "BOS"] } });
  try {
    await x.control({ record: { externalId: "JFK-view-only", kind: "flightLeg", airline: "LAB", station: "BOS", revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { operatingCarrier: "LAB", operatingFlightNumber: "744", originDate: "2026-10-04", departureStation: "BOS", arrivalStation: "JFK", scheduledDeparture: "2026-10-04T16:00:00.000Z", scheduledArrival: "2026-10-04T17:00:00.000Z" } } });
    await x.create();
    const destination = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-10-04&direction=arrivals`);
    assert.equal(destination.status, 200);
    assert.equal(destination.body.rows.length, 1);
    const origin = await x.c.request(`${x.root}/station-board?station=BOS&date=2026-10-04&direction=departures`);
    assert.equal(origin.status, 200);
    assert.equal(origin.body.rows.length, 0);
    assert.equal(origin.body.coverage.state, "unknown");
    const reference = destination.body.rows[0].reference;
    const wrongDetail = await x.c.request(`${x.root}/station-board/flights/${reference.recordId}?station=BOS&namespace=${reference.namespace}&contextId=${reference.contextId}`);
    assert.equal(wrongDetail.status, 404);
  } finally { await x.dispose(); }
});

test("missing station zones and schedule dates remain unavailable matches and a paused source retains explicit limits", async () => {
  const x = await sourceLab({ capabilities: ["flight.read"] });
  try {
    const active = await x.create();
    const board = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-10-04&direction=departures`);
    assert.equal(board.status, 200);
    assert.equal(board.body.station.timeZone, null);
    assert.deepEqual(board.body.coverage.interval, { start: null, end: null });
    assert.equal(board.body.coverage.state, "unknown");
    assert.equal(board.body.rows[0].group, "date-unavailable");
    assert.equal(board.body.rows[0].movement.local, null);
    assert.equal(board.body.collection.matchedTotal, 0);
    assert.equal(board.body.collection.unavailableTotal, 1);
    const pause = await x.c.request(`${x.root}/connections/${active.connection.id}/pause`, { ingestionPaused: true });
    assert.equal(pause.status, 200, JSON.stringify(pause.body));
    const retained = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-10-04&direction=departures`);
    assert.equal(retained.body.rows[0].movement.gate, "A12");
    assert.equal(retained.body.coverage.bindings[0].ingestionPaused, true);
    assert.equal(retained.body.clock.basis, "service");
  } finally { await x.dispose(); }
});

test("an inbound tombstone removes the original movement and undeclared route collection cannot admit another station", async () => {
  const x = await sourceLab({ capabilities: ["flight.read"], stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "complete", arrivals: "complete" } } } });
  try {
    const record = { externalId: "retired-inbound", kind: "flightLeg", airline: "LAB", station: "BOS", revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { operatingCarrier: "LAB", operatingFlightNumber: "710", originDate: "2026-10-04", departureStation: "BOS", arrivalStation: "JFK", scheduledArrival: "2026-10-04T17:00:00.000Z", gate: "C4", arrivalStand: "R19" } };
    await x.control({ record });
    await x.control({ record: { ...record, externalId: "undeclared-destination", data: { ...record.data, arrivalStation: "ATL" } } });
    const active = await x.create();
    const path = `${x.root}/station-board?station=JFK&date=2026-10-04&direction=arrivals`;
    const initial = await x.c.request(path);
    assert.equal(initial.status, 200, JSON.stringify(initial.body));
    assert.equal(initial.body.rows.length, 1);
    assert.equal(initial.body.rows[0].movement.gate, "R19");
    const reference = initial.body.rows[0].reference;
    await x.control({ record: { ...record, revision: 2, deleted: true, data: {} } });
    assert.equal((await x.c.request(`${x.root}/connections/${active.connection.id}/sync`, {})).status, 200);
    assert.equal((await x.c.request(path)).body.rows.length, 0);
    assert.equal((await x.c.request(`${x.root}/station-board/flights/${reference.recordId}?station=JFK&namespace=${reference.namespace}&contextId=${reference.contextId}`)).status, 404);
    assert.equal((await x.c.request(`${x.root}/station-board?station=ATL&date=2026-10-04`)).status, 403);
    const diagnostics = await x.c.request(`${x.root}/diagnostics`);
    assert.equal(diagnostics.status, 200);
    assert.equal(JSON.stringify(diagnostics.body).includes("SOURCE_SCOPE_VIOLATION"), true);
  } finally { await x.dispose(); }
});

test("a newer explicit destination correction retires prior station membership and fences delayed old observations", async () => {
  const x = await sourceLab({ capabilities: ["flight.read"], stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "complete", arrivals: "complete" } } } });
  try {
    const original = { externalId: "destination-correction", kind: "flightLeg", airline: "LAB", station: "BOS", revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { operatingCarrier: "LAB", operatingFlightNumber: "745", originDate: "2026-10-04", departureStation: "BOS", arrivalStation: "JFK", scheduledArrival: "2026-10-04T17:00:00.000Z" } };
    await x.control({ record: original });
    const active = await x.create();
    const path = `${x.root}/station-board?station=JFK&date=2026-10-04&direction=arrivals`;
    const initial = await x.c.request(path);
    assert.equal(initial.status, 200, JSON.stringify(initial.body));
    const reference = initial.body.rows[0].reference;
    const detailPath = `${x.root}/station-board/flights/${reference.recordId}?station=JFK&namespace=${reference.namespace}&contextId=${reference.contextId}`;
    await x.control({ record: { ...original, data: { ...original.data, arrivalStation: "ATL" } } });
    assert.equal((await x.c.request(`${x.root}/connections/${active.connection.id}/sync`, {})).status, 200);
    assert.equal((await x.c.request(path)).body.rows[0].source.revision, 1);
    await x.control({ record: { ...original, revision: 2, data: { ...original.data, arrivalStation: "ATL" } } });
    assert.equal((await x.c.request(`${x.root}/connections/${active.connection.id}/sync`, {})).status, 200);
    const retired = await x.c.request(path);
    assert.equal(retired.status, 200);
    assert.equal(retired.body.rows.length, 0);
    assert.equal((await x.c.request(detailPath)).status, 404);
    assert.equal((await x.c.request(`${x.root}/station-board?station=ATL&date=2026-10-04`)).status, 403);
    assert.equal(JSON.stringify((await x.c.request(`${x.root}/snapshot`)).body).includes("ATL"), false);
    const correction = (await x.control()).records.find((record: any) => record.externalId === original.externalId);
    assert.equal(correction.revision, 2);
    assert.equal(correction.data.arrivalStation, "ATL");
    await x.control({ record: original });
    assert.equal((await x.c.request(`${x.root}/connections/${active.connection.id}/sync`, {})).status, 200);
    assert.equal((await x.c.request(path)).body.rows.length, 0);
    await x.control({ record: { ...original, revision: 3 } });
    assert.equal((await x.c.request(`${x.root}/connections/${active.connection.id}/sync`, {})).status, 200);
    const restored = await x.c.request(path);
    assert.equal(restored.body.rows.length, 1);
    assert.equal(restored.body.rows[0].source.revision, 3);
    assert.equal(restored.body.rows[0].reference.recordId, reference.recordId);
    assert.equal((await x.control()).effects.length, 0);
  } finally { await x.dispose(); }
});

test("destination revision fences survive a complete gap resync and restart while a new source epoch can reset revisions", async () => {
  const x = await sourceLab({ capabilities: ["flight.read"], stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "complete", arrivals: "complete" } } } });
  let restarted: Awaited<ReturnType<typeof createService>> | undefined;
  try {
    const original = { externalId: "resync-destination-correction", kind: "flightLeg", airline: "LAB", station: "BOS", revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { operatingCarrier: "LAB", operatingFlightNumber: "746", originDate: "2026-10-04", departureStation: "BOS", arrivalStation: "JFK", scheduledArrival: "2026-10-04T17:00:00.000Z" } };
    await x.control({ record: original });
    const active = await x.create();
    const path = `${x.root}/station-board?station=JFK&date=2026-10-04&direction=arrivals`;
    const initial = await x.c.request(path), reference = initial.body.rows[0].reference;
    const detailPath = `${x.root}/station-board/flights/${reference.recordId}?station=JFK&namespace=${reference.namespace}&contextId=${reference.contextId}`;
    const syncPath = `${x.root}/connections/${active.connection.id}/sync`;
    await x.control({ record: { ...original, revision: 2, data: { ...original.data, arrivalStation: "ATL" } } });
    assert.equal((await x.c.request(syncPath, {})).status, 200);
    assert.equal((await x.c.request(path)).body.rows.length, 0);
    assert.equal((await x.c.request(detailPath)).status, 404);
    await x.control({ record: { ...original, externalId: "gap-driver", station: "JFK", data: { ...original.data, departureStation: "JFK", arrivalStation: "BOS" } }, delivery: "gap" });
    const gap = await x.c.request(syncPath, {});
    assert.equal(gap.status, 409);
    assert.equal(gap.body.error.code, "SOURCE_GAP");
    await x.control({ delivery: "normal" });
    assert.equal((await x.c.request(syncPath, {})).status, 200);
    assert.equal((await x.c.request(path)).body.rows.length, 0);
    await x.h.close();
    restarted = await createService({ databasePath: x.h.databasePath, origin: testOrigin, staffPasswordHash: hashStaffPassword(testPassword), integrationProfiles: [x.profile] });
    await new Promise<void>((resolve) => restarted!.server.listen(0, "127.0.0.1", resolve));
    x.c = await resumeSession(x.c, restarted);
    assert.equal((await x.c.request(path)).body.rows.length, 0);
    await x.control({ record: original });
    assert.equal((await x.c.request(syncPath, {})).status, 200);
    const stale = await x.c.request(path);
    assert.equal(stale.status, 200);
    assert.equal(stale.body.rows.length, 0);
    assert.equal((await x.c.request(detailPath)).status, 404);
    assert.equal((await x.control()).records.find((record: any) => record.externalId === original.externalId).revision, 1);
    await x.control({ record: { ...original, revision: 3 } });
    assert.equal((await x.c.request(syncPath, {})).status, 200);
    const returned = await x.c.request(path);
    assert.equal(returned.body.rows[0].reference.recordId, reference.recordId);
    assert.equal(returned.body.rows[0].source.revision, 3);
    await x.control({ record: { ...original, revision: 4, data: { ...original.data, arrivalStation: "ATL" } }, delivery: "gap" });
    const correctionGap = await x.c.request(syncPath, {});
    assert.equal(correctionGap.status, 409);
    assert.equal(correctionGap.body.error.code, "SOURCE_GAP");
    await x.control({ delivery: "normal" });
    assert.equal((await x.c.request(syncPath, {})).status, 200);
    assert.equal((await x.c.request(path)).body.rows.length, 0);
    await x.control({ record: { ...original, revision: 3 } });
    assert.equal((await x.c.request(syncPath, {})).status, 200);
    assert.equal((await x.c.request(path)).body.rows.length, 0);
    assert.equal((await x.c.request(detailPath)).status, 404);
    await x.control({ reset: true, record: original });
    const reset = await x.c.request(syncPath, {});
    assert.equal(reset.status, 409);
    assert.equal(reset.body.error.code, "SOURCE_RESET");
    assert.equal((await x.c.request(syncPath, {})).status, 200);
    const freshEpoch = await x.c.request(path);
    assert.equal(freshEpoch.body.rows.length, 1);
    assert.equal(freshEpoch.body.rows[0].reference.recordId, reference.recordId);
    assert.equal(freshEpoch.body.rows[0].source.revision, 1);
    assert.deepEqual((await x.control()).effects, []);
  } finally { if (restarted) await restarted.close(); await x.dispose(); }
});

test("same-epoch complete captures preserve newer authorized corrections and other ordered facts, remove omissions and reset on a new epoch", async () => {
  const x = await sourceLab({ stations: ["JFK", "ATL"], capabilities: ["flight.read", "passenger.read"], stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "complete", arrivals: "complete" }, ATL: { timeZone: "America/New_York", departures: "complete", arrivals: "complete" } } } }, { scope: { stations: ["JFK", "ATL"] } });
  try {
    const inbound = { externalId: "authorized-destination-correction", kind: "flightLeg", airline: "LAB", station: "BOS", revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { operatingCarrier: "LAB", operatingFlightNumber: "747", originDate: "2026-10-04", departureStation: "BOS", arrivalStation: "JFK", scheduledArrival: "2026-10-04T17:00:00.000Z" } };
    const outbound = { ...inbound, externalId: "retained-ordered-outbound", station: "JFK", data: { ...inbound.data, departureStation: "JFK", arrivalStation: "BOS", scheduledDeparture: "2026-10-04T16:00:00.000Z", gate: "A1" } };
    const person = { externalId: "retained-ordered-person", kind: "passenger", airline: "LAB", station: "JFK", revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { givenName: "Before" } };
    for (const record of [inbound, outbound, person]) await x.control({ record });
    const active = await x.create();
    const jfk = `${x.root}/station-board?station=JFK&date=2026-10-04&direction=arrivals`;
    const atl = `${x.root}/station-board?station=ATL&date=2026-10-04&direction=arrivals`;
    const reference = (await x.c.request(jfk)).body.rows[0].reference;
    const oldDetail = `${x.root}/station-board/flights/${reference.recordId}?station=JFK&namespace=${reference.namespace}&contextId=${reference.contextId}`;
    const syncPath = `${x.root}/connections/${active.connection.id}/sync`;
    const initialEpoch = (await x.c.request(`${x.root}/connections/${active.connection.id}`)).body.checkpoint.epoch;
    await x.control({ record: { ...inbound, revision: 2, data: { ...inbound.data, arrivalStation: "ATL" } } });
    await x.control({ record: { ...outbound, revision: 2, data: { ...outbound.data, gate: "CURRENT" } } });
    await x.control({ record: { ...person, revision: 2, data: { givenName: "After" } } });
    assert.equal((await x.c.request(syncPath, {})).status, 200);
    assert.equal((await x.c.request(jfk)).body.rows.length, 0);
    assert.equal((await x.c.request(atl)).body.rows[0].source.revision, 2);
    for (const record of [inbound, outbound, person]) await x.control({ record });
    assert.equal((await x.c.request(syncPath, {})).status, 200);
    assert.equal((await x.c.request(jfk)).body.rows.length, 0);
    const gapDriver = { ...outbound, externalId: "authorized-correction-gap-driver" };
    await x.control({ record: gapDriver, delivery: "gap" });
    assert.equal((await x.c.request(syncPath, {})).body.error.code, "SOURCE_GAP");
    await x.control({ delivery: "normal" });
    const recovered = await x.c.request(syncPath, {});
    assert.equal(recovered.status, 200);
    assert.equal(recovered.body.connection.checkpoint.epoch, initialEpoch);
    assert.equal((await x.c.request(jfk)).body.rows.length, 0);
    const retainedArrival = await x.c.request(atl);
    assert.equal(retainedArrival.body.rows[0].source.revision, 2);
    assert.equal(retainedArrival.body.rows[0].reference.recordId, reference.recordId);
    assert.equal((await x.c.request(oldDetail)).status, 404);
    const current = await x.c.request(`${x.root}/snapshot`);
    assert.equal(current.body.records.find((record: any) => record.externalId === outbound.externalId).data.gate, "CURRENT");
    assert.equal(current.body.records.find((record: any) => record.externalId === person.externalId).data.givenName, "After");
    assert.equal(current.body.records.find((record: any) => record.externalId === person.externalId).provenance.sourceRevision, 2);
    const departing = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-10-04&direction=departures`);
    assert.equal(departing.body.rows.find((row: any) => row.reference.externalId === outbound.externalId).movement.gate, "CURRENT");
    await x.control({ omitRecordFromSnapshot: outbound.externalId, record: { ...gapDriver, revision: 2 }, delivery: "gap" });
    assert.equal((await x.c.request(syncPath, {})).body.error.code, "SOURCE_GAP");
    await x.control({ delivery: "normal" });
    assert.equal((await x.c.request(syncPath, {})).status, 200);
    const omitted = await x.c.request(`${x.root}/snapshot`);
    assert.equal(omitted.body.records.some((record: any) => record.externalId === outbound.externalId), false);
    assert.equal(omitted.body.records.find((record: any) => record.externalId === person.externalId).data.givenName, "After");
    await x.control({ reset: true, record: inbound });
    assert.equal((await x.c.request(syncPath, {})).body.error.code, "SOURCE_RESET");
    assert.equal((await x.c.request(syncPath, {})).status, 200);
    const reset = await x.c.request(jfk);
    assert.equal(reset.body.rows.length, 1);
    assert.equal(reset.body.rows[0].source.revision, 1);
    assert.equal((await x.c.request(atl)).body.rows.length, 0);
    const resetPerson = (await x.c.request(`${x.root}/snapshot`)).body.records.find((record: any) => record.externalId === person.externalId);
    assert.equal(resetPerson.provenance.sourceRevision, 1);
    assert.equal(resetPerson.data.givenName, "Before");
    const inspection = await x.control();
    assert.equal(inspection.records.some((record: any) => record.externalId === outbound.externalId), false);
    assert.deepEqual(inspection.effects, []);
  } finally { await x.dispose(); }
});

test("same-epoch complete captures retain accepted mapped values on equal and older ordered observations without disclosing private attributes", async () => {
  const x = await sourceLab({ capabilities: ["flight.read"], stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "complete", arrivals: "complete" } } } });
  try {
    const original = { externalId: "accepted-private-flight", kind: "flightLeg", airline: "LAB", station: "JFK", revision: 2, observedAt: "2026-10-04T10:00:00.000Z", data: { operatingCarrier: "LAB", operatingFlightNumber: "749", originDate: "2026-10-04", departureStation: "JFK", arrivalStation: "BOS", scheduledDeparture: "2026-10-04T16:00:00.000Z", gate: "INITIAL" }, attributes: { handlingContract: "INITIAL-PRIVATE" } };
    await x.control({ record: original });
    const active = await x.create();
    const schemaRoot = `${x.root}/customer-schema`, permission = "customer.recovery.read", namespace = `custom.${x.tenant.id}`, fieldId = `${namespace}.handlingContract`;
    assert.equal((await x.c.request(`${schemaRoot}/registry`, { id: permission, label: "Read synthetic handling agreement" })).status, 201);
    assert.equal((await x.c.request(`${schemaRoot}/grants`, { actorId: x.actorId, permissions: ["schema.preview", "staff.reference.read", permission], airlines: ["LAB"], stations: ["JFK"] })).status, 201);
    const publish = await x.c.request(`${schemaRoot}/publish`, { expectedActiveRevision: 0, bundle: { contractVersion: 1, bundleId: "ordered-recovery-private-value", tenantId: x.tenant.id, revision: 1, fields: [{ fieldId, namespace, tenantId: x.tenant.id, entityKind: "flightLeg", definitionRevision: 1, label: "Handling agreement", meaning: "Synthetic source handling agreement", owner: "provider", type: { kind: "text", minLength: 0, maxLength: 80 }, nullable: true, applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: [permission], write: [], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" }], forms: [], layouts: [], packs: [], mappings: [{ fieldId, sourceKind: "flightLeg", namespace: x.profile.namespace, selector: ["handlingContract"], conversion: "identity", onInvalid: "quarantine" }] } });
    assert.equal(publish.status, 201, JSON.stringify(publish.body));
    const recordId = (await x.c.request(`${x.root}/snapshot`)).body.records.find((record: any) => record.externalId === original.externalId).id;
    const mappedValue = async () => {
      const response = await x.c.request(`${schemaRoot}/snapshot`);
      assert.equal(response.status, 200, JSON.stringify(response.body));
      return customerProjectionSchema.parse(response.body).records.find((entry) => entry.record.id === recordId)!.fields.find((field) => field.fieldId === fieldId)!.value;
    };
    assert.deepEqual(await mappedValue(), { state: "known", value: { type: "text", value: "INITIAL-PRIVATE" } });
    const syncPath = `${x.root}/connections/${active.connection.id}/sync`;
    const accepted = { ...original, revision: 3, data: { ...original.data, gate: "CURRENT" }, attributes: { handlingContract: "CURRENT-PRIVATE" } };
    await x.control({ record: accepted });
    assert.equal((await x.c.request(syncPath, {})).status, 200);
    assert.deepEqual(await mappedValue(), { state: "known", value: { type: "text", value: "CURRENT-PRIVATE" } });
    await x.control({ record: { ...accepted, attributes: { handlingContract: "EQUAL-PRIVATE" } } });
    assert.equal((await x.c.request(syncPath, {})).status, 200);
    assert.deepEqual(await mappedValue(), { state: "known", value: { type: "text", value: "CURRENT-PRIVATE" } });
    const gapDriver = { ...original, externalId: "private-attribute-gap-driver" };
    await x.control({ record: gapDriver, delivery: "gap" });
    assert.equal((await x.c.request(syncPath, {})).body.error.code, "SOURCE_GAP");
    await x.control({ delivery: "normal" });
    assert.equal((await x.c.request(syncPath, {})).status, 200);
    assert.deepEqual(await mappedValue(), { state: "known", value: { type: "text", value: "CURRENT-PRIVATE" } });
    await x.control({ record: original });
    assert.equal((await x.c.request(syncPath, {})).status, 200);
    await x.control({ record: { ...gapDriver, revision: 3 }, delivery: "gap" });
    assert.equal((await x.c.request(syncPath, {})).body.error.code, "SOURCE_GAP");
    await x.control({ delivery: "normal" });
    assert.equal((await x.c.request(syncPath, {})).status, 200);
    assert.deepEqual(await mappedValue(), { state: "known", value: { type: "text", value: "CURRENT-PRIVATE" } });
    const board = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-10-04&direction=departures`);
    const row = board.body.rows.find((row: any) => row.reference.externalId === original.externalId);
    assert.equal(row.source.revision, 3);
    assert.equal(row.movement.gate, "CURRENT");
    const detail = await x.c.request(`${x.root}/station-board/flights/${row.reference.recordId}?station=JFK&namespace=${row.reference.namespace}&contextId=${row.reference.contextId}`);
    assert.equal(detail.status, 200);
    for (const response of [board, detail, await x.c.request(`${x.root}/snapshot`)]) assert.equal(JSON.stringify(response.body).includes("-PRIVATE"), false);
    const inspection = await x.control();
    assert.equal(inspection.records.find((record: any) => record.externalId === original.externalId).revision, 2);
    assert.deepEqual(inspection.effects, []);
  } finally { await x.dispose(); }
});

test("partial inventory distinguishes omissions and invalid mappings from explicit destination corrections", async () => {
  const provider = await snapshotProvider();
  const h = await harness({ integrationProfiles: [sourceProfile(provider.base, { id: "partial-destination", adapterId: "snapshot-inventory", namespace: "partial-destination-account", secrets: { primary: "independent-inventory-secret" }, capabilities: ["flight.read"], stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "unknown", arrivals: "complete" } } } })] });
  try {
    const flight = { key: "partial-inbound", category: "flight", carrier: "LAB", airport: "BOS", origin: "BOS", destination: "JFK", flightNo: "993" };
    await provider.control({ publication: { publicationId: "inbound-A", coverage: "partial", inventory: [flight] } });
    const c = await h.client(), scope = await provisionSource(c);
    const connection = (await c.request(`${scope.root}/connections`, { profileId: "partial-destination" })).body;
    const syncPath = `${scope.root}/connections/${connection.id}/sync`;
    assert.equal((await c.request(syncPath, {})).status, 200);
    assert.equal((await c.request(`${scope.root}/connections/${connection.id}/activate`, {})).status, 200);
    const path = `${scope.root}/station-board?station=JFK&date=2026-10-04&direction=arrivals`;
    const initial = await c.request(path), reference = initial.body.rows[0].reference;
    const detailPath = `${scope.root}/station-board/flights/${reference.recordId}?station=JFK&namespace=${reference.namespace}&contextId=${reference.contextId}`;
    await provider.control({ publication: { publicationId: "omits-A", coverage: "partial", inventory: [] } });
    assert.equal((await c.request(syncPath, {})).status, 200);
    assert.equal((await c.request(detailPath)).status, 200);
    await provider.control({ publication: { publicationId: "invalid-correction", coverage: "partial", inventory: [{ ...flight, origin: "ORD", destination: "ATL" }] } });
    assert.equal((await c.request(syncPath, {})).status, 502);
    const invalid = await c.request(path);
    assert.equal(invalid.body.rows.length, 1);
    assert.equal(invalid.body.rows[0].reference.recordId, reference.recordId);
    assert.equal(invalid.body.coverage.state, "partial");
    assert.equal(invalid.body.coverage.bindings[0].health.state, "unready");
    assert.equal(invalid.body.coverage.bindings[0].health.code, "SOURCE_MAPPING_SCOPE_CONFLICT");
    await provider.control({ publication: { publicationId: "valid-destination-correction", coverage: "partial", inventory: [{ ...flight, destination: "ATL" }] } });
    assert.equal((await c.request(syncPath, {})).status, 200);
    assert.equal((await c.request(path)).body.rows.length, 0);
    assert.equal((await c.request(detailPath)).status, 404);
    assert.equal((await c.request(`${scope.root}/station-board?station=ATL&date=2026-10-04`)).status, 403);
    await provider.control({ publication: { publicationId: "returns-to-JFK", coverage: "partial", inventory: [flight] } });
    assert.equal((await c.request(syncPath, {})).status, 200);
    const restored = await c.request(path);
    assert.equal(restored.body.rows[0].reference.recordId, reference.recordId);
    assert.equal(restored.body.rows[0].source.revision, null);
    assert.equal(restored.body.rows[0].source.ordering, "none");
    assert.equal((await c.request(detailPath)).status, 200);
    assert.deepEqual((await provider.control()).effects, []);
  } finally { await h.dispose(); await provider.close(); }
});

test("unordered complete captures remove ordinary omissions and permit a later current observation without inventing revision or completion", async () => {
  const provider = await snapshotProvider();
  const profiles = [sourceProfile(provider.base, { id: "unordered-complete", adapterId: "snapshot-inventory", namespace: "unordered-complete-account", secrets: { primary: "independent-inventory-secret" }, capabilities: ["flight.read"], stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "complete", arrivals: "complete" } }, fields: ["operatingCarrier", "operatingFlightNumber", "departureStation", "arrivalStation", "gate"] } })];
  const h = await harness({ integrationProfiles: profiles });
  let restarted: Awaited<ReturnType<typeof createService>> | undefined;
  try {
    const inbound = { key: "unordered-inbound", category: "flight", carrier: "LAB", airport: "BOS", origin: "BOS", destination: "JFK", flightNo: "994" };
    const ordinary = { key: "unordered-ordinary", category: "flight", carrier: "LAB", airport: "JFK", origin: "JFK", destination: "BOS", flightNo: "995", stand: "Z5" };
    await provider.control({ publication: { publicationId: "partial-initial", coverage: "partial", inventory: [inbound, ordinary] } });
    let c = await h.client();
    const scope = await provisionSource(c);
    const connection = (await c.request(`${scope.root}/connections`, { profileId: "unordered-complete" })).body;
    const syncPath = `${scope.root}/connections/${connection.id}/sync`;
    assert.equal((await c.request(syncPath, {})).status, 200);
    assert.equal((await c.request(`${scope.root}/connections/${connection.id}/activate`, {})).status, 200);
    const path = `${scope.root}/station-board?station=JFK&date=2026-10-04`;
    const initial = await c.request(path);
    assert.equal(initial.body.rows.length, 2);
    const details = initial.body.rows.map((row: any) => `${scope.root}/station-board/flights/${row.reference.recordId}?station=JFK&namespace=${row.reference.namespace}&contextId=${row.reference.contextId}`);
    await provider.control({ publication: { publicationId: "complete-correction-and-omission", coverage: "complete", inventory: [{ ...inbound, destination: "ATL" }] } });
    assert.equal((await c.request(syncPath, {})).status, 200);
    const corrected = await c.request(path);
    assert.equal(corrected.body.rows.length, 0);
    assert.equal(corrected.body.coverage.state, "complete");
    for (const detail of details) assert.equal((await c.request(detail)).status, 404);
    await provider.control({ publication: { publicationId: "complete-empty", coverage: "complete", inventory: [] } });
    assert.equal((await c.request(syncPath, {})).status, 200);
    assert.equal((await c.request(path)).body.rows.length, 0);
    await h.close();
    restarted = await createService({ databasePath: h.databasePath, origin: testOrigin, staffPasswordHash: hashStaffPassword(testPassword), integrationProfiles: profiles });
    await new Promise<void>((resolve) => restarted!.server.listen(0, "127.0.0.1", resolve));
    c = await resumeSession(c, restarted);
    assert.equal((await c.request(path)).body.rows.length, 0);
    for (const detail of details) assert.equal((await c.request(detail)).status, 404);
    await provider.control({ publication: { publicationId: "current-return-without-ordering", coverage: "partial", inventory: [inbound] } });
    assert.equal((await c.request(syncPath, {})).status, 200);
    const returned = await c.request(`${scope.root}/station-board?station=JFK&mode=upcoming&direction=arrivals&hours=2`);
    assert.equal(returned.body.rows.length, 1);
    assert.equal(returned.body.rows[0].reference.externalId, inbound.key);
    assert.equal(returned.body.rows[0].group, "time-unavailable");
    assert.equal(returned.body.rows[0].source.revision, null);
    assert.equal(returned.body.rows[0].source.observedAt, null);
    assert.equal(returned.body.rows[0].source.ordering, "none");
    assert.equal(returned.body.rows[0].movement.actual, null);
    assert.equal(returned.body.rows[0].movement.status, null);
    assert.equal(returned.body.coverage.state, "partial");
    assert.equal(returned.body.coverage.bindings[0].ready, false);
    const inspection = await provider.control();
    assert.deepEqual(inspection.effects, []);
    assert.equal(inspection.requests.some((request: any) => request.path.startsWith("/changes")), false);
  } finally { if (restarted) await restarted.close(); await h.dispose(); await provider.close(); }
});

test("the paused emulator advertises exact available passenger workflows without using service time as its search clock", async () => {
  let wall = Date.parse("2026-10-06T14:00:00.000Z");
  const h = await harness({ now: () => wall });
  try {
    const c = await h.client(), run = await c.createRun();
    const workspaceId = (await c.request("/platform/context")).body.workspaces[0].id;
    const path = `/platform/workspaces/${workspaceId}/station-board?runId=${run.runId}&station=JFK&mode=upcoming&hours=4`;
    const initial = await c.request(path);
    assert.equal(initial.status, 200, JSON.stringify(initial.body));
    assert.equal(initial.body.clock.time, run.clock.simulationTime);
    const row = initial.body.rows.find((row: any) => row.reference.externalId === "leg-102-20261004");
    assert.deepEqual(row.workflows, { gate: true, lobby: true });
    const detail = await c.request(`/platform/workspaces/${workspaceId}/station-board/flights/${row.reference.recordId}?station=JFK&runId=${run.runId}&namespace=${encodeURIComponent(row.reference.namespace)}&contextId=${row.reference.contextId}`);
    assert.equal(detail.status, 200, JSON.stringify(detail.body));
    assert.equal(detail.body.movement.reference.externalId, "leg-102-20261004");
    wall += 120000;
    const refreshed = await c.request(path);
    assert.equal(refreshed.body.clock.time, run.clock.simulationTime);
    assert.deepEqual(refreshed.body.coverage.interval, initial.body.coverage.interval);
  } finally { await h.dispose(); }
});

test("bounded pages preserve a query snapshot and reject source updates, replaced owners and altered query contexts", async () => {
  const declarations = { stations: { JFK: { timeZone: "America/New_York", departures: "complete" as const, arrivals: "complete" as const } } };
  const x = await sourceLab({ capabilities: ["flight.read"], stationBoard: declarations }, { profiles: (base) => [sourceProfile(base, { id: "replacement", namespace: "replacement-account", capabilities: ["flight.read"], stationBoard: declarations })] });
  try {
    for (let index = 0; index < 120; index++) {
      await x.control({ record: { externalId: `paged-${index}`, kind: "flightLeg", airline: "LAB", station: "JFK", revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { operatingCarrier: "LAB", operatingFlightNumber: `P${index}`, originDate: "2026-10-04", departureStation: "JFK", arrivalStation: "BOS", scheduledDeparture: new Date(Date.parse("2026-10-04T16:00:00.000Z") + index * 60000).toISOString(), gate: "P1" } } });
    }
    const active = await x.create();
    const query = `${x.root}/station-board?station=JFK&date=2026-10-04&direction=departures&limit=50`;
    const first = await x.c.request(query);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.rows.length, 50);
    assert.equal(first.body.collection.complete, false);
    assert.equal(first.body.collection.total, 121);
    assert.equal(typeof first.body.collection.nextCursor, "string");
    const second = await x.c.request(`${query}&cursor=${encodeURIComponent(first.body.collection.nextCursor)}`);
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.equal(second.body.rows.length, 50);
    assert.equal(second.body.collection.complete, false);
    const last = await x.c.request(`${query}&cursor=${encodeURIComponent(second.body.collection.nextCursor)}`);
    assert.equal(last.status, 200);
    assert.equal(last.body.rows.length, 21);
    assert.equal(last.body.collection.complete, true);
    assert.equal(last.body.collection.nextCursor, undefined);
    assert.equal(new Set([...first.body.rows, ...second.body.rows, ...last.body.rows].map((row) => row.reference.recordId)).size, 121);
    assert.equal((await x.c.request(`${query.replace("limit=50", "limit=100")}&cursor=${encodeURIComponent(first.body.collection.nextCursor)}`)).status, 409);
    const existing = (await x.control()).records.find((record: any) => record.externalId === "paged-0");
    await x.control({ record: { ...existing, revision: 2, data: { ...existing.data, gate: "P2" } } });
    assert.equal((await x.c.request(`${x.root}/connections/${active.connection.id}/sync`, {})).status, 200);
    assert.equal((await x.c.request(`${query}&cursor=${encodeURIComponent(first.body.collection.nextCursor)}`)).status, 409);
    const fresh = await x.c.request(query);
    const connection = (await x.c.request(`${x.root}/connections`, { profileId: "replacement" })).body;
    assert.equal((await x.c.request(`${x.root}/connections/${connection.id}/sync`, {})).status, 200);
    const comparison = (await x.c.request(`${x.root}/connections/${connection.id}/comparison`)).body;
    const replaced = await x.c.request(`${x.root}/connections/${connection.id}/activate`, { capabilities: ["flight.read"], replace: true, reviewFingerprint: comparison.reviewFingerprint });
    assert.equal(replaced.status, 200, JSON.stringify(replaced.body));
    assert.equal((await x.c.request(`${query}&cursor=${encodeURIComponent(fresh.body.collection.nextCursor)}`)).status, 409);
    const old = fresh.body.rows[0].reference;
    assert.ok([404, 409].includes((await x.c.request(`${x.root}/station-board/flights/${old.recordId}?station=JFK&namespace=${old.namespace}&contextId=${old.contextId}`)).status));
    const current = await x.c.request(query);
    assert.ok(current.body.rows.every((row: any) => row.reference.namespace === "replacement-account"));
  } finally { await x.dispose(); }
});

test("station calendar ranges include both repeated local hours and use the actual daylight-saving day length", async () => {
  const x = await sourceLab({ capabilities: ["flight.read"], stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "complete", arrivals: "complete" } } } });
  try {
    for (const [externalId, scheduledDeparture] of [["first-0110", "2026-11-01T05:10:00.000Z"], ["second-0110", "2026-11-01T06:10:00.000Z"], ["exclusive-0130", "2026-11-01T06:30:00.000Z"]]) {
      await x.control({ record: { externalId, kind: "flightLeg", airline: "LAB", station: "JFK", revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { operatingCarrier: "LAB", operatingFlightNumber: externalId, originDate: "2026-11-01", departureStation: "JFK", arrivalStation: "BOS", scheduledDeparture } } });
    }
    await x.create();
    const day = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-11-01&direction=departures`);
    assert.deepEqual(day.body.coverage.interval, { start: "2026-11-01T04:00:00.000Z", end: "2026-11-02T05:00:00.000Z" });
    const range = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-11-01&direction=departures&startTime=01:00&endTime=01:30`);
    assert.equal(range.status, 200, JSON.stringify(range.body));
    assert.deepEqual(range.body.rows.map((row: any) => row.reference.externalId), ["first-0110", "second-0110"]);
    assert.equal(range.body.rows[0].movement.local.offset, "GMT-4");
    assert.equal(range.body.rows[1].movement.local.offset, "GMT-5");
    const spring = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-03-08&direction=departures`);
    assert.deepEqual(spring.body.coverage.interval, { start: "2026-03-08T05:00:00.000Z", end: "2026-03-09T04:00:00.000Z" });
    const invalid = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-11-01&startTime=14:00&endTime=13:00`);
    assert.equal(invalid.status, 400);
  } finally { await x.dispose(); }
});

test("calendar queries retain scheduled station dates while rolling queries distinguish overdue, completed, canceled and unplaceable movements", async () => {
  const x = await sourceLab({ capabilities: ["flight.read"], stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "complete", arrivals: "complete" } } } }, { now: () => Date.parse("2026-10-05T03:30:00.000Z") });
  const fact = (externalId: string, data: Record<string, unknown>, station = "JFK") => ({ externalId, kind: "flightLeg", airline: "LAB", station, revision: 1, observedAt: "2026-10-05T03:20:00.000Z", data: { operatingCarrier: "LAB", operatingFlightNumber: externalId, originDate: "2026-10-04", departureStation: station, arrivalStation: station === "JFK" ? "BOS" : "JFK", ...data } });
  try {
    const facts = [
      fact("midnight-delayed", { scheduledDeparture: "2026-10-05T03:00:00.000Z", estimatedDeparture: "2026-10-05T04:10:00.000Z" }),
      fact("scheduled-fallback", { originDate: "2026-10-05", scheduledDeparture: "2026-10-05T04:30:00.000Z" }),
      fact("overdue", { scheduledDeparture: "2026-10-05T02:50:00.000Z", estimatedDeparture: "2026-10-05T03:00:00.000Z" }),
      fact("complete", { scheduledDeparture: "2026-10-05T03:00:00.000Z", estimatedDeparture: "2026-10-05T03:10:00.000Z", actualDeparture: "2026-10-05T03:15:00.000Z" }),
      fact("canceled", { scheduledDeparture: "2026-10-05T04:45:00.000Z", movementStatus: "canceled" }),
      fact("unplaceable", {}),
      fact("exclusive-end", { scheduledDeparture: "2026-10-05T05:30:00.000Z" }),
      fact("diverted-arrival", { scheduledArrival: "2026-10-05T04:00:00.000Z", estimatedArrival: "2026-10-05T04:20:00.000Z", movementStatus: "diverted", actualArrival: "2026-10-05T04:30:00.000Z", actualArrivalStation: "BUF" }, "BOS"),
    ];
    for (const record of facts) await x.control({ record });
    await x.create();
    const next = await x.c.request(`${x.root}/station-board?station=JFK&mode=upcoming&hours=2`);
    assert.equal(next.status, 200, JSON.stringify(next.body));
    assert.deepEqual(next.body.coverage.interval, { start: "2026-10-05T03:30:00.000Z", end: "2026-10-05T05:30:00.000Z" });
    const find = (id: string) => next.body.rows.find((row: any) => row.reference.externalId === id);
    assert.equal(find("midnight-delayed").group, "upcoming");
    assert.equal(find("midnight-delayed").movement.scheduleDate, "2026-10-04");
    assert.equal(find("scheduled-fallback").movement.effectiveBasis, "scheduled");
    assert.equal(find("scheduled-fallback").movement.estimated, null);
    assert.equal(find("scheduled-fallback").movement.varianceMinutes, null);
    assert.equal(find("overdue").group, "overdue");
    assert.equal(find("unplaceable").group, "time-unavailable");
    assert.equal(find("complete"), undefined);
    assert.equal(find("canceled"), undefined);
    assert.equal(find("exclusive-end"), undefined);
    assert.equal(find("diverted-arrival").movement.actual, null, "BUF gate arrival cannot establish arrival at JFK.");
    const calendar = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-10-04&direction=departures`);
    assert.ok(calendar.body.rows.some((row: any) => row.reference.externalId === "midnight-delayed"));
    assert.ok(!calendar.body.rows.some((row: any) => row.reference.externalId === "scheduled-fallback"));
    assert.equal(calendar.body.rows.find((row: any) => row.reference.externalId === "unplaceable").group, "date-unavailable");
    const nextDay = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-10-05&direction=departures`);
    assert.equal(nextDay.body.rows.find((row: any) => row.reference.externalId === "canceled").movement.status, "canceled");
    const defaultDay = await x.c.request(`${x.root}/station-board?station=JFK&direction=departures`);
    assert.equal(defaultDay.body.query.date, "2026-10-04");
  } finally { await x.dispose(); }
});

test("an explicitly observation-only partial inventory retains missing dates and chronology without becoming operationally ready", async () => {
  const provider = await snapshotProvider();
  const h = await harness({ integrationProfiles: [sourceProfile(provider.base, { id: "inventory", adapterId: "snapshot-inventory", namespace: "flat-inventory", secrets: { primary: "independent-inventory-secret" }, capabilities: ["flight.read"], stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "partial", arrivals: "unknown" } } } })] });
  try {
    await provider.control({ publication: { publicationId: "partial-current", coverage: "partial", inventory: [{ key: "date-unavailable", category: "flight", carrier: "LAB", airport: "JFK", origin: "JFK", destination: "BOS", flightNo: "991", stand: "Z2" }] } });
    const c = await h.client(), scope = await provisionSource(c);
    const connection = (await c.request(`${scope.root}/connections`, { profileId: "inventory" })).body;
    const sync = await c.request(`${scope.root}/connections/${connection.id}/sync`, {});
    assert.equal(sync.status, 200, JSON.stringify(sync.body));
    assert.equal((await c.request(`${scope.root}/connections/${connection.id}/activate`, { capabilities: ["flight.read"] })).status, 200);
    const response = await c.request(`${scope.root}/station-board?station=JFK&date=2026-10-04&direction=departures`);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const board = stationBoardEnvelopeSchema.parse(response.body);
    assert.equal(board.rows.length, 1);
    const row = board.rows[0]!;
    assert.equal(row.group, "date-unavailable");
    assert.equal(row.flight.originDate, null);
    assert.equal(row.movement.scheduled, null);
    assert.equal(row.movement.estimated, null);
    assert.equal(row.movement.varianceMinutes, null);
    assert.equal(row.movement.status, null);
    assert.equal(row.source.observedAt, null);
    assert.equal(row.source.revision, null);
    assert.equal(row.source.ordering, "none");
    assert.equal(board.coverage.state, "partial");
    assert.equal(board.coverage.bindings[0]!.ready, false);
    assert.deepEqual(row.workflows, { gate: false, lobby: false });
    const upcoming = await c.request(`${scope.root}/station-board?station=JFK&mode=upcoming&hours=4&direction=departures`);
    assert.equal(upcoming.body.rows[0].group, "time-unavailable");
    assert.equal(JSON.stringify(upcoming.body).includes("leg-102-20261004"), false);
    const detail = await c.request(`${scope.root}/station-board/flights/${row.reference.recordId}?station=JFK&namespace=flat-inventory&contextId=${row.reference.contextId}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.runway.takeoff, null);
    assert.equal((await provider.control()).effects.length, 0);
  } finally { await h.dispose(); await provider.close(); }
});

test("accepted partial captures retain omitted flights through pending refresh and restart, enforce current access, and remove only on a complete capture", async () => {
  const provider = await snapshotProvider();
  const profiles = [sourceProfile(provider.base, { id: "partial-lifecycle", adapterId: "snapshot-inventory", namespace: "partial-lifecycle-account", secrets: { primary: "independent-inventory-secret" }, capabilities: ["flight.read"], stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "complete", arrivals: "unknown" } } } })];
  const h = await harness({ integrationProfiles: profiles });
  let restarted: Awaited<ReturnType<typeof createService>> | undefined;
  try {
    const flightA = { key: "retained-A", category: "flight", carrier: "LAB", airport: "JFK", origin: "JFK", destination: "BOS", flightNo: "991", stand: "Z2" };
    const flightB = { ...flightA, key: "current-B", flightNo: "992", stand: "Z3" };
    await provider.control({ publication: { publicationId: "partial-A", coverage: "partial", inventory: [flightA] } });
    let c = await h.client();
    const scope = await provisionSource(c);
    const connection = (await c.request(`${scope.root}/connections`, { profileId: "partial-lifecycle" })).body;
    const syncPath = `${scope.root}/connections/${connection.id}/sync`;
    assert.equal((await c.request(syncPath, {})).status, 200);
    assert.equal((await c.request(`${scope.root}/connections/${connection.id}/activate`, {})).status, 200);
    let employee = await h.client();
    const employeeId = (await employee.request("/session")).body.actorId;
    await c.request(`/platform/tenants/${scope.tenant.id}/memberships`, { actorId: employeeId, role: "member" });
    await c.request(`${scope.root}/grants`, { actorId: employeeId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] });
    const path = `${scope.root}/station-board?station=JFK&date=2026-10-04&direction=departures`;
    const initial = await employee.request(path);
    assert.equal(initial.status, 200);
    assert.equal(initial.body.rows.length, 1);
    const reference = initial.body.rows[0].reference;
    const detailPath = `${scope.root}/station-board/flights/${reference.recordId}?station=JFK&namespace=${reference.namespace}&contextId=${reference.contextId}`;
    await provider.control({ publication: { publicationId: "partial-B-omits-A", coverage: "partial", inventory: [flightB] }, holdNextInventory: true });
    const pending = c.request(syncPath, {});
    await eventually(() => provider.control(), (state) => state.heldInventories === 1);
    const whilePending = await employee.request(path);
    assert.deepEqual(whilePending.body.rows.map((row: any) => row.reference.externalId), ["retained-A"]);
    assert.equal((await employee.request(detailPath)).status, 200);
    await provider.control({ releaseInventories: true });
    assert.equal((await pending).status, 200);
    const retained = await employee.request(path);
    assert.deepEqual(retained.body.rows.map((row: any) => row.reference.externalId).sort(), ["current-B", "retained-A"]);
    assert.equal(retained.body.coverage.state, "partial");
    assert.equal(retained.body.coverage.bindings[0].declaredCoverage, "complete");
    assert.equal(retained.body.coverage.bindings[0].ready, false);
    const page = await employee.request(`${path}&limit=1`);
    assert.equal(page.body.collection.complete, false);
    const oldPage = `${path}&limit=1&cursor=${encodeURIComponent(page.body.collection.nextCursor)}`;
    await h.close();
    restarted = await createService({ databasePath: h.databasePath, origin: testOrigin, staffPasswordHash: hashStaffPassword(testPassword), integrationProfiles: profiles });
    await new Promise<void>((resolve) => restarted!.server.listen(0, "127.0.0.1", resolve));
    c = await resumeSession(c, restarted);
    employee = await resumeSession(employee, restarted);
    const recovered = await employee.request(path);
    assert.equal(recovered.status, 200);
    assert.deepEqual(recovered.body.rows.map((row: any) => row.reference.externalId).sort(), ["current-B", "retained-A"]);
    assert.equal(recovered.body.coverage.state, "partial");
    assert.equal(recovered.body.coverage.bindings[0].ready, false);
    assert.equal(recovered.body.coverage.bindings[0].health.state, "reconciliation-required");
    assert.equal(recovered.body.coverage.bindings[0].health.code, "PROCESS_RESTART");
    for (const row of recovered.body.rows) {
      assert.equal(row.source.observedAt, null);
      assert.equal(row.source.revision, null);
      assert.equal(row.source.ordering, "none");
      assert.equal(row.group, "date-unavailable");
      assert.deepEqual(row.workflows, { gate: false, lobby: false });
    }
    assert.equal((await employee.request(detailPath)).status, 200);
    assert.equal((await employee.request(oldPage)).status, 409);
    assert.equal((await c.request(`${scope.root}/grants/${employeeId}`, undefined, { method: "DELETE" })).status, 200);
    assert.equal((await employee.request(path)).status, 403);
    assert.equal((await employee.request(detailPath)).status, 403);
    assert.equal((await employee.request(oldPage)).status, 403);
    await provider.control({ available: false });
    assert.equal((await c.request(syncPath, {})).status, 502);
    const failed = await c.request(path);
    assert.equal(failed.body.rows.length, 2);
    assert.equal(failed.body.coverage.state, "partial");
    assert.equal(failed.body.coverage.bindings[0].health.state, "failed");
    assert.equal(failed.body.coverage.bindings[0].ready, false);
    const adminReference = failed.body.rows.find((row: any) => row.reference.externalId === "retained-A").reference;
    const adminDetail = `${scope.root}/station-board/flights/${adminReference.recordId}?station=JFK&namespace=${adminReference.namespace}&contextId=${adminReference.contextId}`;
    assert.equal((await c.request(adminDetail)).status, 200);
    await provider.control({ available: true, publication: { publicationId: "complete-empty", coverage: "complete", inventory: [] } });
    assert.equal((await c.request(`${scope.root}/connections/${connection.id}/pause`, { ingestionPaused: true })).status, 200);
    const pausedSync = await c.request(syncPath, {});
    assert.equal(pausedSync.status, 409);
    assert.equal(pausedSync.body.error.code, "INGESTION_PAUSED");
    const paused = await c.request(path);
    assert.equal(paused.body.rows.length, 2);
    assert.equal(paused.body.coverage.state, "partial");
    assert.equal(paused.body.coverage.bindings[0].ingestionPaused, true);
    assert.equal((await c.request(adminDetail)).status, 200);
    assert.equal((await c.request(`${scope.root}/connections/${connection.id}/pause`, { ingestionPaused: false })).status, 200);
    assert.equal((await c.request(syncPath, {})).status, 200);
    const complete = await c.request(path);
    assert.equal(complete.body.rows.length, 0);
    assert.equal(complete.body.coverage.state, "complete");
    assert.equal(complete.body.coverage.bindings[0].ready, true);
    assert.equal((await c.request(adminDetail)).status, 404);
    const inspection = await provider.control();
    assert.equal(inspection.publication.publicationId, "complete-empty");
    assert.deepEqual(inspection.effects, []);
    assert.equal(inspection.requests.every((request: any) => request.method === "GET"), true);
    assert.equal(inspection.requests.some((request: any) => request.path.startsWith("/changes")), false);
  } finally { if (restarted) await restarted.close(); await h.dispose(); await provider.close(); }
});

test("the board reports each actual owner, partial coverage and stale health instead of trusting its healthy primary", async () => {
  let wall = Date.parse("2026-10-04T12:00:00.000Z");
  const x = await sourceLab({ stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "complete", arrivals: "unknown" } } } }, {
    now: () => wall, scope: { airlines: ["LAB", "ALT"] },
    profiles: (base) => [sourceProfile(base, { id: "alt", namespace: "alt-account", airlines: ["ALT"], capabilities: ["flight.read"], freshnessMs: 100, stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "partial", arrivals: "unknown" } }, fields: ["operatingCarrier", "operatingFlightNumber", "displayFlight", "originDate", "departureStation", "arrivalStation", "scheduledDeparture", "gate"] } } as any)],
  });
  try {
    await x.control({ record: { externalId: "ALT901-JFK-BOS", kind: "flightLeg", airline: "ALT", station: "JFK", revision: 1, observedAt: "2026-10-04T09:00:00.000Z", data: { operatingCarrier: "ALT", operatingFlightNumber: "901", displayFlight: "ALT901", originDate: "2026-10-04", departureStation: "JFK", arrivalStation: "BOS", scheduledDeparture: "2026-10-04T15:00:00.000Z", aircraftId: "RESTRICTED-AIRCRAFT", actualTakeoff: "2026-10-04T15:20:00.000Z", gate: "T9" } } });
    await x.create(); const alt = await x.create("alt");
    wall += 200;
    const response = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-10-04&direction=departures`);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const board = stationBoardEnvelopeSchema.parse(response.body);
    assert.equal(board.rows.length, 2);
    assert.equal(board.coverage.state, "partial");
    assert.equal(board.coverage.bindings.length, 2);
    const first = board.coverage.bindings.find((binding) => binding.airline === "LAB")!;
    const second = board.coverage.bindings.find((binding) => binding.airline === "ALT")!;
    assert.equal(first.freshness.stale, false);
    assert.equal(second.freshness.stale, true);
    assert.equal(second.connectionId, alt.connection.id);
    assert.equal(second.namespace, "alt-account");
    assert.equal(second.station, "JFK");
    assert.equal(second.direction, "departures");
    assert.equal(second.declaredCoverage, "partial");
    assert.deepEqual(second.interval, { start: "2026-10-04T04:00:00.000Z", end: "2026-10-05T04:00:00.000Z" });
    assert.equal(JSON.stringify(board).includes("RESTRICTED-AIRCRAFT"), false);
    const restricted = board.rows.find((row) => row.flight.operatingCarrier === "ALT")!;
    const detail = await x.c.request(`${x.root}/station-board/flights/${restricted.reference.recordId}?station=JFK&namespace=alt-account&contextId=${restricted.reference.contextId}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.runway.takeoff, null);
    const empty = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-10-05&direction=departures`);
    assert.equal(empty.body.rows.length, 0);
    assert.equal(empty.body.coverage.state, "partial");
    const employee = await x.h.client(), actorId = (await employee.request("/session")).body.actorId;
    await x.c.request(`/platform/tenants/${x.tenant.id}/memberships`, { actorId, role: "member" });
    await x.c.request(`${x.root}/grants`, { actorId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] });
    const narrowed = await employee.request(`${x.root}/station-board?station=JFK&date=2026-10-04&direction=departures`);
    assert.equal(narrowed.status, 200);
    assert.equal(narrowed.body.rows.length, 1);
    assert.equal(narrowed.body.coverage.bindings.length, 1);
    assert.equal(JSON.stringify(narrowed.body).includes("alt-account"), false);
  } finally { await x.dispose(); }
});

test("ordered and unordered owners preserve their own chronology and query coverage on the same board", async () => {
  const inventory = await snapshotProvider();
  const flatProfile = sourceProfile(inventory.base, { id: "mixed-inventory", adapterId: "snapshot-inventory", namespace: "unordered-alt-account", secrets: { primary: "independent-inventory-secret" }, airlines: ["ALT"], capabilities: ["flight.read"], stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "complete", arrivals: "unknown" } } } });
  const x = await sourceLab({ capabilities: ["flight.read"], stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "complete", arrivals: "unknown" } } } }, { scope: { airlines: ["LAB", "ALT"] }, profiles: [flatProfile] });
  try {
    await inventory.control({ publication: { publicationId: "unordered-partial", coverage: "partial", inventory: [{ key: "flat-ALT901", category: "flight", carrier: "ALT", airport: "JFK", origin: "JFK", destination: "BOS", flightNo: "901", stand: "Q8" }] } });
    const orderedOwner = await x.create(), unorderedOwner = await x.create("mixed-inventory");
    const response = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-10-04&direction=departures`);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const board = stationBoardEnvelopeSchema.parse(response.body);
    assert.equal(board.rows.length, 2);
    assert.equal(board.coverage.state, "partial");
    const ordered = board.rows.find((row) => row.source.namespace === "controlled-account")!;
    const unordered = board.rows.find((row) => row.source.namespace === "unordered-alt-account")!;
    assert.equal(ordered.group, "dated");
    assert.equal(ordered.source.ordering, "per-entity");
    assert.equal(ordered.source.revision, 1);
    assert.equal(typeof ordered.source.observedAt, "string");
    assert.equal(unordered.group, "date-unavailable");
    assert.equal(unordered.source.ordering, "none");
    assert.equal(unordered.source.revision, null);
    assert.equal(unordered.source.observedAt, null);
    assert.equal(unordered.movement.scheduled, null);
    assert.equal(unordered.movement.actual, null);
    assert.equal(unordered.movement.varianceMinutes, null);
    const complete = board.coverage.bindings.find((binding) => binding.connectionId === orderedOwner.connection.id)!;
    const partial = board.coverage.bindings.find((binding) => binding.connectionId === unorderedOwner.connection.id)!;
    assert.equal(complete.airline, "LAB");
    assert.equal(complete.state, "complete");
    assert.equal(complete.ready, true);
    assert.equal(partial.airline, "ALT");
    assert.equal(partial.namespace, "unordered-alt-account");
    assert.equal(partial.declaredCoverage, "complete");
    assert.equal(partial.state, "partial");
    assert.equal(partial.ready, false);
    assert.equal(partial.health.upstreamObservedAt, null);
    for (const binding of [complete, partial]) {
      assert.equal(binding.station, "JFK");
      assert.equal(binding.direction, "departures");
      assert.deepEqual(binding.interval, { start: "2026-10-04T04:00:00.000Z", end: "2026-10-05T04:00:00.000Z" });
    }
    const detail = await x.c.request(`${x.root}/station-board/flights/${unordered.reference.recordId}?station=JFK&namespace=${unordered.reference.namespace}&contextId=${unordered.reference.contextId}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.movement.source.ordering, "none");
    assert.equal(detail.body.movement.source.observedAt, null);
    assert.equal((await x.c.request(`${x.root}/station-board/flights/${unordered.reference.recordId}?station=JFK&namespace=${ordered.reference.namespace}&contextId=${unordered.reference.contextId}`)).status, 404);
    const arrivals = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-10-04&direction=arrivals`);
    assert.equal(arrivals.body.coverage.state, "unknown");
    assert.ok(arrivals.body.coverage.bindings.every((binding: any) => binding.direction === "arrivals" && binding.state === "unknown"));
    assert.deepEqual((await inventory.control()).effects, []);
    assert.deepEqual((await x.control()).effects, []);
  } finally { await x.dispose(); await inventory.close(); }
});

test("explicit inbound collection exposes gate movements to destination employees while origin passenger data and writes stay denied", async () => {
  const x = await sourceLab({ capabilities: ["flight.read", "passenger.read", "flight.setGate", "operation.lookup"], stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "complete", arrivals: "complete" } } } } as any);
  try {
    await x.control({ record: { externalId: "BOS-JFK-20261004", kind: "flightLeg", airline: "LAB", station: "BOS", revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { operatingCarrier: "LAB", operatingFlightNumber: "701", displayFlight: "LAB701", originDate: "2026-10-04", departureStation: "BOS", arrivalStation: "JFK", scheduledDeparture: "2026-10-04T12:00:00.000Z", scheduledArrival: "2026-10-04T13:00:00.000Z", estimatedArrival: "2026-10-04T13:10:00.000Z", actualDeparture: "2026-10-04T12:05:00.000Z", actualArrival: "2026-10-04T13:12:00.000Z", actualTakeoff: "2026-10-04T12:15:00.000Z", actualLanding: "2026-10-04T13:04:00.000Z", gate: "C4", arrivalGate: "B7", bookedCount: 88, boardedCount: 80 } } });
    await x.control({ record: { externalId: "origin-private-passenger", kind: "passenger", airline: "LAB", station: "BOS", revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { givenName: "Private", familyName: "Origin" } } });
    await x.create();
    const employee = await x.h.client(), employeeId = (await employee.request("/session")).body.actorId;
    assert.equal((await x.c.request(`/platform/tenants/${x.tenant.id}/memberships`, { actorId: employeeId, role: "member" })).status, 201);
    assert.equal((await x.c.request(`${x.root}/grants`, { actorId: employeeId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read", "passenger.read", "flight.setGate", "operation.lookup"] })).status, 201);
    const response = await employee.request(`${x.root}/station-board?station=JFK&date=2026-10-04&direction=arrivals`);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const board = stationBoardEnvelopeSchema.parse(response.body);
    assert.equal(board.rows.length, 1);
    const row = board.rows[0]!;
    assert.equal(row.reference.externalId, "BOS-JFK-20261004");
    assert.equal(row.flight.departureStation, "BOS");
    assert.equal(row.movement.gate, "B7");
    assert.equal(row.movement.actual, "2026-10-04T13:12:00.000Z");
    assert.equal(row.movement.varianceMinutes, 12);
    assert.equal(row.movement.varianceBasis, "actual");
    assert.deepEqual(row.workflows, { gate: false, lobby: false });
    assert.equal(JSON.stringify(board).includes("bookedCount"), false);
    assert.equal(JSON.stringify(board).includes("Private"), false);
    const legacy = await employee.request(`${x.root}/snapshot`);
    assert.equal(JSON.stringify(legacy.body).includes("BOS-JFK-20261004"), false);
    assert.equal(JSON.stringify(legacy.body).includes("origin-private-passenger"), false);
    const detailPath = `${x.root}/station-board/flights/${row.reference.recordId}?station=JFK&namespace=${row.reference.namespace}&contextId=${row.reference.contextId}`;
    const detail = await employee.request(detailPath);
    assert.equal(detail.status, 200, JSON.stringify(detail.body));
    assert.equal(detail.body.runway.takeoff, "2026-10-04T12:15:00.000Z");
    assert.equal(detail.body.runway.landing, "2026-10-04T13:04:00.000Z");
    assert.equal(detail.body.movement.movement.actual, "2026-10-04T13:12:00.000Z");
    const command = await employee.request(`${x.root}/commands`, { operationId: randomUUID(), command: "setGate", recordId: row.reference.recordId, generation: board.generation, expectedRevision: 1, payload: { gate: "X1" } });
    assert.ok([403, 404].includes(command.status), JSON.stringify(command.body));
    assert.equal((await x.control()).effects.length, 0);
    assert.equal((await employee.request(`${x.root}/customer-schema/snapshot`)).status, 403);
    assert.equal((await x.c.request(`${x.root}/grants/${employeeId}`, undefined, { method: "DELETE" })).status, 200);
    assert.equal((await employee.request(detailPath)).status, 403);
    assert.equal((await employee.request(`${x.root}/station-board?station=JFK&date=2026-10-04`)).status, 403);
  } finally { await x.dispose(); }
});

test("a retained emulator membership can read destination movements after its origin grant is removed, while the complete passenger run remains denied", async () => {
  const h = await harness();
  try {
    const owner = await h.client(); await owner.staff();
    const tenant = (await owner.request("/platform/tenants", { name: "Station movement emulator" })).body;
    const workspace = (await owner.request(`/platform/tenants/${tenant.id}/workspaces`, { name: "Scoped training", mode: "demo", airlines: ["LAB"], stations: ["JFK", "BOS"] })).body;
    const root = `/platform/workspaces/${workspace.id}`, ownerId = (await owner.request("/session")).body.actorId;
    await owner.request(`${root}/grants`, { actorId: ownerId, role: "facilitator", airlines: ["LAB"], stations: ["JFK", "BOS"] });
    const run = await owner.request("/runs", { preset: "empty-lab", kind: "staff", workspaceId: workspace.id });
    assert.equal(run.status, 201, JSON.stringify(run.body)); owner.runId = run.body.runId;
    await owner.register();
    const preview = await owner.request(`/runs/${owner.runId}/flights/preview`, { flightNumber: "711", departureStation: "BOS", arrivalStation: "JFK", departureLocalDate: "2026-10-04", departureLocalTime: "15:00", durationMinutes: 70, gate: "C4", layoutId: "demo-narrowbody-120", profile: "small" });
    assert.equal(preview.status, 201, JSON.stringify(preview.body));
    assert.equal((await owner.command("addFlight", { previewId: preview.body.previewId })).body.outcome.status, "committed");
    const employee = await h.client(), employeeId = (await employee.request("/session")).body.actorId;
    await owner.request(`/platform/tenants/${tenant.id}/memberships`, { actorId: employeeId, role: "member" });
    await owner.request(`${root}/grants`, { actorId: employeeId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK", "BOS"] });
    const invitation = await owner.request(`/runs/${owner.runId}/invitations`, { role: "airport-agent" });
    assert.equal((await employee.request("/invitations/redeem", { token: invitation.body.token })).status, 200);
    await owner.request(`${root}/grants`, { actorId: employeeId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] });
    const board = await employee.request(`${root}/station-board?runId=${owner.runId}&station=JFK&date=2026-10-04&direction=arrivals`);
    assert.equal(board.status, 200, JSON.stringify(board.body));
    assert.equal(board.body.rows[0].flight.departureStation, "BOS");
    assert.equal(board.body.rows[0].reference.externalId, (await owner.snapshot()).state.flights[0]!.id);
    assert.deepEqual(board.body.rows[0].workflows, { gate: false, lobby: false });
    assert.equal((await employee.request(`/runs/${owner.runId}/snapshot`)).status, 403);
    const completion = await employee.request(`${root}/station-board/context?runId=${owner.runId}&station=JFK&contextId=${board.body.contextId}`);
    assert.equal(completion.status, 200, JSON.stringify(completion.body));
    assert.equal(completion.body.contextId, board.body.contextId);
    assert.equal(completion.body.runId, owner.runId);
    assert.equal((await employee.request(`${root}/station-board?runId=${owner.runId}&station=BOS&date=2026-10-04`)).status, 403);
  } finally { await h.dispose(); }
});

test("Station completion context rechecks selected movement access for empty and limited boards and rejects revoked or replaced contexts", async () => {
  const declaration = { stations: { JFK: { timeZone: "America/New_York", departures: "complete" as const, arrivals: "complete" as const } }, fields: ["scheduledDeparture", "gate"] as const };
  const x = await sourceLab({ capabilities: ["flight.read"], stationBoard: { ...declaration, fields: [...declaration.fields] } }, { profiles: (base) => [sourceProfile(base, { id: "completion-replacement", namespace: "completion-next", capabilities: ["flight.read"], stationBoard: { ...declaration, fields: [...declaration.fields] } })] });
  try {
    await x.create();
    const board = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-10-05&direction=departures`);
    assert.equal(board.status, 200, JSON.stringify(board.body));
    assert.equal(board.body.rows.length, 0);
    const check = (contextId: string, station = "JFK") => x.c.request(`${x.root}/station-board/context?station=${station}&contextId=${contextId}`);
    const initial = await check(board.body.contextId);
    assert.equal(initial.status, 200, JSON.stringify(initial.body));
    assert.deepEqual(initial.body, { contractVersion: 1, workspaceId: x.workspace.id, station: "JFK", contextId: board.body.contextId, generation: board.body.generation });
    assert.equal((await check(board.body.contextId, "ATL")).status, 403);
    const actorId = (await x.c.request("/session")).body.actorId;
    const grant = { actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"] };
    assert.equal((await x.c.request(`${x.root}/grants`, { ...grant, capabilities: [] })).status, 201);
    assert.equal((await x.c.request(`${x.root}/station-board?station=JFK&date=2026-10-05`)).status, 403);
    assert.equal((await check(board.body.contextId)).status, 403);
    assert.equal((await x.c.request(`${x.root}/grants`, { ...grant, capabilities: ["flight.read"] })).status, 201);
    assert.equal((await check(board.body.contextId)).status, 409, "An earlier grant context cannot become current through restoration.");
    const restored = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-10-04&direction=departures`);
    assert.equal(restored.status, 200);
    assert.equal(restored.body.rows.length, 1);
    assert.equal(restored.body.rows[0].flight.departureStation, null);
    assert.equal((await check(restored.body.contextId)).status, 200);
    const candidate = (await x.c.request(`${x.root}/connections`, { profileId: "completion-replacement" })).body;
    assert.equal((await x.c.request(`${x.root}/connections/${candidate.id}/sync`, {})).status, 200);
    const comparison = (await x.c.request(`${x.root}/connections/${candidate.id}/comparison`)).body;
    assert.equal((await x.c.request(`${x.root}/connections/${candidate.id}/activate`, { capabilities: ["flight.read"], replace: true, reviewFingerprint: comparison.reviewFingerprint })).status, 200);
    assert.equal((await check(restored.body.contextId)).status, 409);
    const replacement = await x.c.request(`${x.root}/station-board?station=JFK&date=2026-10-04&direction=departures`);
    assert.equal(replacement.body.rows[0].source.namespace, "completion-next");
    assert.equal((await check(replacement.body.contextId)).status, 200);
  } finally { await x.dispose(); }
});
