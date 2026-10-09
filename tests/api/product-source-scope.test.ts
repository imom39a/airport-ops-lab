import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { currentNamingSchema, productBootstrapSchema, sourceOriginalResultSchema, sourceSnapshotSchema, type ConnectedCommand } from "@airline/contracts";
import { namingHeaders } from "@airline/operational-client";
import { nativeSourceRecoveryFixture, sourceFlightExternalId } from "../support/product-source-recovery-fixture.js";
import { sourcePlatform, sourcesRollout } from "../support/product-sources-fixture.js";

const capabilities = ["flight.read", "flight.setGate", "operation.lookup"];
const namedSourcesRollout: typeof sourcesRollout = {
  ...sourcesRollout,
  metadata: { name: "explicit-native-scoped-source-attribution" },
  async resolveBooleanEvaluation(key, value) {
    return { value: ["ui.sources", "ui.workspace-admin", "ui.client-naming"].includes(key) ? true : value, reason: "STATIC" };
  },
};

test("Current scoped Native diagnostics preserve a visible original's naming beyond 100 older hidden originals", async t => {
  const source = await nativeSourceRecoveryFixture(t, { evidenceName: "scoped-attribution", rollout: namedSourcesRollout,
    profile: { stations: ["JFK", "BOS"], maxRequestsPerMinute: 1000 } });
  const adminActorId: string = (await source.admin.session()).body.identity.actorId;
  const createdWorkspace = await source.admin.request(`${sourcePlatform}/tenants/${source.tenantId}/workspaces`, {
    name: "Synthetic scoped Source10 evidence", mode: "connected", airlines: ["LAB"], stations: ["JFK", "BOS"],
  }, { headers: source.adminHeaders });
  assert.equal(createdWorkspace.status, 201);
  const workspaceId: string = createdWorkspace.body.id, root = `${sourcePlatform}/workspaces/${workspaceId}`;
  for (const grant of [{ actorId: adminActorId, role: "administrator" }, { actorId: source.actorId, role: "airport-agent" }]) {
    assert.equal((await source.admin.request(root + "/grants", { ...grant, airlines: ["LAB"], stations: ["JFK", "BOS"], capabilities }, { headers: source.adminHeaders })).status, 201);
  }
  const seed = (await source.provider.control()).records.find((record: { externalId: string }) => record.externalId === sourceFlightExternalId);
  assert.ok(seed);
  const bosExternalId = "LAB205-2026-10-04-BOS-LAX";
  await source.provider.control({ record: { ...seed, externalId: bosExternalId, station: "BOS", data: { ...seed.data,
    operatingFlightNumber: "205", flightNumber: "205", displayFlight: "LAB 205", departureStation: "BOS" }, revision: 1 }, behavior: "pending" });
  const createdConnection = await source.admin.request(root + "/connections", { profileId: source.profile.id }, { headers: source.adminHeaders });
  assert.equal(createdConnection.status, 201);
  const connectionId: string = createdConnection.body.id, connection = root + "/connections/" + connectionId;
  for (const action of ["test", "sync", "activate"]) assert.equal((await source.admin.request(connection + "/" + action, {}, { headers: source.adminHeaders })).status, 200);
  const moduleReply = await source.client.request(`/api/v1/app/workspaces/${workspaceId}/modules/sources`);
  assert.equal(moduleReply.status, 200); assert.deepEqual(moduleReply.body.workspace.stations, ["JFK", "BOS"]);
  const snapshotReply = await source.client.request(root + "/snapshot"); assert.equal(snapshotReply.status, 200);
  const snapshot = sourceSnapshotSchema.parse(snapshotReply.body);
  assert.equal(snapshot.canOperate, true);
  const jfk = snapshot.records.find(record => record.externalId === sourceFlightExternalId), bos = snapshot.records.find(record => record.externalId === bosExternalId);
  assert.ok(jfk && bos); assert.equal(jfk.station, "JFK"); assert.equal(bos.station, "BOS");
  assert.ok(snapshot.bindings.some(binding => binding.station === "BOS" && binding.capability === "flight.setGate" && binding.connectionId === connectionId && binding.available && binding.ready && !binding.dispatchPaused));
  const hiddenInputs = [];
  for (let index = 0; index < 100; index++) {
    const input: ConnectedCommand = { operationId: randomUUID(), command: "setGate", recordId: jfk.id, generation: snapshot.generation,
      expectedRevision: jfk.provenance.sourceRevision, payload: { gate: "H" + index } };
    const admitted = await source.client.request(root + "/commands", input, { headers: source.headers });
    assert.equal(admitted.status, 202); assert.equal(admitted.body.operationId, input.operationId); hiddenInputs.push(input);
  }
  const namingRoot = root + "/client-naming";
  const profile = await source.client.request(namingRoot + "/profiles", { operationId: randomUUID(), kind: "portable", friendlyLabel: "Visible BOS original beyond hidden rows" }, { headers: source.headers });
  assert.equal(profile.status, 201);
  const unnamedReply = await source.client.request(namingRoot + "/current"); assert.equal(unnamedReply.status, 200);
  const unnamed = currentNamingSchema.parse(unnamedReply.body); assert.equal(unnamed.state, "unnamed");
  const associated = await source.client.request(namingRoot + "/associations", { operationId: randomUUID(), profileId: profile.body.value.id,
    station: "BOS", expectedBrowserRevision: unnamed.reference.bindingRevision }, { headers: source.headers });
  assert.equal(associated.status, 201);
  const named = currentNamingSchema.parse((await source.client.request(namingRoot + "/current")).body);
  assert.equal(named.state, "named"); if (named.state !== "named") throw Error("The visible Native original requires a real browser naming capture.");
  const input = { operationId: randomUUID(), command: "setGate", recordId: bos.id, generation: snapshot.generation,
    expectedRevision: bos.provenance.sourceRevision, payload: { gate: "V37" } };
  const admitted = await source.client.request(root + "/commands", input, { headers: { ...source.headers, ...namingHeaders({ associationId: named.association.associationId, captureReference: named.association.captureReference }) } });
  assert.equal(admitted.status, 202);
  const database = new DatabaseSync(source.lab.databasePath, { readOnly: true });
  let rows;
  try { rows = database.prepare("SELECT operation_id AS operationId,json_extract(destination,'$.station') AS station,json_extract(receipt,'$.status') AS status FROM external_operations WHERE workspace_id=? ORDER BY rowid").all(workspaceId); }
  finally { database.close(); }
  assert.equal(rows.length, 101); assert.deepEqual(rows.slice(0, 100).map(row => row.operationId), hiddenInputs.map(value => value.operationId));
  assert.ok(rows.slice(0, 100).every(row => row.station === "JFK")); assert.equal(rows[100]!.operationId, input.operationId); assert.equal(rows[100]!.station, "BOS");
  assert.ok(rows.every(row => ["localaccepted", "dispatched", "externallyaccepted", "unknown"].includes(String(row.status))));
  const narrowed = await source.admin.request(root + "/grants", { actorId: adminActorId, role: "administrator", airlines: ["LAB"], stations: ["BOS"], capabilities }, { headers: source.adminHeaders });
  assert.equal(narrowed.status, 201);
  const bootstrap = productBootstrapSchema.parse((await source.admin.request("/api/v1/app/bootstrap")).body);
  const currentWorkspace = bootstrap.workspaces.find(value => value.id === workspaceId);
  assert.ok(currentWorkspace); assert.deepEqual(currentWorkspace.stations, ["BOS"]); assert.equal(currentWorkspace.role, "administrator");
  const scopedSnapshot = sourceSnapshotSchema.parse((await source.admin.request(root + "/snapshot")).body);
  assert.equal(scopedSnapshot.canAdmin, true); assert.deepEqual(scopedSnapshot.records.map(record => record.station), ["BOS"]);
  const discovery = await source.admin.request(root + "/operations?limit=20"); assert.equal(discovery.status, 200);
  assert.deepEqual(discovery.body.operations.map((value: { operationId: string }) => value.operationId), [input.operationId]);
  const originalReply = await source.admin.request(root + "/operations/" + input.operationId + "/original"); assert.equal(originalReply.status, 202);
  const original = sourceOriginalResultSchema.parse(originalReply.body);
  assert.equal(original.state, "retained"); if (original.state !== "retained") throw Error("The visible original's immutable details must remain retained.");
  assert.deepEqual(original.envelope, input); assert.equal(original.target.externalId, bosExternalId); assert.equal(original.actorId, source.actorId);
  assert.equal(original.clientAttribution?.clientAttribution?.code, profile.body.value.code); assert.equal(original.clientAttribution?.clientAttribution?.friendlyLabel, "Visible BOS original beyond hidden rows");
  const diagnostics = await source.admin.request(root + "/diagnostics"), exported = await source.admin.request(root + "/export");
  assert.equal(diagnostics.status, 200); assert.equal(exported.status, 200);
  assert.deepEqual(diagnostics.body.operations.map((value: { operationId: string }) => value.operationId), [input.operationId]);
  assert.deepEqual(exported.body.operations.map((value: { operationId: string }) => value.operationId), [input.operationId]);
  const effects = (await source.provider.control()).effects; assert.deepEqual(effects, []);
  const postsBefore = source.wire.requests.filter(request => request.method === "POST" && request.path === "/commands").length;
  source.facts.scopePrerequisites = { workspaceId, connectionId, nativeModuleStatus: moduleReply.status, admittedOriginals: rows,
    narrowedWorkspace: currentWorkspace, scopedSnapshotStations: scopedSnapshot.records.map(record => record.station), canAdmin: scopedSnapshot.canAdmin,
    discovery: discovery.body, visibleOriginal: original, diagnostics: diagnostics.body, exported: exported.body, providerCommandPosts: postsBefore, providerEffects: effects.length };
  assert.deepEqual(diagnostics.body.clientAttributions, [original.clientAttribution], "Current scoped diagnostics must attach naming to its visible unresolved original beyond 100 older rows outside the current station scope.");
  assert.deepEqual(exported.body.clientAttributions, [original.clientAttribution]);
  assert.deepEqual((await source.provider.control()).effects, []);
  assert.equal(source.wire.requests.filter(request => request.method === "POST" && request.path === "/commands").length, postsBefore, "Observing scoped evidence must never repeat a provider submission.");
  source.facts.scopedAttributionRecovered = { originalId: input.operationId, diagnosticsAttributions: diagnostics.body.clientAttributions,
    exportedAttributions: exported.body.clientAttributions, hiddenOlderCount: 100, providerCommandPosts: postsBefore, providerEffects: 0 };
});
