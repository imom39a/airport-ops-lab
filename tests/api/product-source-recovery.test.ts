import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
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
