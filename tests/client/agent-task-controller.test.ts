import { test } from "node:test";
import assert from "node:assert/strict";
import { agentTaskViewSchema, type AgentCatalog, type AgentTaskCreate, type AgentTaskView } from "@airline/contracts";
import { OperationalContext, RequestError } from "@airline/operational-client";
import { AgentTaskController } from "../../apps/platform-ui/src/modules/agent-work/controller.ts";
import type { AgentTaskApi, AgentRequestIndex } from "../../apps/platform-ui/src/modules/agent-work/api.ts";
import { agentTaskDecisionInput } from "../../apps/platform-ui/src/modules/agent-work/api.ts";

const target = { kind: "platform" as const }, actorId = "synthetic-platform-owner", taskId = "c69e0f85-3c9f-4373-a264-6ba7ab6309d2";
const installationId = "730155b2-1160-4b5d-a912-f89051a7029d", scope = { scopeTypeId: "test.configuration.v1", scopeVersion: 1, payload: { markerId: "synthetic-marker" } };
const time = "2026-10-10T15:00:00.000Z", hash = "a".repeat(64);
function view(revision = 1): AgentTaskView {
  return agentTaskViewSchema.parse({
    contractVersion: 1, taskId, authorityTarget: target, installationId, profileId: "test-platform-config.v1", profileVersion: 1,
    recipeId: "test.configuration.v1", recipeVersion: 1, scope, recipeInput: {}, recipeInputRevision: 1,
    createdByActorId: actorId, ownerActorId: actorId, agentActorId: "synthetic-agent-actor", goal: "Synthetic configuration outcome",
    mode: "resolve", mandate: { contractVersion: 1, id: "f7a85767-13a4-4e96-a03f-ea4ab752a5da", taskId, authorityTarget: target, scopeDigest: hash, delegatorActorId: actorId, mode: "resolve", allowedEffects: ["test.marker"], issuedAt: time, expiresAt: "2026-10-10T15:30:00.000Z", revision: 1, taskGeneration: 1, state: "active" },
    revision, generation: 1, status: revision === 1 ? "waiting_approval" : "completed", stopRequested: false, requestedTerminalStatus: null, disposition: null, attentionReason: null,
    reviewRequests: [], reviews: [], inputRequests: [], proposals: [], decisions: [], actions: [], artifacts: [], completionCriteria: [], allowedActions: ["cancel"], createdAt: time, updatedAt: time, viewId: hash,
  });
}
function create(): AgentTaskCreate { return { contractVersion: 1, requestId: crypto.randomUUID(), installationId, authorityTarget: target, profileId: "test-platform-config.v1", scope, goal: "Synthetic original goal", recipeId: "test.configuration.v1", recipeVersion: 1, recipeInput: {}, mode: "resolve", mandate: { durationSeconds: 1_800, allowedEffects: ["test.marker"] } }; }
function fixture(overrides: Partial<AgentTaskApi> = {}, storageFailure = false) {
  const values = new Map<string, string>(), catalog: AgentCatalog = { contractVersion: 1, authorityTarget: target, profiles: [], installations: [], permissions: [] };
  const context = new OperationalContext({ realm: "named", actorId, credentialReference: "synthetic-csrf", tenantId: null, workspaceId: null, runId: null, installationId: null, sourceGeneration: null, visibilityVersion: 1, moduleId: "test-config" });
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { if (storageFailure) throw Error("Unavailable store"); values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
  const api: AgentTaskApi = { catalog: async () => catalog, list: async () => [view()], task: async () => view(), create: async () => view(), mutate: async () => view(2), lookup: async (_context, index) => ({ contractVersion: 1, requestId: index.requestId, requestDigest: index.requestDigest, state: "admitted", taskId, resultingRevision: 1, outcomeId: null, absenceProvesNoEffect: false }), fence: async (_context, index) => ({ contractVersion: 1, requestId: index.requestId, requestDigest: index.requestDigest, state: "fenced", taskId: null, resultingRevision: null, outcomeId: null, absenceProvesNoEffect: true }), ...overrides };
  const make = () => new AgentTaskController({ actorId, authorityTarget: target, api, capture: () => context.capture(), storage });
  return { values, context, api, make, controller: make() };
}

test("a lost create reply reloads only its safe original index and recovers the same task without another POST", async () => {
  let posts = 0, lookedUp: AgentRequestIndex | undefined;
  const f = fixture({ create: async () => { posts++; throw Error("Lost reply"); }, lookup: async (_context, index) => { lookedUp = index; return { contractVersion: 1, requestId: index.requestId, requestDigest: index.requestDigest, state: "admitted", taskId, resultingRevision: 1, outcomeId: null, absenceProvesNoEffect: false }; } });
  await f.controller.refresh(); f.controller.editGoal("Private unsent prose"); f.controller.editReviewNote("Private review note");
  const input = create(); await f.controller.create(input);
  assert.equal(posts, 1); assert.equal(f.controller.snapshot().original?.requestId, input.requestId);
  const raw = [...f.values.values()][0]!;
  for (const privateValue of [input.goal, "Private unsent prose", "Private review note", "synthetic-csrf", "Synthetic configuration outcome"]) assert.equal(raw.includes(privateValue), false);
  f.controller.retire(); const restored = f.make();
  assert.equal(restored.snapshot().goal, ""); assert.equal(restored.snapshot().reviewNote, ""); assert.equal(restored.snapshot().task, undefined);
  await restored.recover();
  assert.equal(lookedUp?.requestId, input.requestId); assert.equal(restored.snapshot().task?.taskId, taskId); assert.equal(restored.snapshot().original, undefined); assert.equal(posts, 1); assert.equal(f.values.size, 0);
});

test("an unknown original lookup keeps the request fence until explicit server-confirmed absence", async () => {
  let posts = 0;
  const f = fixture({ create: async () => { posts++; throw Error("Lost reply"); }, lookup: async () => { throw new RequestError("Original unavailable", 404, {}); } });
  await f.controller.refresh(); await f.controller.create(create()); const original = f.controller.snapshot().original;
  await f.controller.recover(); assert.deepEqual(f.controller.snapshot().original, original);
  await f.controller.create(create()); assert.equal(posts, 1);
  await f.controller.abandonOriginal(); assert.equal(f.controller.snapshot().original, undefined); assert.equal(f.values.size, 0);
});

test("storage failure prevents task dispatch before protected intent leaves the browser", async () => {
  let posts = 0;
  const f = fixture({ create: async () => { posts++; return view(); } }, true);
  await f.controller.refresh(); await f.controller.create(create()); assert.equal(posts, 0); assert.equal(f.controller.snapshot().stale, true);
});

test("scope admission preserves a newer goal drafted before the original create dispatch", async () => {
  let submittedGoal = "";
  const f = fixture({ create: async (_context, input) => { submittedGoal = input.goal; return view(); } });
  await f.controller.refresh(); f.controller.editGoal("Original scoped goal");
  const draft = f.controller.captureGoal();
  f.controller.editGoal("Newer goal while scope admission was pending");
  await f.controller.create({ ...create(), goal: draft.text }, draft);
  assert.equal(submittedGoal, "Original scoped goal");
  assert.equal(f.controller.snapshot().goal, "Newer goal while scope admission was pending");
});

test("retired A cannot install a held task response after A to B to A while the new A retains its draft", async () => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let held = true;
  const f = fixture({ task: async () => { if (held) { entered.resolve(); await release.promise; } return view(); } });
  const old = f.controller, pending = old.inspect(taskId); await entered.promise;
  old.retire(); f.context.replace({ ...f.context.capture().context, visibilityVersion: 2 }); f.context.replace({ ...f.context.capture().context, visibilityVersion: 3 });
  held = false; const current = f.make(); current.editGoal("New A draft"); await current.inspect(taskId);
  release.resolve(); await pending;
  assert.equal(old.snapshot().task, undefined); assert.equal(current.snapshot().goal, "New A draft"); assert.equal(current.snapshot().task?.taskId, taskId);
});

test("an earlier held refresh cannot replace a newer committed task mutation or its newer draft", async () => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let hold = false;
  const f = fixture({ task: async () => { if (hold) { entered.resolve(); await release.promise; } return view(); } });
  await f.controller.inspect(taskId);
  hold = true; const refreshing = f.controller.refresh(); await entered.promise;
  f.controller.editReviewNote("Newer unsent note");
  await f.controller.mutate("control", { contractVersion: 1, requestId: crypto.randomUUID(), expectedRevision: 1, action: "cancel" });
  assert.equal(f.controller.snapshot().task?.revision, 2);
  release.resolve(); await refreshing;
  assert.equal(f.controller.snapshot().task?.revision, 2); assert.equal(f.controller.snapshot().reviewNote, "Newer unsent note");
});

test("a denied refresh clears protected observations and drafts while retaining a safe uncertain request pointer", async () => {
  let deny = false;
  const f = fixture({ task: async () => { if (deny) throw new RequestError("Current task denied", 403, {}); return view(); }, create: async () => { throw Error("Lost reply"); } });
  await f.controller.inspect(taskId); f.controller.editGoal("Private goal"); f.controller.editReviewNote("Private note"); await f.controller.create(create());
  const original = f.controller.snapshot().original; deny = true; await f.controller.refresh();
  assert.equal(f.controller.snapshot().task, undefined); assert.deepEqual(f.controller.snapshot().tasks, []); assert.equal(f.controller.snapshot().goal, ""); assert.equal(f.controller.snapshot().reviewNote, ""); assert.deepEqual(f.controller.snapshot().original, original);
});

test("a current denial fences another held read so restoring its old bytes cannot repopulate protected content", async () => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(), protectedEntered = Promise.withResolvers<void>(), protectedRelease = Promise.withResolvers<void>();
  let reads = 0;
  const f = fixture({ task: async () => { reads++; if (reads === 2) { entered.resolve(); await release.promise; throw new RequestError("Current authority withdrawn", 403, {}); } if (reads === 3) { protectedEntered.resolve(); await protectedRelease.promise; } return view(); } });
  await f.controller.inspect(taskId);
  const denied = f.controller.refresh(); await entered.promise;
  const held = f.controller.refresh(); await protectedEntered.promise;
  release.resolve(); await denied;
  protectedRelease.resolve(); await held;
  assert.equal(f.controller.snapshot().task, undefined); assert.deepEqual(f.controller.snapshot().tasks, []);
});

test("a compound decision binds the entire original plan and cannot approve a later step independently", async () => {
  const task = view(), planId = crypto.randomUUID();
  task.proposals = [1, 2].map(ordinal => ({ id: crypto.randomUUID(), revision: 1, taskId, operationId: crypto.randomUUID(), toolId: "test.marker", toolVersion: 1, input: { marker: ordinal }, presentation: { typeId: "test.marker-diff", version: 1, payload: { before: "Pending", after: `Reviewed ${ordinal}` } }, dependenciesDigest: hash, reviewId: null, mandateId: task.mandate.id, mandateRevision: 1, generation: 1, recipeInputRevision: 1, recipeInputDigest: hash, digest: `${ordinal}`.repeat(64), expiresAt: task.mandate.expiresAt, state: "prepared", planId, stepId: crypto.randomUUID(), planOrdinal: ordinal }));
  task.plans = [{ id: planId, taskId, generation: 1, mandateId: task.mandate.id, mandateRevision: 1, recipeInputRevision: 1, recipeInputDigest: hash, proposalIds: task.proposals.map(item => item.id), presentation: { typeId: "test.marker-plan", version: 1, payload: { markerId: "synthetic-marker" } }, digest: "b".repeat(64), state: "prepared", expiresAt: task.mandate.expiresAt }];
  let sent: unknown, posts = 0;
  const f = fixture({ task: async () => task, mutate: async (_context, _id, _action, input) => { sent = input; posts++; return view(2); } });
  await f.controller.inspect(taskId);
  const requestId = crypto.randomUUID(), body = agentTaskDecisionInput(task, task.proposals[0]!, "approve", requestId);
  assert.equal(body.planDigest, task.plans[0]!.digest);
  assert.equal(body.proposalId, task.plans[0]!.proposalIds[0]);
  assert.throws(() => agentTaskDecisionInput(task, task.proposals[1]!, "approve", crypto.randomUUID()), /entire ordered plan/);
  await f.controller.mutate("decisions", body);
  assert.deepEqual(sent, body); assert.equal(posts, 1);
});

test("a lost typed renewal recovers its admitted original without storing recipe choices or renewing twice", async () => {
  let posts = 0, admitted = false;
  const f = fixture({ task: async () => view(admitted ? 2 : 1), mutate: async () => { posts++; admitted = true; throw Error("Lost renewal reply"); } });
  await f.controller.inspect(taskId);
  const requestId = crypto.randomUUID();
  await f.controller.mutate("control", { contractVersion: 1, requestId, expectedRevision: 1, action: "renew", expectedMandateRevision: 1, expectedRecipeInputRevision: 1, mode: "investigate", durationSeconds: 900, allowedEffects: [], recipeControlInput: { markerId: "Private structured marker choice" } });
  const raw = [...f.values.values()][0]!;
  assert.equal(raw.includes("Private structured marker choice"), false);
  assert.equal(f.controller.snapshot().original?.requestId, requestId);
  assert.equal(f.controller.snapshot().original?.routeFamily, "task.control");
  f.controller.retire(); const restored = f.make(); await restored.recover();
  assert.equal(posts, 1); assert.equal(restored.snapshot().task?.revision, 2); assert.equal(restored.snapshot().original, undefined);
});

test("a scope revocation reference clears protected facts and drafts while a mutation reply remains held", async () => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let revoked = false;
  const f = fixture({ task: async () => { if (revoked) throw new RequestError("Current task authority withdrawn", 403, {}); return view(); }, mutate: async () => { entered.resolve(); await release.promise; return view(2); } });
  await f.controller.inspect(taskId);
  f.controller.editGoal("Protected old goal"); f.controller.editReviewNote("Protected old note"); f.controller.editInput("Protected old input");
  const mutation = f.controller.mutate("control", { contractVersion: 1, requestId: crypto.randomUUID(), expectedRevision: 1, action: "pause" });
  await entered.promise; const original = f.controller.snapshot().original;
  revoked = true; const refresh = f.controller.refresh(taskId, "scope_revoked");
  assert.equal(f.controller.snapshot().task, undefined); assert.deepEqual(f.controller.snapshot().tasks, []);
  assert.equal(f.controller.snapshot().goal, ""); assert.equal(f.controller.snapshot().reviewNote, ""); assert.equal(f.controller.snapshot().inputText, "");
  assert.deepEqual(f.controller.snapshot().original, original);
  await refresh; release.resolve(); await mutation;
  assert.equal(f.controller.snapshot().task, undefined); assert.equal(f.controller.snapshot().pending, false); assert.deepEqual(f.controller.snapshot().original, original);
});
