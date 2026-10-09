import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ProductClient, employee } from "../support/product-identity.js";
import { eventually } from "../support/source-lab.js";
import { sourceSnapshotSchema } from "@airline/contracts";
import { nativeResumedUnsentRestartFixture } from "../support/product-source-unsent-restart-fixture.js";

for (const change of ["credential", "grant"]) {
  test("an explicitly resumed Native unsent original cannot be unpaused after current worker " + change + " loss", async t => {
  const { source, second, secondHeaders, input, providerKey, app, workspace, otherRoot, barrierInput } = await nativeResumedUnsentRestartFixture(t, { evidenceName: "worker-loss-" + change });

  const pauseSettled = await eventually(() => second.request(source.root + "/operations/" + input.operationId), value => value.body.status === "localaccepted" && value.body.code === "SOURCE_DISPATCH_PAUSED");
  assert.equal(pauseSettled.status, 202); assert.equal(pauseSettled.body.dispatchAdmission, "not-sent"); assert.equal(pauseSettled.body.attempts, 0);
  source.facts.pauseSettledBeforeLoss = { status: pauseSettled.status, body: pauseSettled.body };
  if (change === "credential") {
    const revoked = await second.request("/api/auth/sign-out", {});
    assert.equal(revoked.status, 200);
    assert.equal((await second.session()).status, 401);
    source.facts.workerLoss = { change, status: revoked.status, sessionStatus: 401 };
  } else {
    const narrowed = await source.admin.request(source.root + "/grants", { actorId: source.actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read", "operation.lookup"] }, { headers: source.adminHeaders });
    assert.equal(narrowed.status, 201);
    const forbidden = await second.request(source.root + "/commands", { ...input, operationId: randomUUID(), payload: { gate: "FORBID" } }, { headers: secondHeaders });
    assert.equal(forbidden.status, 403);
    source.facts.workerLoss = { change, status: narrowed.status, freshCommandStatus: forbidden.status };
  }
  const stillUnsent = await source.admin.request(source.root + "/operations/" + input.operationId);
  source.facts.stillUnsentBeforeUnpause = { status: stillUnsent.status, body: stillUnsent.body };
  assert.equal(stillUnsent.status, 202); assert.equal(stillUnsent.body.status, "localaccepted");
  assert.equal(stillUnsent.body.dispatchAdmission, "not-sent"); assert.equal(stillUnsent.body.attempts, 0);
  const denied = await source.admin.request(source.root + "/connections/" + source.connectionId + "/pause", { dispatchPaused: false }, { headers: source.adminHeaders });
  source.facts.unpauseAfterWorkerLoss = { status: denied.status, code: denied.body.error?.code };
  const paused = await source.admin.request(source.root + "/connections/" + source.connectionId);
  assert.equal(paused.status, 200);
  const orderingDevice = new ProductClient(app!.base);
  assert.equal((await orderingDevice.login("source.originals", employee.password)).status, 200);
  const orderingSession = await orderingDevice.session();
  assert.equal(orderingSession.status, 200); assert.equal(orderingSession.body.identity.actorId, source.actorId);
  const orderingHeaders = { "X-CSRF-Token": orderingSession.body.csrfToken };
  const orderingView = await orderingDevice.request(otherRoot + "/snapshot");
  assert.equal(orderingView.status, 200);
  const orderingScope = sourceSnapshotSchema.parse(orderingView.body);
  assert.equal(orderingScope.canOperate, true); assert.ok(orderingScope.capabilities.includes("flight.setGate"));
  await source.provider.control({ behavior: "reject" });
  const secondBarrier = { ...barrierInput, operationId: randomUUID(), payload: { gate: "FENCE" } };
  assert.equal((await orderingDevice.request(otherRoot + "/commands", secondBarrier, { headers: orderingHeaders })).status, 202);
  const progressed = await eventually(() => orderingDevice.request(otherRoot + "/operations/" + secondBarrier.operationId), value => value.body.status === "rejected");
  assert.equal(progressed.body.code, "PROVIDER_REJECTED"); assert.equal(progressed.body.attempts, 1);
  const observedAfterLoss = await source.admin.request(source.root + "/operations/" + input.operationId);
  const oldPosts = source.wire.requests.filter(request => request.path === "/commands" && request.command?.operationId === providerKey);
  const actualEffects = (await source.provider.control()).effects;
  source.facts.afterLoss = { originalHttpStatus: observedAfterLoss.status, original: observedAfterLoss.body,
    schedulerOrderingOriginal: progressed.body, orderingDeviceRealm: "named", currentOrderingWorkspace: workspace.body.id,
    oldOriginalCommandPosts: oldPosts.length, effects: actualEffects, dispatchPaused: paused.body.dispatchPaused };
  assert.equal(denied.status, 409);
  assert.equal(denied.body.error.code, "RECONCILIATION_REQUIRED");
  assert.equal(paused.body.dispatchPaused, true);
  assert.equal(observedAfterLoss.status, 202);
  assert.equal(observedAfterLoss.body.operationId, input.operationId);
  assert.equal(observedAfterLoss.body.recordId, input.recordId);
  assert.equal(observedAfterLoss.body.connectionId, source.connectionId);
  assert.equal(observedAfterLoss.body.dispatchAdmission, "not-sent");
  assert.equal(observedAfterLoss.body.attempts, 0);
  assert.equal(oldPosts.length, 0);
  assert.deepEqual(actualEffects, []);
  });
}
