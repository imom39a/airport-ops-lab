import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { request as httpRequest } from "node:http";
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { FULL_RUN_READ_CAPABILITIES, operationalHistorySchema, originalRunResultSchema, snapshotSchema, sourceChangedSchema, sourceConnectionSchema, sourceSnapshotSchema } from "@airline/contracts";
import { nativeSourcesFixture, sourcePlatform, sourcesRollout } from "../support/product-sources-fixture.js";
import { testOrigin } from "./helpers.js";

const rollout: typeof sourcesRollout = { ...sourcesRollout, metadata: { name: "native-naming-import-attribution" },
  async resolveBooleanEvaluation(key, value) { return { value: ["ui.lab", "ui.home", "ui.workspace-admin", "ui.sources", "ui.client-naming"].includes(key) ? true : value, reason: "STATIC" }; } };
async function fact(value: unknown) {
  const path = process.env.OPS_NAMING_IMPORT_FACTS;
  if (!path) return;
  await mkdir(dirname(path), { recursive: true }); await appendFile(path, JSON.stringify(value) + "\n");
}
function effects(databasePath: string, runId: string, actorId: string) {
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const run = db.prepare("SELECT value AS state FROM run_payloads WHERE kind='state' AND run_id=?").get(runId), imported = db.prepare("SELECT value FROM training_imports WHERE run_id=?").get(runId);
    assert.ok(run && imported);
    const savedImport = JSON.parse(String(imported.value));
    return { imported: savedImport, flight: JSON.parse(String(run.state)).flights.find((x: { id: string }) => x.id === savedImport.syntheticFlightId),
      requests: db.prepare("SELECT operation_id,request,envelope FROM training_apply_requests WHERE run_id=? AND actor_id=? ORDER BY operation_id").all(runId, actorId).map(row => ({ operationId: row.operation_id, input: JSON.parse(String(row.request)), envelope: JSON.parse(String(row.envelope)) })),
      receipts: db.prepare("SELECT operation_id,envelope,receipt FROM receipts WHERE run_id=? AND actor_id=? ORDER BY operation_id").all(runId, actorId).map(row => ({ operationId: row.operation_id, envelope: JSON.parse(String(row.envelope)), receipt: JSON.parse(String(row.receipt)) })),
      attribution: db.prepare("SELECT operation_id,value FROM operational_client_attribution WHERE kind='simulator' AND scope_id=? AND actor_id=? ORDER BY operation_id").all(runId, actorId).map(row => ({ operationId: row.operation_id, value: JSON.parse(String(row.value)) })) };
  } finally { db.close(); }
}
function interruptedPost(t: Parameters<typeof nativeSourcesFixture>[0], fixture: Awaited<ReturnType<typeof nativeSourcesFixture>>, path: string, input: unknown, headers: Record<string, string>, holdBody: boolean) {
  const bytes = JSON.stringify(input), midpoint = Math.floor(bytes.length / 2);
  let request!: ReturnType<typeof httpRequest>, release!: () => void, receivedHeaders = false;
  const result = new Promise<{ status: number | undefined; body: any; consumedBody: boolean }>((resolve, reject) => {
    request = httpRequest(fixture.client.base + path, { method: "POST", headers: { Cookie: fixture.client.cookie, Origin: testOrigin, "Content-Type": "application/json", ...headers } }, response => {
      receivedHeaders = true;
      if (!holdBody) { response.on("error", () => {}); const status = response.statusCode; response.destroy(); request.destroy(); resolve({ status, body: null, consumedBody: false }); return; }
      const chunks: Buffer[] = []; response.on("data", chunk => chunks.push(Buffer.from(chunk))); response.on("error", reject);
      response.on("end", () => resolve({ status: response.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()), consumedBody: true }));
    });
    request.on("error", error => { if (!receivedHeaders) reject(error); });
    if (holdBody) { request.flushHeaders(); request.write(bytes.slice(0, midpoint)); release = () => request.end(bytes.slice(midpoint)); }
    else { release = () => {}; request.end(bytes); }
  });
  t.after(async () => { request.destroy(); });
  return { result, release };
}
async function fixture(t: Parameters<typeof nativeSourcesFixture>[0]) {
  const source = await nativeSourcesFixture(t, { rollout });
  const workspace = await source.client.request(`${sourcePlatform}/tenants/${source.tenantId}/workspaces`, { name: "Synthetic native naming import", mode: "training", airlines: ["LAB"], stations: ["JFK"] }, { headers: source.headers });
  assert.equal(workspace.status, 201, JSON.stringify(workspace.body));
  const workspaceId = workspace.body.id as string, root = `${sourcePlatform}/workspaces/${workspaceId}`;
  const grant = await source.client.request(root + "/grants", { actorId: source.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"], capabilities: [...new Set([...FULL_RUN_READ_CAPABILITIES, ...source.profiles.flatMap(x => x.capabilities)])] }, { headers: source.headers });
  assert.equal(grant.status, 201, JSON.stringify(grant.body));
  assert.equal((await source.client.request(`/api/v1/app/workspaces/${workspaceId}/modules/home`)).status, 200);
  assert.equal((await source.client.request(`/api/v1/app/workspaces/${workspaceId}/modules/sources`)).status, 200);
  const created = await source.client.request(root + "/connections", { profileId: source.profiles[0]!.id }, { headers: source.headers });
  assert.equal(created.status, 201, JSON.stringify(created.body)); const connection = sourceConnectionSchema.parse(created.body);
  assert.equal((await source.client.request(`${root}/connections/${connection.id}/test`, {}, { headers: source.headers })).status, 200);
  assert.equal((await source.client.request(`${root}/connections/${connection.id}/sync`, {}, { headers: source.headers })).status, 200);
  const active = await source.client.request(`${root}/connections/${connection.id}/activate`, {}, { headers: source.headers });
  assert.equal(active.status, 200, JSON.stringify(active.body)); sourceChangedSchema.parse(active.body);
  const snapshotResult = await source.client.request(root + "/snapshot"); assert.equal(snapshotResult.status, 200);
  const snapshot = sourceSnapshotSchema.parse(snapshotResult.body), record = snapshot.records.find(x => x.kind === "flightLeg");
  assert.ok(snapshot.ready && record); assert.equal(record.provenance.connectionId, connection.id); assert.equal(record.provenance.namespace, connection.namespace);
  const runResult = await source.client.request("/api/v1/app/operations/runs", { workspaceId, kind: "staff", preset: "normal", importRecordId: record.id }, { headers: source.headers });
  assert.equal(runResult.status, 201, JSON.stringify(runResult.body)); const run = snapshotSchema.parse(runResult.body), runRoot = `/api/v1/app/operations/runs/${run.runId}`;
  assert.equal(run.state.flights.length, 1); assert.equal(run.state.flights[0]!.gate, record.data.gate); assert.ok(run.state.passengers.every(x => x.synthetic));
  const registered = await source.client.request(runRoot + "/workstations", { mode: "lobby", station: "JFK" }, { headers: source.headers });
  assert.equal(registered.status, 201, JSON.stringify(registered.body)); const workstationId = registered.body.workstationId as string;
  const namingRoot = root + "/client-naming", position = await source.client.request(namingRoot + "/positions", { operationId: randomUUID(), station: "JFK", terminalId: randomUUID(), terminalLabel: "4", terminalAlias: "T04", locationId: randomUUID(), locationLabel: "Training lobby / B12", locationKind: "lobby", locationAlias: "B12XX", position: 1 }, { headers: source.headers });
  assert.equal(position.status, 201, JSON.stringify(position.body));
  const profile = await source.client.request(namingRoot + "/profiles", { operationId: randomUUID(), kind: "fixed", servicePositionId: position.body.value.id, friendlyLabel: "Original imported desk" }, { headers: source.headers });
  assert.equal(profile.status, 201, JSON.stringify(profile.body));
  const unbound = await source.client.request(namingRoot + "/current"); assert.equal(unbound.status, 200); assert.equal(unbound.body.state, "unnamed");
  const named = await source.client.request(namingRoot + "/associations", { operationId: randomUUID(), profileId: profile.body.value.id, station: "JFK", expectedBrowserRevision: unbound.body.reference.bindingRevision }, { headers: source.headers });
  assert.equal(named.status, 201, JSON.stringify(named.body));
  const current = await source.client.request(namingRoot + "/current"); assert.equal(current.status, 200); assert.equal(current.body.state, "named");
  const providerBefore = await source.control(), originalRecord = providerBefore.records.find((x: { externalId: string }) => x.externalId === record.externalId);
  assert.ok(originalRecord); assert.deepEqual(providerBefore.effects, []);
  await source.control({ record: { ...originalRecord, revision: originalRecord.revision + 1, data: { ...originalRecord.data, gate: "B20" } } });
  assert.equal((await source.client.request(`${root}/connections/${connection.id}/sync`, {}, { headers: source.headers })).status, 200);
  const liveResult = await source.client.request(root + "/snapshot"); assert.equal(liveResult.status, 200); const live = sourceSnapshotSchema.parse(liveResult.body), liveRecord = live.records.find(x => x.id === record.id);
  assert.ok(live.ready && liveRecord); assert.equal(liveRecord.data.gate, "B20"); assert.equal(liveRecord.provenance.sourceRevision, originalRecord.revision + 1);
  const before = effects(source.lab.databasePath, run.runId, source.actorId); assert.deepEqual(before.imported.importedFlight, record); assert.equal(before.imported.sourceGeneration, snapshot.generation); assert.equal(before.flight.gate, originalRecord.data.gate);
  const context = await source.client.request(runRoot + "/context"); assert.equal(context.status, 200); assert.equal(context.body.training.currentExternalFlight.data.gate, "B20"); assert.equal(context.body.training.importedFlight.data.gate, originalRecord.data.gate);
  const capture = current.body.association, captureHeaders = { ...source.headers, "X-Client-Association": capture.associationId, "X-Client-Context": capture.captureReference };
  const input = { operationId: randomUUID(), workstationId, expected: { flightRevision: before.flight.revision } };
  await fact({ phase: "prerequisites", serviceTemporaryStore: source.lab.directory, providerTemporaryStore: source.directory, realm: "product", actorId: source.actorId, tenantId: source.tenantId, workspaceId, runId: run.runId, workstationId,
    connection: { id: connection.id, namespace: connection.namespace, installation: connection.installation, configurationVersion: connection.configurationVersion, configurationFingerprint: connection.configurationFingerprint, mappingVersion: connection.mappingVersion, policyVersion: connection.policyVersion },
    source: { generation: live.generation, cursor: live.cursor, record: liveRecord, bindings: live.bindings }, naming: { profileId: capture.profile.id, code: capture.profile.code, station: capture.station, associationId: capture.associationId, associationRevision: capture.revision, friendlyLabel: capture.profile.friendlyLabel, positionId: capture.position.id, terminalId: capture.position.terminalId, terminalLabel: capture.position.terminalLabel, locationId: capture.position.locationId, locationLabel: capture.position.locationLabel }, input, before });
  return { ...source, workspaceId, root, namingRoot, runRoot, runId: run.runId, workstationId, connection, record, capture, captureHeaders, input, before };
}

test("native imported apply requires current named capture before storing its separate original input or any local effect", async t => {
  const value = await fixture(t), path = value.runRoot + "/imported-flight/apply";
  const missingInput = { ...value.input, operationId: randomUUID() }, missing = await value.client.request(path, missingInput, { headers: value.headers });
  assert.equal(missing.status, 409); assert.equal(missing.body.error.code, "CLIENT_CONTEXT_REQUIRED");
  assert.deepEqual(effects(value.lab.databasePath, value.runId, value.actorId), value.before);
  const held = interruptedPost(t, value, path, value.input, value.captureHeaders, true);
  const whileHeld = effects(value.lab.databasePath, value.runId, value.actorId); assert.deepEqual(whileHeld, value.before);
  const current = await value.client.request(value.namingRoot + "/current"); assert.equal(current.status, 200); assert.equal(current.body.state, "named");
  const newer = await value.client.request(value.namingRoot + "/associations", { operationId: randomUUID(), profileId: value.capture.profile.id, station: "JFK", associationId: current.body.association.associationId, expectedRevision: current.body.association.revision, expectedBrowserRevision: current.body.reference.bindingRevision }, { headers: value.headers });
  assert.equal(newer.status, 201, JSON.stringify(newer.body)); assert.notEqual(newer.body.value.captureReference, value.capture.captureReference);
  held.release(); const stale = await held.result;
  assert.equal(stale.status, 409); assert.equal(stale.body.error.code, "NAMING_CONTEXT_CHANGED");
  const after = effects(value.lab.databasePath, value.runId, value.actorId), provider = await value.control();
  assert.deepEqual(after, value.before); assert.deepEqual(provider.effects, []); assert.deepEqual(provider.partyEffects, []); assert.deepEqual(provider.operations, []);
  await fact({ phase: "fresh-capture-fences", missing: { status: missing.status, code: missing.body.error.code, input: missingInput }, held: { status: stale.status, code: stale.body.error.code, input: value.input }, whileHeld, after, providerEffects: provider.effects, providerPartyEffects: provider.partyEffects, providerOperations: provider.operations });
});

test("native imported apply lost delivery recovers one exact immutable input, derived envelope and naming attribution after retirement and later source changes", async t => {
  const value = await fixture(t), path = value.runRoot + "/imported-flight/apply", lost = interruptedPost(t, value, path, value.input, value.captureHeaders, false);
  const dropped = await lost.result; assert.equal(dropped.status, 200); assert.equal(dropped.consumedBody, false); assert.equal(dropped.body, null);
  const committed = effects(value.lab.databasePath, value.runId, value.actorId), request = committed.requests.find(x => x.operationId === value.input.operationId), receipt = committed.receipts.find(x => x.operationId === value.input.operationId), attribution = committed.attribution.find(x => x.operationId === value.input.operationId);
  assert.ok(request && receipt && attribution); assert.equal(committed.requests.length, value.before.requests.length + 1); assert.equal(committed.receipts.length, value.before.receipts.length + 1); assert.equal(committed.attribution.length, value.before.attribution.length + 1);
  assert.deepEqual(request.input, value.input); assert.deepEqual(Object.keys(request.input).sort(), ["expected", "operationId", "workstationId"]); assert.deepEqual(request.envelope, receipt.envelope); assert.equal(request.envelope.command, "changeGate"); assert.equal(request.envelope.payload.gate, "B20"); assert.equal(receipt.receipt.outcome.status, "committed"); assert.equal(committed.flight.gate, "B20"); assert.equal(committed.flight.revision, value.before.flight.revision + 1);
  const expectedAttribution = { tenantId: value.tenantId, profileId: value.capture.profile.id, kind: "fixed", code: value.capture.profile.code, friendlyLabel: "Original imported desk", servicePositionId: value.capture.position.id, terminalId: value.capture.position.terminalId, terminalLabel: "4", locationId: value.capture.position.locationId, locationLabel: "Training lobby / B12", associationId: value.capture.associationId, associationRevision: value.capture.revision, station: "JFK" };
  assert.deepEqual(attribution.value, { contractVersion: 1, operationId: value.input.operationId, tenantId: value.tenantId, workspaceId: value.workspaceId, runId: value.runId, actorId: value.actorId, workstationId: value.workstationId, clientAttribution: expectedAttribution });
  const originalPath = `/api/v1/app/operations/originals/runs/${value.runId}/operations/${value.input.operationId}`, recovered = await value.client.request(originalPath);
  assert.equal(recovered.status, 200); const original = originalRunResultSchema.parse(recovered.body); assert.equal(original.actorId, value.actorId); assert.equal(original.workspaceId, value.workspaceId); assert.equal(original.runId, value.runId); assert.deepEqual(original.envelope, request.envelope); assert.deepEqual(original.receipt, receipt.receipt); assert.deepEqual(original.clientAttribution, expectedAttribution);
  const renamed = await value.client.request(`${value.namingRoot}/profiles/${value.capture.profile.id}/update`, { operationId: randomUUID(), expectedRevision: value.capture.profile.revision, friendlyLabel: "Later unsent attribution label" }, { headers: value.headers }); assert.equal(renamed.status, 201);
  const retired = await value.client.request(`${value.namingRoot}/profiles/${value.capture.profile.id}/retire`, { operationId: randomUUID(), expectedRevision: renamed.body.value.revision }, { headers: value.headers }); assert.equal(retired.status, 201);
  const unavailable = await value.client.request(value.namingRoot + "/current"); assert.equal(unavailable.status, 200); assert.equal(unavailable.body.state, "unavailable");
  const forgotten = await value.client.request(value.namingRoot + "/associations/forget", { operationId: randomUUID(), expectedBrowserRevision: unavailable.body.reference.bindingRevision, expectedAssociationId: unavailable.body.reference.associationId, expectedRevision: unavailable.body.reference.revision }, { headers: value.headers }); assert.equal(forgotten.status, 201);
  const afterForget = await value.client.request(value.namingRoot + "/current"); assert.equal(afterForget.status, 200); assert.equal(afterForget.body.state, "unnamed");
  const inspection = await value.control(), record = inspection.records.find((x: { externalId: string }) => x.externalId === value.record.externalId); assert.ok(record);
  await value.control({ record: { ...record, revision: record.revision + 1, data: { ...record.data, gate: "C30" } } });
  assert.equal((await value.client.request(`${value.root}/connections/${value.connection.id}/sync`, {}, { headers: value.headers })).status, 200);
  const laterReply = await value.client.request(value.root + "/snapshot"); assert.equal(laterReply.status, 200); const laterSource = sourceSnapshotSchema.parse(laterReply.body), laterRecord = laterSource.records.find(x => x.id === value.record.id); assert.ok(laterSource.ready && laterRecord); assert.equal(laterRecord.data.gate, "C30"); assert.equal(laterRecord.provenance.sourceRevision, record.revision + 1);
  const replayed = await value.client.request(path, value.input, { headers: value.headers }); assert.equal(replayed.status, 200); assert.deepEqual(replayed.body, receipt.receipt);
  const altered = await value.client.request(path, { ...value.input, expected: { flightRevision: committed.flight.revision } }, { headers: value.headers }); assert.equal(altered.status, 409); assert.equal(altered.body.error.code, "OPERATION_ID_REUSED");
  const after = effects(value.lab.databasePath, value.runId, value.actorId); assert.deepEqual(after, committed); assert.deepEqual((await value.client.request(originalPath)).body, original);
  const history = await value.client.request(value.runRoot + "/history"); assert.equal(history.status, 200);
  const historyEntry = operationalHistorySchema.parse(history.body).entries.find(x => x.operationId === value.input.operationId); assert.ok(historyEntry);
  assert.equal(historyEntry.actorId, value.actorId); assert.equal(historyEntry.actorKind, "employee"); assert.equal(historyEntry.workstationId, value.workstationId); assert.equal(historyEntry.command, "changeGate");
  assert.equal(historyEntry.sequence, receipt.receipt.committedCursor.sequence); assert.deepEqual(historyEntry.outcome, receipt.receipt.outcome);
  assert.deepEqual(historyEntry.facts, [
    { label: "Flight", value: value.before.flight.displayFlight }, { label: "Previous gate", value: value.before.flight.gate }, { label: "New gate", value: "B20" },
    { label: "Client code", value: expectedAttribution.code }, { label: "Client label", value: expectedAttribution.friendlyLabel }, { label: "Client profile", value: expectedAttribution.profileId },
    { label: "Client station", value: expectedAttribution.station }, { label: "Service position", value: expectedAttribution.servicePositionId },
    { label: "Client association", value: expectedAttribution.associationId }, { label: "Client association revision", value: String(expectedAttribution.associationRevision) },
  ]);
  const exported = await value.client.request(value.runRoot + "/export"); assert.equal(exported.status, 200); const exportedOriginal = exported.body.commands.find((x: { input: { operationId: string } }) => x.input.operationId === value.input.operationId); assert.ok(exportedOriginal); assert.deepEqual(exportedOriginal.clientAttribution, expectedAttribution); assert.deepEqual(exportedOriginal.input, request.envelope); assert.deepEqual(exportedOriginal.outcome, receipt.receipt);
  const encoded = JSON.stringify(exported.body); assert.equal(encoded.includes(value.capture.captureReference), false); assert.equal(encoded.includes(value.headers["X-CSRF-Token"]!), false);
  const provider = await value.control(); assert.deepEqual(provider.effects, []); assert.deepEqual(provider.partyEffects, []); assert.deepEqual(provider.operations, []);
  await fact({ phase: "admitted-original-recovery", input: value.input, dropped, committed, original, expectedAttribution, later: { retired: retired.body.value.lifecycle, current: afterForget.body.state, sourceGeneration: laterSource.generation, sourceCursor: laterSource.cursor, record: laterRecord, replayStatus: replayed.status, alteredStatus: altered.status, alteredCode: altered.body.error.code }, after, historyFacts: historyEntry.facts, exportAttribution: exportedOriginal.clientAttribution, providerEffects: provider.effects, providerPartyEffects: provider.partyEffects, providerOperations: provider.operations });
});
