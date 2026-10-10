import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { snapshotSchema } from "@airline/contracts";
import { nativeDeskFixture, rolloutProvider } from "../support/product-desk-fixture.js";
import type { ProductPlatformConfig } from "../../apps/service/src/product-platform.js";
import { createOperationalTransport, OperationalContext } from "@airline/operational-client";
import { OperatingRuntime, OriginalOperations } from "../../apps/platform-ui/src/runtime/index.js";
import { testOrigin } from "./helpers.js";

test("Native Gate admits an explicitly enabled named operating destination without changing flight facts", async t => {
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    ...rolloutProvider,
    async resolveBooleanEvaluation(key, value) {
      return { value: key === "ui.gate" ? true : ["ui.home", "ui.passenger-desk", "ui.workspace-admin"].includes(key) ? true : value, reason: "STATIC" };
    },
  };
  const { client, headers, workspaceId } = await nativeDeskFixture(t, [], provider);
  const created = await client.request("/api/v1/app/operations/runs", { preset: "normal", kind: "staff", workspaceId }, { headers });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const before = snapshotSchema.parse(created.body);
  const gate = await client.request(`/api/v1/app/workspaces/${workspaceId}/modules/gate`);
  const afterReply = await client.request(`/api/v1/app/operations/runs/${before.runId}/snapshot`);
  assert.equal(afterReply.status, 200);
  const after = snapshotSchema.parse(afterReply.body);
  assert.deepEqual(after.state, before.state);
  t.diagnostic(JSON.stringify({ runId: before.runId, workspaceId, gateStatus: gate.status, gate: gate.body, effectsUnchanged: true }));
  assert.equal(gate.status, 200, "The current named Gate destination must admit an explicitly enabled and authorized actor.");
  assert.deepEqual({ id: gate.body.module.id, authorized: gate.body.module.authorized, status: gate.body.module.status }, { id: "gate", authorized: true, status: "ready" });
});

test("Native Gate binding cannot borrow Home rollout after Gate withdrawal", async t => {
  const enabled = new Set(["ui.home", "ui.passenger-desk", "ui.workspace-admin", "ui.gate"]);
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    ...rolloutProvider,
    async resolveBooleanEvaluation(key, value) {
      return { value: key.startsWith("ui.") ? enabled.has(key) : value, reason: "STATIC" };
    },
  };
  const { client, headers, workspaceId } = await nativeDeskFixture(t, [], provider);
  const created = await client.request("/api/v1/app/operations/runs", { preset: "normal", kind: "staff", workspaceId }, { headers });
  assert.equal(created.status, 201);
  const root = `/api/v1/app/operations/runs/${created.body.runId}`;
  const registered = await client.request(root + "/workstations", { mode: "gate", station: "JFK" }, { headers });
  assert.equal(registered.status, 201);
  const before = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  const flight = before.state.flights.find(row => row.id === "leg-102-20261004")!;
  const reader = before.state.devices.find(row => row.id === registered.body.readerId)!;
  assert.ok(flight); assert.ok(reader);
  enabled.delete("ui.gate");
  const envelope = { operationId: randomUUID(), command: "bindReader", workstationId: registered.body.workstationId, expected: { flightRevision: flight.revision, readerBindingRevision: reader.bindingRevision }, payload: { flightLegId: flight.id, readerId: reader.id } };
  const reply = await client.request(root + "/commands", envelope, { headers });
  t.diagnostic(JSON.stringify({ original: envelope, status: reply.status, outcome: reply.body.outcome ?? reply.body.error }));
  assert.equal(reply.status, 404, "New Gate actions require Gate rollout even while Home remains admitted.");
  assert.equal(reply.body.error.code, "MODULE_WITHDRAWN");
  const after = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  assert.deepEqual(after.state, before.state);
  assert.equal((await client.request(`/api/v1/app/operations/originals/runs/${before.runId}/operations/${envelope.operationId}`)).status, 404);
});

test("Native Gate withdrawal refuses a new Gate registration without allocating a reader", async t => {
  const { client, headers, workspaceId } = await nativeDeskFixture(t);
  const created = await client.request("/api/v1/app/operations/runs", { preset: "normal", kind: "staff", workspaceId }, { headers });
  assert.equal(created.status, 201);
  const root = `/api/v1/app/operations/runs/${created.body.runId}`;
  const before = snapshotSchema.parse(created.body);
  const registration = await client.request(root + "/workstations", { mode: "gate", station: "JFK" }, { headers });
  t.diagnostic(JSON.stringify({ gateRollout: false, status: registration.status, code: registration.body.error?.code, workstationId: registration.body.workstationId, readerId: registration.body.readerId }));
  assert.equal(registration.status, 404, "A new Gate registration needs its own current rollout before device allocation.");
  assert.equal(registration.body.error.code, "MODULE_WITHDRAWN");
  const after = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  assert.deepEqual(after.state.workstations, before.state.workstations);
  assert.deepEqual(after.state.devices, before.state.devices);
});

test("Native Gate registration cannot borrow Lab admission while the operating modules are withdrawn", async t => {
  const enabled = new Set(["ui.lab", "ui.workspace-admin"]);
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    ...rolloutProvider,
    async resolveBooleanEvaluation(key, value) {
      return { value: key.startsWith("ui.") ? enabled.has(key) : value, reason: "STATIC" };
    },
  };
  const { client, headers, workspaceId } = await nativeDeskFixture(t, [], provider);
  const created = await client.request("/api/v1/app/operations/lab/runs", { preset: "normal", kind: "staff", workspaceId }, { headers });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const before = snapshotSchema.parse(created.body), root = `/api/v1/app/operations/lab/runs/${before.runId}`;
  const denied = await client.request(root + "/workstations", { mode: "gate", station: "JFK" }, { headers });
  assert.equal(denied.status, 404, "A Lab entry must admit Gate's own rollout before allocating its workstation and reader.");
  assert.equal(denied.body.error.code, "MODULE_WITHDRAWN");
  assert.deepEqual(snapshotSchema.parse((await client.request(root + "/snapshot")).body).state, before.state);
  enabled.add("ui.gate");
  const admitted = await client.request(root + "/workstations", { mode: "gate", station: "JFK" }, { headers });
  assert.equal(admitted.status, 201, JSON.stringify(admitted.body));
  const after = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  assert.ok(after.state.workstations.some(row => row.id === admitted.body.workstationId && row.mode === "gate"));
  assert.ok(after.state.devices.some(row => row.id === admitted.body.readerId));
  assert.deepEqual(after.state.passengerLegs, before.state.passengerLegs);
  assert.deepEqual(after.state.boardingDocuments, before.state.boardingDocuments);
});

test("Native Gate selection starts independently and retains its traveller without replacing the Lobby party", async t => {
  const { client, headers, actorId, tenantId, workspaceId } = await nativeDeskFixture(t);
  const created = await client.request("/api/v1/app/operations/runs", { preset: "normal", kind: "staff", workspaceId }, { headers });
  assert.equal(created.status, 201);
  const identity = new OperationalContext({ realm: "named", actorId, credentialReference: headers["X-CSRF-Token"], tenantId: null, workspaceId: null, runId: null, installationId: null, sourceGeneration: null, visibilityVersion: null, moduleId: null });
  const transport = createOperationalTransport({ realm: "named", origin: client.base, csrfToken: () => headers["X-CSRF-Token"], fetch: (url, init) => fetch(url, { ...init, headers: { ...init?.headers, Cookie: client.cookie, Origin: testOrigin } }) });
  const values = new Map<string, string>(), storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  const originals = new OriginalOperations({ realm: "named", actorId, transport, capture: () => identity.capture(), storage });
  const runtime = new OperatingRuntime({ scope: { ...identity.capture().context, tenantId, workspaceId }, transport, originals, storage });
  t.after(() => { runtime.dispose(); identity.close(); });
  runtime.pauseSubscription(true); await runtime.attach(created.body.runId);
  const snapshot = runtime.snapshot().view!.snapshot, flightId = "leg-102-20261004";
  const first = snapshot.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!, second = snapshot.state.passengerLegs.find(row => row.id === "pax-002-leg-102")!;
  const person = snapshot.state.passengers.find(row => row.id === first.passengerId)!;
  runtime.selection.selectReservation(snapshot, person.reservationId);
  runtime.selection.setParty([first.id], first.id);
  runtime.selection.selectFlight(snapshot, flightId, "gate");
  assert.equal(runtime.selection.snapshot().activeLegId, "", "The first Gate selection cannot inherit Lobby's active traveller.");
  assert.deepEqual(runtime.selection.snapshot().selectedLegIds, [], "Gate cannot inherit a Lobby check-in party.");
  runtime.selection.setParty([], second.id);
  runtime.selection.setTask("home");
  runtime.selection.selectReservation(snapshot, person.reservationId);
  assert.equal(runtime.selection.snapshot().activeLegId, first.id);
  assert.deepEqual(runtime.selection.snapshot().selectedLegIds, [first.id]);
  runtime.selection.selectFlight(snapshot, flightId, "gate");
  assert.equal(runtime.selection.snapshot().activeLegId, second.id);
  assert.deepEqual(runtime.selection.snapshot().selectedLegIds, []);
  const after = snapshotSchema.parse((await client.request(`/api/v1/app/operations/runs/${snapshot.runId}/snapshot`)).body);
  assert.deepEqual(after.state.passengerLegs, snapshot.state.passengerLegs);
  assert.deepEqual(after.state.boardingDocuments, snapshot.state.boardingDocuments);
  assert.equal(originals.snapshot().length, 0);
});

test("a held Native Gate registration cannot replace Home after its Gate resource retires", async t => {
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    ...rolloutProvider,
    async resolveBooleanEvaluation(key, value, context, logger) {
      return key === "ui.gate" ? { value: true, reason: "STATIC" }
        : rolloutProvider.resolveBooleanEvaluation(key, value, context, logger);
    },
  };
  const { client, headers, actorId, tenantId, workspaceId } = await nativeDeskFixture(t, [], provider);
  const operating = "/api/v1/app/operations";
  const created = await client.request(operating + "/runs", { preset: "normal", kind: "staff", workspaceId }, { headers });
  assert.equal(created.status, 201);
  const runId: string = created.body.runId;
  const identity = new OperationalContext({ realm: "named", actorId, credentialReference: headers["X-CSRF-Token"], tenantId: null, workspaceId: null, runId: null, installationId: null, sourceGeneration: null, visibilityVersion: null, moduleId: null });
  let release = () => {}, arrived = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  const seen = new Promise<void>(resolve => { arrived = resolve; });
  const transport = createOperationalTransport({ realm: "named", origin: client.base, csrfToken: () => headers["X-CSRF-Token"], fetch: async (url, init) => {
    const response = await fetch(url, { ...init, headers: { ...init?.headers, Cookie: client.cookie, Origin: testOrigin } });
    if (new URL(String(url)).pathname === `${operating}/runs/${runId}/workstations` && init?.method === "POST" && JSON.parse(String(init.body)).mode === "gate") {
      assert.equal(response.status, 201);
      arrived(); await held;
    }
    return response;
  } });
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  const originals = new OriginalOperations({ realm: "named", actorId, transport, capture: () => identity.capture(), storage });
  const runtime = new OperatingRuntime({ scope: { ...identity.capture().context, tenantId, workspaceId }, transport, originals, storage });
  let pending: Promise<{ value: unknown } | { error: unknown }> | undefined;
  t.after(async () => { release(); runtime.dispose(); if (pending) await pending; identity.close(); });
  runtime.pauseSubscription(true); await runtime.attach(runId);
  const home = runtime.snapshot().workstation!;
  assert.equal(home.mode, "lobby");
  pending = runtime.register("gate", "JFK").then(value => ({ value }), error => ({ error }));
  await seen;
  runtime.retireResources("gate");
  await runtime.register("lobby", "JFK");
  release();
  const result = await pending;
  assert.ok("error" in result, "Leaving Gate must retire its held registration, even when the run remains current.");
  assert.ok(result.error instanceof Error);
  assert.equal(result.error.name, "StaleContextError");
  assert.deepEqual(runtime.snapshot().workstation, home);
  assert.equal(originals.snapshot().length, 0);
  const snapshot = snapshotSchema.parse((await client.request(`${operating}/runs/${runId}/snapshot`)).body);
  assert.equal(snapshot.state.workstations.filter(row => row.mode === "gate").length, 1, "The admitted registration is historical; retirement cannot duplicate or erase its real server effect.");
  assert.deepEqual(snapshot.state.passengerLegs, created.body.state.passengerLegs);
});
