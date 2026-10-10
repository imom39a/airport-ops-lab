import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { randomUUID, createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { canonicalAgentTaskRequest, agentTaskCreateSchema } from "@airline/contracts";
import { ProductClient } from "../support/product-identity.js";
import { awaitTask, configurationTaskLab, configurationTaskRequest, discardTaskReply, taskMutation, taskRead, taskRoot, agentTargetQuery } from "../support/agent-task-fixture.js";

async function freePort() { const server = createServer(); server.listen(0, "127.0.0.1"); await once(server, "listening"); const address = server.address(); assert.ok(address && typeof address !== "string"); await new Promise<void>(resolve => server.close(() => resolve())); return address.port; }
async function taskProcess(database: string, configuration: string, requestedPort?: number) {
  const port = requestedPort ?? await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["--import", "tsx", "tests/support/agent-task-process.ts", database, String(port), configuration], { stdio: ["ignore", "pipe", "pipe"] });
  let output = ""; for (const stream of [child.stdout!, child.stderr!]) stream.on("data", value => { output = (output + value).slice(-20_000); });
  const exited = once(child, "exit");
  const stop = async (signal: NodeJS.Signals = "SIGKILL") => { if (child.exitCode === null && child.signalCode === null) child.kill(signal); await exited; };
  try {
    const startupDeadline = Date.now() + 30_000;
    while (Date.now() < startupDeadline) {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error("Task process exited: " + output);
      try {
        const signal = AbortSignal.timeout(Math.min(2_000, Math.max(1, startupDeadline - Date.now())));
        if ((await fetch(base + "/health/ready", { signal })).ok) return { base, port, child, stop, output: () => output };
      } catch {}
      await new Promise<void>(resolve => setTimeout(resolve, 20));
    }
    throw new Error("Task process readiness failed: " + output);
  } catch (error) { await stop(); throw error; }
}
function marker(database: string) {
  const db = new DatabaseSync(database, { readOnly: true });
  try { return db.prepare("SELECT id,value,revision,effect_count FROM test_agent_task_markers WHERE id='synthetic-marker'").get() ?? null; } finally { db.close(); }
}

test("a genuine task authority process restart preserves committed scalar originals and never repeats the effect", { timeout: 120_000 }, async t => {
  const fixture = await configurationTaskLab();
  const configuration = join(fixture.lab.directory, "task-process-platform.json"); await writeFile(configuration, JSON.stringify({ workspaceAdmin: { available: true, enabled: true } }));
  await fixture.lab.stop();
  let child: Awaited<ReturnType<typeof taskProcess>>;
  try { child = await taskProcess(fixture.lab.databasePath, configuration); } catch (error) { await fixture.dispose(); throw error; }
  t.after(async () => { await child.stop(); await fixture.dispose(); });
  const owner = new ProductClient(child.base); owner.cookie = fixture.owner.cookie;
  const input = configurationTaskRequest(fixture.installation.id), digest = createHash("sha256").update(canonicalAgentTaskRequest("POST", taskRoot + "/agent-tasks", agentTaskCreateSchema.parse(input))).digest("hex");
  await discardTaskReply(owner, "/agent-tasks", input, 201);
  await child.stop(); child = await taskProcess(fixture.lab.databasePath, configuration, child.port);
  const lookup = await owner.request(`${taskRoot}/agent-tasks/creations/${input.requestId}?target=${agentTargetQuery(fixture.target)}&digest=${digest}`); assert.equal(lookup.status, 200, JSON.stringify(lookup.body));
  const taskId = lookup.body.taskId as string, waiting = await awaitTask(owner, taskId, value => value.status === "waiting_input" && value.reviewRequests.length === 1), request = waiting.reviewRequests[0]!;
  const review = await taskMutation(owner, `/agent-tasks/${taskId}/reviews`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: waiting.revision, reviewRequestId: request.id, reviewTypeId: request.reviewTypeId, reviewVersion: request.reviewVersion, payload: { ...request.payload, decision: "cleared", note: "Staff reviewed the exact retained configuration task." } }); assert.equal(review.status, 201);
  const prepared = await awaitTask(owner, taskId, value => value.status === "waiting_approval"), proposal = prepared.proposals.find(value => value.state === "prepared")!;
  const approval = { contractVersion: 1, requestId: randomUUID(), expectedRevision: prepared.revision, proposalId: proposal.id, proposalRevision: proposal.revision, proposalDigest: proposal.digest, mandateId: proposal.mandateId, mandateRevision: proposal.mandateRevision, decision: "approve" };
  await discardTaskReply(owner, `/agent-tasks/${taskId}/decisions`, approval, 201);
  const complete = await awaitTask(owner, taskId, value => value.status === "completed"); assert.equal(complete.actions.length, 1); const action = complete.actions[0]!, actualBefore = marker(fixture.lab.databasePath); assert.equal(actualBefore!.effect_count, 1);
  await child.stop(); child = await taskProcess(fixture.lab.databasePath, configuration, child.port);
  const restored = await taskRead(owner, taskId); assert.equal(restored.actions.length, 1); assert.deepEqual(restored.actions[0], action); assert.equal(restored.status, "completed");
  const outcome = await owner.request(`${taskRoot}/agent-tasks/${taskId}/actions/${action.id}/outcome`); assert.equal(outcome.status, 200, JSON.stringify(outcome.body)); assert.ok(JSON.stringify(outcome.body).includes(action.operationId));
  const retry = await taskMutation(owner, `/agent-tasks/${taskId}/decisions`, approval); assert.equal(retry.status, 201); assert.deepEqual(marker(fixture.lab.databasePath), actualBefore);
  const db = new DatabaseSync(fixture.lab.databasePath, { readOnly: true });
  try { assert.equal(db.prepare("SELECT COUNT(*) AS count FROM test_agent_task_marker_originals WHERE operation_id=?").get(action.operationId)!.count, 1); assert.equal(db.prepare("SELECT COUNT(*) AS count FROM agent_actions WHERE task_id=?").get(taskId)!.count, 1); } finally { db.close(); }
  t.diagnostic(JSON.stringify({ taskId, originalOperationId: action.operationId, actionId: action.id, actualBefore, actualAfter: marker(fixture.lab.databasePath), originalReceipt: action.receipt, genuineProcessRestarts: 2 }));
});
