import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { ltmEnvironmentFixture, operationsPath as root } from "../support/ltm-environment-fixture.js";
import { ProductClient, employee, productSecret } from "../support/product-identity.js";
import { LabClient, testOrigin, testPassword } from "../api/helpers.js";

test("real scheduler purges expired Scenario bindings while newer Scenarios, shared Operations and Demo retain their policies", { timeout: 45000 }, async t => {
  const disposals: Array<() => Promise<void>> = [];
  let stopProcess = async () => {};
  t.after(async () => { await stopProcess(); for (const dispose of disposals.reverse()) await dispose(); });
  const fixture = await ltmEnvironmentFixture({ after(callback) { disposals.push(callback); } });
  // Reopen an existing03 database. Only Date is controlled; the scheduler, HTTP,
  // authentication and expiry callbacks run in an independent real process.
  await fixture.lab.stop();
  const initial = Date.now(), day = 86400000;
  const entry = `import { mock } from "node:test";
import { once } from "node:events";
mock.timers.enable({apis:["Date"],now:Number(process.env.LTM_RETENTION_NOW)});
const {createService}=await import(${JSON.stringify(new URL("../../apps/service/src/service.js", import.meta.url).href)});
const {hashStaffPassword}=await import(${JSON.stringify(new URL("../../apps/service/src/auth.js", import.meta.url).href)});
const service=await createService({databasePath:process.env.LTM_RETENTION_STORE,origin:${JSON.stringify(testOrigin)},staffPasswordHash:hashStaffPassword(${JSON.stringify(testPassword)}),productIdentity:{secret:${JSON.stringify(productSecret)}},productPlatform:{configurationPath:process.env.LTM_RETENTION_CONFIGURATION},schedulerIntervalMs:25});
service.server.listen(0,"127.0.0.1");await once(service.server,"listening");
process.send({base:"http://127.0.0.1:"+service.server.address().port});
process.on("message",message=>{mock.timers.setTime(message.now);process.send({now:Date.now()});});`;
  const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", entry], { env: { ...process.env,
    LTM_RETENTION_NOW: String(initial), LTM_RETENTION_STORE: fixture.lab.databasePath, LTM_RETENTION_CONFIGURATION: join(fixture.lab.directory, "platform.json") }, stdio: ["ignore", "pipe", "pipe", "ipc"] });
  let diagnostics = "";
  for (const stream of [child.stdout!, child.stderr!]) stream.on("data", bytes => { diagnostics += String(bytes); });
  const exited = once(child, "exit");
  stopProcess = async () => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); await exited; if (diagnostics.includes("FOREIGN KEY")) console.error(diagnostics); };
  const ready = await Promise.race([once(child, "message", { signal: AbortSignal.timeout(10000) }), exited.then(() => { throw Error("Retention process exited: " + diagnostics); })]);
  const base = ready[0].base as string;
  async function advance(days: number) {
    const acknowledged = once(child, "message", { signal: AbortSignal.timeout(3000) });
    child.send({ now: initial + days * day }); await acknowledged;
  }
  async function named() {
    const client = new ProductClient(base); assert.equal((await client.login("ltm.facilitator", employee.password)).status, 200);
    return { client, headers: { "X-CSRF-Token": (await client.session()).body.csrfToken } };
  }
  let actor = await named();
  const scenario = fixture.resources.workspaces.scenarios, operations = fixture.resources.workspaces.operations;
  const select = (environmentId: string, runId?: string) => actor.client.request(`${root}/environments/${environmentId}/select`, runId ? { runId } : {}, { headers: actor.headers });
  const create = async () => { const response = await actor.client.request(root + "/runs", { workspaceId: scenario.workspaceId, kind: "staff", preset: "normal" }, { headers: actor.headers }); assert.equal(response.status, 201); return response.body.runId as string; };
  const shared = (await select(operations.environmentId)).body;
  const ordinaryStaff = await LabClient.create(base); await ordinaryStaff.staff(); const ordinaryStaffRun = await ordinaryStaff.createRun("normal", "staff");
  const old = await create();
  const registration = await actor.client.request(`${root}/runs/${old}/workstations`, { mode: "lobby", station: "JFK" }, { headers: actor.headers }); assert.equal(registration.status, 201);
  const resetEnvelope = { operationId: randomUUID(), command: "reset", workstationId: registration.body.workstationId, payload: {}, expected: {} };
  const reset = await actor.client.request(`${root}/runs/${old}/commands`, resetEnvelope, { headers: actor.headers }); assert.equal(reset.status, 200);
  const replacement = reset.body.outcome.details.replacementRunId as string;
  const rejoined = await actor.client.request(`${root}/runs/${old}/rejoin`, {}, { headers: actor.headers }); assert.equal(rejoined.status, 200); assert.equal(rejoined.body.runId, replacement);
  assert.equal((await select(scenario.environmentId, old)).status, 409);
  assert.equal((await actor.client.request(`${root}/originals/runs/${old}/operations/${resetEnvelope.operationId}`)).status, 200);
  await advance(6); actor = await named();
  const newer = await create(), independent = await create();
  const independentBefore = (await actor.client.request(`${root}/runs/${independent}/snapshot`)).body;
  const visitor = await LabClient.create(base), visitorRun = await visitor.createRun();
  await advance(8);
  const deadline = performance.now() + 4000;
  while (performance.now() < deadline) {
    assert.equal(child.exitCode, null, "Actual scheduler process must survive bounded expiry: " + diagnostics);
    assert.equal(child.signalCode, null, diagnostics);
    const health = await fetch(base + "/health/ready", { signal: AbortSignal.timeout(1000) }); assert.equal(health.status, 200);
    actor = await named();
    const list = await actor.client.request(`${root}/environments?workspaceId=${scenario.workspaceId}`);
    if (!list.body.environments[0].executions.some((execution: { runId: string }) => execution.runId === replacement)) break;
    await delay(25);
  }
  for (const runId of [old, replacement]) {
    assert.equal((await select(scenario.environmentId, runId)).status, 409);
    assert.equal((await actor.client.request(`${root}/runs/${runId}/snapshot`)).status, 404);
    assert.equal((await actor.client.request(`${root}/runs/${runId}/rejoin`, {}, { headers: actor.headers })).status, 404);
  }
  assert.equal((await actor.client.request(`${root}/originals/runs/${old}/operations/${resetEnvelope.operationId}`)).status, 404);
  assert.equal((await select(scenario.environmentId, newer)).status, 200);
  assert.deepEqual((await actor.client.request(`${root}/runs/${independent}/snapshot`)).body, independentBefore);
  assert.deepEqual((await select(operations.environmentId)).body, shared);
  const sharedSnapshot = await actor.client.request(`${root}/runs/${shared.runId}/snapshot`); assert.equal(sharedSnapshot.status, 200); assert.equal(sharedSnapshot.body.run.status, "active");
  const currentVisitor = await LabClient.create(base);
  assert.equal((await currentVisitor.request(`/runs/${ordinaryStaffRun.runId}/snapshot`)).status, 404);
  assert.equal((await currentVisitor.request(`/runs/${visitorRun.runId}/snapshot`)).status, 404);
  const newDemo = await currentVisitor.createRun(); assert.equal(newDemo.run.kind, "visitor"); assert.ok(newDemo.state.flights.every(flight => flight.operatingCarrier === "LAB"));
  console.log(JSON.stringify({ classification: "Existing03 database, separate real scheduler, controlled coherent Date only", boundedExpiredRuns: [old, replacement, visitorRun.runId, ordinaryStaffRun.runId], retainedRuns: [newer, independent, shared.runId], schedulerSurvived: child.exitCode === null, expiredOriginalStatus: 404 }));
});
