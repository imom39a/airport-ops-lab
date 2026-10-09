import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { currentNamingSchema, sourceOriginalResultSchema } from "@airline/contracts";
import { namingHeaders } from "@airline/operational-client";
import { nativeSourceRecoveryFixture, sourceFlightExternalId } from "../support/product-source-recovery-fixture.js";
import { eventually } from "../support/source-lab.js";
import { sourcesRollout } from "../support/product-sources-fixture.js";

test("a granted Native source operator submits one exact gate original and reconciles it without repeating the provider effect", async t => {
  const source = await nativeSourceRecoveryFixture(t);
  const input = Object.freeze({
    operationId: randomUUID(), command: "setGate", recordId: source.flight.id,
    generation: source.snapshot.generation, expectedRevision: source.flight.provenance.sourceRevision,
    payload: Object.freeze({ gate: "B20" }),
  });
  assert.equal(input.expectedRevision, 1);
  assert.deepEqual(source.wire.requests.filter(request => request.method === "POST" && request.path === "/commands"), []);
  const accepted = await source.client.request(source.root + "/commands", input, { headers: source.headers });
  source.facts.admission = { input, status: accepted.status, body: accepted.body };
  assert.equal(accepted.status, 202, "A lawfully granted Native source command is admitted at the real resource boundary.");
  assert.equal(accepted.body.operationId, input.operationId);
  assert.equal(accepted.body.status, "localaccepted");
  assert.equal(accepted.body.connectionId, source.connectionId);
  assert.equal(accepted.body.recordId, input.recordId);
  assert.equal(accepted.body.generation, input.generation);

  const inspection = await eventually(() => source.provider.control(), value => value.effects.length === 1);
  const providerKey = createHash("sha256").update(JSON.stringify([source.tenantId, input.operationId])).digest("hex").slice(0, 32);
  assert.deepEqual(inspection.effects, [{ operationId: providerKey, externalId: sourceFlightExternalId, gate: "B20" }]);
  const transmitted = source.wire.requests.filter(request => request.method === "POST" && request.path === "/commands");
  assert.equal(transmitted.length, 1);
  assert.deepEqual(transmitted[0]!.command, { operationId: providerKey, command: "setGate", externalId: sourceFlightExternalId, expectedRevision: 1, payload: { gate: "B20" } });
  assert.equal(transmitted[0]!.status, 200);

  const original = await eventually(() => source.client.request(source.root + "/operations/" + input.operationId), value => value.body.status === "confirmed");
  assert.equal(original.status, 200);
  assert.equal(original.body.operationId, input.operationId);
  assert.equal(original.body.recordId, input.recordId);
  assert.equal(original.body.connectionId, source.connectionId);
  assert.equal(original.body.dispatchAdmission, "io-started");
  assert.equal(original.body.attempts, 1);
  assert.deepEqual(original.body.result, { recordId: input.recordId, gate: "B20", sourceRevision: 2 });
  const duplicate = await source.client.request(source.root + "/commands", input, { headers: source.headers });
  assert.equal(duplicate.status, 202);
  assert.equal(duplicate.body.status, "confirmed");
  assert.equal(duplicate.body.operationId, input.operationId);
  const altered = await source.client.request(source.root + "/commands", { ...input, payload: { gate: "C21" } }, { headers: source.headers });
  assert.equal(altered.status, 409);
  assert.equal(altered.body.error.code, "OPERATION_ID_REUSED");
  assert.equal(source.wire.requests.filter(request => request.method === "POST" && request.path === "/commands").length, 1);
  assert.equal((await source.provider.control()).effects.length, 1);
  source.facts.outcome = { originalStatus: original.status, original: original.body, exactRetryStatus: duplicate.status, alteredRetryStatus: altered.status, providerKey, effects: 1, commandPosts: 1 };
});

test("a currently granted Native actor reconciles its exact committed original after Sources rollout withdraws without permitting fresh work", async t => {
  let enabled = true;
  const source = await nativeSourceRecoveryFixture(t, {
    evidenceName: "rollout-original",
    rollout: { ...sourcesRollout, async resolveBooleanEvaluation(key, value) {
      return { value: key === "ui.sources" ? enabled : key === "ui.workspace-admin" ? true : value, reason: "STATIC" };
    } },
  });
  const input = { operationId: randomUUID(), command: "setGate", recordId: source.flight.id,
    generation: source.snapshot.generation, expectedRevision: 1, payload: { gate: "D31" } };
  const admitted = await source.client.request(source.root + "/commands", input, { headers: source.headers });
  assert.equal(admitted.status, 202);
  const committed = await eventually(() => source.client.request(source.root + "/operations/" + input.operationId), value => value.body.status === "confirmed");
  assert.equal(committed.status, 200);
  assert.equal(committed.body.operationId, input.operationId);
  const providerKey = createHash("sha256").update(JSON.stringify([source.tenantId, input.operationId])).digest("hex").slice(0, 32);
  assert.deepEqual((await source.provider.control()).effects, [{ operationId: providerKey, externalId: sourceFlightExternalId, gate: "D31" }]);
  enabled = false;
  const module = await source.client.request(`/api/v1/app/workspaces/${source.workspaceId}/modules/sources`);
  assert.equal(module.status, 404);
  assert.equal(module.body.error.code, "MODULE_WITHDRAWN");
  assert.equal((await source.client.request(source.root + "/snapshot")).status, 404);
  const fresh = await source.client.request(source.root + "/commands", { ...input, operationId: randomUUID(), expectedRevision: 2, payload: { gate: "D32" } }, { headers: source.headers });
  assert.equal(fresh.status, 404);
  assert.equal(fresh.body.error.code, "MODULE_WITHDRAWN");
  const original = await source.client.request(source.root + "/operations/" + input.operationId);
  source.facts.withdrawnRecovery = { input, committed: committed.body, moduleStatus: module.status, freshStatus: fresh.status,
    status: original.status, body: original.body, providerKey };
  assert.equal(original.status, 200, "Original observation has its own current recovery purpose independent of fresh Sources rollout.");
  assert.equal(original.body.operationId, input.operationId);
  assert.equal(original.body.recordId, input.recordId);
  assert.equal(original.body.connectionId, source.connectionId);
  assert.equal(original.body.status, "confirmed");
  assert.equal(original.body.dispatchAdmission, "io-started");
  assert.equal(original.body.attempts, 1);
  assert.deepEqual(original.body.result, { recordId: input.recordId, gate: "D31", sourceRevision: 2 });
  assert.equal(source.wire.requests.filter(request => request.path === "/commands").length, 1);
  assert.equal((await source.provider.control()).effects.length, 1);
});

const rollout: typeof sourcesRollout = { ...sourcesRollout, metadata: { name: "native-pending-mandatory-facts-77" }, async resolveBooleanEvaluation(key, value) { return { value: ["ui.sources", "ui.workspace-admin", "ui.client-naming"].includes(key) ? true : value, reason: "STATIC" }; } };
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
function retained(databasePath: string, operationId: string) {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const row = database.prepare("SELECT envelope,destination,receipt,state.value AS state FROM external_operations AS operation JOIN source_operation_state AS state ON state.tenant_id=operation.tenant_id AND state.operation_id=operation.operation_id WHERE operation.operation_id=?").get(operationId); assert.ok(row);
    const state = JSON.parse(String(row.state)), destination = JSON.parse(String(row.destination));
    return { envelope: String(row.envelope), destination: String(row.destination), receipt: JSON.parse(String(row.receipt)), providerKey: destination.requestKey,
      admission: state.admission, attempts: state.attempts, originalCredentialDigest: digest(JSON.stringify(state.originalCredential)), dispatchCredentialDigest: digest(JSON.stringify(state.dispatchCredential)) };
  } finally { database.close(); }
}
function providerRetained(databasePath: string, providerKey: string) {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try { const row = database.prepare("SELECT request,result FROM operations WHERE id=?").get(providerKey); assert.ok(row); return { request: String(row.request), result: JSON.parse(String(row.result)) }; }
  finally { database.close(); }
}
async function complete(source: Awaited<ReturnType<typeof nativeSourceRecoveryFixture>>, providerKey: string) {
  const response = await fetch(source.provider.base + "/control", { method: "POST", headers: { Authorization: "Bearer source-control", "Content-Type": "application/json" }, body: JSON.stringify({ resolveOperationId: providerKey }) });
  return { status: response.status, body: await response.json() };
}
for (const scenario of ["revision-changed", "target-withdrawn", "target-missing", "dated-identity-mismatched", "healthy"] as const) test("Native provider-pending setGate checks " + scenario + " at explicit completion without rewriting or repeating the original", async t => {
  const source = await nativeSourceRecoveryFixture(t, { evidenceName: "native-pending-" + scenario, rollout });
  const profile = await source.client.request(source.root + "/client-naming/profiles", { operationId: randomUUID(), kind: "portable", friendlyLabel: "Synthetic Native pending " + scenario }, { headers: source.headers }); assert.equal(profile.status, 201);
  const unnamed = currentNamingSchema.parse((await source.client.request(source.root + "/client-naming/current")).body); assert.equal(unnamed.state, "unnamed");
  assert.equal((await source.client.request(source.root + "/client-naming/associations", { operationId: randomUUID(), profileId: profile.body.value.id, station: "JFK", expectedBrowserRevision: unnamed.reference.bindingRevision }, { headers: source.headers })).status, 201);
  const named = currentNamingSchema.parse((await source.client.request(source.root + "/client-naming/current")).body); assert.equal(named.state, "named"); if (named.state !== "named") throw Error("A real naming capture is required.");
  const headers = { ...source.headers, ...namingHeaders({ associationId: named.association.associationId, captureReference: named.association.captureReference }) };
  await source.provider.control({ behavior: "pending" });
  const input = { operationId: randomUUID(), command: "setGate", recordId: source.flight.id, generation: source.snapshot.generation, expectedRevision: 1, payload: { gate: "PENDING77" } };
  const admission = await source.client.request(source.root + "/commands", input, { headers }); assert.equal(admission.status, 202); assert.equal(admission.body.status, "localaccepted");
  const settled = await eventually(async () => ({ original: retained(source.lab.databasePath, input.operationId), provider: await source.provider.control() }), value => value.original.receipt.status === "externallyaccepted" && value.provider.operations.some((row: { operationId: string; status: string }) => row.operationId === value.original.providerKey && row.status === "accepted"));
  assert.equal(settled.original.admission, "io-started"); assert.equal(settled.original.attempts, 1); assert.deepEqual(settled.provider.effects, []);
  const beforeReply = await source.client.request(source.root + "/operations/" + input.operationId + "/original"); assert.equal(beforeReply.status, 202);
  const before = sourceOriginalResultSchema.parse(beforeReply.body); assert.equal(before.state, "retained"); if (before.state !== "retained") throw Error("A retained public original is required.");
  assert.deepEqual(before.envelope, input); assert.equal(before.realm, "named"); assert.equal(before.actorId, source.actorId); assert.equal(before.clientAttribution?.clientAttribution?.code, profile.body.value.code);
  const seed = settled.provider.records.find((row: { externalId: string }) => row.externalId === sourceFlightExternalId); assert.ok(seed); assert.equal(seed.revision, 1);
  const storedProviderBefore = providerRetained(source.provider.directory + "/source.sqlite", settled.original.providerKey);
  if (scenario === "revision-changed") await source.provider.control({ record: { ...seed, revision: 2, data: { ...seed.data, gate: "CURRENT77" } } });
  if (scenario === "target-withdrawn") await source.provider.control({ record: { ...seed, revision: 2, deleted: true } });
  if (scenario === "target-missing") await source.provider.control({ omitRecordFromSnapshot: sourceFlightExternalId });
  if (scenario === "dated-identity-mismatched") await source.provider.control({ record: { ...seed, revision: 1, data: { ...seed.data, originDate: "2026-10-05", departureLocalDate: "2026-10-05" } } });
  const changed = await source.provider.control(); assert.deepEqual(changed.effects, []);
  assert.equal(changed.operations.find((row: { operationId: string }) => row.operationId === settled.original.providerKey)?.status, "accepted");
  const completion = await complete(source, settled.original.providerKey), afterCompletion = await source.provider.control();
  const afterReply = await source.client.request(source.root + "/operations/" + input.operationId + "/original");
  const after = sourceOriginalResultSchema.parse(afterReply.body); assert.equal(after.state, "retained"); if (after.state !== "retained") throw Error("Recovery cannot replace the retained original.");
  const storedAfter = retained(source.lab.databasePath, input.operationId), storedProviderAfter = providerRetained(source.provider.directory + "/source.sqlite", settled.original.providerKey);
  const retry = await source.client.request(source.root + "/commands", input, { headers }), recovery = await source.client.request(source.root + "/operations/" + input.operationId + "/original");
  const secondCompletion = await complete(source, settled.original.providerKey), final = await source.provider.control();
  source.facts.nativePendingMandatoryFacts = { scenario, input, admission: { status: admission.status, body: admission.body }, providerBefore: settled.provider, before, storedBefore: settled.original, storedProviderBefore, changed, completion, afterCompletion, afterReply: { status: afterReply.status, body: afterReply.body }, storedAfter, storedProviderAfter, retry: { status: retry.status, body: retry.body }, recovery: { status: recovery.status, body: recovery.body }, secondCompletion, final };
  assert.deepEqual(after.envelope, input); assert.deepEqual(after.target, before.target); assert.deepEqual(after.clientAttribution, before.clientAttribution); assert.equal(after.actorId, before.actorId); assert.equal(after.realm, before.realm);
  assert.equal(storedAfter.envelope, settled.original.envelope); assert.equal(storedAfter.destination, settled.original.destination); assert.equal(storedAfter.originalCredentialDigest, settled.original.originalCredentialDigest); assert.equal(storedAfter.dispatchCredentialDigest, settled.original.dispatchCredentialDigest);
  assert.equal(storedProviderAfter.request, storedProviderBefore.request); assert.equal(retry.status, 202); assert.deepEqual(recovery.body.envelope, input);
  assert.equal(source.wire.requests.filter(row => row.method === "POST" && row.path === "/commands").length, 1);
  if (scenario === "healthy") {
    assert.equal(completion.status, 200); assert.deepEqual(afterCompletion.effects, [{ operationId: settled.original.providerKey, externalId: sourceFlightExternalId, gate: "PENDING77" }]);
    assert.equal(after.receipt.status, "confirmed"); assert.equal(final.effects.length, 1, "Healthy unchanged pending completion, retries, recovery and repeated completion retain one provider effect.");
  } else {
    assert.equal(afterCompletion.effects.length, 0, "Changed, deleted, missing or mismatched mandatory facts must not establish an invalid pending provider effect.");
    assert.notEqual(after.receipt.status, "confirmed"); assert.equal(final.effects.length, 0);
  }
});

test("Native pending retained original without provider admission interpretation stays unknown without guessing current target facts", async t => {
  const scenario = "retained-admission-unavailable";
  const source = await nativeSourceRecoveryFixture(t, { evidenceName: "native-pending-" + scenario, rollout });
  const profile = await source.client.request(source.root + "/client-naming/profiles", { operationId: randomUUID(), kind: "portable", friendlyLabel: "Synthetic Native pending " + scenario }, { headers: source.headers }); assert.equal(profile.status, 201);
  const unnamed = currentNamingSchema.parse((await source.client.request(source.root + "/client-naming/current")).body); assert.equal(unnamed.state, "unnamed");
  assert.equal((await source.client.request(source.root + "/client-naming/associations", { operationId: randomUUID(), profileId: profile.body.value.id, station: "JFK", expectedBrowserRevision: unnamed.reference.bindingRevision }, { headers: source.headers })).status, 201);
  const named = currentNamingSchema.parse((await source.client.request(source.root + "/client-naming/current")).body); assert.equal(named.state, "named"); if (named.state !== "named") throw Error("A real naming capture is required.");
  const headers = { ...source.headers, ...namingHeaders({ associationId: named.association.associationId, captureReference: named.association.captureReference }) };
  await source.provider.control({ behavior: "pending" });
  const input = { operationId: randomUUID(), command: "setGate", recordId: source.flight.id, generation: source.snapshot.generation, expectedRevision: 1, payload: { gate: "PENDING77" } };
  const admission = await source.client.request(source.root + "/commands", input, { headers }); assert.equal(admission.status, 202); assert.equal(admission.body.status, "localaccepted");
  const settled = await eventually(async () => ({ original: retained(source.lab.databasePath, input.operationId), provider: await source.provider.control() }), value => value.original.receipt.status === "externallyaccepted" && value.provider.operations.some((row: { operationId: string; status: string }) => row.operationId === value.original.providerKey && row.status === "accepted"));
  assert.equal(settled.original.admission, "io-started"); assert.equal(settled.original.attempts, 1); assert.deepEqual(settled.provider.effects, []);
  const beforeReply = await source.client.request(source.root + "/operations/" + input.operationId + "/original"); assert.equal(beforeReply.status, 202);
  const before = sourceOriginalResultSchema.parse(beforeReply.body); assert.equal(before.state, "retained"); if (before.state !== "retained") throw Error("A retained public original is required.");
  assert.deepEqual(before.envelope, input); assert.equal(before.realm, "named"); assert.equal(before.actorId, source.actorId); assert.equal(before.clientAttribution?.clientAttribution?.code, profile.body.value.code);
  const seed = settled.provider.records.find((row: { externalId: string }) => row.externalId === sourceFlightExternalId); assert.ok(seed); assert.equal(seed.revision, 1);
  const storedProviderBefore = providerRetained(source.provider.directory + "/source.sqlite", settled.original.providerKey);
  // Controlled retained-interpretation fault after real Native admission and independent pending evidence.
  // This does not claim a genuine historical-store upgrade.
  const database = new DatabaseSync(source.provider.directory + "/source.sqlite");
  let subjectBefore: string;
  try {
    const admitted = database.prepare("SELECT subject FROM gate_admissions WHERE operation_id=?").get(settled.original.providerKey); assert.ok(admitted);
    subjectBefore = String(admitted.subject);
    assert.deepEqual(JSON.parse(subjectBefore), [sourceFlightExternalId, "LAB", "JFK", "LAB", "102", "2026-10-04", "JFK"]);
    assert.equal(Number(database.prepare("DELETE FROM gate_admissions WHERE operation_id=?").run(settled.original.providerKey).changes), 1);
    assert.equal(database.prepare("SELECT subject FROM gate_admissions WHERE operation_id=?").get(settled.original.providerKey), undefined);
  } finally { database.close(); }
  source.facts.retainedInterpretationFault = { classification: "Synthetic retained admission-interpretation loss; no genuine upgrade claim", providerKey: settled.original.providerKey, subjectBefore, removedAdmissionRows: 1, currentProviderRecordUnchanged: seed };
  const changed = await source.provider.control(); assert.deepEqual(changed.effects, []);
  assert.equal(changed.operations.find((row: { operationId: string }) => row.operationId === settled.original.providerKey)?.status, "accepted");
  const completion = await complete(source, settled.original.providerKey), afterCompletion = await source.provider.control();
  const afterReply = await source.client.request(source.root + "/operations/" + input.operationId + "/original");
  const after = sourceOriginalResultSchema.parse(afterReply.body); assert.equal(after.state, "retained"); if (after.state !== "retained") throw Error("Recovery cannot replace the retained original.");
  const storedAfter = retained(source.lab.databasePath, input.operationId), storedProviderAfter = providerRetained(source.provider.directory + "/source.sqlite", settled.original.providerKey);
  const retry = await source.client.request(source.root + "/commands", input, { headers }), recovery = await source.client.request(source.root + "/operations/" + input.operationId + "/original");
  const secondCompletion = await complete(source, settled.original.providerKey), final = await source.provider.control();
  source.facts.nativePendingMandatoryFacts = { scenario, input, admission: { status: admission.status, body: admission.body }, providerBefore: settled.provider, before, storedBefore: settled.original, storedProviderBefore, changed, completion, afterCompletion, afterReply: { status: afterReply.status, body: afterReply.body }, storedAfter, storedProviderAfter, retry: { status: retry.status, body: retry.body }, recovery: { status: recovery.status, body: recovery.body }, secondCompletion, final };
  assert.deepEqual(after.envelope, input); assert.deepEqual(after.target, before.target); assert.deepEqual(after.clientAttribution, before.clientAttribution); assert.equal(after.actorId, before.actorId); assert.equal(after.realm, before.realm);
  assert.equal(storedAfter.envelope, settled.original.envelope); assert.equal(storedAfter.destination, settled.original.destination); assert.equal(storedAfter.originalCredentialDigest, settled.original.originalCredentialDigest); assert.equal(storedAfter.dispatchCredentialDigest, settled.original.dispatchCredentialDigest);
  assert.equal(storedProviderAfter.request, storedProviderBefore.request); assert.equal(retry.status, 202); assert.deepEqual(recovery.body.envelope, input);
  assert.equal(source.wire.requests.filter(row => row.method === "POST" && row.path === "/commands").length, 1);
  assert.equal(completion.status, 200);
  assert.equal(afterCompletion.effects.length, 0, "An absent retained admission cannot infer authority from the unchanged current record.");
  assert.equal(after.receipt.status, "unknown");
  assert.equal(afterCompletion.operations[0].status, "unknown");
  assert.equal(final.operations[0].status, "unknown");
  assert.equal(final.effects.length, 0);
});
