import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createHash, randomUUID } from "node:crypto";
import { nativeSourceRecoveryFixture, sourceFlightExternalId } from "../support/product-source-recovery-fixture.js";
import { ProductClient, employee } from "../support/product-identity.js";
import { eventually } from "../support/source-lab.js";
import type { IntegrationProfile } from "../../apps/service/src/integrations/runtime.js";
import { sourcePlatform } from "../support/product-sources-fixture.js";
import { sourceSnapshotSchema } from "@airline/contracts";

async function launch(databasePath: string, profile: IntegrationProfile, now: number) {
  const child = spawn(process.execPath, ["--import", "tsx", "tests/support/product-source-process.ts"], {
    env: { ...process.env, SOURCE_PROCESS_DB: databasePath, SOURCE_PROCESS_PROFILES: JSON.stringify([profile]), SOURCE_PROCESS_NOW: String(now) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let diagnostic = "";
  child.stderr.on("data", chunk => { diagnostic = (diagnostic + String(chunk)).slice(-2000); });
  const exited = once(child, "exit");
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await exited;
  };
  try {
    const base = await new Promise<string>((resolve, reject) => {
      let output = "";
      const deadline = setTimeout(() => reject(new Error("The Native source process did not become ready.")), 5000);
      child.once("exit", () => { clearTimeout(deadline); reject(new Error("The Native source process exited before readiness: " + diagnostic)); });
      child.stdout.on("data", chunk => {
        output = (output + String(chunk)).slice(-2000);
        const line = output.split("\n")[0];
        if (!line) return;
        try { const ready = JSON.parse(line); if (typeof ready.base === "string") { clearTimeout(deadline); resolve(ready.base); } } catch { /* Wait for the complete handshake. */ }
      });
    });
    assert.equal((await fetch(base + "/health/ready")).status, 200);
    return { child, base, stop };
  } catch (error) { await stop(); throw error; }
}

for (const change of ["credential", "grant"]) {
  test("an explicitly resumed Native unsent original cannot be unpaused after current worker " + change + " loss", async t => {
  const now = Date.now();
  let app: Awaited<ReturnType<typeof launch>> | undefined;
  const processEvents: { pid?: number; event: string; signal?: string; at: string }[] = [];
  const source = await nativeSourceRecoveryFixture(t, { evidenceName: "worker-loss-" + change, profile: { maxRequestsPerMinute: 3 }, start: async (database, profile) => {
    app = await launch(database, profile, now);
    processEvents.push({ pid: app.child.pid, event: "initial-ready", at: new Date().toISOString() });
    return { base: app.base, stop: async () => { await app?.stop(); } };
  } });
  source.facts.processEvents = processEvents;
  const second = new ProductClient(source.client.base);
  assert.equal((await second.login("source.originals", employee.password)).status, 200);
  const secondSession = await second.session();
  assert.equal(secondSession.body.identity.actorId, source.actorId);
  const secondHeaders = { "X-CSRF-Token": secondSession.body.csrfToken };
  const input = { operationId: randomUUID(), command: "setGate", recordId: source.flight.id,
    generation: source.snapshot.generation, expectedRevision: 1, payload: { gate: "R10" } };
  const admitted = await source.client.request(source.root + "/commands", input, { headers: source.headers });
  assert.equal(admitted.status, 202);
  const queued = await eventually(() => source.client.request(source.root + "/operations/" + input.operationId), value => value.body.code === "SOURCE_USAGE_LIMIT");
  assert.equal(queued.body.status, "localaccepted");
  assert.equal(queued.body.dispatchAdmission, "not-sent");
  assert.equal(queued.body.attempts, 0);
  assert.equal((await source.provider.control()).effects.length, 0);
  assert.equal(source.wire.requests.filter(request => request.method === "POST" && request.path === "/commands").length, 0);
  assert.equal((await source.client.request("/api/auth/sign-out", {})).status, 200);
  assert.equal((await second.request(`/api/v1/app/workspaces/${source.workspaceId}/modules/sources`)).status, 200);
  const killed = app!;
  await killed.stop();
  assert.equal(killed.child.signalCode, "SIGKILL");
  processEvents.push({ pid: killed.child.pid, event: "before-I/O-killed", signal: killed.child.signalCode!, at: new Date().toISOString() });
  app = await launch(source.lab.databasePath, { ...source.profile, maxRequestsPerMinute: 20 }, now + 61000);
  processEvents.push({ pid: app.child.pid, event: "restored-ready", at: new Date().toISOString() });
  source.client.base = source.admin.base = second.base = app.base;
  assert.equal((await source.client.session()).status, 401, "The revoked original device stays revoked after the real restart.");
  assert.equal((await second.session()).status, 200);
  assert.equal((await source.admin.request(`${source.root}/connections/${source.connectionId}/sync`, {}, { headers: source.adminHeaders })).status, 200);
  const observed = await second.request(source.root + "/operations/" + input.operationId);
  source.facts.recoveredObservation = { input, status: observed.status, body: observed.body };
  assert.equal(observed.status, 202);
  assert.equal(observed.body.operationId, input.operationId);
  assert.equal(observed.body.status, "unknown", "GET observes authoritative absence without adopting the replacement credential or rearming dispatch.");
  assert.equal(observed.body.dispatchAdmission, "not-sent");
  assert.equal(observed.body.attempts, 0);
  assert.equal((await source.provider.control()).effects.length, 0);
  const pauseAttempt = await source.admin.request(`${source.root}/connections/${source.connectionId}/pause`, { dispatchPaused: false }, { headers: source.adminHeaders });
  source.facts.pauseAttempt = { status: pauseAttempt.status, body: pauseAttempt.body };
  assert.equal(pauseAttempt.status, 409);
  assert.equal(pauseAttempt.body.error.code, "RECONCILIATION_REQUIRED", "Connection administration cannot adopt an unknown original's credential.");
  assert.equal((await second.request(source.root + "/operations/" + input.operationId)).body.status, "unknown");
  const providerKey = createHash("sha256").update(JSON.stringify([source.tenantId, input.operationId])).digest("hex").slice(0, 32);
  // Another explicitly granted workspace proves the scheduler runs while our original stays fenced.
  const workspace = await source.admin.request(`${sourcePlatform}/tenants/${source.tenantId}/workspaces`, { name: "Synthetic scheduler ordering desk", mode: "connected", airlines: ["LAB"], stations: ["JFK"] }, { headers: source.adminHeaders });
  assert.equal(workspace.status, 201);
  const otherRoot = `${sourcePlatform}/workspaces/${workspace.body.id}`;
  const adminSession = await source.admin.session();
  assert.equal(adminSession.status, 200);
  const capabilities = ["flight.read", "flight.setGate", "operation.lookup"];
  assert.equal((await source.admin.request(otherRoot + "/grants", { actorId: adminSession.body.identity.actorId, role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities }, { headers: source.adminHeaders })).status, 201);
  assert.equal((await source.admin.request(otherRoot + "/grants", { actorId: source.actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities }, { headers: source.adminHeaders })).status, 201);
  const created = await source.admin.request(otherRoot + "/connections", { profileId: source.profile.id }, { headers: source.adminHeaders });
  assert.equal(created.status, 201);
  const otherConnection = otherRoot + "/connections/" + created.body.id;
  assert.equal((await source.admin.request(otherConnection + "/sync", {}, { headers: source.adminHeaders })).status, 200);
  assert.equal((await source.admin.request(otherConnection + "/activate", {}, { headers: source.adminHeaders })).status, 200);
  const otherView = await second.request(otherRoot + "/snapshot");
  assert.equal(otherView.status, 200);
  const otherSnapshot = sourceSnapshotSchema.parse(otherView.body);
  assert.equal(otherSnapshot.canOperate, true);
  const otherFlight = otherSnapshot.records.find(record => record.kind === "flightLeg" && record.externalId === sourceFlightExternalId);
  assert.ok(otherFlight);
  await source.provider.control({ behavior: "reject", holdChanges: true });
  const synchronizing = source.admin.request(otherConnection + "/sync", {}, { headers: source.adminHeaders });
  await eventually(() => source.provider.control(), value => value.heldChanges === 1);
  const barrierInput = { ...input, operationId: randomUUID(), recordId: otherFlight.id, generation: otherSnapshot.generation, payload: { gate: "ORDER" } };
  assert.equal((await second.request(otherRoot + "/commands", barrierInput, { headers: secondHeaders })).status, 202);
  const busy = await eventually(() => second.request(otherRoot + "/operations/" + barrierInput.operationId), value => value.body.code === "SOURCE_BUSY");
  assert.equal(busy.body.dispatchAdmission, "not-sent");
  assert.equal(busy.body.attempts, 0);
  await source.provider.control({ releaseChanges: true });
  const synchronization = await synchronizing;
  source.facts.schedulerSynchronization = { status: synchronization.status, body: synchronization.body };
  assert.equal(synchronization.status, 409);
  assert.equal(synchronization.body.error.code, "RECONCILIATION_REQUIRED", "Held source administration cannot adopt the queued original; releasing its provider read still releases the scheduler barrier.");
  const barrier = await eventually(() => second.request(otherRoot + "/operations/" + barrierInput.operationId), value => value.body.status === "rejected");
  assert.equal(barrier.body.code, "PROVIDER_REJECTED");
  assert.equal(barrier.body.attempts, 1);
  const barrierKey = createHash("sha256").update(JSON.stringify([source.tenantId, barrierInput.operationId])).digest("hex").slice(0, 32);
  assert.equal(source.wire.requests.filter(request => request.path === "/commands" && request.command?.operationId === barrierKey).length, 1);
  assert.equal((await second.request(source.root + "/operations/" + input.operationId)).body.status, "unknown");
  assert.equal((await source.provider.control()).effects.length, 0);
  source.facts.schedulerBarrier = { workspaceId: workspace.body.id, original: barrier.body, providerKey: barrierKey, commandPosts: 1, effects: 0 };
  assert.equal(source.wire.requests.filter(request => request.path === "/commands" && request.command?.operationId === providerKey).length, 0);
  await source.provider.control({ behavior: "normal" });
  const resumed = await second.request(`${source.root}/operations/${input.operationId}/resume`, {}, { headers: secondHeaders });
  source.facts.explicitResume = { status: resumed.status, body: resumed.body };
  assert.equal(resumed.status, 202);
  assert.equal(resumed.body.operationId, input.operationId);
  const stillPaused = await source.admin.request(`${source.root}/connections/${source.connectionId}`);
  source.facts.connectionAfterResume = { status: stillPaused.status, dispatchPaused: stillPaused.body.dispatchPaused };
  assert.equal(stillPaused.status, 200);
  assert.equal(stillPaused.body.dispatchPaused, true, "Explicit original resumption does not unpause its connection.");
  assert.equal(source.wire.requests.filter(request => request.path === "/commands" && request.command?.operationId === providerKey).length, 0);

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
