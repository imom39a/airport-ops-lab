import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { FULL_RUN_READ_CAPABILITIES, originalRunResultSchema, receiptSchema, snapshotSchema, sourceConnectionSchema, sourceSnapshotSchema } from "@airline/contracts";
import { nativeSourcesFixture, sourcePlatform, sourcesRollout } from "../support/product-sources-fixture.js";
import { ProductClient } from "../support/product-identity.js";
import { eventually } from "../support/source-lab.js";

const operating = "/api/v1/app/operations", labRuns = operating + "/lab/runs";
const trainingRollout: typeof sourcesRollout = {
  ...sourcesRollout, metadata: { name: "explicit-native-training" },
  async resolveBooleanEvaluation(key, fallback) {
    return { value: ["ui.lab", "ui.home", "ui.workspace-admin", "ui.sources", "ui.client-naming"].includes(key) ? true : fallback, reason: "STATIC" };
  },
};
async function fact(value: unknown) {
  const path = process.env.OPS_TRAINING_FACTS;
  if (!path) return;
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, JSON.stringify(value) + "\n");
}

async function trainingFixture(t: Parameters<typeof nativeSourcesFixture>[0], options: Parameters<typeof nativeSourcesFixture>[1] = {}) {
  const source = await nativeSourcesFixture(t, { ...options, rollout: options.rollout ?? trainingRollout });
  const workspace = await source.client.request(`${sourcePlatform}/tenants/${source.tenantId}/workspaces`, {
    name: "Native pinned flight training", mode: "training", airlines: ["LAB"], stations: ["JFK"],
  }, { headers: source.headers });
  assert.equal(workspace.status, 201, JSON.stringify(workspace.body));
  const workspaceId = String(workspace.body.id), root = `${sourcePlatform}/workspaces/${workspaceId}`;
  const granted = await source.client.request(root + "/grants", {
    actorId: source.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"],
    capabilities: [...new Set([...FULL_RUN_READ_CAPABILITIES, ...source.profiles.flatMap(profile => profile.capabilities)])],
  }, { headers: source.headers });
  assert.equal(granted.status, 201, JSON.stringify(granted.body));
  for (const module of ["lab", "sources", "home", "client-naming"]) {
    const admitted = await source.client.request(`/api/v1/app/workspaces/${workspaceId}/modules/${module}`);
    assert.equal(admitted.status, 200, JSON.stringify(admitted.body));
    assert.equal(admitted.body.module.status, "ready");
  }
  const created = await source.client.request(root + "/connections", { profileId: source.profiles[0]!.id }, { headers: source.headers });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const connection = sourceConnectionSchema.parse(created.body);
  for (const action of ["sync", "activate"]) assert.equal((await source.client.request(`${root}/connections/${connection.id}/${action}`, {}, { headers: source.headers })).status, 200);
  const observations = await source.client.request(root + "/snapshot");
  assert.equal(observations.status, 200, JSON.stringify(observations.body));
  const pinned = sourceSnapshotSchema.parse(observations.body), imported = pinned.records.find(record => record.kind === "flightLeg");
  assert.ok(pinned.ready && imported, "A real current authorized source flight is required.");
  const start = await source.client.request(labRuns, { workspaceId, preset: "normal", kind: "staff", importRecordId: imported.id }, { headers: source.headers });
  assert.equal(start.status, 201, JSON.stringify(start.body));
  const initial = snapshotSchema.parse(start.body), runRoot = `${labRuns}/${initial.runId}`;
  assert.equal(initial.clock.state, "paused");
  assert.equal(initial.state.flights.length, 1);
  assert.equal(initial.state.flights[0]!.gate, imported.data.gate);
  assert.ok(initial.state.passengers.every(passenger => passenger.synthetic));
  const registered = await source.client.request(runRoot + "/workstations", { mode: "lobby", station: "JFK" }, { headers: source.headers });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  const namingRoot = root + "/client-naming";
  const profile = await source.client.request(namingRoot + "/profiles", { operationId: randomUUID(), kind: "portable", friendlyLabel: "Original training desk" }, { headers: source.headers });
  assert.equal(profile.status, 201, JSON.stringify(profile.body));
  const unnamed = await source.client.request(namingRoot + "/current");
  assert.equal(unnamed.status, 200);
  const named = await source.client.request(namingRoot + "/associations", {
    operationId: randomUUID(), profileId: profile.body.value.id, station: "JFK", expectedBrowserRevision: unnamed.body.reference.bindingRevision,
  }, { headers: source.headers });
  assert.equal(named.status, 201, JSON.stringify(named.body));
  const capture = named.body.value;
  const captureHeaders = { ...source.headers, "X-Client-Association": capture.associationId, "X-Client-Context": capture.captureReference };
  const context = await source.client.request(runRoot + "/context");
  assert.equal(context.status, 200);
  assert.deepEqual(context.body.training.importedFlight, imported);
  assert.equal(context.body.training.sourceGeneration, pinned.generation);
  const providerBefore = await source.control(), wire = providerBefore.records.find((record: { externalId: string }) => record.externalId === imported.externalId);
  assert.ok(wire);
  assert.deepEqual(providerBefore.effects, []);
  const nextGate = wire.data.gate === "B20" ? "B21" : "B20";
  await source.control({ record: { ...wire, revision: wire.revision + 1, data: { ...wire.data, gate: nextGate } } });
  assert.equal((await source.client.request(`${root}/connections/${connection.id}/sync`, {}, { headers: source.headers })).status, 200);
  const current = await source.client.request(runRoot + "/context");
  assert.equal(current.status, 200);
  assert.equal(current.body.training.currentExternalFlight.data.gate, nextGate);
  assert.deepEqual(current.body.training.importedFlight, imported);
  const before = snapshotSchema.parse((await source.client.request(runRoot + "/snapshot")).body);
  assert.equal(before.state.flights[0]!.gate, imported.data.gate);
  assert.equal(before.clock.simulationTime, initial.clock.simulationTime);
  const input = { operationId: randomUUID(), workstationId: String(registered.body.workstationId), expected: { flightRevision: before.state.flights[0]!.revision } };
  await fact({ phase: "current-native-training", evidence: source.evidence, realm: "product", actorId: source.actorId, workspaceId, connection, pinned, current: current.body, before, input, capture, providerBefore });
  return { ...source, workspaceId, root, runRoot, runId: initial.runId, connection, imported, pinned, before, input, capture, captureHeaders, nextGate, providerBefore };
}

test("Native Lab applies a supported imported gate through its exact current training boundary", async t => {
  const value = await trainingFixture(t);
  const applied = await value.client.request(value.runRoot + "/imported-flight/apply", value.input, { headers: value.captureHeaders });
  const after = await value.client.request(value.runRoot + "/snapshot"), original = await value.client.request(`${operating}/originals/runs/${value.runId}/operations/${value.input.operationId}`);
  const providerAfter = await value.control();
  await fact({ phase: "native-lab-apply", submitted: value.input, applied, after, original, providerAfter });
  assert.equal(applied.status, 200, "An admitted current training facilitator must reach the shared apply authority through the finite Native Lab route: " + JSON.stringify(applied.body));
  const receipt = receiptSchema.parse(applied.body);
  assert.equal(receipt.operationId, value.input.operationId);
  assert.equal(receipt.command, "changeGate");
  assert.equal(receipt.outcome.status, "committed");
  const snapshot = snapshotSchema.parse(after.body);
  assert.equal(snapshot.state.flights[0]!.gate, value.nextGate);
  assert.equal(snapshot.state.flights[0]!.revision, value.before.state.flights[0]!.revision + 1);
  assert.equal(snapshot.clock.simulationTime, value.before.clock.simulationTime);
  assert.deepEqual(snapshot.state.passengers, value.before.state.passengers);
  assert.deepEqual(snapshot.state.seats, value.before.state.seats);
  assert.equal(original.status, 200);
  const recovered = originalRunResultSchema.parse(original.body);
  assert.equal(recovered.actorId, value.actorId);
  assert.equal(recovered.workspaceId, value.workspaceId);
  assert.equal(recovered.runId, value.runId);
  assert.equal(recovered.envelope.operationId, value.input.operationId);
  assert.equal(recovered.envelope.workstationId, value.input.workstationId);
  assert.deepEqual(recovered.envelope.expected, value.input.expected);
  assert.deepEqual(recovered.envelope.payload, { flightLegId: value.before.state.flights[0]!.id, gate: value.nextGate });
  assert.ok(recovered.clientAttribution && typeof recovered.clientAttribution === "object" && "profileId" in recovered.clientAttribution && "friendlyLabel" in recovered.clientAttribution);
  assert.equal(recovered.clientAttribution.profileId, value.capture.profile.id);
  assert.equal(recovered.clientAttribution.friendlyLabel, "Original training desk");
  assert.deepEqual(recovered.receipt, receipt);
  assert.deepEqual(providerAfter.effects, value.providerBefore.effects);
  assert.deepEqual(providerAfter.partyEffects, []);
  assert.deepEqual(providerAfter.operations, []);
});

test("Native training retains the literal Empty refusal and gates fresh apply aliases while independently recovering a committed original", async t => {
  let labEnabled = true;
  const rollout: typeof trainingRollout = { ...trainingRollout, async resolveBooleanEvaluation(key, fallback, context, logger) {
    if (key === "ui.lab") return { value: labEnabled, reason: "STATIC" };
    return trainingRollout.resolveBooleanEvaluation(key, fallback, context, logger);
  } };
  const value = await trainingFixture(t, { rollout }), compatibility = `${operating}/runs/${value.runId}`;
  const runsBefore = await value.client.request(`${labRuns}?workspaceId=${value.workspaceId}`);
  assert.equal(runsBefore.status, 200);
  const empty = await value.client.request(labRuns, { workspaceId: value.workspaceId, preset: "empty-lab", kind: "staff", importRecordId: value.imported.id }, { headers: value.headers });
  assert.equal(empty.status, 422);
  assert.equal(empty.body.error.code, "TRAINING_PRESET_UNSUPPORTED");
  assert.deepEqual((await value.client.request(`${labRuns}?workspaceId=${value.workspaceId}`)).body, runsBefore.body, "Unsupported Empty import creates no replacement run.");
  labEnabled = false;
  const refusals = [];
  for (const root of [value.runRoot, compatibility]) {
    const denied = await value.client.request(root + "/imported-flight/apply", value.input, { headers: value.captureHeaders });
    refusals.push({ path: root + "/imported-flight/apply", status: denied.status, body: denied.body });
    assert.equal(denied.status, 404);
    assert.equal(denied.body.error.code, "MODULE_WITHDRAWN");
  }
  const originalPath = `${operating}/originals/runs/${value.runId}/operations/${value.input.operationId}`;
  assert.equal((await value.client.request(originalPath)).status, 404);
  assert.deepEqual(snapshotSchema.parse((await value.client.request(compatibility + "/snapshot")).body), value.before);
  labEnabled = true;
  const applied = await value.client.request(value.runRoot + "/imported-flight/apply", value.input, { headers: value.captureHeaders });
  assert.equal(applied.status, 200);
  labEnabled = false;
  const recovered = await value.client.request(originalPath);
  assert.equal(recovered.status, 200, "Current actor-owned recovery is independent of withdrawn Lab rollout.");
  assert.deepEqual(originalRunResultSchema.parse(recovered.body).receipt, receiptSchema.parse(applied.body));
  const replayDenied = await value.client.request(compatibility + "/imported-flight/apply", value.input, { headers: value.captureHeaders });
  assert.equal(replayDenied.status, 404);
  assert.equal(replayDenied.body.error.code, "MODULE_WITHDRAWN");
  labEnabled = true;
  const core = await value.client.request(labRuns, { workspaceId: value.workspaceId, preset: "core-recovery", kind: "staff", importRecordId: value.imported.id }, { headers: value.headers });
  assert.equal(core.status, 201);
  assert.equal(snapshotSchema.parse(core.body).run.preset, "core-recovery");
  const provider = await value.control();
  assert.deepEqual(provider.effects, []); assert.deepEqual(provider.partyEffects, []); assert.deepEqual(provider.operations, []);
  await fact({ phase: "training-scenarios-and-rollout", empty, core, refusals, recovered, replayDenied, provider });
});

test("Named airport-agent and observer participants enter the exact training run without gaining creation or imported-apply authority", async t => {
  const value = await trainingFixture(t, { accounts: [
    { username: "training.airport.agent", role: "airport-agent", capabilities: [...FULL_RUN_READ_CAPABILITIES] },
    { username: "training.observer", role: "observer", capabilities: [...FULL_RUN_READ_CAPABILITIES] },
  ] });
  const participants = [];
  for (const account of value.accounts) {
    const granted = await value.client.request(value.root + "/grants", { actorId: account.actorId, role: account.role, airlines: ["LAB"], stations: ["JFK"], capabilities: [...FULL_RUN_READ_CAPABILITIES] }, { headers: value.headers });
    assert.equal(granted.status, 201);
    const invitation = await value.client.request(value.runRoot + "/invitations", { role: account.role }, { headers: value.headers });
    assert.equal(invitation.status, 201);
    const peer = new ProductClient(value.client.base);
    assert.equal((await peer.login(account.username)).status, 200);
    const headers = { "X-CSRF-Token": (await peer.session()).body.csrfToken };
    const joined = await peer.request(operating + "/invitations/redeem", { token: invitation.body.token }, { headers });
    assert.equal(joined.status, 200); assert.equal(joined.body.runId, value.runId); assert.equal(joined.body.role, account.role);
    const context = await peer.request(`${operating}/runs/${value.runId}/context`);
    assert.equal(context.status, 200); assert.equal(context.body.runRole, account.role);
    assert.deepEqual(context.body.training.importedFlight, value.imported);
    const snapshot = await peer.request(`${operating}/runs/${value.runId}/snapshot`);
    assert.equal(snapshot.status, 200); assert.deepEqual(snapshotSchema.parse(snapshot.body), value.before);
    const denied = [];
    for (const path of [labRuns, operating + "/runs"]) {
      const result = await peer.request(path, { workspaceId: value.workspaceId, preset: "normal", kind: "staff", importRecordId: value.imported.id }, { headers });
      assert.equal(result.status, 403); denied.push({ path, result });
    }
    const input = { ...value.input, operationId: randomUUID() };
    for (const root of [value.runRoot, `${operating}/runs/${value.runId}`]) {
      const result = await peer.request(root + "/imported-flight/apply", input, { headers });
      assert.equal(result.status, 403); denied.push({ path: root + "/imported-flight/apply", result });
    }
    assert.equal((await peer.request(`${operating}/originals/runs/${value.runId}/operations/${input.operationId}`)).status, 404);
    participants.push({ actorId: account.actorId, role: account.role, joined, context, snapshot, denied });
  }
  assert.deepEqual(snapshotSchema.parse((await value.client.request(value.runRoot + "/snapshot")).body), value.before);
  const provider = await value.control();
  assert.deepEqual(provider.effects, []); assert.deepEqual(provider.partyEffects, []); assert.deepEqual(provider.operations, []);
  await fact({ phase: "training-current-participant-permissions", participants, provider });
});

test("Native training compares unavailable source facts without advancing passengers or time and applies only bounded coherent changes", async t => {
  let now = Date.now();
  const value = await trainingFixture(t, { now: () => now });
  const wire = (await value.control()).records.find((record: { externalId: string }) => record.externalId === value.imported.externalId);
  assert.ok(wire);
  const shift = (time: string, minutes: number) => new Date(Date.parse(time) + minutes * 60_000).toISOString();
  let revision = wire.revision;
  const publish = async (data: Record<string, unknown>) => {
    await value.control({ record: { ...wire, revision: ++revision, observedAt: "2026-10-04T18:00:00.000Z", data } });
    // Advancing observation time also makes the scheduled poll due. Let that
    // public operation finish before requiring our explicit sync to succeed.
    const sync = await eventually(
      () => value.client.request(`${value.root}/connections/${value.connection.id}/sync`, {}, { headers: value.headers }),
      response => response.status !== 429 || response.body.error?.code !== "SOURCE_BUSY",
      "Scheduled source poll did not release the connection",
    );
    assert.equal(sync.status, 200, JSON.stringify(sync.body));
    const context = await value.client.request(value.runRoot + "/context");
    assert.equal(context.status, 200);
    return context.body;
  };
  const delayedData = { ...wire.data, gate: "C30", estimatedDeparture: shift(wire.data.estimatedDeparture, 30),
    estimatedArrival: shift(wire.data.estimatedArrival, 30), bookedCount: 999, acceptedCount: 888 };
  now += 120_000;
  const context = await publish(delayedData), compared = context.training.comparison;
  assert.deepEqual(context.training.importedFlight, value.imported);
  assert.equal(context.training.sourceGeneration, value.pinned.generation);
  for (const key of ["gate", "aircraftId", "scheduledDeparture", "scheduledArrival", "estimatedDeparture", "estimatedArrival"] as const) {
    assert.equal(compared.imported[key], value.imported.data[key]);
    assert.equal(compared.current[key], delayedData[key]);
    assert.equal(compared.synthetic[key], value.before.state.flights[0]![key]);
  }
  assert.deepEqual(compared.imported.counts, { booked: null, accepted: null, boarded: null });
  assert.deepEqual(compared.current.counts, { booked: 999, accepted: 888, boarded: null });
  const legIds = new Set(value.before.state.passengerLegs.map(leg => leg.id));
  assert.deepEqual(compared.synthetic.counts, {
    booked: value.before.state.passengerLegs.length,
    accepted: value.before.state.passengerLegs.filter(leg => leg.accepted).length,
    boarded: value.before.state.passengerLegs.filter(leg => leg.boarded).length,
    bagsAccepted: value.before.state.bags.filter(bag => legIds.has(bag.passengerLegId) && bag.accepted).length,
    bagsLoaded: value.before.state.bags.filter(bag => legIds.has(bag.passengerLegId) && bag.loaded).length,
  });
  assert.deepEqual(snapshotSchema.parse((await value.client.request(value.runRoot + "/snapshot")).body), value.before,
    "New observation wall time and source totals cannot advance the paused run or replace passengers and occupied seats.");
  const applied = await value.client.request(value.runRoot + "/imported-flight/apply", value.input, { headers: value.captureHeaders });
  assert.equal(applied.status, 200);
  const receipt = receiptSchema.parse(applied.body);
  assert.equal(receipt.command, "changeGateAndDelay"); assert.equal(receipt.outcome.status, "committed");
  const after = snapshotSchema.parse((await value.client.request(value.runRoot + "/snapshot")).body), flight = after.state.flights[0]!;
  assert.equal(flight.gate, "C30"); assert.equal(flight.estimatedDeparture, delayedData.estimatedDeparture); assert.equal(flight.estimatedArrival, delayedData.estimatedArrival);
  assert.equal(flight.revision, value.before.state.flights[0]!.revision + 1);
  assert.deepEqual(after.clock, value.before.clock); assert.deepEqual(after.state.passengers, value.before.state.passengers); assert.deepEqual(after.state.seats, value.before.state.seats);
  const originalPath = `${operating}/originals/runs/${value.runId}/operations/${value.input.operationId}`;
  const original = originalRunResultSchema.parse((await value.client.request(originalPath)).body);
  assert.deepEqual(original.envelope.payload, { flightLegId: flight.id, gate: "C30", delayMinutes: 30 });
  const renamed = await value.client.request(`${value.root}/client-naming/profiles/${value.capture.profile.id}/update`, {
    operationId: randomUUID(), expectedRevision: value.capture.profile.revision, friendlyLabel: "Later training desk draft",
  }, { headers: value.headers });
  assert.equal(renamed.status, 201);
  const rejections = [];
  for (const [label, data, code] of [
    ["aircraft", { ...delayedData, aircraftId: "N-REPLACEMENT" }, "TRAINING_CHANGE_REQUIRES_NEW_RUN"],
    ["layout", { ...delayedData, layoutId: "unsupported-layout" }, "TRAINING_IMPORT_UNSUPPORTED"],
    ["identity", { ...delayedData, flightNumber: "999" }, "TRAINING_CHANGE_REQUIRES_NEW_RUN"],
    ["scheduled time", { ...delayedData, scheduledDeparture: shift(wire.data.scheduledDeparture, 1) }, "TRAINING_CHANGE_REQUIRES_NEW_RUN"],
    ["negative delay", { ...delayedData, estimatedDeparture: shift(wire.data.estimatedDeparture, 29), estimatedArrival: shift(wire.data.estimatedArrival, 29) }, "TRAINING_CHANGE_REQUIRES_NEW_RUN"],
    ["excessive delay", { ...delayedData, estimatedDeparture: shift(wire.data.estimatedDeparture, 211), estimatedArrival: shift(wire.data.estimatedArrival, 211) }, "TRAINING_CHANGE_REQUIRES_NEW_RUN"],
    ["unequal delay", { ...delayedData, estimatedDeparture: shift(wire.data.estimatedDeparture, 31) }, "TRAINING_CHANGE_REQUIRES_NEW_RUN"],
  ] as const) {
    await publish(data);
    const input = { ...value.input, operationId: randomUUID(), expected: { flightRevision: flight.revision } };
    const rejected = await value.client.request(value.runRoot + "/imported-flight/apply", input, { headers: value.captureHeaders });
    assert.equal(rejected.status, 422, label + ": " + JSON.stringify(rejected.body)); assert.equal(rejected.body.error.code, code);
    assert.equal((await value.client.request(`${operating}/originals/runs/${value.runId}/operations/${input.operationId}`)).status, 404);
    assert.deepEqual(snapshotSchema.parse((await value.client.request(value.runRoot + "/snapshot")).body), after);
    rejections.push({ label, input, rejected });
  }
  const replay = await value.client.request(value.runRoot + "/imported-flight/apply", value.input, { headers: value.headers });
  assert.equal(replay.status, 200); assert.deepEqual(replay.body, receipt);
  const altered = await value.client.request(value.runRoot + "/imported-flight/apply", { ...value.input, expected: { flightRevision: flight.revision } }, { headers: value.headers });
  assert.equal(altered.status, 409); assert.equal(altered.body.error.code, "OPERATION_ID_REUSED");
  assert.deepEqual((await value.client.request(originalPath)).body, original, "Exact replay preserves the first derived envelope and Naming after later source and profile changes.");
  assert.deepEqual(snapshotSchema.parse((await value.client.request(value.runRoot + "/snapshot")).body), after);
  const provider = await value.control();
  assert.deepEqual(provider.effects, []); assert.deepEqual(provider.partyEffects, []); assert.deepEqual(provider.operations, []);
  await fact({ phase: "training-comparison-coherence-and-immutable-replay", context, before: value.before, applied, after, original, renamed, rejections, replay, altered, provider });
});
