import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { sourceSnapshotSchema } from "@airline/contracts";
import { LabClient } from "./helpers.js";
import { nativeSourceRecoveryFixture, sourceFlightExternalId } from "../support/product-source-recovery-fixture.js";
import { eventually } from "../support/source-lab.js";

function originalIdentity(databasePath: string, operationId: string) {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const row = database.prepare("SELECT operation_id,actor_id,tenant_id,workspace_id,envelope,destination FROM external_operations WHERE operation_id=?").get(operationId);
    const state = database.prepare("SELECT value FROM source_operation_state WHERE operation_id=?").get(operationId);
    assert.ok(row && state, "The exact original and its durable credential reference exist independently.");
    const durable = JSON.parse(String(state.value)), destination = JSON.parse(String(row.destination));
    return { operationId: row.operation_id, actorId: row.actor_id, tenantId: row.tenant_id, workspaceId: row.workspace_id,
      realm: durable.originalCredential.realm, providerOperationId: destination.requestKey,
      envelopeSha256: createHash("sha256").update(String(row.envelope)).digest("hex"),
      dispatchAdmission: durable.admission, attempts: durable.attempts };
  } finally { database.close(); }
}
function safeReply(value: { status: number; body: any }) {
  return { status: value.status, code: value.body?.error?.code ?? null, operationId: value.body.operationId ?? value.body.receipt?.operationId ?? null,
    originalStatus: value.body.status ?? value.body.receipt?.status ?? null, realm: value.body.realm ?? null, actorId: value.body.actorId ?? null };
}

test("current Native and Legacy administrators reconcile only originals in their established credential realm", async t => {
  const source = await nativeSourceRecoveryFixture(t, { evidenceName: "realm-originals" });
  const legacy = await LabClient.create(source.lab.base);
  await legacy.staff();
  const legacySession = await legacy.request("/session");
  assert.equal(legacySession.status, 200);
  const legacyActorId: string = legacySession.body.actorId;
  assert.notEqual(legacyActorId, source.actorId);
  const adminSession = await source.admin.session();
  assert.equal(adminSession.status, 200); assert.notEqual(legacyActorId, adminSession.body.actorId);
  assert.equal((await legacy.request("/app/session")).status, 401, "The real Legacy credential cannot become a Native credential.");
  assert.equal((await source.admin.request(`/api/v1/app/operations/platform/tenants/${source.tenantId}/memberships`,
    { actorId: legacyActorId, role: "tenant-admin" }, { headers: source.adminHeaders })).status, 201);
  assert.equal((await source.admin.request(source.root + "/grants", { actorId: legacyActorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"],
    capabilities: ["flight.read", "flight.setGate", "operation.lookup"] }, { headers: source.adminHeaders })).status, 201);
  const legacyRoot = `/platform/workspaces/${source.workspaceId}`;
  const access = await legacy.request(legacyRoot);
  assert.equal(access.status, 200); assert.equal(access.body.actorId, legacyActorId);
  assert.equal(access.body.canAdmin, true); assert.equal(access.body.canOperate, true);
  assert.deepEqual(access.body.airlines, ["LAB"]); assert.deepEqual(access.body.stations, ["JFK"]);

  const nativeInput = { operationId: randomUUID(), command: "setGate", recordId: source.flight.id,
    generation: source.snapshot.generation, expectedRevision: 1, payload: { gate: "B51" } };
  const nativeAccepted = await source.client.request(source.root + "/commands", nativeInput, { headers: source.headers });
  assert.equal(nativeAccepted.status, 202);
  const nativeOriginal = await eventually(() => source.client.request(source.root + "/operations/" + nativeInput.operationId), value => value.body.status === "confirmed");
  assert.equal(nativeOriginal.status, 200);
  const nativeTyped = await source.client.request(source.root + "/operations/" + nativeInput.operationId + "/original");
  assert.equal(nativeTyped.status, 200); assert.equal(nativeTyped.body.realm, "named"); assert.equal(nativeTyped.body.actorId, source.actorId);
  assert.deepEqual(nativeTyped.body.envelope, nativeInput);
  const currentNativeAdmin = await source.admin.request(source.root + "/operations/" + nativeInput.operationId + "/original");
  assert.equal(currentNativeAdmin.status, 200, "A current Native administrator can observe a permitted Native original without adopting its actor.");
  assert.equal(currentNativeAdmin.body.actorId, source.actorId); assert.deepEqual(currentNativeAdmin.body.envelope, nativeInput);
  assert.equal(currentNativeAdmin.body.resumption, "unavailable");

  assert.equal((await source.admin.request(`${source.root}/connections/${source.connectionId}/sync`, {}, { headers: source.adminHeaders })).status, 200);
  const legacyView = await legacy.request(legacyRoot + "/snapshot");
  assert.equal(legacyView.status, 200);
  const snapshot = sourceSnapshotSchema.parse(legacyView.body), flight = snapshot.records.find(record => record.externalId === sourceFlightExternalId);
  assert.ok(flight); assert.equal(flight.provenance.sourceRevision, 2);
  const legacyInput = { operationId: randomUUID(), command: "setGate", recordId: flight.id,
    generation: snapshot.generation, expectedRevision: flight.provenance.sourceRevision, payload: { gate: "B52" } };
  const legacyAccepted = await legacy.request(legacyRoot + "/commands", legacyInput);
  assert.equal(legacyAccepted.status, 202);
  const legacyOriginal = await eventually(() => legacy.request(legacyRoot + "/operations/" + legacyInput.operationId), value => value.body.status === "confirmed");
  assert.equal(legacyOriginal.status, 200);
  const legacyTyped = await legacy.request(legacyRoot + "/operations/" + legacyInput.operationId + "/original");
  assert.equal(legacyTyped.status, 200); assert.equal(legacyTyped.body.realm, "demo"); assert.equal(legacyTyped.body.actorId, legacyActorId);
  assert.deepEqual(legacyTyped.body.envelope, legacyInput);
  assert.equal((await legacy.request(legacyRoot + "/commands", legacyInput)).status, 202);
  assert.equal((await legacy.request(legacyRoot + "/commands", { ...legacyInput, payload: { gate: "B53" } })).status, 409);

  const before = [originalIdentity(source.lab.databasePath, nativeInput.operationId), originalIdentity(source.lab.databasePath, legacyInput.operationId)];
  const nativeToLegacy = await source.admin.request(source.root + "/operations/" + legacyInput.operationId);
  const legacyToNative = await legacy.request(legacyRoot + "/operations/" + nativeInput.operationId);
  const nativeToLegacyTyped = await source.admin.request(source.root + "/operations/" + legacyInput.operationId + "/original");
  const legacyToNativeTyped = await legacy.request(legacyRoot + "/operations/" + nativeInput.operationId + "/original");
  const nativeToLegacyResume = await source.admin.request(source.root + "/operations/" + legacyInput.operationId + "/resume", {}, { headers: source.adminHeaders });
  const legacyToNativeResume = await legacy.request(legacyRoot + "/operations/" + nativeInput.operationId + "/resume", {});
  const after = [originalIdentity(source.lab.databasePath, nativeInput.operationId), originalIdentity(source.lab.databasePath, legacyInput.operationId)];
  const effects = (await source.provider.control()).effects;
  source.facts.realmContrast = { legacyActorId, legacyAccess: { canAdmin: access.body.canAdmin, canOperate: access.body.canOperate,
    airlines: access.body.airlines, stations: access.body.stations }, nativeInput, legacyInput,
    ownNative: safeReply(nativeOriginal), ownLegacy: safeReply(legacyOriginal), sameRealmNativeAdministrator: safeReply(currentNativeAdmin),
    nativeToLegacy: safeReply(nativeToLegacy), legacyToNative: safeReply(legacyToNative), nativeToLegacyTyped: safeReply(nativeToLegacyTyped), legacyToNativeTyped: safeReply(legacyToNativeTyped),
    nativeToLegacyResume: safeReply(nativeToLegacyResume), legacyToNativeResume: safeReply(legacyToNativeResume), before, after, effects };
  assert.deepEqual(after, before, "Observation and denied resumption cannot rewrite either immutable original or its active worker.");
  assert.equal(source.wire.requests.filter(request => request.method === "POST" && request.path === "/commands").length, 2);
  assert.deepEqual(effects, [
    { operationId: before[0]!.providerOperationId, externalId: sourceFlightExternalId, gate: "B51" },
    { operationId: before[1]!.providerOperationId, externalId: sourceFlightExternalId, gate: "B52" },
  ]);
  for (const foreign of [nativeToLegacy, legacyToNative, nativeToLegacyTyped, legacyToNativeTyped, nativeToLegacyResume, legacyToNativeResume]) {
    assert.equal(foreign.status, 404, "Administrator metadata must not disclose or resume an original in another credential realm.");
    assert.equal(foreign.body.error.code, "OPERATION_NOT_FOUND");
  }
});

test("Native and Legacy unresolved discovery, diagnostics and original audit exclude foreign credential-realm evidence", async t => {
  const source = await nativeSourceRecoveryFixture(t, { evidenceName: "realm-discovery" });
  const legacy = await LabClient.create(source.lab.base); await legacy.staff();
  const legacyActorId: string = (await legacy.request("/session")).body.actorId;
  assert.notEqual(legacyActorId, source.actorId);
  assert.equal((await legacy.request("/app/session")).status, 401);
  assert.equal((await source.admin.request(`/api/v1/app/operations/platform/tenants/${source.tenantId}/memberships`,
    { actorId: legacyActorId, role: "tenant-admin" }, { headers: source.adminHeaders })).status, 201);
  assert.equal((await source.admin.request(source.root + "/grants", { actorId: legacyActorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"],
    capabilities: ["flight.read", "flight.setGate", "operation.lookup"] }, { headers: source.adminHeaders })).status, 201);
  const legacyRoot = `/platform/workspaces/${source.workspaceId}`, access = await legacy.request(legacyRoot);
  assert.equal(access.status, 200); assert.equal(access.body.canAdmin, true); assert.equal(access.body.canOperate, true);
  await source.provider.control({ behavior: "pending" });
  const nativeInput = { operationId: randomUUID(), command: "setGate", recordId: source.flight.id,
    generation: source.snapshot.generation, expectedRevision: 1, payload: { gate: "R71" } };
  const legacyInput = { ...nativeInput, operationId: randomUUID(), payload: { gate: "R72" } };
  assert.equal((await source.client.request(source.root + "/commands", nativeInput, { headers: source.headers })).status, 202);
  assert.equal((await legacy.request(legacyRoot + "/commands", legacyInput)).status, 202);
  await eventually(() => source.client.request(source.root + "/operations/" + nativeInput.operationId), value => value.body.status === "externallyaccepted");
  await eventually(() => legacy.request(legacyRoot + "/operations/" + legacyInput.operationId), value => value.body.status === "externallyaccepted");
  const nativeOwn = await source.admin.request(source.root + "/operations/" + nativeInput.operationId + "/original"),
    legacyOwn = await legacy.request(legacyRoot + "/operations/" + legacyInput.operationId + "/original");
  assert.equal(nativeOwn.status, 202); assert.equal(nativeOwn.body.realm, "named"); assert.deepEqual(nativeOwn.body.envelope, nativeInput);
  assert.equal(legacyOwn.status, 202); assert.equal(legacyOwn.body.realm, "demo"); assert.deepEqual(legacyOwn.body.envelope, legacyInput);
  const before = [originalIdentity(source.lab.databasePath, nativeInput.operationId), originalIdentity(source.lab.databasePath, legacyInput.operationId)];
  const nativePage = await source.admin.request(source.root + "/operations?limit=20"), legacyPage = await legacy.request(legacyRoot + "/operations?limit=20");
  const nativeDiagnostics = await source.admin.request(source.root + "/diagnostics"), legacyDiagnostics = await legacy.request(legacyRoot + "/diagnostics");
  const nativeExport = await source.admin.request(source.root + "/export"), legacyExport = await legacy.request(legacyRoot + "/export");
  const nativeAudit = await source.admin.request(source.root + "/audit?purpose=originals"), legacyAudit = await legacy.request(legacyRoot + "/audit");
  for (const value of [nativePage, legacyPage, nativeDiagnostics, legacyDiagnostics, nativeExport, legacyExport, nativeAudit, legacyAudit]) assert.equal(value.status, 200);
  const ids = (value: { body: { operations: { operationId: string }[] } }) => value.body.operations.map(row => row.operationId);
  const subjects = (value: { body: { entries: { subject: string }[] } }) => [...new Set(value.body.entries.map(row => row.subject).filter(subject => [nativeInput.operationId, legacyInput.operationId].some(operationId => operationId === subject)))];
  const after = [originalIdentity(source.lab.databasePath, nativeInput.operationId), originalIdentity(source.lab.databasePath, legacyInput.operationId)];
  source.facts.realmDiscovery = { nativeInput, legacyInput, before, after,
    nativeIds: ids(nativePage), legacyIds: ids(legacyPage), nativeDiagnosticIds: ids(nativeDiagnostics), legacyDiagnosticIds: ids(legacyDiagnostics),
    nativeExportIds: ids(nativeExport), legacyExportIds: ids(legacyExport), nativeAuditSubjects: subjects(nativeAudit), legacyAuditSubjects: subjects(legacyAudit), effects: (await source.provider.control()).effects };
  assert.deepEqual(after, before); assert.deepEqual((await source.provider.control()).effects, []);
  assert.equal(source.wire.requests.filter(request => request.method === "POST" && request.path === "/commands").length, 2);
  for (const own of [nativePage, nativeDiagnostics, nativeExport]) assert.deepEqual(ids(own), [nativeInput.operationId], "Native administration must exclude every Legacy original before publishing protected evidence.");
  for (const own of [legacyPage, legacyDiagnostics, legacyExport]) assert.deepEqual(ids(own), [legacyInput.operationId], "Legitimate Legacy administration retains its original evidence without Native originals.");
  assert.deepEqual(subjects(nativeAudit), [nativeInput.operationId]); assert.deepEqual(subjects(legacyAudit), [legacyInput.operationId]);
});

for (const corruption of ["missing-reference", "malformed-reference", "missing-state"] as const) {
  test(`a Native original with ${corruption} cannot become a historical Legacy read or adopt current authority`, async t => {
    const source = await nativeSourceRecoveryFixture(t, { evidenceName: `realm-${corruption}` });
    const legacy = await LabClient.create(source.lab.base); await legacy.staff();
    const legacyActorId: string = (await legacy.request("/session")).body.actorId;
    assert.equal((await source.admin.request(`/api/v1/app/operations/platform/tenants/${source.tenantId}/memberships`,
      { actorId: legacyActorId, role: "tenant-admin" }, { headers: source.adminHeaders })).status, 201);
    assert.equal((await source.admin.request(source.root + "/grants", { actorId: legacyActorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"],
      capabilities: ["flight.read", "flight.setGate", "operation.lookup"] }, { headers: source.adminHeaders })).status, 201);
    const legacyRoot = `/platform/workspaces/${source.workspaceId}`;
    const legacyAccess = await legacy.request(legacyRoot);
    assert.equal(legacyAccess.status, 200); assert.equal(legacyAccess.body.canAdmin, true);
    const input = { operationId: randomUUID(), command: "setGate", recordId: source.flight.id,
      generation: source.snapshot.generation, expectedRevision: 1, payload: { gate: "N73" } };
    assert.equal((await source.client.request(source.root + "/commands", input, { headers: source.headers })).status, 202);
    const correctBare = await eventually(() => source.client.request(source.root + "/operations/" + input.operationId), value => value.body.status === "confirmed");
    assert.equal(correctBare.status, 200);
    const correctTyped = await source.client.request(source.root + "/operations/" + input.operationId + "/original");
    assert.equal(correctTyped.status, 200); assert.equal(correctTyped.body.realm, "named"); assert.deepEqual(correctTyped.body.envelope, input);
    const before = originalIdentity(source.lab.databasePath, input.operationId);
    const database = new DatabaseSync(source.lab.databasePath);
    let retained: ReturnType<ReturnType<DatabaseSync["prepare"]>["get"]>;
    let corruptedState: string | null;
    try {
      retained = database.prepare("SELECT envelope,destination,receipt FROM external_operations WHERE operation_id=?").get(input.operationId);
      const stateRow = database.prepare("SELECT value FROM source_operation_state WHERE operation_id=?").get(input.operationId);
      assert.ok(retained && stateRow);
      assert.equal(JSON.parse(String(retained.destination)).credentialRealm, "product");
      if (corruption === "missing-state") {
        database.prepare("DELETE FROM source_operation_state WHERE operation_id=?").run(input.operationId); corruptedState = null;
      } else {
        const state = JSON.parse(String(stateRow.value));
        if (corruption === "missing-reference") delete state.originalCredential;
        else state.originalCredential = { realm: "product", actorId: source.actorId, id: 42 };
        corruptedState = JSON.stringify(state);
        database.prepare("UPDATE source_operation_state SET value=? WHERE operation_id=?").run(corruptedState, input.operationId);
      }
    } finally { database.close(); }
    // Controlled persisted-authority fault after a correct real Native original.
    // It tests the public refusal; it does not claim the server emitted bad authority.
    const denied = [];
    for (const [client, root, headers] of [[source.admin, source.root, source.adminHeaders], [legacy, legacyRoot, undefined]] as const) {
      denied.push(await client.request(root + "/operations/" + input.operationId));
      denied.push(await client.request(root + "/operations/" + input.operationId + "/original"));
      denied.push(await client.request(root + "/operations/" + input.operationId + "/resume", {}, { headers }));
    }
    const nativeExport = await source.admin.request(source.root + "/export"), legacyExport = await legacy.request(legacyRoot + "/export");
    const nativeAudit = await source.admin.request(source.root + "/audit?purpose=originals"), legacyAudit = await legacy.request(legacyRoot + "/audit");
    for (const response of denied) { assert.equal(response.status, 404); assert.equal(response.body.error.code, "OPERATION_NOT_FOUND"); }
    for (const response of [nativeExport, legacyExport]) {
      assert.equal(response.status, 200); assert.ok(!response.body.operations.some((operation: { operationId: string }) => operation.operationId === input.operationId));
    }
    for (const response of [nativeAudit, legacyAudit]) {
      assert.equal(response.status, 200); assert.ok(!response.body.entries.some((entry: { subject: string }) => entry.subject === input.operationId));
    }
    const afterDatabase = new DatabaseSync(source.lab.databasePath, { readOnly: true });
    try {
      assert.deepEqual(afterDatabase.prepare("SELECT envelope,destination,receipt FROM external_operations WHERE operation_id=?").get(input.operationId), retained);
      const state = afterDatabase.prepare("SELECT value FROM source_operation_state WHERE operation_id=?").get(input.operationId);
      assert.equal(state ? String(state.value) : null, corruptedState, "Current observation cannot repair or adopt a missing or malformed original pointer.");
    } finally { afterDatabase.close(); }
    const effects = (await source.provider.control()).effects;
    source.facts.corruptedNativeAuthority = { corruption, input, original: before, correctBare: safeReply(correctBare), correctTyped: safeReply(correctTyped), denied: denied.map(safeReply), effects };
    assert.equal(source.wire.requests.filter(request => request.method === "POST" && request.path === "/commands").length, 1);
    assert.deepEqual(effects, [{ operationId: before.providerOperationId, externalId: sourceFlightExternalId, gate: "N73" }]);
  });
}
