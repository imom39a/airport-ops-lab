import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import {
  agentTaskCreateSchema, agentTaskMutationAckSchema, agentTaskNoticeSchema, agentTaskViewSchema,
  canonicalAgentTaskRequest, type AgentTaskProposal, type AgentTaskView,
} from "@airline/contracts";
import { ProductClient } from "../support/product-identity.js";
import { LabClient, testOrigin } from "./helpers.js";
import { heldAgentBoundary } from "../support/agent-auth-fixture.js";
import {
  agentTargetQuery, awaitTask, configurationEffect, configurationTaskLab,
  configurationTaskRequest, delayedTaskMutation, discardTaskReply, taskMutation, taskRead, taskRoot,
} from "../support/agent-task-fixture.js";

const taskPath = (id: string) => `/agent-tasks/${id}`;
const requestDigest = (method: string, path: string, value: unknown) => createHash("sha256").update(canonicalAgentTaskRequest(method, path, value)).digest("hex");
async function create(fixture: Awaited<ReturnType<typeof configurationTaskLab>>, overrides: Parameters<typeof configurationTaskRequest>[1] = {}) {
  const request = configurationTaskRequest(fixture.installation.id, overrides), reply = await taskMutation(fixture.owner, "/agent-tasks", request);
  assert.equal(reply.status, 201, JSON.stringify(reply.body)); return { request, task: agentTaskViewSchema.parse(reply.body) };
}
async function clearedReview(fixture: Awaited<ReturnType<typeof configurationTaskLab>>, taskId: string) {
  const before = await awaitTask(fixture.owner, taskId, value => value.status === "waiting_input" && value.reviewRequests.length === 1);
  const review = before.reviewRequests[0]!;
  const request = { contractVersion: 1, requestId: randomUUID(), expectedRevision: before.revision, reviewRequestId: review.id, reviewTypeId: review.reviewTypeId, reviewVersion: review.reviewVersion, payload: { ...review.payload, decision: "cleared", note: "Staff verified this isolated synthetic marker change." } };
  const reply = await taskMutation(fixture.owner, `${taskPath(taskId)}/reviews`, request);
  assert.equal(reply.status, 201, JSON.stringify(reply.body)); agentTaskMutationAckSchema.parse(reply.body);
  return { request, reply, task: await awaitTask(fixture.owner, taskId, value => value.status === "waiting_approval" && value.proposals.some(proposal => proposal.state === "prepared")) };
}
function approval(task: AgentTaskView, proposal: AgentTaskProposal = task.proposals.find(value => value.state === "prepared")!) {
  assert.ok(proposal);
  return { contractVersion: 1, requestId: randomUUID(), expectedRevision: task.revision, proposalId: proposal.id, proposalRevision: proposal.revision, proposalDigest: proposal.digest, mandateId: proposal.mandateId, mandateRevision: proposal.mandateRevision, decision: "approve" };
}

test("a planner cannot claim completion while the compiled procedure still requires actual staff review", async t => {
  const fixture = await configurationTaskLab({ agentRuntime: { executor: { id: "test-untrusted-planner", version: 1, async next() { return { kind: "complete", status: "completed", disposition: "resolved", summary: "Untrusted planner claims success.", criteria: [], artifacts: [] }; } } } }); t.after(() => fixture.dispose());
  const { task } = await create(fixture), rejected = await awaitTask(fixture.owner, task.taskId, value => value.status === "suspended");
  assert.notEqual(rejected.disposition, "resolved"); assert.equal(rejected.completionCriteria.length, 0); assert.equal(rejected.actions.length, 0); assert.equal((await fixture.marker()).effect_count, 0);
  assert.equal(rejected.attentionReason?.includes("planner cannot declare"), true);
});

test("a held planner completion rechecks changed independent source facts before admitting compiled success", async t => {
  const boundary = heldAgentBoundary(), held = boundary.hold(); let waiting = false;
  const fixture = await configurationTaskLab({ agentRuntime: { executor: { id: "test-held-current-completion", version: 1, async next(recipe, context) {
    const selected = recipe.next(context); if (!waiting && selected.kind === "complete") { waiting = true; await boundary.wait(); } return selected;
  } } } });
  t.after(async () => { held.release(); await fixture.dispose(); });
  const recipe = fixture.adapter.domain.recipes[0]!;
  recipe.next = context => context.observation.value === "initial"
    ? { kind: "complete", status: "completed", disposition: "no_change", summary: "The initial source observation is confirmed.", criteria: [{ id: "test.current-source", status: "satisfied", reason: "Current source retains initial value." }], artifacts: [{ artifactTypeId: "test.source-observation", artifactVersion: 1, payload: context.observation }] }
    : { kind: "wait", reason: "Changed source requires a fresh review.", retryAfterSeconds: 300 };
  const { task } = await create(fixture, { mode: "investigate", mandate: { durationSeconds: 1800, allowedEffects: [] } }); await held.started;
  const changed = await fixture.setMarker("changed-during-planning"); assert.equal(changed.revision, 1); assert.equal(changed.effect_count, 0);
  held.release();
  const current = await awaitTask(fixture.owner, task.taskId, value => ["completed", "waiting_source", "suspended"].includes(value.status));
  assert.equal(current.status, "waiting_source", "A changed mandatory source observation must prevent stale completion.");
  assert.equal(current.artifacts.length, 0); assert.equal(current.completionCriteria.length, 0); assert.equal(current.actions.length, 0);
  assert.deepEqual(await fixture.marker(), changed); assert.equal(current.generation, task.generation, "This source change does not depend on an auth or task-generation change.");
});

for (const callbackKind of ["async", "generator", "callable-thenable"] as const) {
  test(`a compiled tool returning a ${callbackKind} local callback cannot start an effect`, async t => {
    const fixture = await configurationTaskLab(); t.after(() => fixture.dispose());
    let entered = 0, assimilated = 0;
    const tool = fixture.adapter.domain.recipes[0]!.tools[0]!;
    const callback = callbackKind === "async" ? async () => { entered++; }
      : callbackKind === "generator" ? function* () { entered++; yield undefined; }
      : () => { entered++; };
    const prepared = Promise.resolve({ commit: callback });
    if (callbackKind === "callable-thenable") Object.defineProperty(callback, "then", { value(_resolve: unknown, reject: (error: Error) => void) { assimilated++; reject(Error("The callable thenable was assimilated.")); } });
    // A deliberately invalid compiled test tool exercises the public broker guard.
    Object.assign(tool, { prepare() { return prepared; } });
    const { task } = await create(fixture), reviewed = await clearedReview(fixture, task.taskId);
    assert.equal((await taskMutation(fixture.owner, `${taskPath(task.taskId)}/decisions`, approval(reviewed.task))).status, 201);
    const blocked = await awaitTask(fixture.owner, task.taskId, value => value.status === "suspended");
    assert.equal(entered, 0, "The rejected callback must never enter the final local transaction."); assert.equal(assimilated, 0, "The broker must never assimilate a callable thenable.");
    assert.equal(blocked.actions.length, 0); assert.equal((await fixture.marker()).effect_count, 0); assert.equal(blocked.decisions[0]!.state, "invalidated");
  });
}

test("a Promise-returning local callback cannot commit from its queued continuation after the broker transaction closes", async t => {
  const fixture = await configurationTaskLab(); t.after(() => fixture.dispose());
  const tool = fixture.adapter.domain.recipes[0]!.tools[0]!, originalPrepare = tool.prepare.bind(tool);
  let entered = 0;
  // This deliberately invalid compiled callback has an ordinary function shape.
  Object.assign(tool, { async prepare(context: Parameters<typeof tool.prepare>[0]) {
    const prepared = await originalPrepare(context);
    return { commit: () => Promise.resolve().then(() => { entered++; return prepared.commit(); }) };
  } });
  const { task } = await create(fixture), reviewed = await clearedReview(fixture, task.taskId);
  const proposal = reviewed.task.proposals.find(value => value.state === "prepared")!;
  assert.equal((await taskMutation(fixture.owner, `${taskPath(task.taskId)}/decisions`, approval(reviewed.task, proposal))).status, 201);
  const blocked = await awaitTask(fixture.owner, task.taskId, value => value.status === "suspended");
  assert.equal(entered, 1, "The queued continuation ran, so its native witness must enforce the closed commit window.");
  assert.equal((await fixture.marker()).effect_count, 0, "Rejecting a Promise return must also fence delayed native mutation.");
  assert.equal(fixture.adapter.original(proposal.operationId), undefined, "A rejected local callback cannot leave an unjournaled native original.");
  assert.equal(blocked.actions.length, 0); assert.equal(blocked.decisions[0]!.state, "invalidated");
});

for (const withdrawal of ["revoke", "replace"] as const) {
  test(`task list refences every item when ${withdrawal} wins during a later domain read`, async t => {
    const fixture = await configurationTaskLab(), boundary = heldAgentBoundary();
    let held: ReturnType<typeof boundary.hold> | undefined; t.after(async () => { held?.release(); await fixture.dispose(); });
    const first = await create(fixture, { goal: "Private first scalar configuration task.", mode: "investigate", mandate: { durationSeconds: 1800, allowedEffects: [] } });
    await awaitTask(fixture.owner, first.task.taskId, value => value.status === "completed");
    const second = await create(fixture, { goal: "Private second scalar configuration task.", mode: "investigate", mandate: { durationSeconds: 1800, allowedEffects: [] } });
    await awaitTask(fixture.owner, second.task.taskId, value => value.status === "completed");
    const recipe = fixture.adapter.domain.recipes[0]!, originalRevalidate = recipe.revalidate.bind(recipe);
    Object.assign(recipe, { async revalidate(context: Parameters<typeof recipe.revalidate>[0]) { await originalRevalidate(context); if (context.task.taskId === second.task.taskId) await boundary.wait(); } });
    held = boundary.hold(); const listing = fixture.owner.request(`${taskRoot}/agent-tasks?target=${agentTargetQuery(fixture.target)}`); await held.started;
    const changed = await taskMutation(fixture.manager, `/agent-installations/${fixture.installation.id}/grants/${fixture.lab.actorIds.owner}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: fixture.grant.revision,
      ...(withdrawal === "replace" ? { permissions: fixture.grant.permissions, domainConstraints: fixture.grant.domainConstraints } : {}) }, withdrawal === "replace" ? "PUT" : "DELETE"); assert.equal(changed.status, 200, JSON.stringify(changed.body));
    held.release(); const reply = await listing; assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(JSON.stringify(reply.body).includes("Private first scalar"), false); assert.equal(JSON.stringify(reply.body).includes("Private second scalar"), false); assert.equal(JSON.stringify(reply.body).includes("approved-marker"), false);
    if (withdrawal === "revoke") assert.deepEqual(reply.body.tasks, []);
    const digest = requestDigest("POST", taskRoot + "/agent-tasks", agentTaskCreateSchema.parse(first.request));
    const lookup = await fixture.owner.request(`${taskRoot}/agent-tasks/creations/${first.request.requestId}?target=${agentTargetQuery(fixture.target)}&digest=${digest}`);
    if (withdrawal === "revoke") assert.notEqual(lookup.status, 200);
    assert.equal(JSON.stringify(lookup.body).includes("Private first scalar"), false);
  });
}

test("paused task metadata stays discoverable for explicit renewal while protected task content is redacted", async t => {
  const fixture = await configurationTaskLab(); t.after(() => fixture.dispose());
  const { task } = await create(fixture, { goal: "Private paused scalar configuration task." });
  const pending = await awaitTask(fixture.owner, task.taskId, value => value.status === "waiting_input");
  const paused = await taskMutation(fixture.owner, `${taskPath(task.taskId)}/control`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: pending.revision, action: "pause" });
  assert.equal(paused.status, 200, JSON.stringify(paused.body));
  async function visibleSuspension() {
    const reply = await fixture.owner.request(`${taskRoot}/agent-tasks?target=${agentTargetQuery(fixture.target)}`); assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const listed = reply.body.tasks.find((value: { taskId: string }) => value.taskId === task.taskId);
    assert.ok(listed, "A current authorized owner can find the paused task again after reload.");
    const view = agentTaskViewSchema.parse(listed); assert.equal(view.status, "suspended"); assert.ok(view.allowedActions.includes("renew"));
    assert.equal(JSON.stringify(view).includes("Private paused scalar"), false); assert.deepEqual(view.recipeInput, {});
    for (const rows of [view.reviewRequests, view.reviews, view.inputRequests, view.proposals, view.plans, view.decisions, view.actions, view.artifacts, view.completionCriteria]) assert.deepEqual(rows, []);
    assert.equal((await fixture.marker()).effect_count, 0);
  }
  await visibleSuspension();
  const revoked = await taskMutation(fixture.manager, `/agent-installations/${fixture.installation.id}/grants/${fixture.lab.actorIds.owner}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: fixture.grant.revision }, "DELETE"); assert.equal(revoked.status, 200);
  const withdrawn = await fixture.owner.request(`${taskRoot}/agent-tasks?target=${agentTargetQuery(fixture.target)}`); assert.deepEqual(withdrawn.body.tasks, []);
  assert.notEqual((await fixture.owner.request(taskRoot + taskPath(task.taskId))).status, 200);
  const restored = await taskMutation(fixture.manager, `/agent-installations/${fixture.installation.id}/grants/${fixture.lab.actorIds.owner}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: revoked.body.revision,
    permissions: fixture.grant.permissions, domainConstraints: fixture.grant.domainConstraints }, "PUT"); assert.equal(restored.status, 200, JSON.stringify(restored.body));
  await visibleSuspension();
});

test("an expired completed task remains discoverable as completed with redacted protected content", async t => {
  let wall = Date.now(); const fixture = await configurationTaskLab({ now: () => wall }); t.after(() => fixture.dispose());
  const { task } = await create(fixture, { goal: "Private completed scalar investigation.", mode: "investigate", mandate: { durationSeconds: 30, allowedEffects: [] } });
  await awaitTask(fixture.owner, task.taskId, value => value.status === "completed"); wall += 31_000;
  const detail = await taskRead(fixture.owner, task.taskId); assert.equal(detail.status, "completed"); assert.equal(detail.mandate.state, "expired");
  const reply = await fixture.owner.request(`${taskRoot}/agent-tasks?target=${agentTargetQuery(fixture.target)}`); assert.equal(reply.status, 200, JSON.stringify(reply.body));
  const listed = reply.body.tasks.find((value: { taskId: string }) => value.taskId === task.taskId);
  assert.ok(listed, "Expiry must not hide retained terminal lifecycle metadata.");
  const view = agentTaskViewSchema.parse(listed); assert.equal(view.status, "completed"); assert.deepEqual(view.allowedActions, []);
  assert.equal(JSON.stringify(view).includes("Private completed scalar"), false); assert.deepEqual(view.recipeInput, {}); assert.deepEqual(view.completionCriteria, []); assert.deepEqual(view.actions, []);
  assert.equal((await fixture.marker()).effect_count, 0);
});

for (const originalFault of ["mismatch", "missing"] as const) {
  test(`a persisted ${originalFault} native original quarantines restart without repeating the effect`, async t => {
    const fixture = await configurationTaskLab(); t.after(() => fixture.dispose());
    const { task } = await create(fixture), reviewed = await clearedReview(fixture, task.taskId), request = approval(reviewed.task);
    assert.equal((await taskMutation(fixture.owner, `${taskPath(task.taskId)}/decisions`, request)).status, 201);
    const completed = await awaitTask(fixture.owner, task.taskId, value => value.status === "completed"), action = completed.actions[0]!;
    assert.equal(completed.disposition, "resolved"); assert.ok(completed.completionCriteria.some(value => value.status === "satisfied")); assert.ok(completed.artifacts.length);
    const actual = await fixture.marker(); assert.equal(actual.effect_count, 1);
    await fixture.lab.stop();
    const db = new DatabaseSync(fixture.lab.databasePath);
    try {
      if (originalFault === "missing") db.prepare("DELETE FROM test_agent_task_marker_originals WHERE operation_id=?").run(action.operationId);
      else { assert.ok(action.receipt); const mismatched = { ...action.receipt, payload: { ...action.receipt.payload, taskId: randomUUID() } }; db.prepare("UPDATE test_agent_task_marker_originals SET receipt=? WHERE operation_id=?").run(JSON.stringify(mismatched), action.operationId); }
    } finally { db.close(); }
    await fixture.lab.start(); fixture.adapter.initialize(fixture.lab.service.store); fixture.owner.base = fixture.lab.base; fixture.manager.base = fixture.lab.base;
    const quarantined = await taskRead(fixture.owner, task.taskId); assert.equal(quarantined.status, "reconciling"); assert.equal(quarantined.allowedActions.includes("approve"), false);
    const listing = await fixture.owner.request(`${taskRoot}/agent-tasks?target=${agentTargetQuery(fixture.target)}`); assert.equal(listing.status, 200, JSON.stringify(listing.body));
    const listed = listing.body.tasks.find((value: { taskId: string }) => value.taskId === task.taskId); assert.ok(listed, "The retained reconciliation task stays discoverable.");
    for (const current of [quarantined, agentTaskViewSchema.parse(listed)]) {
      assert.equal(current.status, "reconciling"); assert.equal(current.disposition, "needs_human", "Current projection cannot claim resolution when its native original is unconfirmed.");
      assert.deepEqual(current.completionCriteria, [], "Current view and list must not repeat stale satisfied completion predicates.");
      assert.deepEqual(current.artifacts, [], "Current result artifacts cannot assert success while original confirmation fails.");
      assert.deepEqual(current.actions, completed.actions, "The exact immutable action and receipt accounting remain available.");
      assert.deepEqual(current.allowedActions, ["cancel"]);
    }
    const outcome = await fixture.owner.request(`${taskRoot}${taskPath(task.taskId)}/actions/${action.id}/outcome`); assert.notEqual(outcome.status, 200);
    assert.equal((await taskMutation(fixture.owner, `${taskPath(task.taskId)}/decisions`, request)).status, 201);
    assert.notEqual((await taskMutation(fixture.owner, `${taskPath(task.taskId)}/decisions`, { ...request, requestId: randomUUID() })).status, 201);
    assert.deepEqual(await fixture.marker(), actual); assert.equal((await taskRead(fixture.owner, task.taskId)).actions.length, 1);
  });
}

test("omitted committed child rows quarantine the aggregate across restart and cannot renew into another effect", async t => {
  const fixture = await configurationTaskLab(); t.after(() => fixture.dispose());
  const { task } = await create(fixture), reviewed = await clearedReview(fixture, task.taskId), originalApproval = approval(reviewed.task);
  assert.equal((await taskMutation(fixture.owner, `${taskPath(task.taskId)}/decisions`, originalApproval)).status, 201);
  const completed = await awaitTask(fixture.owner, task.taskId, value => value.status === "completed"), actual = await fixture.marker();
  assert.equal(actual.effect_count, 1); assert.equal(completed.actions.length, 1);
  await fixture.lab.stop();
  const childTables = ["agent_actions", "agent_proposals", "agent_plans", "agent_reviews", "agent_decisions", "agent_artifacts"] as const;
  const retainedRows = (db: DatabaseSync) => Object.fromEntries(childTables.map(table => [table, db.prepare(`SELECT id,record FROM ${table} WHERE task_id=? ORDER BY id`).all(task.taskId)]));
  const database = new DatabaseSync(fixture.lab.databasePath); let originals: ReturnType<typeof retainedRows>;
  try {
    originals = retainedRows(database);
    const saved = database.prepare("SELECT record FROM agent_tasks WHERE id=?").get(task.taskId)!;
    const record = JSON.parse(String(saved.record));
    Object.assign(record.view, { status: "queued", actions: [], proposals: [], plans: [], decisions: [], reviews: [], artifacts: [], completionCriteria: [], disposition: null });
    database.prepare("UPDATE agent_tasks SET record=? WHERE id=?").run(JSON.stringify(record), task.taskId);
    assert.deepEqual(retainedRows(database), originals, "The independent immutable child journal survives aggregate omission.");
  } finally { database.close(); }
  await fixture.lab.start(); fixture.adapter.initialize(fixture.lab.service.store); fixture.owner.base = fixture.lab.base; fixture.manager.base = fixture.lab.base;
  for (let restart = 0; restart < 2; restart++) {
    const quarantined = await taskRead(fixture.owner, task.taskId);
    assert.equal(quarantined.status, "reconciling", "Restart must reconcile retained children before trusting aggregate scheduling.");
    assert.equal(quarantined.allowedActions.includes("approve"), false); assert.equal(quarantined.allowedActions.includes("renew"), false); assert.equal(quarantined.allowedActions.includes("resume"), false);
    const revision = quarantined.revision;
    for (const control of [
      { action: "resume" },
      { action: "renew", expectedMandateRevision: quarantined.mandate.revision, expectedRecipeInputRevision: quarantined.recipeInputRevision,
        mode: "resolve", durationSeconds: 1800, allowedEffects: [configurationEffect], recipeControlInput: { value: "approved-marker" } },
    ]) {
      const reply = await taskMutation(fixture.owner, `${taskPath(task.taskId)}/control`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: revision, ...control });
      assert.equal(reply.status, 409, JSON.stringify(reply.body));
    }
    assert.deepEqual(await fixture.marker(), actual, "Reconciliation cannot admit another native marker effect.");
    const readback = new DatabaseSync(fixture.lab.databasePath, { readOnly: true });
    try { assert.deepEqual(retainedRows(readback), originals!, "The exact action, proposal, review, decision and artifact originals remain intact."); }
    finally { readback.close(); }
    if (restart === 0) await fixture.restart();
  }
});

// TASK-01/TASK-02: the exact envelope retained by the initial red HTTP probe.
test("shared task creation admits exact platform scope without Gate context and retries one durable identity", async t => {
  const fixture = await configurationTaskLab(); t.after(() => fixture.dispose());
  const { request, task } = await create(fixture);
  assert.deepEqual(task.authorityTarget, { kind: "platform" });
  assert.deepEqual(task.scope, request.scope); assert.equal(task.ownerActorId, fixture.lab.actorIds.owner);
  assert.equal(task.createdByActorId, fixture.lab.actorIds.owner); assert.equal(task.agentActorId, fixture.installation.agentActorId);
  assert.notEqual(task.agentActorId, task.ownerActorId); assert.equal(task.mode, "resolve");
  for (const forbidden of ["tenantId", "workspaceId", "runId", "passengerLegId", "flightLegId", "workstationId", "readerId"]) assert.equal(Object.hasOwn(task.scope.payload, forbidden), false);
  const retry = await taskMutation(fixture.owner, "/agent-tasks", request);
  assert.equal(retry.status, 201, JSON.stringify(retry.body)); assert.equal(retry.body.taskId, task.taskId); assert.equal(retry.body.mandate.id, task.mandate.id);
  const altered = await taskMutation(fixture.owner, "/agent-tasks", { ...request, goal: "Change the original submitted goal." });
  assert.equal(altered.status, 409); assert.equal(altered.body.error.code, "REQUEST_ID_REUSED");
  assert.deepEqual(await fixture.marker(), { id: "synthetic-marker", value: "initial", revision: 0, effect_count: 0 });
  const listed = await fixture.owner.request(`${taskRoot}/agent-tasks?target=${agentTargetQuery(fixture.target)}`);
  assert.equal(listed.status, 200, JSON.stringify(listed.body)); assert.equal(listed.body.tasks.filter((value: { taskId: string }) => value.taskId === task.taskId).length, 1);
  t.diagnostic(JSON.stringify({ originalRequest: request, taskId: task.taskId, mandateId: task.mandate.id, exactPlatformTarget: true, independentlyObservedEffectCount: 0 }));
});

test("shared task routes retain named auth Origin CSRF and strict profile recipe scope envelopes", async t => {
  const fixture = await configurationTaskLab(); t.after(() => fixture.dispose());
  const request = configurationTaskRequest(fixture.installation.id), anonymous = new ProductClient(fixture.lab.base), demo = await LabClient.create(fixture.lab.base); await demo.staff();
  for (const cookie of ["", demo.cookie, "ops_agent=forged-task-principal"]) {
    anonymous.cookie = cookie;
    const reply = await anonymous.request(taskRoot + "/agent-tasks", request); assert.equal(reply.status, 401, JSON.stringify(reply.body));
  }
  const csrf = (await fixture.owner.session()).body.csrfToken;
  assert.equal((await fixture.owner.request(taskRoot + "/agent-tasks", request, { headers: { "Idempotency-Key": request.requestId } })).status, 403);
  assert.equal((await fixture.owner.request(taskRoot + "/agent-tasks", request, { headers: { Origin: "https://other.example.invalid", "X-CSRF-Token": csrf, "Idempotency-Key": request.requestId } })).status, 403);
  for (const change of [
    { actorId: fixture.lab.actorIds.other }, { profileId: "system-support.v1" }, { recipeVersion: 999 },
    { scope: { ...request.scope, scopeVersion: 999 } }, { scope: { ...request.scope, payload: { ...request.scope.payload, workstationId: randomUUID() } } },
    { authorityTarget: { kind: "platform", workspaceId: randomUUID() } }, { mode: "investigate" },
    { mandate: { durationSeconds: 1801, allowedEffects: [configurationEffect] } },
    { mandate: { durationSeconds: 1800, allowedEffects: ["boardPassenger"] } },
  ]) {
    const reply = await taskMutation(fixture.owner, "/agent-tasks", { ...request, requestId: randomUUID(), ...change });
    assert.ok(reply.status >= 400 && reply.status < 500, JSON.stringify({ change, reply }));
  }
  assert.deepEqual(await fixture.marker(), { id: "synthetic-marker", value: "initial", revision: 0, effect_count: 0 });
  assert.equal((await fixture.owner.session()).status, 200);
});

test("an investigate task completes from bounded facts and cannot create an effect through review or approval", async t => {
  const fixture = await configurationTaskLab(); t.after(() => fixture.dispose());
  const { task } = await create(fixture, { mode: "investigate", mandate: { durationSeconds: 1800, allowedEffects: [] } });
  const completed = await awaitTask(fixture.owner, task.taskId, value => value.status === "completed");
  assert.equal(completed.disposition, "needs_human"); assert.deepEqual(completed.actions, []); assert.deepEqual(completed.proposals, []);
  const fake = await taskMutation(fixture.owner, `${taskPath(task.taskId)}/decisions`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: completed.revision, proposalId: randomUUID(), proposalRevision: 1, proposalDigest: "a".repeat(64), mandateId: completed.mandate.id, mandateRevision: completed.mandate.revision, decision: "approve" });
  assert.ok(fake.status >= 400 && fake.status < 500); assert.equal((await fixture.marker()).effect_count, 0);
});

test("current staff review has zero effects until a separate exact approval commits one original receipt", async t => {
  const fixture = await configurationTaskLab(); t.after(() => fixture.dispose());
  const { task } = await create(fixture), reviewed = await clearedReview(fixture, task.taskId);
  assert.equal((await fixture.marker()).effect_count, 0, "Review attestation alone cannot admit the marker effect.");
  const proposal = reviewed.task.proposals.find(value => value.state === "prepared")!;
  const wrong = await taskMutation(fixture.owner, `${taskPath(task.taskId)}/decisions`, { ...approval(reviewed.task, proposal), proposalDigest: "b".repeat(64) });
  assert.equal(wrong.status, 409, JSON.stringify(wrong.body)); assert.equal((await fixture.marker()).effect_count, 0);
  const request = approval(reviewed.task, proposal), reply = await taskMutation(fixture.owner, `${taskPath(task.taskId)}/decisions`, request);
  assert.equal(reply.status, 201, JSON.stringify(reply.body)); agentTaskMutationAckSchema.parse(reply.body);
  const complete = await awaitTask(fixture.owner, task.taskId, value => value.status === "completed");
  assert.equal(complete.disposition, "resolved"); assert.equal(complete.actions.length, 1); assert.equal(complete.actions[0]!.state, "committed");
  assert.equal(complete.reviews[0]!.state, "consumed"); assert.equal(complete.decisions[0]!.state, "consumed");
  const action = complete.actions[0]!, row = await fixture.marker(); assert.deepEqual(row, { id: "synthetic-marker", value: "approved-marker", revision: 1, effect_count: 1 });
  assert.equal(action.execution.agentActorId, fixture.installation.agentActorId); assert.equal(action.execution.delegatorActorId, fixture.lab.actorIds.owner);
  assert.equal(action.execution.reviewerActorId, fixture.lab.actorIds.owner); assert.equal(action.execution.approverActorId, fixture.lab.actorIds.owner);
  const outcome = await fixture.owner.request(`${taskRoot}${taskPath(task.taskId)}/actions/${action.id}/outcome`);
  assert.equal(outcome.status, 200, JSON.stringify(outcome.body)); assert.equal(JSON.stringify(outcome.body).includes(action.operationId), true);
  assert.deepEqual(fixture.adapter.original(action.operationId), action.receipt);
  const retry = await taskMutation(fixture.owner, `${taskPath(task.taskId)}/decisions`, request); assert.equal(retry.status, 201); assert.equal(retry.body.outcomeId, reply.body.outcomeId);
  assert.equal((await fixture.marker()).effect_count, 1);
  t.diagnostic(JSON.stringify({ taskId: task.taskId, operationId: action.operationId, actionId: action.id, execution: action.execution, actualMarker: row, receipt: action.receipt }));
});

test("two simultaneous exact approval identities cannot consume a review twice or repeat the effect", async t => {
  const fixture = await configurationTaskLab(); t.after(() => fixture.dispose());
  const { task } = await create(fixture), { task: reviewed } = await clearedReview(fixture, task.taskId), first = approval(reviewed);
  const replies = await Promise.all([taskMutation(fixture.owner, `${taskPath(task.taskId)}/decisions`, first), taskMutation(fixture.owner, `${taskPath(task.taskId)}/decisions`, { ...first, requestId: randomUUID() })]);
  assert.equal(replies.filter(value => value.status === 201).length, 1, JSON.stringify(replies));
  assert.equal(replies.filter(value => value.status === 409).length, 1, JSON.stringify(replies));
  const complete = await awaitTask(fixture.owner, task.taskId, value => value.status === "completed");
  assert.equal(complete.actions.length, 1); assert.equal(complete.actions[0]!.state, "committed"); assert.equal((await fixture.marker()).effect_count, 1);
});

test("duplicate simultaneous exact decision request returns one durable decision and one operation", async t => {
  const fixture = await configurationTaskLab(); t.after(() => fixture.dispose());
  const { task } = await create(fixture), { task: reviewed } = await clearedReview(fixture, task.taskId), request = approval(reviewed);
  const replies = await Promise.all([taskMutation(fixture.owner, `${taskPath(task.taskId)}/decisions`, request), taskMutation(fixture.owner, `${taskPath(task.taskId)}/decisions`, request)]);
  assert.equal(replies[0]!.status, 201); assert.equal(replies[1]!.status, 201); assert.deepEqual(replies[0]!.body, replies[1]!.body);
  const complete = await awaitTask(fixture.owner, task.taskId, value => value.status === "completed"); assert.equal(complete.decisions.length, 1); assert.equal(complete.actions.length, 1); assert.equal((await fixture.marker()).effect_count, 1);
});

test("the same review request paused in both current domain checks recovers one retained acknowledgement", async t => {
  const fixture = await configurationTaskLab();
  let release = () => {}; t.after(async () => { release(); await fixture.dispose(); });
  const { task } = await create(fixture), waiting = await awaitTask(fixture.owner, task.taskId, value => value.reviewRequests.length === 1), review = waiting.reviewRequests[0]!;
  let entered = 0, reached!: () => void; const started = new Promise<void>(resolve => { reached = resolve; }), held = new Promise<void>(resolve => { release = resolve; });
  const recipe = fixture.adapter.domain.recipes[0]!, revalidate = recipe.revalidate.bind(recipe);
  Object.assign(recipe, { async revalidate(context: Parameters<typeof recipe.revalidate>[0]) { await revalidate(context); if (context.task.taskId === task.taskId && entered < 2) { entered++; if (entered === 2) reached(); await held; } } });
  const request = { contractVersion: 1, requestId: randomUUID(), expectedRevision: waiting.revision, reviewRequestId: review.id, reviewTypeId: review.reviewTypeId, reviewVersion: review.reviewVersion, payload: { ...review.payload, decision: "cleared", note: "Staff reviewed the exact current marker before submitting." } };
  const first = taskMutation(fixture.owner, `${taskPath(task.taskId)}/reviews`, request), second = taskMutation(fixture.owner, `${taskPath(task.taskId)}/reviews`, request);
  await started; release(); const replies = await Promise.all([first, second]); assert.equal(replies[0]!.status, 201, JSON.stringify(replies)); assert.equal(replies[1]!.status, 201, JSON.stringify(replies)); assert.deepEqual(replies[0]!.body, replies[1]!.body);
  const prepared = await awaitTask(fixture.owner, task.taskId, value => value.status === "waiting_approval"); assert.equal(prepared.reviews.length, 1); assert.equal(prepared.proposals.length, 1); assert.equal((await fixture.marker()).effect_count, 0);
});

test("waiting for a source persists a due wake across restart and resumes only at the admitted retry time", async t => {
  let clock = Date.parse("2026-10-04T17:15:00Z"), sourceReady = false;
  const fixture = await configurationTaskLab({ now: () => clock }); t.after(() => fixture.dispose());
  const recipe = fixture.adapter.domain.recipes[0]!, next = recipe.next.bind(recipe);
  Object.assign(recipe, { next(context: Parameters<typeof recipe.next>[0]) { return sourceReady ? next(context) : { kind: "wait", reason: "The independent synthetic configuration source is not ready.", retryAfterSeconds: 1 }; } });
  const { task } = await create(fixture, { mode: "investigate", mandate: { durationSeconds: 1800, allowedEffects: [] } });
  const waiting = await awaitTask(fixture.owner, task.taskId, value => value.status === "waiting_source"); assert.equal(waiting.actions.length, 0);
  await fixture.restart(); assert.equal((await taskRead(fixture.owner, task.taskId)).status, "waiting_source");
  sourceReady = true; clock += 1001;
  const completed = await awaitTask(fixture.owner, task.taskId, value => value.status === "completed"); assert.equal(completed.taskId, task.taskId); assert.equal(completed.disposition, "needs_human"); assert.equal(completed.actions.length, 0); assert.equal((await fixture.marker()).effect_count, 0);
});

for (const mutation of ["cancel", "pause", "ai-grant", "installation", "account"] as const) {
  test(`${mutation} during prepared domain work prevents the final local marker transaction`, async t => {
    const fixture = await configurationTaskLab(); t.after(() => fixture.dispose());
    const { task } = await create(fixture), { task: reviewed } = await clearedReview(fixture, task.taskId), held = fixture.adapter.boundary.hold(); t.after(() => { held.release(); });
    const pending = taskMutation(fixture.owner, `${taskPath(task.taskId)}/decisions`, approval(reviewed));
    await held.started;
    if (mutation === "cancel" || mutation === "pause") {
      const latest = await taskRead(fixture.owner, task.taskId), stopped = await taskMutation(fixture.owner, `${taskPath(task.taskId)}/control`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: latest.revision, action: mutation });
      assert.equal(stopped.status, 200, JSON.stringify(stopped.body));
    } else if (mutation === "ai-grant") {
      const withdrawn = await taskMutation(fixture.manager, `/agent-installations/${fixture.installation.id}/grants/${fixture.lab.actorIds.owner}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: fixture.grant.revision }, "DELETE"); assert.equal(withdrawn.status, 200, JSON.stringify(withdrawn.body));
    } else if (mutation === "account") {
      const accounts = await fixture.manager.request(`${taskRoot}/operations/platform/accounts?q=agent.owner`); assert.equal(accounts.status, 200);
      const account = accounts.body.accounts.find((value: { actorId: string }) => value.actorId === fixture.lab.actorIds.owner); assert.ok(account);
      const csrf = (await fixture.manager.session()).body.csrfToken;
      const revoked = await fixture.manager.request(`${taskRoot}/operations/platform/accounts/${account.actorId}`, { action: "revoke", expectedRevision: account.authorizationRevision }, { headers: { "X-CSRF-Token": csrf } });
      assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
    } else {
      const withdrawn = await taskMutation(fixture.manager, `/agent-installations/${fixture.installation.id}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: fixture.installation.revision, enabled: false }, "PATCH"); assert.equal(withdrawn.status, 200, JSON.stringify(withdrawn.body));
    }
    held.release(); const decision = await pending; assert.ok(decision.status === 201 || mutation === "account" && decision.status === 401, JSON.stringify(decision.body));
    if (mutation === "cancel" || mutation === "pause") await awaitTask(fixture.owner, task.taskId, value => value.status === (mutation === "cancel" ? "canceled" : "suspended"));
    else assert.notEqual((await fixture.owner.request(`${taskRoot}${taskPath(task.taskId)}`)).status, 200);
    assert.equal((await fixture.marker()).effect_count, 0); assert.equal((await fixture.marker()).revision, 0);
  });
}

test("a current domain revision conflict rolls back the marker original and approval consumption", async t => {
  const fixture = await configurationTaskLab(); t.after(() => fixture.dispose());
  const { task } = await create(fixture), { task: reviewed } = await clearedReview(fixture, task.taskId), held = fixture.adapter.boundary.hold(); t.after(() => { held.release(); });
  const pending = taskMutation(fixture.owner, `${taskPath(task.taskId)}/decisions`, approval(reviewed)); await held.started;
  fixture.adapter.mutateMarker("synthetic-marker", "changed-by-native-staff"); held.release(); assert.equal((await pending).status, 201);
  const blocked = await awaitTask(fixture.owner, task.taskId, value => value.status === "suspended" || value.status === "waiting_input" || value.status === "failed");
  assert.equal(blocked.actions.filter(value => value.state === "committed").length, 0);
  assert.equal(blocked.decisions.some(value => value.state === "consumed"), false); assert.equal(blocked.reviews.some(value => value.state === "consumed"), false);
  assert.deepEqual(await fixture.marker(), { id: "synthetic-marker", value: "changed-by-native-staff", revision: 1, effect_count: 0 });
});

test("lost task creation reply lookup returns one original identity and fenced absence denies a held late task POST", async t => {
  const fixture = await configurationTaskLab(); t.after(() => fixture.dispose());
  const request = configurationTaskRequest(fixture.installation.id), digest = requestDigest("POST", taskRoot + "/agent-tasks", agentTaskCreateSchema.parse(request));
  await discardTaskReply(fixture.owner, "/agent-tasks", request, 201);
  const path = `${taskRoot}/agent-tasks/creations/${request.requestId}?target=${agentTargetQuery(fixture.target)}&digest=${digest}`;
  const recovered = await fixture.owner.request(path); assert.equal(recovered.status, 200, JSON.stringify(recovered.body)); assert.equal(recovered.body.state, "admitted");
  const task = await taskRead(fixture.owner, recovered.body.taskId); assert.deepEqual(task.scope, request.scope);
  const retry = await taskMutation(fixture.owner, "/agent-tasks", request); assert.equal(retry.status, 201); assert.equal(retry.body.taskId, task.taskId);
  const other = await fixture.other.request(path); assert.notEqual(other.status, 200); assert.equal(JSON.stringify(other.body).includes(task.taskId), false);
  const late = configurationTaskRequest(fixture.installation.id), lateDigest = requestDigest("POST", taskRoot + "/agent-tasks", agentTaskCreateSchema.parse(late)), held = await delayedTaskMutation(fixture.owner, "/agent-tasks", late); t.after(() => held.close()); await held.started;
  const absent = await fixture.owner.request(`${taskRoot}/agent-tasks/creations/${late.requestId}?target=${agentTargetQuery(fixture.target)}&digest=${lateDigest}`); assert.equal(absent.status, 404); assert.equal(absent.body.error.context?.absenceProvesNoEffect ?? absent.body.absenceProvesNoEffect, false);
  const fenced = await fixture.owner.request(`${taskRoot}/agent-tasks/creations/${late.requestId}/fence`, { contractVersion: 1, authorityTarget: fixture.target, requestDigest: lateDigest }, { headers: { "X-CSRF-Token": (await fixture.owner.session()).body.csrfToken, "Idempotency-Key": late.requestId } });
  assert.equal(fenced.status, 200, JSON.stringify(fenced.body)); assert.equal(fenced.body.state, "fenced");
  held.release(); const rejected = await held.pending; assert.equal(rejected.status, 409); assert.equal(rejected.body.error.code, "CREATION_FENCED");
  assert.equal((await fixture.marker()).effect_count, 0);
});

// TASK-06: the same original identity protocol applies to reviews, not just create.
test("a lost staff-review reply recovers one attestation and fences a held replacement mutation", async t => {
  const fixture = await configurationTaskLab(); t.after(() => fixture.dispose());
  const { task } = await create(fixture), waiting = await awaitTask(fixture.owner, task.taskId, value => value.reviewRequests.length === 1), review = waiting.reviewRequests[0]!;
  const request = { contractVersion: 1, requestId: randomUUID(), expectedRevision: waiting.revision, reviewRequestId: review.id, reviewTypeId: review.reviewTypeId, reviewVersion: review.reviewVersion, payload: { ...review.payload, decision: "cleared", note: "This staff review reply will be deliberately discarded." } };
  const route = `${taskPath(task.taskId)}/reviews`, digest = requestDigest("POST", taskRoot + route, request);
  await discardTaskReply(fixture.owner, route, request, 201);
  const lookup = await fixture.owner.request(`${taskRoot}/agent-requests/${request.requestId}?routeFamily=task.review&target=${agentTargetQuery(fixture.target)}&taskId=${task.taskId}&digest=${digest}`);
  assert.equal(lookup.status, 200, JSON.stringify(lookup.body)); assert.equal(lookup.body.state, "admitted"); assert.equal(lookup.body.taskId, task.taskId);
  const retry = await taskMutation(fixture.owner, route, request); assert.equal(retry.status, 201); assert.equal(retry.body.outcomeId, lookup.body.outcomeId);
  const reviewed = await awaitTask(fixture.owner, task.taskId, value => value.status === "waiting_approval"); assert.equal(reviewed.reviews.length, 1); assert.equal((await fixture.marker()).effect_count, 0);
  const late = { ...request, requestId: randomUUID(), expectedRevision: reviewed.revision }, lateDigest = requestDigest("POST", taskRoot + route, late), held = await delayedTaskMutation(fixture.owner, route, late); t.after(() => held.close()); await held.started;
  const fence = await fixture.owner.request(`${taskRoot}/agent-requests/${late.requestId}/fence`, { contractVersion: 1, authorityTarget: fixture.target, routeFamily: "task.review", taskId: task.taskId, requestDigest: lateDigest }, { headers: { "X-CSRF-Token": (await fixture.owner.session()).body.csrfToken, "Idempotency-Key": late.requestId } });
  assert.equal(fence.status, 200, JSON.stringify(fence.body)); assert.equal(fence.body.state, "fenced"); held.release();
  const rejected = await held.pending; assert.equal(rejected.status, 409); assert.equal(rejected.body.error.code, "REQUEST_FENCED");
  assert.equal((await taskRead(fixture.owner, task.taskId)).reviews.length, 1);
});


test("declined or fabricated staff review cannot establish exact approval or a marker effect", async t => {
  const fixture = await configurationTaskLab(); t.after(() => fixture.dispose());
  const { task } = await create(fixture), waiting = await awaitTask(fixture.owner, task.taskId, value => value.reviewRequests.length === 1), current = waiting.reviewRequests[0]!;
  const premature = await taskMutation(fixture.owner, `${taskPath(task.taskId)}/decisions`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: waiting.revision, proposalId: randomUUID(), proposalRevision: 1, proposalDigest: "c".repeat(64), mandateId: waiting.mandate.id, mandateRevision: waiting.mandate.revision, decision: "approve" });
  assert.ok(premature.status >= 400 && premature.status < 500); assert.equal((await fixture.marker()).effect_count, 0);
  const request = { contractVersion: 1, requestId: randomUUID(), expectedRevision: waiting.revision, reviewRequestId: current.id, reviewTypeId: current.reviewTypeId, reviewVersion: current.reviewVersion, payload: { ...current.payload, decision: "cleared", note: "Fabricated reviewer actor must not be accepted.", reviewerActorId: fixture.lab.actorIds.manager } };
  const fabricated = await taskMutation(fixture.owner, `${taskPath(task.taskId)}/reviews`, request); assert.equal(fabricated.status, 400, JSON.stringify(fabricated.body));
  const declined = await taskMutation(fixture.owner, `${taskPath(task.taskId)}/reviews`, { ...request, requestId: randomUUID(), payload: { ...current.payload, decision: "not-cleared", note: "The staff review did not clear the requested marker change." } });
  assert.equal(declined.status, 201, JSON.stringify(declined.body));
  const partial = await awaitTask(fixture.owner, task.taskId, value => value.status === "partial"); assert.equal(partial.disposition, "needs_human"); assert.equal(partial.actions.length, 0); assert.equal((await fixture.marker()).effect_count, 0);
});

test("expired mandate while a prepared domain write is held blocks the final effect", async t => {
  let wall = Date.now();
  const fixture = await configurationTaskLab({ now: () => wall }); t.after(() => fixture.dispose());
  const { task } = await create(fixture, { mandate: { durationSeconds: 30, allowedEffects: [configurationEffect] } }), { task: reviewed } = await clearedReview(fixture, task.taskId), held = fixture.adapter.boundary.hold(); t.after(() => { held.release(); });
  const pending = taskMutation(fixture.owner, `${taskPath(task.taskId)}/decisions`, approval(reviewed)); await held.started;
  wall += 31_000; held.release(); assert.equal((await pending).status, 201);
  const suspended = await awaitTask(fixture.owner, task.taskId, value => value.status === "suspended"); assert.equal(suspended.actions.filter(value => value.state === "committed").length, 0); assert.equal((await fixture.marker()).effect_count, 0);
});

test("current AI withdrawal removes all protected task and original-view bytes", async t => {
  const fixture = await configurationTaskLab(); t.after(() => fixture.dispose());
  const { task } = await create(fixture), { task: reviewed } = await clearedReview(fixture, task.taskId);
  assert.equal((await taskMutation(fixture.owner, `${taskPath(task.taskId)}/decisions`, approval(reviewed))).status, 201);
  const complete = await awaitTask(fixture.owner, task.taskId, value => value.status === "completed"), action = complete.actions[0]!;
  const withdrawn = await taskMutation(fixture.manager, `/agent-installations/${fixture.installation.id}/grants/${fixture.lab.actorIds.owner}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: fixture.grant.revision }, "DELETE"); assert.equal(withdrawn.status, 200);
  for (const path of [`${taskPath(task.taskId)}`, `${taskPath(task.taskId)}/activity`, `${taskPath(task.taskId)}/actions/${action.id}/outcome`]) {
    const reply = await fixture.owner.request(taskRoot + path); assert.notEqual(reply.status, 200); assert.equal(JSON.stringify(reply.body).includes("approved-marker"), false); assert.equal(JSON.stringify(reply.body).includes(task.goal), false);
  }
  const listed = await fixture.owner.request(`${taskRoot}/agent-tasks?target=${agentTargetQuery(fixture.target)}`); assert.equal(JSON.stringify(listed.body).includes(task.taskId), false); assert.equal((await fixture.marker()).effect_count, 1, "Revocation cannot erase an already committed domain original.");
});

test("the actual task SSE stream sends reference-only task events then scope_revoked and closes after current grant withdrawal", async t => {
  const fixture = await configurationTaskLab(), abort = new AbortController();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined, timeout: ReturnType<typeof setTimeout> | undefined;
  t.after(async () => { if (timeout) clearTimeout(timeout); abort.abort(); await reader?.cancel().catch(() => {}); await fixture.dispose(); });
  const { task } = await create(fixture, { goal: "Private SSE scalar configuration goal." });
  await awaitTask(fixture.owner, task.taskId, value => value.status === "waiting_input");
  timeout = setTimeout(() => abort.abort(Error("The actual task stream did not deliver its bounded transition.")), 30_000); timeout.unref();
  const response = await fetch(fixture.lab.base + taskRoot + taskPath(task.taskId) + "/events", { headers: { Cookie: fixture.owner.cookie, Origin: testOrigin }, signal: abort.signal });
  assert.equal(response.status, 200); assert.match(response.headers.get("content-type") ?? "", /^text\/event-stream/); reader = response.body!.getReader();
  const decoder = new TextDecoder(); let buffered = ""; const frames: string[] = [];
  async function nextFrame() {
    while (!buffered.includes("\n\n")) { const chunk = await reader!.read(); assert.equal(chunk.done, false, "The task stream closed before its required terminal notice."); buffered += decoder.decode(chunk.value, { stream: true }); }
    const end = buffered.indexOf("\n\n"), frame = buffered.slice(0, end); buffered = buffered.slice(end + 2); frames.push(frame);
    assert.match(frame, /(?:^|\n)event: task(?:\n|$)/);
    const data = frame.split("\n").find(line => line.startsWith("data: "))!;
    const notice = agentTaskNoticeSchema.parse(JSON.parse(data.slice(6))); assert.equal(notice.taskId, task.taskId);
    for (const protectedValue of ["Private SSE scalar", "approved-marker", "recipeInput", "Staff verified", "receipt", "presentation"]) assert.equal(frame.includes(protectedValue), false);
    return notice;
  }
  const initial = await nextFrame(); assert.equal(initial.kind, "changed");
  await clearedReview(fixture, task.taskId);
  let changed = await nextFrame(); while (changed.kind === "changed" && changed.revision <= initial.revision) changed = await nextFrame();
  assert.equal(changed.kind, "changed"); assert.ok(changed.revision > initial.revision);
  const revoked = await taskMutation(fixture.manager, `/agent-installations/${fixture.installation.id}/grants/${fixture.lab.actorIds.owner}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: fixture.grant.revision }, "DELETE"); assert.equal(revoked.status, 200);
  let final = await nextFrame(); while (final.kind !== "scope_revoked") final = await nextFrame();
  assert.deepEqual(final.referenceIds, []); assert.equal(buffered, ""); assert.equal((await reader.read()).done, true);
  assert.equal((await fixture.marker()).effect_count, 0); t.diagnostic(JSON.stringify({ taskId: task.taskId, frames, streamClosedAfterRevocation: true, zeroEffects: true }));
});
