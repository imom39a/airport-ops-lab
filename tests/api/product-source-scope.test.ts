import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { currentNamingSchema, productBootstrapSchema, sourceOriginalAuditSchema, sourceOriginalPageSchema, sourceOriginalResultSchema, sourceSnapshotSchema, type ConnectedCommand } from "@airline/contracts";
import { namingHeaders } from "@airline/operational-client";
import { nativeSourceRecoveryFixture, sourceFlightExternalId } from "../support/product-source-recovery-fixture.js";
import { sourcePlatform, sourcesRollout } from "../support/product-sources-fixture.js";
import { eventually } from "../support/source-lab.js";
import { LabClient } from "./helpers.js";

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
  const providerAdmissionBoundary: { operationId: string; providerOperationId: string }[] = [];
  source.facts.providerAdmissionBoundary = providerAdmissionBoundary;
  async function waitProviderAdmission(input: Pick<ConnectedCommand, "operationId" | "recordId">) {
    const settled = await eventually(async () => {
      const read = async (after?: string) => {
        const reply = await source.client.request(root + "/operations?limit=100" + (after ? "&after=" + encodeURIComponent(after) : ""));
        assert.equal(reply.status, 200); return sourceOriginalPageSchema.parse(reply.body);
      };
      let page = await read(), receipt = page.operations.find(value => value.operationId === input.operationId);
      while (!receipt && page.nextCursor) { page = await read(page.nextCursor); receipt = page.operations.find(value => value.operationId === input.operationId); }
      const providerOperationId = receipt?.transitions?.findLast(value => value.status === "externallyaccepted" && value.evidence.providerStatus === "accepted")?.evidence.providerOperationId;
      return { receipt, providerOperationId, provider: await source.provider.control() };
    }, value => value.receipt?.status === "externallyaccepted" && value.providerOperationId !== undefined &&
      value.provider.operations.some((operation: { operationId: string; status: string }) => operation.operationId === value.providerOperationId && operation.status === "accepted"),
    "The original must reach independent provider admission before the observation baseline.");
    assert.ok(settled.receipt && settled.providerOperationId);
    assert.equal(settled.receipt.operationId, input.operationId); assert.equal(settled.receipt.recordId, input.recordId);
    assert.equal(settled.receipt.dispatchAdmission, "io-started");
    assert.equal(settled.receipt.attempts, 1);
    assert.deepEqual(settled.provider.effects, []);
    providerAdmissionBoundary.push({ operationId: input.operationId, providerOperationId: settled.providerOperationId });
  }
  const hiddenInputs = [];
  for (let index = 0; index < 100; index++) {
    const input: ConnectedCommand = { operationId: randomUUID(), command: "setGate", recordId: jfk.id, generation: snapshot.generation,
      expectedRevision: jfk.provenance.sourceRevision, payload: { gate: "H" + index } };
    const admitted = await source.client.request(root + "/commands", input, { headers: source.headers });
    assert.equal(admitted.status, 202); assert.equal(admitted.body.operationId, input.operationId); hiddenInputs.push(input);
    await waitProviderAdmission(input);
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
  await waitProviderAdmission(input);
  const submittedProviderKeys = source.wire.requests.filter(request => request.method === "POST" && request.path === "/commands").map(request => request.command?.operationId);
  assert.equal(providerAdmissionBoundary.length, 101);
  assert.deepEqual(submittedProviderKeys.toSorted(), providerAdmissionBoundary.map(value => value.providerOperationId).toSorted());
  assert.equal(new Set(submittedProviderKeys).size, 101, "Each admitted original must have exactly one provider submission.");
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

function originals(databasePath: string, workspaceId: string) {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    return database.prepare("SELECT operation.operation_id AS operationId,destination,receipt,state.value AS state FROM external_operations AS operation LEFT JOIN source_operation_state AS state ON state.tenant_id=operation.tenant_id AND state.operation_id=operation.operation_id WHERE operation.workspace_id=? ORDER BY operation.rowid").all(workspaceId).map(row => ({
      operationId: String(row.operationId), providerKey: JSON.parse(String(row.destination)).requestKey,
      station: JSON.parse(String(row.destination)).station, status: JSON.parse(String(row.receipt)).status,
      realm: JSON.parse(String(row.state)).originalCredential.realm,
    }));
  } finally { database.close(); }
}
function auditStorage(databasePath: string, workspaceId: string, visibleId: string) {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    return {
      count: Number(database.prepare("SELECT COUNT(*) AS count FROM source_audit WHERE workspace_id=?").get(workspaceId)!.count),
      allowedRetained: database.prepare("SELECT id,code,subject FROM source_audit WHERE workspace_id=? AND subject=? ORDER BY id DESC").all(workspaceId, visibleId),
      rawNewest100: database.prepare("SELECT id,code,subject FROM source_audit WHERE workspace_id=? ORDER BY id DESC LIMIT 100").all(workspaceId),
    };
  } finally { database.close(); }
}
async function waitPending(source: Awaited<ReturnType<typeof nativeSourceRecoveryFixture>>, workspaceId: string, operationId: string) {
  const settled = await eventually(async () => ({ stored: originals(source.lab.databasePath, workspaceId).find(row => row.operationId === operationId), provider: await source.provider.control() }), value =>
    value.stored?.status === "externallyaccepted" && value.provider.operations.some((row: { operationId: string; status: string }) => row.operationId === value.stored?.providerKey && row.status === "accepted"));
  assert.deepEqual(settled.provider.effects, []);
  assert.ok(settled.stored);
  return settled.stored;
}

for (const hiddenBy of ["current-scope", "foreign-realm"] as const) test("Native original audit retains an older allowed original after 100 newer " + hiddenBy + " originals", async t => {
  const source = await nativeSourceRecoveryFixture(t, { evidenceName: "audit-window-" + hiddenBy, profile: { stations: ["JFK", "BOS"], maxRequestsPerMinute: 1000 } });
  const adminActorId: string = (await source.admin.session()).body.identity.actorId;
  let root = source.root, workspaceId = source.workspaceId, connectionId = source.connectionId;
  let snapshot = source.snapshot, allowed = source.flight, hidden = source.flight;
  let legacy: LabClient | undefined, legacyRoot: string | undefined;
  await source.provider.control({ behavior: "pending" });
  if (hiddenBy === "current-scope") {
    const workspace = await source.admin.request(sourcePlatform + "/tenants/" + source.tenantId + "/workspaces", { name: "Synthetic Native audit window", mode: "connected", airlines: ["LAB"], stations: ["JFK", "BOS"] }, { headers: source.adminHeaders });
    assert.equal(workspace.status, 201); workspaceId = workspace.body.id; root = sourcePlatform + "/workspaces/" + workspaceId;
    for (const grant of [{ actorId: adminActorId, role: "administrator" }, { actorId: source.actorId, role: "airport-agent" }]) assert.equal((await source.admin.request(root + "/grants", { ...grant, airlines: ["LAB"], stations: ["JFK", "BOS"], capabilities }, { headers: source.adminHeaders })).status, 201);
    const seed = (await source.provider.control()).records.find((row: { externalId: string }) => row.externalId === sourceFlightExternalId); assert.ok(seed);
    await source.provider.control({ record: { ...seed, externalId: "LAB205-2026-10-04-BOS-LAX", station: "BOS", revision: 1, data: { ...seed.data, operatingFlightNumber: "205", flightNumber: "205", displayFlight: "LAB 205", departureStation: "BOS" } } });
    const created = await source.admin.request(root + "/connections", { profileId: source.profile.id }, { headers: source.adminHeaders }); assert.equal(created.status, 201); connectionId = created.body.id;
    for (const action of ["test", "sync", "activate"]) assert.equal((await source.admin.request(root + "/connections/" + connectionId + "/" + action, {}, { headers: source.adminHeaders })).status, 200);
    snapshot = sourceSnapshotSchema.parse((await source.client.request(root + "/snapshot")).body);
    const bos = snapshot.records.find(row => row.externalId === "LAB205-2026-10-04-BOS-LAX"), jfk = snapshot.records.find(row => row.externalId === sourceFlightExternalId); assert.ok(bos && jfk); allowed = bos; hidden = jfk;
  } else {
    legacy = await LabClient.create(source.lab.base); await legacy.staff();
    const legacyActorId: string = (await legacy.request("/session")).body.actorId;
    assert.notEqual(legacyActorId, source.actorId); assert.equal((await legacy.request("/app/session")).status, 401);
    assert.equal((await source.admin.request(sourcePlatform + "/tenants/" + source.tenantId + "/memberships", { actorId: legacyActorId, role: "tenant-admin" }, { headers: source.adminHeaders })).status, 201);
    assert.equal((await source.admin.request(root + "/grants", { actorId: legacyActorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"], capabilities }, { headers: source.adminHeaders })).status, 201);
    legacyRoot = "/platform/workspaces/" + workspaceId;
    const access = await legacy.request(legacyRoot); assert.equal(access.status, 200); assert.equal(access.body.canAdmin, true); assert.equal(access.body.canOperate, true);
  }
  const visibleInput = { operationId: randomUUID(), command: "setGate", recordId: allowed.id, generation: snapshot.generation, expectedRevision: allowed.provenance.sourceRevision, payload: { gate: "VISIBLE77" } };
  const admitted = await source.client.request(root + "/commands", visibleInput, { headers: source.headers }); assert.equal(admitted.status, 202);
  await waitPending(source, workspaceId, visibleInput.operationId);
  const visibleReply = await source.admin.request(root + "/operations/" + visibleInput.operationId + "/original"); assert.equal(visibleReply.status, 202);
  const visibleOriginal = sourceOriginalResultSchema.parse(visibleReply.body); assert.equal(visibleOriginal.state, "retained");
  if (visibleOriginal.state !== "retained") throw Error("The allowed audit original must retain its exact intent.");
  assert.deepEqual(visibleOriginal.envelope, visibleInput); assert.equal(visibleOriginal.realm, "named"); assert.equal(visibleOriginal.actorId, source.actorId);
  const baselineAudit = await source.admin.request(root + "/audit?purpose=originals"); assert.equal(baselineAudit.status, 200); assert.ok(baselineAudit.body.entries.some((row: { subject: string }) => row.subject === visibleInput.operationId));
  const hiddenInputs = [];
  for (let index = 0; index < 100; index++) {
    const input = { operationId: randomUUID(), command: "setGate", recordId: hidden.id, generation: snapshot.generation, expectedRevision: hidden.provenance.sourceRevision, payload: { gate: "H" + index } };
    const response = hiddenBy === "foreign-realm" ? await legacy!.request(legacyRoot! + "/commands", input) : await source.client.request(root + "/commands", input, { headers: source.headers });
    assert.equal(response.status, 202); assert.equal(response.body.operationId, input.operationId); hiddenInputs.push(input);
    await waitPending(source, workspaceId, input.operationId);
  }
  if (hiddenBy === "current-scope") assert.equal((await source.admin.request(root + "/grants", { actorId: adminActorId, role: "administrator", airlines: ["LAB"], stations: ["BOS"], capabilities }, { headers: source.adminHeaders })).status, 201);
  // Do not reconcile the allowed original here: that would add a newer allowed audit row.
  const stored = originals(source.lab.databasePath, workspaceId), retained = auditStorage(source.lab.databasePath, workspaceId, visibleInput.operationId);
  const provider = await source.provider.control();
  assert.equal(stored.length, 101); assert.equal(retained.count < 1000, true, "The permitted audit rows are still retained; this is not compaction.");
  assert.ok(retained.allowedRetained.length > 0); assert.equal(retained.rawNewest100.length, 100); assert.ok(retained.rawNewest100.every(row => row.subject !== visibleInput.operationId));
  assert.deepEqual(stored.slice(1).map(row => row.operationId), hiddenInputs.map(row => row.operationId));
  assert.ok(stored.slice(1).every(row => hiddenBy === "current-scope" ? row.station === "JFK" : row.realm === "legacy"));
  assert.deepEqual(provider.effects, []); assert.equal(provider.operations.length, 101); assert.ok(provider.operations.every((row: { status: string }) => row.status === "accepted"));
  const posts = source.wire.requests.filter(row => row.method === "POST" && row.path === "/commands"); assert.equal(posts.length, 101);
  const auditReply = await source.admin.request(root + "/audit?purpose=originals"); assert.equal(auditReply.status, 200);
  const audit = sourceOriginalAuditSchema.parse(auditReply.body), visible = audit.entries.filter(row => row.subject === visibleInput.operationId);
  const hiddenIds = new Set<string>(hiddenInputs.map(row => row.operationId));
  source.facts.auditWindow = { hiddenBy, workspaceId, connectionId, visibleInput, visibleOriginal, baselineAudit: baselineAudit.body, hiddenInputs, stored, retained, audit: auditReply.body, independentlyPending: provider.operations, providerCommandPosts: posts.length, providerEffects: provider.effects.length };
  assert.ok(visible.length > 0, "The newest authorized retained audit must include the older permitted Native original after filtering newer hidden originals.");
  assert.ok(audit.entries.every(row => !hiddenIds.has(row.subject ?? "")), "Hidden scope or realm originals stay private.");
  assert.ok(audit.entries.length <= 100); assert.deepEqual((await source.provider.control()).effects, []); assert.equal(source.wire.requests.filter(row => row.method === "POST" && row.path === "/commands").length, posts.length);
});
