import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { administrationTaskSchema, type AdministrationTask } from "@airline/contracts";
import { administrationLab, adminRoot } from "../support/administration-agent-fixture.js";
import { ProductClient } from "../support/product-identity.js";
import { taskRead } from "../support/agent-task-fixture.js";

async function administrationProcess(database: string, configuration: string, endpoint: string, holdHash = false) {
  const child = spawn(process.execPath, ["--import", "tsx", "tests/support/administration-agent-process.ts", database, configuration, endpoint, holdHash ? "hold" : "run"], { stdio: ["ignore", "pipe", "pipe"] });
  const exited = once(child, "exit");
  const stop = async () => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); await exited; };
  let prepared!: () => void;
  const hashPrepared = new Promise<void>(resolve => { prepared = resolve; });
  let output = "", diagnostic = "";
  child.stderr.on("data", value => { diagnostic = (diagnostic + String(value)).slice(-4000); });
  try {
    const base = await new Promise<string>((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error("Administration process readiness timed out: " + diagnostic)), 30_000);
      child.once("exit", () => { clearTimeout(deadline); reject(new Error("Administration process exited before readiness: " + diagnostic)); });
      child.stdout.on("data", value => {
        output += String(value);
        for (;;) {
          const index = output.indexOf("\n"); if (index < 0) break;
          const line = output.slice(0, index); output = output.slice(index + 1);
          const message = JSON.parse(line);
          if (message.event === "hash-prepared") prepared();
          if (message.event === "ready") { clearTimeout(deadline); resolve(message.base); }
        }
      });
    });
    assert.equal((await fetch(base + "/health/ready", { signal: AbortSignal.timeout(5000) })).status, 200);
    return { base, stop, hashPrepared };
  } catch (error) { await stop(); throw error; }
}

test("an Administration process crash before credential commit requires fresh secure input and preserves the original after commit", { timeout: 120_000 }, async t => {
  const cleanup: Array<() => Promise<void>> = [];
  const lab = await administrationLab({ after: callback => { cleanup.push(callback); } });
  await lab.service.close();
  let processFixture: Awaited<ReturnType<typeof administrationProcess>> | undefined;
  t.after(async () => { await processFixture?.stop(); for (const callback of cleanup) await callback(); });
  processFixture = await administrationProcess(lab.databasePath, lab.configurationPath, lab.model.endpoint, true);
  const client = new ProductClient(processFixture.base); client.cookie = lab.client.cookie;
  const headers = { "X-CSRF-Token": (await client.session()).body.csrfToken };
  const requestId = randomUUID(), username = "restart.employee", initialPassword = "Synthetic-interrupted-password-2026", newPassword = "Synthetic-reentered-password-2026";
  lab.model.enqueue({ intents: [{ kind: "onboard", name: "Restart Employee", username, email: "restart.employee@example.invalid" }] });
  const created = await client.request(`${adminRoot}/agent-tasks`, { requestId, installationId: lab.installationId, goal: "Create Restart Employee with username restart.employee and work email restart.employee@example.invalid." }, { headers });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  let task = administrationTaskSchema.parse(created.body);
  const approved = await client.request(`${adminRoot}/agent-tasks/${task.id}/approve`, { requestId: randomUUID(), expectedRevision: task.revision, planDigest: task.planDigest }, { headers });
  assert.equal(approved.status, 200, JSON.stringify(approved.body)); task = administrationTaskSchema.parse(approved.body);
  const original = await taskRead(client, task.executionTaskId!), proposal = original.proposals[0]!;
  const actual = () => {
    const database = new DatabaseSync(lab.databasePath, { readOnly: true });
    try {
      return { accounts: database.prepare("SELECT COUNT(*) AS count FROM product_auth_user WHERE username=?").get(username)!.count,
        actions: database.prepare("SELECT COUNT(*) AS count FROM agent_actions WHERE task_id=?").get(original.taskId)!.count,
        saved: ["administration_workflows", "administration_plan_requests", "agent_tasks", "agent_actions", "agent_requests"].flatMap(table => database.prepare(`SELECT * FROM ${table}`).all()) };
    } finally { database.close(); }
  };
  const interrupted = client.request(`${adminRoot}/agent-tasks/${task.id}/execute`, { expectedRevision: task.revision, planDigest: task.planDigest, secrets: [{ stepId: task.steps[0]!.id, password: initialPassword }] }, { headers }).then(() => "reply", () => "lost");
  await Promise.race([processFixture.hashPrepared, new Promise<never>((_resolve, reject) => { const deadline = setTimeout(() => reject(new Error("Canonical hash preparation was not reached.")), 30_000); deadline.unref(); })]);
  assert.equal(actual().accounts, 0); assert.equal(actual().actions, 0);
  assert.equal(JSON.stringify(actual().saved).includes(initialPassword), false);
  await processFixture.stop(); assert.equal(await interrupted, "lost");
  processFixture = await administrationProcess(lab.databasePath, lab.configurationPath, lab.model.endpoint);
  client.base = processFixture.base;
  const read = async (): Promise<AdministrationTask> => {
    const result = await client.request(`${adminRoot}/agent-requests/${requestId}`); assert.equal(result.status, 200, JSON.stringify(result.body)); return administrationTaskSchema.parse(result.body);
  };
  for (let attempt = 0; attempt < 100; attempt++) {
    task = await read(); if (task.status === "needs-secret") break;
    await new Promise<void>(resolve => setTimeout(resolve, 10));
  }
  assert.equal(task.status, "needs-secret"); assert.equal(task.receipts.length, 0);
  const retained = await taskRead(client, original.taskId);
  assert.equal(retained.proposals[0]!.operationId, proposal.operationId); assert.equal(retained.proposals[0]!.id, proposal.id);
  const empty = await client.request(`${adminRoot}/agent-tasks/${task.id}/execute`, { expectedRevision: task.revision, planDigest: task.planDigest, secrets: [] }, { headers });
  assert.equal(empty.status, 409); assert.equal(actual().accounts, 0); assert.equal(actual().actions, 0);
  task = await read();
  const executed = await client.request(`${adminRoot}/agent-tasks/${task.id}/execute`, { expectedRevision: task.revision, planDigest: task.planDigest, secrets: [{ stepId: task.steps[0]!.id, password: newPassword }] }, { headers });
  assert.equal(executed.status, 200, JSON.stringify(executed.body)); task = administrationTaskSchema.parse(executed.body);
  assert.equal(task.status, "completed"); assert.equal(actual().accounts, 1); assert.equal(actual().actions, 1);
  const committed = await taskRead(client, original.taskId), action = committed.actions[0]!;
  assert.equal(action.operationId, proposal.operationId);
  await processFixture.stop(); processFixture = await administrationProcess(lab.databasePath, lab.configurationPath, lab.model.endpoint);
  client.base = processFixture.base;
  const recovered = await read(); assert.deepEqual(recovered.receipts, task.receipts);
  assert.deepEqual((await taskRead(client, original.taskId)).actions, committed.actions);
  const repeat = await client.request(`${adminRoot}/agent-tasks/${task.id}/execute`, { expectedRevision: recovered.revision, planDigest: recovered.planDigest, secrets: [] }, { headers });
  assert.equal(repeat.status, 200); assert.equal(actual().accounts, 1); assert.equal(actual().actions, 1);
  const employee = new ProductClient(client.base);
  assert.equal((await employee.login(username, initialPassword)).status, 401);
  assert.equal((await employee.login(username, newPassword)).status, 200);
  for (const password of [initialPassword, newPassword]) {
    assert.equal(JSON.stringify(actual().saved).includes(password), false); assert.equal(JSON.stringify(lab.model.requests).includes(password), false);
  }
  assert.equal(lab.model.requests.length, 1);
  t.diagnostic(JSON.stringify({ genuineProcessRestarts: 2, taskId: original.taskId, actionId: action.id, operationId: action.operationId, canonicalAccountCount: actual().accounts, originalCount: actual().actions }));
});
