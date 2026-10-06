import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "./helpers.js";
import { sourceLab, sourceProfile, provisionSource } from "../support/source-lab.js";
import { snapshotProvider } from "../support/snapshot-provider.js";
import { randomUUID } from "node:crypto";
import { stationBoardEnvelopeSchema } from "../../packages/contracts/src/station-board.js";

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
    assert.equal((await employee.request(`${root}/station-board?runId=${owner.runId}&station=BOS&date=2026-10-04`)).status, 403);
  } finally { await h.dispose(); }
});
