import { test } from "node:test";
import assert from "node:assert/strict";
import { snapshotSchema, operatingRunsSchema, productModuleAdmissionSchema, receiptSchema, journalEventSchema, flightPreviewReplySchema, FULL_RUN_READ_CAPABILITIES } from "@airline/contracts";
import { nativeDeskFixture, rolloutProvider, labRolloutProvider } from "../support/product-desk-fixture.js";
import type { ProductPlatformConfig } from "../../apps/service/src/product-platform.js";
import { randomUUID } from "node:crypto";
import { ProductClient } from "../support/product-identity.js";
import { DatabaseSync } from "node:sqlite";
import { createOperationalTransport, OperationalContext } from "@airline/operational-client";
import { OperatingRuntime } from "../../apps/platform-ui/src/runtime/operating-runtime.js";
import { OriginalOperations } from "../../apps/platform-ui/src/runtime/originals.js";
import { testOrigin } from "./helpers.js";
import { setTimeout as delay } from "node:timers/promises";
import { request as httpRequest } from "node:http";

const operating = "/api/v1/app/operations";
const labRuns = operating + "/lab/runs";

test("Native Empty Lab hands its first exact flight station and date to the one selection without replacing later search intent", async t => {
  const { client, headers, workspaceId, tenantId, actorId } = await nativeDeskFixture(t, [], labRolloutProvider);
  const created = await client.request(labRuns, { workspaceId, preset: "empty-lab", kind: "staff" }, { headers }); assert.equal(created.status, 201);
  const empty = snapshotSchema.parse(created.body), runId = empty.runId, root = labRuns + "/" + runId;
  assert.deepEqual(empty.state.flights, []);
  const identity = new OperationalContext({ realm: "named", actorId, credentialReference: headers["X-CSRF-Token"], tenantId: null, workspaceId: null, runId: null, installationId: null, sourceGeneration: null, visibilityVersion: null, moduleId: null });
  t.after(() => identity.close());
  const requests: { method: string; path: string; body?: unknown }[] = [], values = new Map<string, string>(), storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  const transport = createOperationalTransport({ realm: "named", origin: client.base, csrfToken: () => headers["X-CSRF-Token"], fetch: async (url, init) => {
    requests.push({ method: init?.method ?? "GET", path: new URL(String(url)).pathname, ...(typeof init?.body === "string" ? { body: JSON.parse(init.body) } : {}) });
    return fetch(url, { ...init, headers: { ...init?.headers, Cookie: client.cookie, Origin: testOrigin } });
  } });
  const originals = new OriginalOperations({ realm: "named", actorId, transport, capture: () => identity.capture(), storage }), runtime = new OperatingRuntime({ scope: { ...identity.capture().context, workspaceId, tenantId }, transport, originals, storage });
  t.after(() => runtime.dispose()); runtime.pauseSubscription(true);
  const lab = runtime.forPurpose("lab"); await lab.refreshRuns(); await lab.attach(runId); await lab.register("lobby", "ORD");
  assert.equal(lab.snapshot().phase, "ready"); assert.equal(lab.selection, runtime.selection); assert.equal(runtime.selection.snapshot().draft.station, ""); assert.equal(runtime.selection.snapshot().draft.date, "");
  const input = { flightNumber: "410", departureStation: "ORD", arrivalStation: "JFK", departureLocalDate: "2026-10-05", departureLocalTime: "15:00", durationMinutes: 75, gate: "B20", layoutId: "demo-narrowbody-120", profile: "small" };
  const firstResponse = await client.request(root + "/flights/preview", input, { headers }); assert.equal(firstResponse.status, 201); const first = flightPreviewReplySchema.parse(firstResponse.body);
  const firstReceipt = await lab.command("addFlight", { previewId: first.id }); assert.equal(firstReceipt?.outcome.status, "committed");
  assert.equal(runtime.selection.snapshot().draft.station, first.input.departureStation); assert.equal(runtime.selection.snapshot().draft.date, first.input.departureLocalDate); assert.equal(runtime.selection.snapshot().flightId, first.flight.id);
  assert.notEqual(runtime.selection.snapshot().draft.date, empty.clock.simulationTime.slice(0, 10));
  const firstSnapshot = lab.snapshot().view!.snapshot, reservation = first.records.reservations[0]!; runtime.selection.selectReservation(firstSnapshot, reservation.id);
  runtime.selection.updateDraft({ q: "Newer search survives a later exact flight", station: "BOS", date: "2026-10-07", kind: "pnr" }); runtime.selection.rememberScroll("home", { top: 279, left: 23 });
  const newer = structuredClone(runtime.selection.snapshot()), secondResponse = await client.request(root + "/flights/preview", { ...input, flightNumber: "411", departureLocalDate: "2026-10-06" }, { headers }); assert.equal(secondResponse.status, 201); const second = flightPreviewReplySchema.parse(secondResponse.body);
  assert.notEqual(second.id, first.id); const secondReceipt = await lab.command("addFlight", { previewId: second.id }); assert.equal(secondReceipt?.outcome.status, "committed");
  assert.deepEqual(runtime.selection.snapshot(), newer); assert.equal(lab.snapshot().view!.snapshot.state.flights.length, 2);
  await lab.refresh(); assert.deepEqual(runtime.selection.snapshot(), newer);
  const commands = requests.filter(request => request.method === "POST" && request.path === root + "/commands"); assert.equal(commands.length, 2); assert.equal(originals.snapshot().length, 2);
  for (const row of originals.snapshot()) {
    assert.equal(row.kind, "run-command"); assert.equal(row.actorId, actorId); assert.equal(row.runId, runId); assert.equal(row.workspaceId, workspaceId); assert.equal(row.envelope.command, "addFlight");
    const original = await client.request(operating + "/originals/runs/" + runId + "/operations/" + row.envelope.operationId); assert.equal(original.status, 200); assert.deepEqual(original.body.envelope, row.envelope); assert.deepEqual(original.body.receipt, row.receipt);
  }
  t.diagnostic(JSON.stringify({ runId, firstPreviewId: first.id, firstActualStation: first.input.departureStation, firstActualDate: first.input.departureLocalDate, initialSimulationDate: empty.clock.simulationTime.slice(0, 10), secondPreviewId: second.id, newerIntent: newer, commandRequests: commands, originalCount: originals.snapshot().length, oneSelectionOwner: lab.selection === runtime.selection, refreshPreservedIntent: true }));
});

test("Native Lab gate and bounded delay preserve the exact flight revision and refuse physical movement", async t => {
  const { client, headers, workspaceId } = await nativeDeskFixture(t, [], labRolloutProvider);
  const created = await client.request(labRuns, { workspaceId, preset: "normal", kind: "staff" }, { headers }); assert.equal(created.status, 201);
  const run = snapshotSchema.parse(created.body), root = labRuns + "/" + run.runId, registered = await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers }); assert.equal(registered.status, 201);
  const read = async () => { const response = await client.request(root + "/snapshot"); assert.equal(response.status, 200); return snapshotSchema.parse(response.body); }, before = await read(), initial = before.state.flights.find(row => row.id === "leg-102-20261004")!;
  const rejectedInputIds: string[] = [];
  for (const delayMinutes of [0, 181]) {
    const envelope = { operationId: randomUUID(), command: "changeGateAndDelay", workstationId: registered.body.workstationId, expected: { flightRevision: initial.revision }, payload: { flightLegId: initial.id, gate: "B18", delayMinutes } }, refused = await client.request(root + "/commands", envelope, { headers });
    assert.equal(refused.status, 400); assert.equal(refused.body.error.code, "INVALID_COMMAND"); assert.equal((await client.request(operating + "/originals/runs/" + run.runId + "/operations/" + envelope.operationId)).status, 404); rejectedInputIds.push(envelope.operationId);
  }
  assert.deepEqual(await read(), before);
  const committed: { envelope: Record<string, unknown>; receipt: unknown }[] = [];
  for (const [delayMinutes, gate] of [[1, "B18"], [180, "B20"]] as const) {
    const current = await read(), previous = current.state.flights.find(row => row.id === initial.id)!, envelope = { operationId: randomUUID(), command: "changeGateAndDelay", workstationId: registered.body.workstationId, expected: { flightRevision: previous.revision }, payload: { flightLegId: initial.id, gate, delayMinutes } };
    const response = await client.request(root + "/commands", envelope, { headers }); assert.equal(response.status, 200); const receipt = receiptSchema.parse(response.body); assert.equal(receipt.outcome.status, "committed");
    const updated = await read(), flight = updated.state.flights.find(row => row.id === initial.id)!;
    assert.equal(flight.gate, gate); assert.equal(flight.revision, previous.revision + 1); assert.equal(flight.mode, "paused"); assert.equal(Date.parse(flight.estimatedDeparture) - Date.parse(previous.estimatedDeparture), delayMinutes * 60000); assert.equal(Date.parse(flight.estimatedArrival) - Date.parse(previous.estimatedArrival), delayMinutes * 60000);
    assert.deepEqual(flight.readiness, { ...flight.readiness, gatePrepared: false, aircraftAcknowledged: false, readerAcknowledged: false }); assert.deepEqual(updated.state.flights.filter(row => row.id !== initial.id), current.state.flights.filter(row => row.id !== initial.id)); assert.deepEqual(updated.clock, before.clock);
    const original = await client.request(operating + "/originals/runs/" + run.runId + "/operations/" + envelope.operationId); assert.equal(original.status, 200); assert.deepEqual(original.body.envelope, envelope); assert.deepEqual(original.body.receipt, receipt); assert.deepEqual((await client.request(root + "/commands", envelope, { headers })).body, receipt); assert.deepEqual(await read(), updated);
    committed.push({ envelope, receipt });
  }
  const current = await read(), staleEnvelope = { operationId: randomUUID(), command: "changeGateAndDelay", workstationId: registered.body.workstationId, expected: { flightRevision: initial.revision }, payload: { flightLegId: initial.id, gate: "B22", delayMinutes: 15 } }, stale = await client.request(root + "/commands", staleEnvelope, { headers });
  assert.equal(stale.status, 409); assert.equal(stale.body.outcome.code, "STALE_CONTEXT"); assert.deepEqual(stale.body.changes.updates.map((update: { collection: string }) => update.collection), ["audit"]); assert.deepEqual(stale.body.changes.tombstones, []); assert.deepEqual((await read()).state.flights, current.state.flights); assert.deepEqual((await client.request(root + "/commands", staleEnvelope, { headers })).body, stale.body);
  const flight = current.state.flights.find(row => row.id === initial.id)!, movementEnvelope = { operationId: randomUUID(), command: "observeFlightMovement", workstationId: registered.body.workstationId, expected: { flightRevision: flight.revision }, payload: { flightLegId: flight.id, milestone: "gate-departure", observedAt: current.clock.simulationTime } };
  const movement = await client.request(root + "/commands", movementEnvelope, { headers }); assert.equal(movement.status, 200); assert.equal(movement.body.outcome.status, "committed");
  const moved = await read(), movedFlight = moved.state.flights.find(row => row.id === flight.id)!; assert.equal(movedFlight.actualDeparture, current.clock.simulationTime);
  const fencedEnvelope = { ...staleEnvelope, operationId: randomUUID(), expected: { flightRevision: movedFlight.revision } }, fenced = await client.request(root + "/commands", fencedEnvelope, { headers }); assert.equal(fenced.status, 422); assert.equal(fenced.body.outcome.code, "MOVEMENT_COMPLETE"); assert.deepEqual(fenced.body.changes.updates.map((update: { collection: string }) => update.collection), ["audit"]); assert.deepEqual(fenced.body.changes.tombstones, []);
  const final = await read(); assert.deepEqual(final.state.flights, moved.state.flights); assert.deepEqual(final.clock, before.clock);
  for (const [envelope, receipt] of [[staleEnvelope, stale.body], [fencedEnvelope, fenced.body]] as const) { const original = await client.request(operating + "/originals/runs/" + run.runId + "/operations/" + envelope.operationId); assert.equal(original.status, 200); assert.deepEqual(original.body.envelope, envelope); assert.deepEqual(original.body.receipt, receipt); }
  assert.deepEqual((await client.request(root + "/commands", fencedEnvelope, { headers })).body, fenced.body); assert.deepEqual(await read(), final);
  t.diagnostic(JSON.stringify({ runId: run.runId, selectedFlight: initial.id, exactBoundaries: [1, 180], rejectedInputIds, committed, stale: { envelope: staleEnvelope, receipt: stale.body }, movement: { envelope: movementEnvelope, receipt: movement.body }, fenced: { envelope: fencedEnvelope, receipt: fenced.body }, otherFlightsUnchanged: true, simulationClockUnchanged: true }));
});

test("Native Lab retains its original credential after an incomplete body and actual queued controls despite other valid named devices", async t => {
  let phase: "setup" | "body" | "queue" = "setup", evaluations = 0;
  let bodyAdmitted!: () => void, queueHeld!: () => void, secondAdmitted!: () => void, release!: () => void, request: ReturnType<typeof httpRequest> | undefined;
  const bodyReady = new Promise<void>(resolve => { bodyAdmitted = resolve; }), queueReady = new Promise<void>(resolve => { queueHeld = resolve; }), secondReady = new Promise<void>(resolve => { secondAdmitted = resolve; }), barrier = new Promise<void>(resolve => { release = resolve; });
  t.after(() => { release(); request?.destroy(); });
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = { ...labRolloutProvider, async resolveBooleanEvaluation(key, fallback) {
    if (key === "ui.lab") { evaluations++; if (phase === "body" && evaluations === 1) bodyAdmitted(); if (phase === "queue" && evaluations === 2) { queueHeld(); await barrier; } if (phase === "queue" && evaluations === 3) secondAdmitted(); }
    return { value: ["ui.lab", "ui.home", "ui.passenger-desk", "ui.workspace-admin"].includes(key) ? true : fallback, reason: "STATIC" };
  } };
  const { lab, client, headers, workspaceId, actorId } = await nativeDeskFixture(t, [], provider);
  const created = await client.request(labRuns, { workspaceId, preset: "normal", kind: "staff" }, { headers }); assert.equal(created.status, 201);
  const run = snapshotSchema.parse(created.body), root = labRuns + "/" + run.runId, registered = await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers }); assert.equal(registered.status, 201);
  const second = new ProductClient(client.base), current = new ProductClient(client.base); assert.equal((await second.login()).status, 200); assert.equal((await current.login()).status, 200);
  const secondHeaders = { "X-CSRF-Token": (await second.session()).body.csrfToken }, before = snapshotSchema.parse((await current.request(root + "/snapshot")).body);
  const database = new DatabaseSync(lab.databasePath, { readOnly: true }); t.after(() => database.close());
  const totals = () => ({ run: database.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,clock,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending,sequence FROM runs WHERE id=?").get(run.runId), receipts: database.prepare("SELECT COUNT(*) AS count FROM receipts WHERE actor_id=? AND run_id=?").get(actorId, run.runId)!.count, intents: database.prepare("SELECT COUNT(*) AS count FROM intents WHERE actor_id=? AND run_id=?").get(actorId, run.runId)!.count, journal: database.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(run.runId)!.count });
  const beforeStore = totals(), envelope = { operationId: randomUUID(), command: "resume", workstationId: registered.body.workstationId, expected: {}, payload: {} }, encoded = JSON.stringify(envelope);
  phase = "body"; evaluations = 0;
  const response = new Promise<number>((resolve, reject) => { request = httpRequest(client.base + root + "/commands", { method: "POST", signal: AbortSignal.timeout(5000), headers: { Cookie: client.cookie, Origin: testOrigin, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(encoded), ...headers } }, reply => { reply.resume(); reply.on("end", () => resolve(reply.statusCode!)); }); request.on("error", reject); request.write(encoded.slice(0, -1)); }); void response.catch(() => {});
  await bodyReady; assert.equal((await client.request("/api/auth/sign-out", {})).status, 200); assert.equal((await second.session()).status, 200); request!.end(encoded.slice(-1)); assert.equal(await response, 401); assert.deepEqual(totals(), beforeStore);
  phase = "queue"; evaluations = 0;
  const firstEnvelope = { ...envelope, operationId: randomUUID(), command: "pause" }, queuedEnvelope = { ...envelope, operationId: randomUUID() };
  const first = second.request(root + "/commands", firstEnvelope, { headers: secondHeaders }); await queueReady;
  const queued = second.request(root + "/commands", queuedEnvelope, { headers: secondHeaders }); await secondReady;
  assert.equal((await second.request("/api/auth/sign-out", {})).status, 200); assert.equal((await current.session()).status, 200); release(); const outcomes = await Promise.all([first, queued]); assert.deepEqual(outcomes.map(reply => reply.status), [401, 401]);
  for (const reply of outcomes) assert.equal(reply.body.error.code, "PRODUCT_SESSION_REQUIRED");
  phase = "setup"; assert.deepEqual(totals(), beforeStore); assert.deepEqual(snapshotSchema.parse((await current.request(root + "/snapshot")).body), before);
  for (const original of [envelope, firstEnvelope, queuedEnvelope]) assert.equal((await current.request(operating + "/originals/runs/" + run.runId + "/operations/" + original.operationId)).status, 404);
  t.diagnostic(JSON.stringify({ runId: run.runId, incompleteBody: { operationId: envelope.operationId, status: 401 }, queuedOriginals: [firstEnvelope.operationId, queuedEnvelope.operationId], queuedStatuses: outcomes.map(reply => reply.status), otherNamedDevicesStillValid: true, independentRunReceiptIntentJournalUnchanged: true, exactCurrentSnapshotUnchanged: true, freshOriginals: 0 }));
});

test("Native Lab current facilitator and departure grant changes fence incomplete bodies and admitted queued commands", async t => {
  let phase: "setup" | "body" | "queue" = "setup", evaluations = 0;
  let bodyAdmitted!: () => void, queueHeld!: () => void, secondAdmitted!: () => void, release!: () => void;
  const bodyReady = new Promise<void>(resolve => { bodyAdmitted = resolve; }), queueReady = new Promise<void>(resolve => { queueHeld = resolve; }), secondReady = new Promise<void>(resolve => { secondAdmitted = resolve; }), barrier = new Promise<void>(resolve => { release = resolve; }); t.after(() => release());
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = { ...labRolloutProvider, async resolveBooleanEvaluation(key, fallback) {
    if (key === "ui.lab") { evaluations++; if (phase === "body" && evaluations === 1) bodyAdmitted(); }
    return { value: ["ui.lab", "ui.home", "ui.passenger-desk", "ui.workspace-admin"].includes(key) ? true : fallback, reason: "STATIC" };
  } };
  const { client, headers, workspaceId, actorId } = await nativeDeskFixture(t, [], provider);
  const created = await client.request(labRuns, { workspaceId, preset: "normal", kind: "staff" }, { headers }); assert.equal(created.status, 201);
  const run = snapshotSchema.parse(created.body), root = labRuns + "/" + run.runId, compatibility = operating + "/runs/" + run.runId;
  // Hold only these exact HTTP originals inside the real command queue.
  // Scheduler callbacks and initial provider evaluations are not command admission witnesses.
  const { Authority } = await import("../../apps/service/src/authority.js");
  const { OperatingApplication } = await import("../../apps/service/src/operating-application.js");
  const { AsyncLocalStorage } = await import("node:async_hooks");
  const commandContext = new AsyncLocalStorage<string>(), queuedOperations = new Set<string>();
  const originalCommand = OperatingApplication.prototype.command;
  OperatingApplication.prototype.command = function(...args: Parameters<typeof originalCommand>) {
    return commandContext.run(args[2].operationId, () => originalCommand.apply(this, args));
  };
  const originalQueue = Authority.prototype.queue; let queueEntries = 0;
  Authority.prototype.queue = function<T>(runId: string, callback: () => Promise<T> | T): Promise<T> {
    const operationId = commandContext.getStore();
    const entry = phase === "queue" && runId === run.runId && operationId !== undefined && queuedOperations.has(operationId) ? ++queueEntries : 0;
    const result = originalQueue.call(this, runId, entry === 1 ? async () => { queueHeld(); await barrier; return callback(); } : callback) as Promise<T>;
    if (entry === 2) secondAdmitted();
    return result;
  };
  t.after(() => { Authority.prototype.queue = originalQueue; OperatingApplication.prototype.command = originalCommand; commandContext.disable(); });
  const registered = await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers }); assert.equal(registered.status, 201);
  const before = snapshotSchema.parse((await client.request(root + "/snapshot")).body), envelope = { operationId: randomUUID(), command: "resume", workstationId: registered.body.workstationId, expected: {}, payload: {} }, encoded = JSON.stringify(envelope);
  assert.deepEqual([...new Set(before.state.flights.map(flight => flight.departureStation))], ["JFK"]);
  const grantPath = operating + "/platform/workspaces/" + workspaceId + "/grants", stations = ["JFK", "ATL", "BOS", "ORD", "LAX"];
  async function grant(role: "facilitator" | "airport-agent", currentStations = stations) { const response = await client.request(grantPath, { actorId, role, airlines: ["LAB"], stations: currentStations }, { headers }); assert.equal(response.status, 201); }
  phase = "body"; evaluations = 0;
  let request!: ReturnType<typeof httpRequest>;
  const response = new Promise<number>((resolve, reject) => { request = httpRequest(client.base + root + "/commands", { method: "POST", signal: AbortSignal.timeout(5000), headers: { Cookie: client.cookie, Origin: testOrigin, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(encoded), ...headers } }, reply => { reply.resume(); reply.on("end", () => resolve(reply.statusCode!)); }); request.on("error", reject); request.write(encoded.slice(0, -1)); }); void response.catch(() => {}); t.after(() => request.destroy());
  await bodyReady; await grant("airport-agent"); request.end(encoded.slice(-1)); assert.equal(await response, 403);
  assert.equal((await client.request(`/api/v1/app/workspaces/${workspaceId}/modules/lab`)).status, 403);
  assert.deepEqual(snapshotSchema.parse((await client.request(compatibility + "/snapshot")).body), before, "Stored facilitator membership does not permit a changed current airport-agent grant to resume.");
  phase = "setup"; await grant("facilitator");
  assert.equal((await client.request(operating + "/originals/runs/" + run.runId + "/operations/" + envelope.operationId)).status, 404);
  phase = "queue"; evaluations = 0;
  const firstEnvelope = { ...envelope, operationId: randomUUID(), command: "pause" }, queuedEnvelope = { ...envelope, operationId: randomUUID() };
  queuedOperations.add(firstEnvelope.operationId); queuedOperations.add(queuedEnvelope.operationId);
  const first = client.request(root + "/commands", firstEnvelope, { headers }); await queueReady;
  const queued = client.request(root + "/commands", queuedEnvelope, { headers }); await secondReady;
  await grant("facilitator", ["ORD"]); release(); const outcomes = await Promise.all([first, queued]); assert.deepEqual(outcomes.map(reply => reply.status), [409, 409]);
  for (const reply of outcomes) assert.equal(reply.body.error.code, "VIEW_REPLACEMENT_REQUIRED");
  const narrowed = await client.request(root + "/snapshot"); assert.equal(narrowed.status, 403); assert.equal(narrowed.body.error.code, "OPERATIONAL_SCOPE_REQUIRED");
  phase = "setup"; await grant("facilitator");
  for (const original of [firstEnvelope, queuedEnvelope]) assert.equal((await client.request(operating + "/originals/runs/" + run.runId + "/operations/" + original.operationId)).status, 404);
  assert.deepEqual(snapshotSchema.parse((await client.request(root + "/snapshot")).body), before);
  t.diagnostic(JSON.stringify({ runId: run.runId, currentRoleRefusal: { operationId: envelope.operationId, status: 403 }, currentDepartureScopeRefusals: [firstEnvelope.operationId, queuedEnvelope.operationId], queueStatuses: outcomes.map(reply => reply.status), queueCodes: outcomes.map(reply => reply.body.error.code), freshNarrowedSnapshot: { status: narrowed.status, code: narrowed.body.error.code }, freshOriginals: 0, stateClockCursorAuditUnchanged: true, realGrantWrites: true }));
});

test("Native Lab bounds three flights and revalidates the exact preview against current simulation time and run identity", async t => {
  const { lab, client, headers, workspaceId, configurationPath } = await nativeDeskFixture(t, [], labRolloutProvider);
  await lab.stop(); client.base = await lab.start({ schedulerIntervalMs: 20, productPlatform: { configurationPath, rolloutProvider: labRolloutProvider } });
  const collections = ["flights", "reservations", "passengers", "segments", "coupons", "passengerLegs", "boardingDocuments", "bags", "seats"] as const;
  async function create(preset: "normal" | "empty-lab") {
    const response = await client.request(labRuns, { workspaceId, preset, kind: "staff" }, { headers }); assert.equal(response.status, 201);
    const snapshot = snapshotSchema.parse(response.body), root = labRuns + "/" + snapshot.runId;
    const registered = await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers }); assert.equal(registered.status, 201);
    return { snapshot, root, workstationId: registered.body.workstationId as string };
  }
  const input = { flightNumber: "410", departureStation: "JFK", arrivalStation: "BOS", departureLocalDate: "2026-10-04", departureLocalTime: "15:00", durationMinutes: 75, gate: "B20", layoutId: "demo-narrowbody-120", profile: "small" };
  const empty = await create("empty-lab");
  const standardReply = await client.request(empty.root + "/flights/preview", { ...input, profile: "standard" }, { headers }); assert.equal(standardReply.status, 201);
  const standard = flightPreviewReplySchema.parse(standardReply.body);
  assert.deepEqual(standard.counts, { booked: 96, seatsAssigned: 80, accepted: 56, boarded: 0, bagsAccepted: 48, bagsLoaded: 0 });
  assert.equal(standard.records.passengers.length, 96); assert.equal(standard.records.seats.length, 120);
  const previews = [standard];
  for (const number of ["411", "412", "413"]) { const reply = await client.request(empty.root + "/flights/preview", { ...input, flightNumber: number }, { headers }); assert.equal(reply.status, 201); previews.push(flightPreviewReplySchema.parse(reply.body)); }
  for (const preview of previews.slice(0, 3)) {
    const envelope = { operationId: randomUUID(), command: "addFlight", workstationId: empty.workstationId, expected: {}, payload: { previewId: preview.id } };
    const reply = await client.request(empty.root + "/commands", envelope, { headers }); assert.equal(reply.status, 200); assert.equal(receiptSchema.parse(reply.body).outcome.status, "committed");
  }
  const full = snapshotSchema.parse((await client.request(empty.root + "/snapshot")).body);
  assert.equal(full.state.flights.length, 3);
  for (const collection of collections) assert.deepEqual(full.state[collection], previews.slice(0, 3).flatMap<unknown>(preview => preview.records[collection]), "Each committed collection is the union of exact reviewed records.");
  const fourthEnvelope = { operationId: randomUUID(), command: "addFlight", workstationId: empty.workstationId, expected: {}, payload: { previewId: previews[3]!.id } };
  const fourth = await client.request(empty.root + "/commands", fourthEnvelope, { headers }); assert.equal(fourth.status, 422); assert.equal(fourth.body.outcome.code, "FLIGHT_LIMIT_REACHED"); assert.deepEqual(fourth.body.changes, { updates: [], tombstones: [] });
  const deniedPreview = await client.request(empty.root + "/flights/preview", { ...input, flightNumber: "414" }, { headers }); assert.equal(deniedPreview.status, 422); assert.equal(deniedPreview.body.error.code, "FLIGHT_LIMIT_REACHED");
  const afterLimit = snapshotSchema.parse((await client.request(empty.root + "/snapshot")).body); for (const collection of collections) assert.deepEqual(afterLimit.state[collection], full.state[collection]);
  const other = await create("empty-lab"), wrongRunEnvelope = { ...fourthEnvelope, operationId: randomUUID(), workstationId: other.workstationId, payload: { previewId: standard.id } };
  const wrongRun = await client.request(other.root + "/commands", wrongRunEnvelope, { headers }); assert.equal(wrongRun.status, 422); assert.equal(wrongRun.body.outcome.code, "PREVIEW_NOT_FOUND");
  assert.equal(snapshotSchema.parse((await client.request(other.root + "/snapshot")).body).state.flights.length, 0);
  const timed = await create("empty-lab");
  assert.equal(timed.snapshot.clock.simulationTime, "2026-10-04T17:15:00Z");
  const anchorReply = await client.request(timed.root + "/flights/preview", { ...input, flightNumber: "414", departureLocalTime: "14:00" }, { headers }); assert.equal(anchorReply.status, 201);
  const anchor = flightPreviewReplySchema.parse(anchorReply.body), anchorEnvelope = { operationId: randomUUID(), command: "addFlight", workstationId: timed.workstationId, expected: {}, payload: { previewId: anchor.id } };
  const anchorCommit = await client.request(timed.root + "/commands", anchorEnvelope, { headers }); assert.equal(anchorCommit.status, 200); assert.equal(receiptSchema.parse(anchorCommit.body).outcome.status, "committed");
  const boundaryReply = await client.request(timed.root + "/flights/preview", { ...input, flightNumber: "415", departureLocalTime: "14:00" }, { headers }); assert.equal(boundaryReply.status, 201);
  const boundary = flightPreviewReplySchema.parse(boundaryReply.body); assert.equal(boundary.departureUtc, "2026-10-04T18:00:00.000Z");
  const advanceEnvelope = { operationId: randomUUID(), command: "advance", workstationId: timed.workstationId, expected: {}, payload: { flightLegId: anchor.flight.id, milestone: "boarding-open" } };
  const advance = await client.request(timed.root + "/commands", advanceEnvelope, { headers }); assert.equal(advance.status, 202);
  let advanceReceipt = receiptSchema.parse(advance.body);
  for (let attempt = 0; advanceReceipt.outcome.status === "pending" && attempt < 200; attempt++) { const original = await client.request(operating + "/originals/runs/" + timed.snapshot.runId + "/operations/" + advanceEnvelope.operationId); assert.equal(original.status, 200); assert.deepEqual(original.body.envelope, advanceEnvelope); advanceReceipt = receiptSchema.parse(original.body.receipt); if (advanceReceipt.outcome.status === "pending") await delay(10); }
  assert.equal(advanceReceipt.outcome.status, "committed");
  const advanced = snapshotSchema.parse((await client.request(timed.root + "/snapshot")).body); assert.equal(advanced.clock.simulationTime, "2026-10-04T17:30:00.000Z");
  const staleEnvelope = { operationId: randomUUID(), command: "addFlight", workstationId: timed.workstationId, expected: {}, payload: { previewId: boundary.id } };
  const stale = await client.request(timed.root + "/commands", staleEnvelope, { headers }); assert.equal(stale.status, 422); assert.equal(stale.body.outcome.code, "DEPARTURE_TOO_SOON"); assert.deepEqual(stale.body.changes, { updates: [], tombstones: [] });
  const afterTime = snapshotSchema.parse((await client.request(timed.root + "/snapshot")).body); for (const collection of collections) assert.deepEqual(afterTime.state[collection], advanced.state[collection]); assert.deepEqual(afterTime.clock, advanced.clock);
  const original = await client.request(operating + "/originals/runs/" + timed.snapshot.runId + "/operations/" + staleEnvelope.operationId); assert.equal(original.status, 200); assert.deepEqual(original.body.envelope, staleEnvelope); assert.deepEqual(original.body.receipt, stale.body);
  assert.deepEqual((await client.request(timed.root + "/commands", staleEnvelope, { headers })).body, stale.body);
  t.diagnostic(JSON.stringify({ fullRunId: empty.snapshot.runId, exactReviewedFlights: 3, standardProfile: standard.counts, fourthRefused: "FLIGHT_LIMIT_REACHED", foreignRunRefused: "PREVIEW_NOT_FOUND", timedRunId: timed.snapshot.runId, actualCurrentTarget: advanced.clock.simulationTime, originallyValidBoundary: boundary.departureUtc, commitRefused: "DEPARTURE_TOO_SOON", rejectedOriginal: staleEnvelope.operationId, additionalManifestEffects: 0 }));
});

test("Native Lab delays actual retained transactions for five real seconds while another named desk stays current", async t => {
  const deliveryRolloutProvider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    ...labRolloutProvider,
    async resolveBooleanEvaluation(key, fallback, context, logger) {
      return key === "ui.gate" ? { value: true, reason: "STATIC" } : labRolloutProvider.resolveBooleanEvaluation(key, fallback, context, logger);
    },
  };
  const { client, headers, workspaceId, accounts } = await nativeDeskFixture(t, [{ username: "lab08.delivery.agent", role: "airport-agent" }], deliveryRolloutProvider);
  const created = await client.request(labRuns, { workspaceId, preset: "normal", kind: "staff" }, { headers }); assert.equal(created.status, 201);
  const run = snapshotSchema.parse(created.body), root = labRuns + "/" + run.runId;
  const registered = await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers }); assert.equal(registered.status, 201);
  const invitation = await client.request(root + "/invitations", { role: "airport-agent" }, { headers }); assert.equal(invitation.status, 201);
  const peer = new ProductClient(client.base); assert.equal((await peer.login(accounts[0]!.username)).status, 200);
  const peerHeaders = { "X-CSRF-Token": (await peer.session()).body.csrfToken }, peerRoot = operating + "/runs/" + run.runId;
  const joined = await peer.request(operating + "/invitations/redeem", { token: invitation.body.token }, { headers: peerHeaders }); assert.equal(joined.status, 200);
  const peerRegistered = await peer.request(peerRoot + "/workstations", { mode: "gate", station: "JFK" }, { headers: peerHeaders }); assert.equal(peerRegistered.status, 201);
  const before = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  async function openStream(actor: ProductClient, path: string, workstationId: string) {
    const controller = new AbortController();
    const response = await fetch(actor.base + path + `/events?after=${before.cursor.sequence}&workstationId=${workstationId}`, { headers: { Cookie: actor.cookie, Origin: testOrigin }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) }); assert.equal(response.status, 200);
    const frames: { event: string; data: string; receivedAt: number }[] = [];
    const reader = response.body!.getReader();
    const reading = (async () => {
      let buffer = "";
      try { while (true) {
        const chunk = await reader.read(); if (chunk.done) return;
        buffer += new TextDecoder().decode(chunk.value, { stream: true });
        let end: number;
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          const rows = buffer.slice(0, end).split("\n"); buffer = buffer.slice(end + 2);
          const event = rows.find(row => row.startsWith("event:"))?.slice(6).trim();
          if (event) frames.push({ event, data: rows.filter(row => row.startsWith("data:")).map(row => row.slice(5).trim()).join("\n"), receivedAt: Date.now() });
        }
      } } catch (failure) { if (!controller.signal.aborted) throw failure; }
      finally { reader.releaseLock(); }
    })();
    const close = async () => { controller.abort(); await reading; }; t.after(close);
    return { frames, close };
  }
  const current = await openStream(client, root, registered.body.workstationId), lagged = await openStream(peer, peerRoot, peerRegistered.body.workstationId);
  const faultEnvelope = { operationId: randomUUID(), command: "delayLiveDelivery", workstationId: registered.body.workstationId, expected: {}, payload: { workstationId: peerRegistered.body.workstationId, delayMs: 5000 } };
  assert.equal((await client.request(root + "/commands", faultEnvelope, { headers })).status, 200);
  const passengerLeg = before.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!, seat = before.state.seats.find(row => row.flightLegId === passengerLeg.flightLegId && row.label === "20A")!;
  const envelope = { operationId: randomUUID(), command: "assignSeat", workstationId: registered.body.workstationId, expected: { passengerLegRevision: passengerLeg.revision, targetSeatRevision: seat.revision }, payload: { passengerLegId: passengerLeg.id, seat: seat.label } }, submittedAt = Date.now();
  const assigned = await client.request(operating + "/runs/" + run.runId + "/commands", envelope, { headers }); assert.equal(assigned.status, 200);
  const receipt = receiptSchema.parse(assigned.body); assert.equal(receipt.outcome.status, "committed");
  const transactions = (frames: typeof current.frames) => frames.filter(row => row.event === "transaction").map(row => ({ event: journalEventSchema.parse(JSON.parse(row.data)), receivedAt: row.receivedAt }));
  for (let attempt = 0; !transactions(current.frames).some(row => row.event.operationId === envelope.operationId) && attempt < 100; attempt++) await delay(20);
  assert.ok(transactions(current.frames).some(row => row.event.operationId === envelope.operationId), "The undelayed named desk receives the actual commit immediately.");
  assert.equal(transactions(lagged.frames).some(row => row.event.operationId === envelope.operationId), false);
  assert.ok(lagged.frames.some(row => row.event === "delivery.status" && row.data.includes('"delayMs":5000')));
  assert.equal(snapshotSchema.parse((await peer.request(peerRoot + "/snapshot")).body).state.passengerLegs.find(row => row.id === passengerLeg.id)?.seat, "20A", "The current authority commits independently of delivery lag.");
  await delay(Math.max(0, submittedAt + 4000 - Date.now()));
  assert.equal(transactions(lagged.frames).some(row => row.event.operationId === envelope.operationId), false, "The transaction remains unavailable before five real seconds elapse.");
  for (let attempt = 0; !transactions(lagged.frames).some(row => row.event.operationId === envelope.operationId) && attempt < 150; attempt++) await delay(20);
  const received = transactions(lagged.frames).find(row => row.event.operationId === envelope.operationId); assert.ok(received);
  assert.ok(received.receivedAt - Date.parse(received.event.wallTime) >= 5000);
  assert.deepEqual(transactions(lagged.frames).map(row => row.event), transactions(current.frames).map(row => row.event));
  assert.equal(transactions(lagged.frames).filter(row => row.event.operationId === envelope.operationId).length, 1);
  const restored = await client.request(root + "/delivery/restore", { workstationId: peerRegistered.body.workstationId }, { headers }); assert.equal(restored.status, 200);
  for (let attempt = 0; !lagged.frames.some(row => row.event === "delivery.status" && row.data.includes('"delayMs":0')) && attempt < 100; attempt++) await delay(20);
  assert.ok(lagged.frames.some(row => row.event === "delivery.status" && row.data.includes('"delayMs":0')));
  await current.close(); await lagged.close();
  t.diagnostic(JSON.stringify({ runId: run.runId, operationId: envelope.operationId, faultOriginal: faultEnvelope.operationId, defaultRealTime: true, elapsedFromCommittedWallTime: received.receivedAt - Date.parse(received.event.wallTime), actualDelayedTransactionOnce: true, otherNamedDeskCurrent: true, retainedOrderedTransactionsEqual: true, restoredDelay: 0 }));
});

test("Native Lab withdrawal before a completed body or queued dispatch produces no fresh original or simulator effect", async t => {
  let enabled = true, phase: "setup" | "body" | "queue" = "setup", evaluations = 0;
  let bodyAdmitted!: () => void, queueHeld!: () => void, secondAdmitted!: () => void, release!: () => void;
  const bodyReady = new Promise<void>(resolve => { bodyAdmitted = resolve; }), queueReady = new Promise<void>(resolve => { queueHeld = resolve; }), secondReady = new Promise<void>(resolve => { secondAdmitted = resolve; }), barrier = new Promise<void>(resolve => { release = resolve; }); t.after(() => release());
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = { ...rolloutProvider, async resolveBooleanEvaluation(key, value) {
    if (key === "ui.lab") { evaluations++; if (phase === "body" && evaluations === 1) bodyAdmitted(); if (phase === "queue" && evaluations === 2) { queueHeld(); await barrier; } if (phase === "queue" && evaluations === 3) secondAdmitted(); return { value: enabled, reason: "STATIC" }; }
    return { value: ["ui.home", "ui.passenger-desk", "ui.workspace-admin"].includes(key) ? true : value, reason: "STATIC" };
  } };
  const { client, headers, workspaceId } = await nativeDeskFixture(t, [], provider);
  const created = await client.request(labRuns, { workspaceId, preset: "normal", kind: "staff" }, { headers }); assert.equal(created.status, 201);
  const run = snapshotSchema.parse(created.body), root = labRuns + "/" + run.runId, compatibility = operating + "/runs/" + run.runId;
  const registered = await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers }); assert.equal(registered.status, 201);
  const before = snapshotSchema.parse((await client.request(root + "/snapshot")).body), envelope = { operationId: randomUUID(), command: "resume", workstationId: registered.body.workstationId, expected: {}, payload: {} }, encoded = JSON.stringify(envelope);
  phase = "body"; evaluations = 0;
  let request!: ReturnType<typeof httpRequest>;
  const response = new Promise<number>((resolve, reject) => { request = httpRequest(client.base + root + "/commands", { method: "POST", signal: AbortSignal.timeout(5000), headers: { Cookie: client.cookie, Origin: testOrigin, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(encoded), ...headers } }, reply => { reply.resume(); reply.on("end", () => resolve(reply.statusCode!)); }); request.on("error", reject); request.write(encoded.slice(0, -1)); }); void response.catch(() => undefined); t.after(() => request.destroy());
  await bodyReady; enabled = false; request.end(encoded.slice(-1)); assert.equal(await response, 404);
  assert.deepEqual(snapshotSchema.parse((await client.request(compatibility + "/snapshot")).body), before); assert.equal((await client.request(operating + "/originals/runs/" + run.runId + "/operations/" + envelope.operationId)).status, 404);
  enabled = true; phase = "queue"; evaluations = 0;
  const firstEnvelope = { ...envelope, operationId: randomUUID(), command: "pause" }, queuedEnvelope = { ...envelope, operationId: randomUUID() };
  const first = client.request(root + "/commands", firstEnvelope, { headers }); await queueReady;
  const queued = client.request(root + "/commands", queuedEnvelope, { headers }); await secondReady;
  enabled = false; release(); const outcomes = await Promise.all([first, queued]); assert.deepEqual(outcomes.map(reply => reply.status), [404, 404]);
  for (const original of [firstEnvelope, queuedEnvelope]) assert.equal((await client.request(operating + "/originals/runs/" + run.runId + "/operations/" + original.operationId)).status, 404);
  assert.deepEqual(snapshotSchema.parse((await client.request(compatibility + "/snapshot")).body), before);
  t.diagnostic(JSON.stringify({ runId: run.runId, incompleteBody: { operationId: envelope.operationId, status: 404 }, admittedThenQueued: [firstEnvelope.operationId, queuedEnvelope.operationId], queueStatuses: outcomes.map(reply => reply.status), freshOriginals: 0, simulationStateClockCursorAuditUnchanged: true }));
});

test("Native Lab clock milestones faults and export preserve exact current targets and physical output", async t => {
  const { lab, client, headers, workspaceId, configurationPath } = await nativeDeskFixture(t, [], labRolloutProvider);
  await lab.stop(); client.base = await lab.start({ schedulerIntervalMs: 20, productPlatform: { configurationPath, rolloutProvider: labRolloutProvider } });
  async function create() { const response = await client.request(labRuns, { workspaceId, preset: "normal", kind: "staff" }, { headers }); assert.equal(response.status, 201); const snapshot = snapshotSchema.parse(response.body), root = labRuns + "/" + snapshot.runId, registration = await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers }); assert.equal(registration.status, 201); return { snapshot, root, workstationId: registration.body.workstationId as string }; }
  async function command(run: Awaited<ReturnType<typeof create>>, name: string, payload: Record<string, unknown> = {}, expected: Record<string, number> = {}) {
    const envelope = { operationId: randomUUID(), command: name, workstationId: run.workstationId, expected, payload }, response = await client.request(run.root + "/commands", envelope, { headers });
    assert.ok(response.status === 200 || response.status === 202, JSON.stringify(response.body));
    let receipt = receiptSchema.parse(response.body);
    for (let attempt = 0; receipt.outcome.status === "pending" && attempt < 200; attempt++) { const original = await client.request(operating + "/originals/runs/" + run.snapshot.runId + "/operations/" + envelope.operationId); assert.equal(original.status, 200); assert.deepEqual(original.body.envelope, envelope); receipt = receiptSchema.parse(original.body.receipt); if (receipt.outcome.status === "pending") await delay(10); }
    assert.equal(receipt.outcome.status, "committed"); assert.equal(receipt.operationId, envelope.operationId);
    return { receipt, envelope, initialStatus: response.status };
  }
  const run = await create(), read = async () => { const response = await client.request(run.root + "/snapshot"); assert.equal(response.status, 200); return snapshotSchema.parse(response.body); };
  for (const speed of [1, 4, 8, 16]) { await command(run, "setSpeed", { speed }); assert.equal((await read()).clock.speed, speed); }
  await command(run, "resume"); assert.equal((await read()).clock.state, "running"); await command(run, "pause"); assert.equal((await read()).clock.state, "paused");
  const beforeOutput = await read(), leg = beforeOutput.state.passengerLegs.find(row => row.flightLegId === "leg-102-20261004" && row.accepted && row.boardingDocumentId)!, document = beforeOutput.state.boardingDocuments.find(row => row.id === leg.boardingDocumentId)!, workstation = beforeOutput.state.workstations.find(row => row.id === run.workstationId)!, printer = beforeOutput.state.devices.find(row => row.type === "passPrinter" && workstation.deviceIds.includes(row.id))!;
  assert.ok(printer);
  await command(run, "failNextOutput", { deviceId: printer.id });
  const outputEnvelope = { operationId: randomUUID(), command: "printDocument", workstationId: run.workstationId, expected: { documentRevision: document.revision }, payload: { documentId: document.id, documentKind: "pass", deviceId: printer.id } };
  const output = await client.request(operating + "/runs/" + run.snapshot.runId + "/commands", outputEnvelope, { headers }); assert.equal(output.status, 200);
  const job = receiptSchema.parse(output.body).changes.updates.flatMap(row => row.collection === "printJobs" ? [row.entity] : [])[0]!; assert.equal(job.state, "pending"); assert.equal(job.failurePlanned, true);
  let afterOutput = await read(); for (let attempt = 0; afterOutput.state.printJobs.find(row => row.id === job.id)?.state === "pending" && attempt < 100; attempt++) { await delay(20); afterOutput = await read(); }
  assert.equal(afterOutput.state.printJobs.find(row => row.id === job.id)?.state, "failed"); assert.equal(afterOutput.state.boardingDocuments.find(row => row.id === document.id)?.outputState, "failed"); assert.deepEqual(afterOutput.state.passengerLegs, beforeOutput.state.passengerLegs); assert.deepEqual(afterOutput.clock, beforeOutput.clock);
  const delivery = await command(run, "delayLiveDelivery", { workstationId: run.workstationId, delayMs: 5000 });
  async function stream(after: number, expected: RegExp) {
    const controller = new AbortController();
    const response = await fetch(client.base + run.root + `/events?after=${after}&workstationId=${run.workstationId}`, { headers: { Cookie: client.cookie, Origin: testOrigin }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]) }); assert.equal(response.status, 200);
    const reader = response.body!.getReader(); let text = "";
    try { while (!expected.test(text)) { const part = await reader.read(); assert.equal(part.done, false); text += new TextDecoder().decode(part.value); } return text; } finally { controller.abort(); await reader.cancel().catch(() => undefined); }
  }
  const delayed = await stream((await read()).cursor.sequence, /"delayMs":5000/); assert.match(delayed, /delivery.status/);
  const restored = await client.request(run.root + "/delivery/restore", { workstationId: run.workstationId }, { headers }); assert.equal(restored.status, 200);
  assert.match(await stream((await read()).cursor.sequence, /"delayMs":0/), /delivery.status/);
  await command(run, "expireHistory"); const historyRecovery = await stream(0, /resync.required/); assert.match(historyRecovery, /resync.required/);
  const step = await command(run, "step"); assert.equal(step.initialStatus, 202); assert.equal((await read()).clock.state, "paused");
  const milestones: { milestone: string; target: string; originalId: string; initialStatus: number }[] = [];
  for (const [milestone, target] of [["boarding-open", "2026-10-04T17:30:00.000Z"], ["check-in-close", "2026-10-04T17:30:00.000Z"], ["boarding-close", "2026-10-04T17:55:00.000Z"], ["closeout", "2026-10-04T17:55:00.000Z"]]) {
    const exact = await create(), advanced = await command(exact, "advance", { flightLegId: "leg-102-20261004", milestone }); assert.equal(advanced.initialStatus, 202); assert.equal(advanced.receipt.outcome.details?.target, target);
    const snapshot = snapshotSchema.parse((await client.request(exact.root + "/snapshot")).body); assert.equal(snapshot.clock.state, "paused"); assert.equal(snapshot.clock.simulationTime, target);
    assert.deepEqual((await client.request(exact.root + "/commands", advanced.envelope, { headers })).body, advanced.receipt);
    assert.deepEqual(snapshotSchema.parse((await client.request(exact.root + "/snapshot")).body), snapshot);
    milestones.push({ milestone, target, originalId: advanced.envelope.operationId, initialStatus: advanced.initialStatus });
  }
  const exportReply = await client.request(run.root + "/export"); assert.equal(exportReply.status, 200);
  assert.equal(exportReply.body.runId, run.snapshot.runId); assert.deepEqual(exportReply.body.initialState, run.snapshot.state); assert.deepEqual(exportReply.body.finalSnapshot, await read());
  for (const record of [delivery, step]) assert.equal(exportReply.body.commands.filter((row: { input: { operationId: string } }) => row.input.operationId === record.envelope.operationId).length, 1);
  assert.equal(JSON.stringify(exportReply.body).includes(client.cookie), false); assert.equal(JSON.stringify(exportReply.body).includes(headers["X-CSRF-Token"]), false);
  t.diagnostic(JSON.stringify({ runId: run.snapshot.runId, speeds: [1, 4, 8, 16], pausedPhysicalOutputFailedOnce: job.id, deliveryDelay: 5000, restoredDelay: 0, historyResync: true, stepOriginal: step.envelope.operationId, milestones, exactExport: true, exportedCredentials: false }));
});

test("Native Lab purpose retires held read bytes while preserving same-run intent and the one original owner", async t => {
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = { ...rolloutProvider, async resolveBooleanEvaluation(key, fallback) { return { value: ["ui.lab", "ui.home", "ui.passenger-desk", "ui.workspace-admin"].includes(key) ? true : fallback, reason: "STATIC" }; } };
  const { client, headers, workspaceId, tenantId, actorId } = await nativeDeskFixture(t, [], provider);
  const created = await client.request(labRuns, { workspaceId, preset: "normal", kind: "staff" }, { headers }); assert.equal(created.status, 201);
  const runId = snapshotSchema.parse(created.body).runId;
  const identity = new OperationalContext({ realm: "named", actorId, credentialReference: headers["X-CSRF-Token"], tenantId: null, workspaceId: null, runId: null, installationId: null, sourceGeneration: null, visibilityVersion: null, moduleId: null });
  let hold = false, release!: () => void, entered!: () => void;
  const barrier = new Promise<void>(resolve => { release = resolve; }), reached = new Promise<void>(resolve => { entered = resolve; }); t.after(() => release());
  const requests: { method: string; path: string }[] = [];
  const transport = createOperationalTransport({ realm: "named", origin: client.base, csrfToken: () => headers["X-CSRF-Token"], fetch: async (url, init) => {
    const path = new URL(String(url)).pathname; requests.push({ method: init?.method ?? "GET", path });
    const response = await fetch(url, { ...init, headers: { ...init?.headers, Cookie: client.cookie, Origin: testOrigin } });
    if (hold && path === labRuns + "/" + runId + "/snapshot") { hold = false; assert.equal(response.status, 200); snapshotSchema.parse(await response.clone().json()); entered(); await barrier; }
    return response;
  } });
  const values = new Map<string, string>(), storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  const originals = new OriginalOperations({ realm: "named", actorId, transport, capture: () => identity.capture(), storage });
  const runtime = new OperatingRuntime({ scope: { ...identity.capture().context, workspaceId, tenantId }, transport, originals, storage }); t.after(() => runtime.dispose()); runtime.pauseSubscription(true);
  const lab = runtime.forPurpose("lab"); assert.equal(runtime.forPurpose("lab"), lab); assert.equal(lab.selection, runtime.selection);
  await lab.refreshRuns(); await lab.attach(runId); assert.equal(lab.snapshot().phase, "ready");
  const original = await lab.command("pause"); assert.equal(original?.outcome.status, "committed"); assert.equal(originals.snapshot().length, 1);
  const before = lab.snapshot().view!.snapshot, reservation = before.state.reservations.find(row => row.locator === "D8RS5C")!;
  runtime.selection.selectReservation(before, reservation.id); runtime.selection.updateDraft({ q: "Newer same-run intent" }); runtime.selection.rememberScroll("home", { top: 271, left: 17 });
  let privateIntentRetired = 0, oldResourceRetired = 0;
  runtime.ownModuleState("passenger-desk", () => { privateIntentRetired++; });
  const old = lab.resource("lab"), oldLease = old.capture(); old.own(() => { oldResourceRetired++; });
  hold = true; const oldRefresh = lab.refresh(); await reached;
  const home = runtime.resource("home"); assert.equal(oldLease.isCurrent(), false); assert.equal(oldResourceRetired, 1); assert.equal(runtime.snapshot().view, null);
  await runtime.refreshRuns(); await runtime.attach(runId);
  const current = runtime.snapshot(); release(); assert.equal(await oldRefresh, false); assert.equal(runtime.snapshot(), current, "Held retired Lab bytes cannot replace the current Home projection.");
  assert.equal(runtime.selection.snapshot().draft.q, "Newer same-run intent"); assert.equal(runtime.selection.snapshot().reservationId, reservation.id); assert.deepEqual(runtime.selection.snapshot().scroll.home, { top: 271, left: 17 }); assert.equal(privateIntentRetired, 0);
  const retained = originals.snapshot()[0]!; assert.equal(retained.kind, "run-command"); assert.equal(retained.envelope.operationId, original!.operationId);
  const requestCount = requests.length; const recovered = await originals.resolve(retained); assert.equal(recovered?.operationId, original!.operationId);
  assert.deepEqual(requests.slice(requestCount), [{ method: "GET", path: operating + "/originals/runs/" + runId + "/operations/" + original!.operationId }]);
  home.dispose(); await lab.attach(runId); assert.equal(runtime.selection.snapshot().draft.q, "Newer same-run intent"); assert.equal(privateIntentRetired, 0);
  t.diagnostic(JSON.stringify({ runId, oldProtectedResponse: 200, oldReadRetired: true, oldResourceRetired, sameRunIntentPreserved: true, oneOriginalOwner: originals.snapshot().length, commands: requests.filter(row => row.method === "POST" && row.path.endsWith("/commands")), recoveryOnlyExactGet: true }));
});

test("Native Empty Lab commits its exact nine preview collections once and refuses expired wall-time originals", async t => {
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    ...rolloutProvider,
    async resolveBooleanEvaluation(key, fallback) { return { value: ["ui.lab", "ui.home", "ui.passenger-desk", "ui.workspace-admin"].includes(key) ? true : fallback, reason: "STATIC" }; },
  };
  const { lab, client, headers, workspaceId, configurationPath } = await nativeDeskFixture(t, [], provider);
  // The existing ServiceConfig.now seam is used only for this explicitly bounded wall-expiry case.
  let wallTime = Date.now();
  await lab.stop(); client.base = await lab.start({ now: () => wallTime, productPlatform: { configurationPath, rolloutProvider: provider } });
  const created = await client.request(labRuns, { workspaceId, preset: "empty-lab", kind: "staff" }, { headers });
  assert.equal(created.status, 201);
  const run = snapshotSchema.parse(created.body), root = labRuns + "/" + run.runId;
  assert.equal(run.state.flights.length, 0);
  const registered = await client.request(root + "/workstations", { mode: "lobby", station: "ORD" }, { headers });
  assert.equal(registered.status, 201);
  const input = { flightNumber: "410", departureStation: "ORD", arrivalStation: "JFK", departureLocalDate: "2026-10-04", departureLocalTime: "15:00", durationMinutes: 75, gate: "B20", layoutId: "demo-narrowbody-120", profile: "small" };
  const invalid: [Record<string, unknown>, string][] = [
    [{ ...input, departureStation: "JFK", departureLocalDate: "2026-11-01", departureLocalTime: "01:30" }, "AMBIGUOUS_LOCAL_TIME"],
    [{ ...input, departureStation: "JFK", departureLocalDate: "2027-03-14", departureLocalTime: "02:30" }, "NONEXISTENT_LOCAL_TIME"],
    [{ ...input, departureLocalDate: "2026-02-30" }, "PREVIEW_INVALID"],
    [{ ...input, departureLocalTime: "24:10" }, "PREVIEW_INVALID"],
    [{ ...input, departureStation: "JFK", arrivalStation: "JFK" }, "DIFFERENT_STATIONS_REQUIRED"],
    [{ ...input, layoutId: "missing-layout" }, "LAYOUT_NOT_FOUND"],
  ];
  for (const [invalidInput, code] of invalid) { const response = await client.request(root + "/flights/preview", invalidInput, { headers }); assert.equal(response.status, 422); assert.equal(response.body.error.code, code); }
  const reply = await client.request(root + "/flights/preview", input, { headers });
  assert.equal(reply.status, 201, JSON.stringify(reply.body));
  const reviewed = flightPreviewReplySchema.parse(reply.body);
  const collections = ["flights", "reservations", "passengers", "segments", "coupons", "passengerLegs", "boardingDocuments", "bags", "seats"] as const;
  assert.deepEqual(Object.keys(reviewed.records).sort(), [...collections].sort());
  assert.deepEqual(collections.map(key => reviewed.records[key].length), [1, 9, 18, 18, 18, 18, 6, 6, 120]);
  assert.deepEqual(reviewed.counts, { booked: 18, seatsAssigned: 12, accepted: 6, boarded: 0, bagsAccepted: 6, bagsLoaded: 0 });
  assert.equal(reviewed.schedule.length, 12);
  assert.equal(reviewed.departureLocalTime, "2026-10-04T15:00");
  assert.equal(reviewed.departureUtc, "2026-10-04T20:00:00.000Z");
  assert.equal(reviewed.arrivalUtc, "2026-10-04T21:15:00.000Z");
  assert.equal(Date.parse(reviewed.expiresAt) - wallTime, 15 * 60000);
  assert.equal(reviewed.versions.generatorVersion, "curated-lab-add-flight-v3");
  const second = await client.request(root + "/flights/preview", { ...input, flightNumber: "411" }, { headers });
  assert.equal(second.status, 201);
  const outstanding = flightPreviewReplySchema.parse(second.body);
  assert.notEqual(outstanding.id, reviewed.id);
  for (const collection of collections) assert.ok(!outstanding.records[collection].some(row => reviewed.records[collection].some(first => first.id === row.id)), collection + " identities are isolated between outstanding previews.");
  assert.equal(snapshotSchema.parse((await client.request(root + "/snapshot")).body).state.flights.length, 0, "Preview insertion creates no operational manifest.");
  const envelope = { operationId: randomUUID(), command: "addFlight", workstationId: registered.body.workstationId, expected: {}, payload: { previewId: reviewed.previewId } };
  const armed = await client.request(root + "/commands", { ...envelope, operationId: randomUUID(), command: "loseNextReply", payload: { workstationId: registered.body.workstationId } }, { headers });
  assert.equal(armed.status, 200);
  await assert.rejects(client.request(root + "/commands", envelope, { headers }), /terminated|socket|fetch/i, "The real response is truncated after the exact addFlight effect.");
  const original = await client.request(operating + "/originals/runs/" + run.runId + "/operations/" + envelope.operationId);
  assert.equal(original.status, 200);
  assert.deepEqual(original.body.envelope, envelope);
  assert.equal(receiptSchema.parse(original.body.receipt).outcome.status, "committed");
  const committed = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  for (const key of collections) assert.deepEqual(committed.state[key], reviewed.records[key], "Committed " + key + " are the exact reviewed records.");
  const retry = await client.request(root + "/commands", envelope, { headers });
  assert.equal(retry.status, 200); assert.deepEqual(retry.body, original.body.receipt);
  for (const key of collections) assert.deepEqual(snapshotSchema.parse((await client.request(root + "/snapshot")).body).state[key], reviewed.records[key]);
  // Actual preview201 and exact collections precede advancing the bounded wall-expiry seam.
  wallTime = Date.parse(outstanding.expiresAt) + 1;
  const expiredEnvelope = { ...envelope, operationId: randomUUID(), payload: { previewId: outstanding.previewId } };
  const expired = await client.request(root + "/commands", expiredEnvelope, { headers });
  assert.equal(expired.status, 422); assert.equal(expired.body.outcome.code, "PREVIEW_EXPIRED");
  assert.equal(expired.body.outcome.status, "rejected"); assert.deepEqual(expired.body.changes, { updates: [], tombstones: [] });
  const afterExpiry = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  for (const key of collections) assert.deepEqual(afterExpiry.state[key], reviewed.records[key], "Expiry adds no " + key + " effects.");
  assert.deepEqual(afterExpiry.clock, committed.clock, "Wall expiry is independent of simulation time.");
  const recoveredExpired = await client.request(operating + "/originals/runs/" + run.runId + "/operations/" + expiredEnvelope.operationId);
  assert.equal(recoveredExpired.status, 200); assert.deepEqual(recoveredExpired.body.envelope, expiredEnvelope); assert.deepEqual(recoveredExpired.body.receipt, expired.body);
  assert.deepEqual((await client.request(root + "/commands", expiredEnvelope, { headers })).body, expired.body);
  const exported = await client.request(root + "/export"); assert.equal(exported.status, 200);
  assert.equal(exported.body.commands.filter((row: { input: { operationId: string } }) => row.input.operationId === envelope.operationId).length, 1);
  assert.equal(exported.body.commands.filter((row: { input: { operationId: string } }) => row.input.operationId === expiredEnvelope.operationId).length, 1);
  t.diagnostic(JSON.stringify({ proofKind: "deterministic AddFlight wall-expiry using existing ServiceConfig.now", runId: run.runId, exactCollections: collections, sizes: collections.map(key => reviewed.records[key].length), previewId: reviewed.id, committedOriginal: envelope, expiredOriginal: expiredEnvelope, exactLostReplyRecovery: true, expiryStatus: expired.status, expiryCode: expired.body.outcome.code, noAdditionalManifestEffects: true }));
});

test("explicit Native Lab discovery and creation remain admitted when Home and Passenger are withdrawn", async t => {
  let operatingEnabled = true;
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    ...rolloutProvider,
    async resolveBooleanEvaluation(key, fallback) {
      return { value: key === "ui.lab" || key === "ui.workspace-admin" ? true
        : key === "ui.home" || key === "ui.passenger-desk" ? operatingEnabled : fallback, reason: "STATIC" };
    },
  };
  const { client, headers, workspaceId } = await nativeDeskFixture(t, [], provider);
  const available = await client.request(labRuns + "?workspaceId=" + workspaceId);
  assert.equal(available.status, 200, "The explicit Native Lab discovery route must be available to its eligible named facilitator.");
  assert.deepEqual(operatingRunsSchema.parse(available.body).runs, []);
  operatingEnabled = false;
  const admission = await client.request(`/api/v1/app/workspaces/${workspaceId}/modules/lab`);
  assert.equal(admission.status, 200, JSON.stringify(admission.body));
  assert.equal(productModuleAdmissionSchema.parse(admission.body).module.status, "ready");
  assert.equal((await client.request(operating + "/runs?workspaceId=" + workspaceId)).status, 404,
    "Compatibility run discovery retains its existing Home/Passenger purpose; Lab is not a fallback.");
  const created = await client.request(labRuns, { workspaceId, preset: "normal", kind: "staff" }, { headers });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const snapshot = snapshotSchema.parse(created.body);
  assert.equal(snapshot.clock.state, "paused");
  assert.equal(snapshot.run.preset, "normal");
  assert.equal(snapshot.run.kind, "staff");
  const listed = await client.request(labRuns + "?workspaceId=" + workspaceId);
  assert.equal(listed.status, 200);
  assert.deepEqual(operatingRunsSchema.parse(listed.body).runs.map(run => [run.runId, run.role, run.status]),
    [[snapshot.runId, "facilitator", "active"]]);
  assert.equal((await client.request(operating + "/runs/" + snapshot.runId + "/snapshot")).status, 404);
  assert.equal((await client.request(labRuns + "/" + snapshot.runId + "/snapshot")).status, 200);
  assert.equal((await client.request("/api/v1/runs/" + snapshot.runId + "/snapshot")).status, 401,
    "Named Lab creation supplies no compatibility demo credential.");
  t.diagnostic(JSON.stringify({ workspaceId, runId: snapshot.runId, labPurpose: true, homeAndPassengerWithdrawn: true, compatibilityReadStatus: 404 }));
});

test("Native Lab preserves all four paused presets and explicit facilitator, whole-read and workspace-mode limits", async t => {
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    ...rolloutProvider,
    async resolveBooleanEvaluation(key, fallback) { return { value: ["ui.lab", "ui.home", "ui.passenger-desk", "ui.workspace-admin"].includes(key) ? true : fallback, reason: "STATIC" }; },
  };
  const { client, headers, workspaceId, tenantId, actorId } = await nativeDeskFixture(t, [], provider);
  const createdRuns: string[] = [];
  for (const preset of ["normal", "core-recovery", "station-operations", "empty-lab"] as const) {
    const response = await client.request(labRuns, { workspaceId, preset, kind: "staff" }, { headers });
    assert.equal(response.status, 201, preset + ": " + JSON.stringify(response.body));
    const run = snapshotSchema.parse(response.body);
    assert.equal(run.run.preset, preset);
    assert.equal(run.clock.state, "paused");
    assert.equal(run.run.kind, "staff");
    if (preset === "empty-lab") assert.equal(run.state.flights.length, 0);
    createdRuns.push(run.runId);
  }
  assert.equal(new Set(createdRuns).size, 4);
  assert.equal((await client.request(labRuns, { workspaceId, preset: "normal", kind: "visitor" }, { headers })).status, 403, "Named creation never becomes private Visitor or demo staff entry.");
  const root = labRuns + "/" + createdRuns[0], registered = await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers });
  assert.equal(registered.status, 201);
  const before = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  const grant = (role: string, capabilities?: readonly string[]) => client.request(operating + "/platform/workspaces/" + workspaceId + "/grants", {
    actorId, role, airlines: ["LAB"], stations: ["JFK", "ATL", "BOS", "ORD", "LAX"], ...(capabilities ? { capabilities } : {}),
  }, { headers });
  const deniedOperations: string[] = [];
  for (const role of ["observer", "airport-agent", "administrator"]) {
    assert.equal((await grant(role)).status, 201);
    assert.equal((await client.request(`/api/v1/app/workspaces/${workspaceId}/modules/lab`)).status, 403, role);
    const envelope = { operationId: randomUUID(), command: "resume", workstationId: registered.body.workstationId, expected: {}, payload: {} };
    assert.equal((await client.request(root + "/commands", envelope, { headers })).status, 403, "Stored facilitator membership cannot elevate current " + role + " authority.");
    deniedOperations.push(envelope.operationId);
  }
  for (const missing of FULL_RUN_READ_CAPABILITIES) {
    assert.equal((await grant("facilitator", FULL_RUN_READ_CAPABILITIES.filter(capability => capability !== missing))).status, 201);
    assert.equal((await client.request(`/api/v1/app/workspaces/${workspaceId}/modules/lab`)).status, 403, missing);
    assert.equal((await client.request(root + "/snapshot")).status, 403, "A movement-only or incomplete read grant cannot expose a full Lab snapshot.");
  }
  assert.equal((await grant("facilitator", [])).status, 201);
  assert.equal((await client.request(root + "/snapshot")).status, 403, "An explicitly empty capability list grants no reads.");
  assert.equal((await grant("facilitator")).status, 201);
  assert.deepEqual(snapshotSchema.parse((await client.request(root + "/snapshot")).body), before);
  for (const operationId of deniedOperations) assert.equal((await client.request(operating + "/originals/runs/" + createdRuns[0] + "/operations/" + operationId)).status, 404);
  const connected = await client.request(operating + "/platform/tenants/" + tenantId + "/workspaces", { name: "Lab08 connected observations", mode: "connected", airlines: ["LAB"], stations: ["JFK"] }, { headers });
  assert.equal(connected.status, 201);
  assert.equal((await client.request(operating + "/platform/workspaces/" + connected.body.id + "/grants", { actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"] }, { headers })).status, 201);
  assert.equal((await client.request(`/api/v1/app/workspaces/${connected.body.id}/modules/lab`)).status, 403);
  assert.equal((await client.request(labRuns, { workspaceId: connected.body.id, preset: "empty-lab", kind: "staff" }, { headers })).status, 403);
  t.diagnostic(JSON.stringify({ presets: ["normal", "core-recovery", "station-operations", "empty-lab"], distinctRunIds: createdRuns, deniedCurrentRoles: ["observer", "airport-agent", "administrator"], wholeReadLimits: FULL_RUN_READ_CAPABILITIES, emptyCapabilitySetDenied: true, connectedLabDenied: true, rejectedOriginalsAbsent: deniedOperations }));
});

test("Native Lab refuses an out-of-scope proposed flight before storing or delivering its exact preview", async t => {
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    ...rolloutProvider,
    async resolveBooleanEvaluation(key, fallback) { return { value: ["ui.lab", "ui.home", "ui.passenger-desk", "ui.workspace-admin"].includes(key) ? true : fallback, reason: "STATIC" }; },
  };
  const { lab, client, headers, workspaceId, actorId } = await nativeDeskFixture(t, [], provider);
  const created = await client.request(labRuns, { workspaceId, preset: "empty-lab", kind: "staff" }, { headers });
  assert.equal(created.status, 201);
  const run = snapshotSchema.parse(created.body), root = labRuns + "/" + run.runId;
  assert.equal((await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers })).status, 201);
  const narrowed = await client.request(operating + "/platform/workspaces/" + workspaceId + "/grants", { actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"] }, { headers });
  assert.equal(narrowed.status, 201);
  assert.equal((await client.request(root + "/context")).status, 200, "The original Empty Lab remains within the narrowed grant.");
  const input = { flightNumber: "410", departureStation: "BOS", arrivalStation: "JFK", departureLocalDate: "2026-10-04", departureLocalTime: "15:00", durationMinutes: 75, gate: "C10", layoutId: "demo-narrowbody-120", profile: "small" };
  const before = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  const database = new DatabaseSync(lab.databasePath, { readOnly: true });
  t.after(() => database.close());
  const count = () => database.prepare("SELECT COUNT(*) AS count FROM previews WHERE run_id=?").get(run.runId)!.count;
  assert.equal(count(), 0, "Only the owned synthetic fixture preview rows are inspected.");
  const refused = await client.request(root + "/flights/preview", input, { headers });
  assert.equal(refused.status, 403, "Generated proposed-leg departure scope must be checked before exact preview insertion or protected delivery.");
  assert.equal(refused.body.error.code, "OPERATIONAL_SCOPE_REQUIRED");
  assert.equal(refused.body.records, undefined);
  assert.equal(count(), 0);
  assert.deepEqual(snapshotSchema.parse((await client.request(root + "/snapshot")).body), before);
  const permitted = await client.request(root + "/flights/preview", { ...input, departureStation: "JFK", arrivalStation: "BOS" }, { headers });
  assert.equal(permitted.status, 201);
  assert.equal(permitted.body.records.flights[0].departureStation, "JFK");
  assert.equal(count(), 1);
  t.diagnostic(JSON.stringify({ runId: run.runId, narrowedDepartureScope: ["JFK"], proposedDeparture: "BOS", refusedStatus: refused.status, refusedPreviewRows: 0, permittedDeparture: "JFK", permittedPreviewRows: 1 }));
});

test("Native Lab lists actual run members and revokes the exact invited actor without elevating its role", async t => {
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    ...rolloutProvider,
    async resolveBooleanEvaluation(key, fallback) { return { value: ["ui.lab", "ui.home", "ui.passenger-desk", "ui.workspace-admin"].includes(key) ? true : fallback, reason: "STATIC" }; },
  };
  const { client, headers, workspaceId, actorId, accounts } = await nativeDeskFixture(t, [
    { username: "lab08.member.agent", role: "airport-agent" },
    { username: "lab08.member.observer", role: "observer" },
  ], provider);
  const created = await client.request(labRuns, { workspaceId, preset: "normal", kind: "staff" }, { headers });
  assert.equal(created.status, 201);
  const run = snapshotSchema.parse(created.body), root = labRuns + "/" + run.runId;
  const peers: { client: ProductClient; actorId: string; role: "airport-agent" | "observer"; headers: Record<string, string> }[] = [];
  for (const account of accounts) {
    const invitation = await client.request(root + "/invitations", { role: account.role }, { headers });
    assert.equal(invitation.status, 201);
    const peer = new ProductClient(client.base);
    assert.equal((await peer.login(account.username)).status, 200);
    const peerHeaders = { "X-CSRF-Token": (await peer.session()).body.csrfToken };
    const joined = await peer.request(operating + "/invitations/redeem", { token: invitation.body.token }, { headers: peerHeaders });
    assert.equal(joined.status, 200);
    assert.equal(joined.body.runId, run.runId);
    assert.equal(joined.body.role, account.role);
    assert.equal((await peer.request(operating + "/invitations/redeem", { token: invitation.body.token }, { headers: peerHeaders })).status, 422, "The invitation is single-use.");
    assert.equal((await peer.request(root + "/snapshot")).status, 403, "A Lab URL cannot elevate an invited agent or observer to facilitator.");
    assert.equal((await peer.request(operating + "/runs/" + run.runId + "/snapshot")).status, 200);
    peers.push({ client: peer, actorId: account.actorId, role: account.role, headers: peerHeaders });
  }
  const memberReply = await client.request(root + "/memberships");
  assert.equal(memberReply.status, 200, "A facilitator needs actual current-run membership rows for the migrated revoke control.");
  assert.equal(memberReply.body.runId, run.runId);
  assert.equal(memberReply.body.workspaceId, workspaceId);
  const expected = [{ actorId, role: "facilitator", revoked: false }, ...peers.map(peer => ({ actorId: peer.actorId, role: peer.role, revoked: false }))];
  const sorted = (rows: { actorId: string }[]) => [...rows].sort((a, b) => a.actorId.localeCompare(b.actorId));
  assert.deepEqual(sorted(memberReply.body.members), sorted(expected));
  assert.equal((await client.request(root + "/memberships/" + actorId, undefined, { method: "DELETE", headers })).status, 422);
  const observer = peers.find(peer => peer.role === "observer")!;
  assert.equal((await client.request(root + "/memberships/" + observer.actorId, undefined, { method: "DELETE", headers })).status, 200);
  assert.equal((await observer.client.request(operating + "/runs/" + run.runId + "/snapshot")).status, 403);
  const after = await client.request(root + "/memberships");
  assert.equal(after.status, 200);
  assert.deepEqual(sorted(after.body.members), sorted(expected.map(row => row.actorId === observer.actorId ? { ...row, revoked: true } : row)));
  const registered = await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers });
  assert.equal(registered.status, 201);
  const resetEnvelope = { operationId: randomUUID(), command: "reset", workstationId: registered.body.workstationId, expected: {}, payload: {} };
  const reset = await client.request(root + "/commands", resetEnvelope, { headers });
  assert.equal(reset.status, 200);
  const receipt = receiptSchema.parse(reset.body), replacementId = receipt.outcome.details?.replacementRunId;
  assert.equal(receipt.outcome.status, "committed");
  assert.equal(typeof replacementId, "string");
  assert.notEqual(replacementId, run.runId);
  assert.deepEqual((await client.request(root + "/commands", resetEnvelope, { headers })).body, reset.body, "An exact reset retry returns its original result on the old run.");
  const old = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  assert.equal(old.run.status, "replaced");
  assert.equal(old.run.replacementRunId, replacementId);
  const agent = peers.find(peer => peer.role === "airport-agent")!;
  assert.equal((await agent.client.request(operating + "/runs/" + replacementId + "/snapshot")).status, 403, "A peer never follows reset without explicit rejoin.");
  const rejoined = await agent.client.request(operating + "/runs/" + run.runId + "/rejoin", {}, { headers: agent.headers });
  assert.equal(rejoined.status, 200);
  assert.equal(rejoined.body.runId, replacementId);
  assert.equal(rejoined.body.role, "airport-agent");
  assert.equal(rejoined.body.snapshot.state.workstations.length, 0, "Rejoin copies neither registration nor reader authority.");
  const ownerRejoined = await client.request(root + "/rejoin", {}, { headers });
  assert.equal(ownerRejoined.status, 200);
  assert.equal(ownerRejoined.body.runId, replacementId);
  assert.equal(ownerRejoined.body.role, "facilitator");
  t.diagnostic(JSON.stringify({ runId: run.runId, members: expected, revokedActorId: observer.actorId, resetOperationId: resetEnvelope.operationId, replacementId, exactResetRetry: true, explicitAgentRejoin: true }));
});

test("Lab withdrawal fences privileged compatibility effects while Home create, recipient redemption and exact original recovery remain available", async t => {
  let labEnabled = true;
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    ...rolloutProvider,
    async resolveBooleanEvaluation(key, fallback) {
      return { value: key === "ui.lab" ? labEnabled
        : ["ui.home", "ui.passenger-desk", "ui.workspace-admin"].includes(key) ? true : fallback, reason: "STATIC" };
    },
  };
  const { client, headers, workspaceId } = await nativeDeskFixture(t, [{ username: "lab08.invited.observer", role: "observer" }], provider);
  const created = await client.request(labRuns, { workspaceId, preset: "normal", kind: "staff" }, { headers });
  assert.equal(created.status, 201);
  const run = snapshotSchema.parse(created.body), root = labRuns + "/" + run.runId, compatibility = operating + "/runs/" + run.runId;
  const registered = await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers });
  assert.equal(registered.status, 201);
  const envelope = { operationId: randomUUID(), command: "pause", workstationId: registered.body.workstationId, expected: {}, payload: {} };
  const committed = await client.request(root + "/commands", envelope, { headers });
  assert.equal(committed.status, 200);
  const invitation = await client.request(root + "/invitations", { role: "observer" }, { headers });
  assert.equal(invitation.status, 201);
  const before = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  const fresh = { ...envelope, operationId: randomUUID() };
  labEnabled = false;
  const denied = await client.request(compatibility + "/commands", fresh, { headers });
  assert.equal(denied.status, 404, "Withdrawing Lab must fence a privileged simulator command through its compatibility alias before effects.");
  assert.equal(denied.body.error.code, "MODULE_WITHDRAWN");
  assert.equal((await client.request(root + "/commands", fresh, { headers })).status, 404);
  const aliases: [string, unknown | undefined, RequestInit][] = [
    ["/export", undefined, {}],
    ["/invitations", { role: "observer" }, { headers }],
    ["/flights/preview", { flightNumber: "410", departureStation: "JFK", arrivalStation: "BOS", departureLocalDate: "2026-10-04", departureLocalTime: "15:00", durationMinutes: 75, gate: "B20", layoutId: "demo-narrowbody-120", profile: "small" }, { headers }],
    ["/delivery/restore", { workstationId: registered.body.workstationId }, { headers }],
    ["/memberships/another-actor", undefined, { method: "DELETE", headers }],
  ];
  for (const [route, input, options] of aliases) assert.equal((await client.request(compatibility + route, input, options)).status, 404, route);
  const after = await client.request(compatibility + "/snapshot");
  assert.equal(after.status, 200, "Ordinary Home reads remain admitted with Lab disabled.");
  assert.deepEqual(snapshotSchema.parse(after.body), before, "Denied aliases produce no state, clock, cursor or audit effect.");
  const recovered = await client.request(operating + "/originals/runs/" + run.runId + "/operations/" + envelope.operationId);
  assert.equal(recovered.status, 200);
  assert.deepEqual(recovered.body.envelope, envelope);
  assert.deepEqual(recovered.body.receipt, committed.body);
  assert.equal((await client.request(operating + "/originals/runs/" + run.runId + "/operations/" + fresh.operationId)).status, 404);
  const ordinaryCreate = await client.request(operating + "/runs", { workspaceId, preset: "core-recovery", kind: "staff" }, { headers });
  assert.equal(ordinaryCreate.status, 201, "Accepted Home run creation is independent of Lab rollout.");
  const recipient = new ProductClient(client.base);
  assert.equal((await recipient.login("lab08.invited.observer")).status, 200);
  const recipientHeaders = { "X-CSRF-Token": (await recipient.session()).body.csrfToken };
  const joined = await recipient.request(operating + "/invitations/redeem", { token: invitation.body.token }, { headers: recipientHeaders });
  assert.equal(joined.status, 200, "Recipient redemption requires Home and its actual role; it requires no facilitator Lab purpose.");
  assert.equal(joined.body.runId, run.runId);
  assert.equal(joined.body.role, "observer");
  assert.equal((await recipient.request(`/api/v1/app/workspaces/${workspaceId}/modules/lab`)).status, 403);
  t.diagnostic(JSON.stringify({ runId: run.runId, deniedOriginal: fresh.operationId, recoveredOriginal: envelope.operationId, deniedAliases: aliases.map(([route]) => route), homeCreation: 201, observerRedemption: 200 }));
});

test("Native run invitations preserve their exact fifteen minute wall expiry without advancing simulation or joining an expired member", async t => {
  let wallTime = Date.now();
  const { lab, client, headers, workspaceId, actorId, accounts, configurationPath } = await nativeDeskFixture(t, [
    { username: "lab08.invitation.before_expiry", role: "airport-agent" },
    { username: "lab08.invitation.after_expiry", role: "observer" },
  ], labRolloutProvider);
  await lab.stop(); client.base = await lab.start({ now: () => wallTime, productPlatform: { configurationPath, rolloutProvider: labRolloutProvider } });
  const created = await client.request(labRuns, { workspaceId, preset: "normal", kind: "staff" }, { headers }); assert.equal(created.status, 201);
  const run = snapshotSchema.parse(created.body), root = labRuns + "/" + run.runId, peers: { client: ProductClient; actorId: string; role: "airport-agent" | "observer"; headers: Record<string, string>; invitation: { token: string; expiresAt: string; role: string; runId: string } }[] = [];
  for (const account of accounts) {
    const peer = new ProductClient(client.base); assert.equal((await peer.login(account.username)).status, 200); const peerHeaders = { "X-CSRF-Token": (await peer.session()).body.csrfToken };
    const invited = await client.request(root + "/invitations", { role: account.role }, { headers }); assert.equal(invited.status, 201);
    assert.equal(invited.body.runId, run.runId); assert.equal(invited.body.role, account.role); assert.equal(Date.parse(invited.body.expiresAt) - wallTime, 900_000);
    peers.push({ client: peer, actorId: account.actorId, role: account.role, headers: peerHeaders, invitation: invited.body });
  }
  const before = snapshotSchema.parse((await client.request(root + "/snapshot")).body), agent = peers.find(peer => peer.role === "airport-agent")!, observer = peers.find(peer => peer.role === "observer")!;
  const initialMembers = await client.request(root + "/memberships"); assert.equal(initialMembers.status, 200); assert.deepEqual(initialMembers.body.members, [{ actorId, role: "facilitator", revoked: false }]);
  wallTime = Date.parse(agent.invitation.expiresAt) - 1;
  const joined = await agent.client.request(operating + "/invitations/redeem", { token: agent.invitation.token }, { headers: agent.headers }); assert.equal(joined.status, 200); assert.equal(joined.body.runId, run.runId); assert.equal(joined.body.role, "airport-agent");
  const membersAfterJoin = await client.request(root + "/memberships"); assert.equal(membersAfterJoin.status, 200); assert.deepEqual(membersAfterJoin.body.members.toSorted((a: { actorId: string }, b: { actorId: string }) => a.actorId.localeCompare(b.actorId)), [{ actorId, role: "facilitator", revoked: false }, { actorId: agent.actorId, role: "airport-agent", revoked: false }].toSorted((a, b) => a.actorId.localeCompare(b.actorId)));
  const used = await agent.client.request(operating + "/invitations/redeem", { token: agent.invitation.token }, { headers: agent.headers }); assert.equal(used.status, 422); assert.equal(used.body.error.code, "INVITATION_INVALID");
  wallTime = Date.parse(observer.invitation.expiresAt) + 1;
  const expired = await observer.client.request(operating + "/invitations/redeem", { token: observer.invitation.token }, { headers: observer.headers }); assert.equal(expired.status, 422); assert.equal(expired.body.error.code, "INVITATION_INVALID");
  assert.deepEqual((await client.request(root + "/memberships")).body, membersAfterJoin.body); assert.equal((await observer.client.request(operating + "/runs/" + run.runId + "/snapshot")).status, 403);
  const final = snapshotSchema.parse((await client.request(root + "/snapshot")).body); assert.deepEqual(final, before);
  const exported = await client.request(root + "/export"); assert.equal(exported.status, 200); assert.deepEqual(exported.body.commands, []);
  t.diagnostic(JSON.stringify({ proofKind: "bounded invitation wall expiry using existing ServiceConfig.now; separate from real durable clock proof", runId: run.runId, invitations: peers.map(peer => ({ actorId: peer.actorId, role: peer.role, invitation: peer.invitation })), beforeExpiryStatus: joined.status, usedStatus: used.status, expiredStatus: expired.status, afterExpiryWallTime: wallTime, exactMembers: membersAfterJoin.body, unchangedSimulationSnapshot: true, exportedCommands: exported.body.commands }));
});
