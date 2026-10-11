import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import {
  gateReviewPayloadSchema, gateReviewRequestPayloadSchema, gateNativeHandoffSchema,
  gateAssistanceProposalInputSchema, gateExceptionFactsSchema, gateScopePayloadSchema,
  customerProjectionSchema,
  type AgentTaskView, type AgentTaskProposal,
} from "@airline/contracts";
import { gateTaskLab } from "../support/agent-gate-fixture.js";
import { heldAgentBoundary } from "../support/agent-auth-fixture.js";
import type { ProductPlatformConfig } from "../../apps/service/src/product-platform.js";
import { awaitTask, taskMutation, taskRead, taskRoot } from "../support/agent-task-fixture.js";

const path = (id: string) => `/agent-tasks/${id}`;
function approve(task: AgentTaskView, proposal: AgentTaskProposal = task.proposals.find(value => value.state === "prepared")!) {
  assert.ok(proposal); return { contractVersion: 1, requestId: randomUUID(), expectedRevision: task.revision, proposalId: proposal.id, proposalRevision: proposal.revision, proposalDigest: proposal.digest, mandateId: proposal.mandateId, mandateRevision: proposal.mandateRevision, decision: "approve" };
}
async function review(fixture: Awaited<ReturnType<typeof gateTaskLab>>, taskId: string, decision = "cleared") {
  const waiting = await awaitTask(fixture.owner, taskId, value => value.reviewRequests.length === 1), request = waiting.reviewRequests[0]!;
  const metadata = gateReviewRequestPayloadSchema.parse(request.payload);
  const payload = gateReviewPayloadSchema.parse({ passengerLegRevision: metadata.passengerLegRevision, holdFingerprint: metadata.holdFingerprint, procedureId: metadata.procedureId, procedureVersion: metadata.procedureVersion, decision, note: "Staff performed the current synthetic eligibility review.", evidenceReferenceIds: metadata.evidenceReferenceIds });
  const submitted = { contractVersion: 1, requestId: randomUUID(), expectedRevision: waiting.revision, reviewRequestId: request.id, reviewTypeId: request.reviewTypeId, reviewVersion: request.reviewVersion, payload };
  const reply = await taskMutation(fixture.owner, `${path(taskId)}/reviews`, submitted); assert.equal(reply.status, 201, JSON.stringify(reply.body));
  return { waiting, metadata, submitted };
}
const passenger = (snapshot: Awaited<ReturnType<Awaited<ReturnType<typeof gateTaskLab>>["snapshot"]>>) => snapshot.state.passengerLegs.find(value => value.id === "pax-003-leg-102")!;

// GATE-01/GATE-02: exact operating subject and canonical installation identities.
test("Gate task captures Lina on one dated named synthetic departure and rejects forged relationships", async t => {
  const fixture = await gateTaskLab(); t.after(() => fixture.dispose());
  const before = await fixture.snapshot(), lina = passenger(before), scope = gateScopePayloadSchema.parse(fixture.scope.payload);
  assert.equal(lina.hold?.code, "REVIEW_REQUIRED"); assert.equal(lina.accepted, false); assert.equal(lina.boarded, false);
  assert.equal(scope.passengerLegId, lina.id); assert.equal(scope.synthetic.runId, before.runId); assert.equal(scope.flightLegId, lina.flightLegId);
  assert.notEqual(scope.passengerLeg.id, lina.id); assert.equal(scope.passengerLeg.namespace, `synthetic:${before.runId}`);
  for (const changed of [
    { passengerLeg: { ...scope.passengerLeg, id: lina.id } }, { flightLegId: "leg-101-20261004" }, { passengerLegId: "pax-001-leg-102" },
    { synthetic: { ...scope.synthetic, resetGeneration: 1 } }, { sourceGeneration: scope.sourceGeneration + 1 },
    { installation: { ...scope.installation, environment: "controlled" } }, { originDate: "2026-10-05" },
  ]) {
    const request = fixture.request({ scope: { ...fixture.scope, payload: { ...scope, ...changed } } });
    const rejected = await taskMutation(fixture.owner, "/agent-tasks", request); assert.ok(rejected.status >= 400 && rejected.status < 500, JSON.stringify({ changed, rejected }));
  }
  const { task } = await fixture.create({ mode: "investigate", recipeInput: { requestedRemedies: [] }, mandate: { durationSeconds: 1800, allowedEffects: [] } });
  const complete = await awaitTask(fixture.owner, task.taskId, value => value.status === "completed");
  assert.equal(complete.disposition, "needs_human"); assert.equal(complete.actions.length, 0);
  const artifact = complete.artifacts.find(value => value.artifactTypeId === "gate.exception-facts")!;
  const facts = gateExceptionFactsSchema.parse(artifact.payload); assert.equal(facts.displayName, "Lina Patel"); assert.equal(facts.hold?.code, lina.hold?.code); assert.equal(facts.accepted, false); assert.equal(facts.boarded, false);
  for (const key of ["passport", "email", "phone", "rawBcbp", "contact", "notes"]) assert.equal(Object.hasOwn(facts, key), false);
  assert.deepEqual(passenger(await fixture.snapshot()), lina); assert.equal(before.state.workstations.some(value => value.actorId === task.agentActorId), false);
});

test("Gate reviewed hold effect uses one agent original and readback while check-in and boarding remain native", async t => {
  const fixture = await gateTaskLab(); t.after(() => fixture.dispose());
  const before = await fixture.snapshot(), lina = passenger(before), { task } = await fixture.create();
  const { metadata } = await review(fixture, task.taskId); assert.equal(metadata.displayName, "Lina Patel");
  const prepared = await awaitTask(fixture.owner, task.taskId, value => value.status === "waiting_approval"), proposal = prepared.proposals.find(value => value.state === "prepared")!;
  assert.equal(proposal.toolId, "gate.resolveSyntheticHold"); assert.deepEqual(passenger(await fixture.snapshot()), lina, "Staff review alone has no passenger effect.");
  const submitted = approve(prepared, proposal), reply = await taskMutation(fixture.owner, `${path(task.taskId)}/decisions`, submitted); assert.equal(reply.status, 201, JSON.stringify(reply.body));
  const complete = await awaitTask(fixture.owner, task.taskId, value => value.status === "completed"), after = await fixture.snapshot(), changed = passenger(after);
  assert.equal(changed.hold, null); assert.equal(changed.revision, lina.revision + 1); assert.equal(changed.accepted, false); assert.equal(changed.boarded, false); assert.equal(changed.seat, lina.seat);
  assert.deepEqual(after.state.boardingDocuments, before.state.boardingDocuments); assert.deepEqual(after.state.bags, before.state.bags); assert.deepEqual(after.state.workstations, before.state.workstations); assert.deepEqual(after.state.devices, before.state.devices);
  assert.equal(complete.actions.length, 1); const action = complete.actions[0]!; assert.equal(action.state, "committed"); assert.equal(action.execution.agentActorId, fixture.installation.agentActorId);
  assert.equal(action.execution.delegatorActorId, fixture.lab.actorIds.owner); assert.equal(action.execution.reviewerActorId, fixture.lab.actorIds.owner); assert.equal(action.execution.approverActorId, fixture.lab.actorIds.owner);
  const audited = after.state.audit.filter(value => value.operationId === action.operationId); assert.equal(audited.length, 1); assert.equal(audited[0]!.actorKind, "agent"); assert.equal(audited[0]!.actorId, action.execution.agentActorId); assert.equal(audited[0]!.workstationId, undefined);
  const handoff = gateNativeHandoffSchema.parse(complete.artifacts.find(value => value.artifactTypeId === "gate.native-handoff")!.payload);
  assert.deepEqual(handoff, { workspaceId: fixture.workspace.target.workspaceId, runId: before.runId, flightLegId: lina.flightLegId, passengerLegId: lina.id, reservationId: "pnr-002", destination: "passenger-desk", nextStep: "check-in", requiresNativeStaff: true });
  const outcome = await fixture.owner.request(`${taskRoot}${path(task.taskId)}/actions/${action.id}/outcome`); assert.equal(outcome.status, 200, JSON.stringify(outcome.body)); assert.ok(JSON.stringify(outcome.body).includes(action.operationId));
  const humanOriginal = await fixture.owner.request(`${taskRoot}/operations/originals/runs/${before.runId}/operations/${action.operationId}`); assert.notEqual(humanOriginal.status, 200, "An agent receipt cannot be recovered under the native human realm.");
  assert.equal((await taskMutation(fixture.owner, `${path(task.taskId)}/decisions`, submitted)).status, 201); assert.equal(passenger(await fixture.snapshot()).revision, lina.revision + 1);
  t.diagnostic(JSON.stringify({ taskId: task.taskId, actualPassenger: changed, receipt: action.receipt, execution: action.execution, handoff, independentlyObservedMatchingAudits: audited.length }));
});

test("selected assistance is a separately approved exact canonical local assignment", async t => {
  const fixture = await gateTaskLab(); t.after(() => fixture.dispose());
  const setup = await fixture.publishAssistance(), before = await fixture.snapshot();
  const scope = gateScopePayloadSchema.parse(fixture.scope.payload);
  const exactAssignment = async () => {
    let cursor: string | undefined, viewId: string | undefined;
    const seen = new Set<string>();
    for (let page = 0; page < 16; page++) {
      const reply = await fixture.manager.request(fixture.selected("query"), {
        contractVersion: 1, kind: "passengerLeg", fields: { required: [setup.field.fieldId], optional: [] },
        filters: [], sorts: [], limit: 100, ...(cursor ? { cursor } : {}), reader: { versions: [1], features: [] },
      }, { headers: await fixture.headers(fixture.manager) });
      assert.equal(reply.status, 200, JSON.stringify(reply.body));
      const projection = customerProjectionSchema.parse(reply.body);
      viewId ??= projection.viewId;
      assert.equal(projection.viewId, viewId, "Every page must belong to the same public projection view.");
      const row = projection.records.find(value => value.record.id === scope.passengerLeg.id);
      if (row) return row;
      assert.ok(projection.nextCursor, "The exact Gate subject must exist in the bounded public projection.");
      assert.equal(seen.has(projection.nextCursor), false, "Projection pagination must advance.");
      seen.add(projection.nextCursor); cursor = projection.nextCursor;
    }
    assert.fail("The exact Gate subject was absent after sixteen bounded projection pages.");
  };
  const canonicalRow = await exactAssignment();
  assert.notEqual(canonicalRow.record.id, passenger(before).id); assert.equal(canonicalRow.fields[0]!.value.state, "unset");
  const { task } = await fixture.create({ recipeInput: { requestedRemedies: ["resolveSyntheticHold", "assignAssistanceOwner"] }, mandate: { durationSeconds: 1800, allowedEffects: ["gate.resolveSyntheticHold", "gate.assignAssistanceOwner"] } });
  await review(fixture, task.taskId);
  const hold = await awaitTask(fixture.owner, task.taskId, value => value.status === "waiting_approval" && value.proposals.some(proposal => proposal.toolId === "gate.resolveSyntheticHold" && proposal.state === "prepared"));
  assert.equal((await taskMutation(fixture.owner, `${path(task.taskId)}/decisions`, approve(hold))).status, 201);
  const assistance = await awaitTask(fixture.owner, task.taskId, value => value.status === "waiting_approval" && value.proposals.some(proposal => proposal.toolId === "gate.assignAssistanceOwner" && proposal.state === "prepared")), proposal = assistance.proposals.find(value => value.toolId === "gate.assignAssistanceOwner" && value.state === "prepared")!;
  const parsed = gateAssistanceProposalInputSchema.parse(proposal.input); assert.deepEqual(parsed.request.entity, scope.passengerLeg); assert.equal(parsed.request.scope.installationId, setup.context.installation.id); assert.equal(parsed.request.expectedContributionRevision, 0); assert.equal(parsed.request.changes[0]!.fieldId, setup.field.fieldId);
  assert.equal((await exactAssignment()).fields[0]!.value.state, "unset", "Hold approval cannot authorize the separate local field effect.");
  assert.equal((await taskMutation(fixture.owner, `${path(task.taskId)}/decisions`, approve(assistance, proposal))).status, 201);
  const complete = await awaitTask(fixture.owner, task.taskId, value => value.status === "completed"), actual = await exactAssignment();
  assert.deepEqual(actual.fields[0]!.value, { state: "known", value: { type: "reference", value: { tenantId: fixture.workspace.target.tenantId, namespace: "tenant-staff", kind: "staffActor", id: fixture.lab.actorIds.owner } } });
  assert.equal(actual.contributionRevision, 1); assert.equal(complete.actions.length, 2); assert.equal(complete.actions.every(value => value.state === "committed"), true); assert.equal(complete.decisions.filter(value => value.state === "consumed").length, 2);
  const after = passenger(await fixture.snapshot()); assert.equal(after.hold, null); assert.equal(after.accepted, false); assert.equal(after.boarded, false);
  assert.equal(complete.completionCriteria.find(value => value.id === "gate.assistance-disposition")!.reason.includes("Physical assistance is not established"), true);
  t.diagnostic(JSON.stringify({ canonicalEntity: canonicalRow.record, assignmentReadback: actual, actions: complete.actions.map(value => ({ actionId: value.id, operationId: value.operationId, tool: value.toolId })), actualPassenger: after }));
});

test("requested unavailable assistance stays unresolved until explicit typed native handoff produces partial completion", async t => {
  const fixture = await gateTaskLab(); t.after(() => fixture.dispose());
  const { task } = await fixture.create({ recipeInput: { requestedRemedies: ["assignAssistanceOwner"] }, mandate: { durationSeconds: 1800, allowedEffects: ["gate.assignAssistanceOwner"] } });
  const waiting = await awaitTask(fixture.owner, task.taskId, value => value.status === "waiting_input" && value.inputRequests.length === 1); assert.equal(waiting.actions.length, 0);
  const input = waiting.inputRequests[0]!;
  const reply = await taskMutation(fixture.owner, `${path(task.taskId)}/inputs`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: waiting.revision, inputRequestId: input.id, inputTypeId: input.inputTypeId, inputVersion: input.inputVersion, payload: { remedy: "assignAssistanceOwner", decision: "accept-handoff" } }); assert.equal(reply.status, 201, JSON.stringify(reply.body));
  const partial = await awaitTask(fixture.owner, task.taskId, value => value.status === "partial"); assert.equal(partial.disposition, "needs_human"); assert.equal(partial.actions.length, 0); assert.equal(passenger(await fixture.snapshot()).hold?.code, "REVIEW_REQUIRED");
  assert.equal(partial.completionCriteria.find(value => value.id === "gate.assistance-disposition")!.status, "handed_off");
});

test("declined current Gate staff review yields an explicit native handoff without clearing the hold", async t => {
  const fixture = await gateTaskLab(); t.after(() => fixture.dispose()); const { task } = await fixture.create(); await review(fixture, task.taskId, "not-cleared");
  const waiting = await awaitTask(fixture.owner, task.taskId, value => value.status === "waiting_input" && value.inputRequests.length === 1), input = waiting.inputRequests[0]!;
  assert.equal(waiting.proposals.length, 0); assert.equal(waiting.actions.length, 0);
  const reply = await taskMutation(fixture.owner, `${path(task.taskId)}/inputs`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: waiting.revision, inputRequestId: input.id, inputTypeId: input.inputTypeId, inputVersion: input.inputVersion, payload: { remedy: "resolveSyntheticHold", decision: "accept-handoff" } }); assert.equal(reply.status, 201, JSON.stringify(reply.body));
  const partial = await awaitTask(fixture.owner, task.taskId, value => value.status === "partial"); assert.equal(partial.disposition, "needs_human"); assert.equal(passenger(await fixture.snapshot()).hold?.code, "REVIEW_REQUIRED"); assert.equal(partial.actions.length, 0);
});

test("Gate rejects excluded boarding device setup and unknown tool intent without changing native facts", async t => {
  const fixture = await gateTaskLab(); t.after(() => fixture.dispose()); const before = await fixture.snapshot();
  for (const effect of ["boardPassenger", "gate.boardPassenger", "bindReader", "sql.execute", "admin.account.create"]) {
    const request = fixture.request({ mandate: { durationSeconds: 1800, allowedEffects: [effect] } }), reply = await taskMutation(fixture.owner, "/agent-tasks", request); assert.ok(reply.status >= 400 && reply.status < 500, JSON.stringify({ effect, reply }));
  }
  const after = await fixture.snapshot(); assert.deepEqual(after.state.passengerLegs, before.state.passengerLegs); assert.deepEqual(after.state.workstations, before.state.workstations); assert.deepEqual(after.state.devices, before.state.devices); assert.deepEqual(after.state.boardingDocuments, before.state.boardingDocuments);
});

for (const change of ["cancel", "ai-grant", "run-membership"] as const) {
  test(`Gate ${change} wins during real queued native effect preparation`, async t => {
    const boundary = heldAgentBoundary(), fixture = await gateTaskLab({ agentRuntime: { gateBeforeEffect: () => boundary.wait() } });
    let held: ReturnType<typeof boundary.hold> | undefined;
    t.after(async () => { held?.release(); await fixture.dispose(); });
    const before = passenger(await fixture.snapshot()), { task } = await fixture.create(); await review(fixture, task.taskId);
    const prepared = await awaitTask(fixture.owner, task.taskId, value => value.status === "waiting_approval"), request = approve(prepared);
    held = boundary.hold(); const approvalReply = await taskMutation(fixture.owner, `${path(task.taskId)}/decisions`, request); assert.equal(approvalReply.status, 201); await held.started;
    if (change === "cancel") {
      const current = await taskRead(fixture.owner, task.taskId), stopped = await taskMutation(fixture.owner, `${path(task.taskId)}/control`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: current.revision, action: "cancel" }); assert.equal(stopped.status, 200);
    } else if (change === "ai-grant") {
      const stopped = await taskMutation(fixture.manager, `/agent-installations/${fixture.installation.id}/grants/${fixture.lab.actorIds.owner}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: fixture.grant.revision }, "DELETE"); assert.equal(stopped.status, 200);
      const resolved = await fixture.owner.request(taskRoot + "/agent-tasks/scopes", { contractVersion: 1, profileId: "gate-operations.v1", authorityTarget: fixture.workspace.target, payload: fixture.selection }, { headers: await fixture.headers(fixture.owner) }); assert.notEqual(resolved.status, 200, "Scope resolution cannot disclose canonical agent context after AI grant revocation.");
    } else {
      const stopped = await fixture.manager.request(`${taskRoot}/operations/lab/runs/${fixture.run.runId}/memberships/${fixture.lab.actorIds.owner}`, undefined, { method: "DELETE", headers: await fixture.headers(fixture.manager) }); assert.equal(stopped.status, 200, JSON.stringify(stopped.body));
    }
    held.release();
    if (change === "cancel") await awaitTask(fixture.owner, task.taskId, value => value.status === "canceled");
    else assert.notEqual((await fixture.owner.request(`${taskRoot}${path(task.taskId)}`)).status, 200);
    assert.deepEqual(passenger(await fixture.snapshot()), before); assert.equal((await fixture.snapshot()).state.audit.filter(row => row.actorKind === "agent").length, 0);
    if (change === "run-membership") {
      const restored = await fixture.manager.request(`${taskRoot}/operations/lab/runs/${fixture.run.runId}/invitations`, { role: "airport-agent" }, { headers: await fixture.headers(fixture.manager) }); assert.equal(restored.status, 201);
      const joined = await fixture.owner.request(`${taskRoot}/operations/invitations/redeem`, { token: restored.body.token }, { headers: await fixture.headers(fixture.owner) }); assert.equal(joined.status, 200, JSON.stringify(joined.body));
      await fixture.restart();
      const retired = await taskRead(fixture.owner, task.taskId); assert.equal(retired.status, "suspended"); assert.equal(retired.allowedActions.includes("approve"), false); assert.equal(retired.proposals.length, 0); assert.equal(retired.actions.length, 0);
      assert.equal((await taskMutation(fixture.owner, `${path(task.taskId)}/decisions`, request)).status, 201, "Retry may recover its retained acknowledgement; it cannot resume the old generation.");
      assert.notEqual((await taskMutation(fixture.owner, `${path(task.taskId)}/decisions`, { ...request, requestId: randomUUID() })).status, 201);
      assert.deepEqual(passenger(await fixture.snapshot()), before);
      const renewed = await taskMutation(fixture.owner, `${path(task.taskId)}/control`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: retired.revision, action: "renew", expectedMandateRevision: retired.mandate.revision, expectedRecipeInputRevision: retired.recipeInputRevision, recipeControlInput: { requestedRemedies: ["resolveSyntheticHold"] }, mode: "resolve", allowedEffects: ["gate.resolveSyntheticHold"], durationSeconds: 1800 }); assert.equal(renewed.status, 200, JSON.stringify(renewed.body));
      const fresh = await awaitTask(fixture.owner, task.taskId, value => value.reviewRequests.length === 1); assert.ok(fresh.generation > prepared.generation); assert.equal(fresh.decisions.length, 1); assert.equal(fresh.decisions[0]!.state, "invalidated");
      await review(fixture, task.taskId); const latest = await awaitTask(fixture.owner, task.taskId, value => value.status === "waiting_approval"); assert.equal((await taskMutation(fixture.owner, `${path(task.taskId)}/decisions`, approve(latest))).status, 201);
      await awaitTask(fixture.owner, task.taskId, value => value.status === "completed"); assert.equal(passenger(await fixture.snapshot()).hold, null); assert.equal((await fixture.snapshot()).state.audit.filter(row => row.actorKind === "agent").length, 1);
    }
  });
}

test("a native staff hold resolution after queue preparation invalidates the exact Gate review before agent commit", async t => {
  const boundary = heldAgentBoundary(); let armed = false;
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    metadata: { name: "independent-agent-native-race" }, runsOn: "server",
    async resolveBooleanEvaluation(key) { if (key === "ui.gate" && armed) { armed = false; await boundary.wait(); } return { value: true, reason: "STATIC" }; },
    async resolveStringEvaluation(_key, value) { return { value }; }, async resolveNumberEvaluation(_key, value) { return { value }; }, async resolveObjectEvaluation(_key, value) { return { value }; },
  };
  const fixture = await gateTaskLab({ agentRuntime: { gateBeforeEffect: async () => { armed = true; } }, productPlatform: { rolloutProvider: provider } }); let held: ReturnType<typeof boundary.hold> | undefined;
  t.after(async () => { held?.release(); await fixture.dispose(); });
  const before = passenger(await fixture.snapshot()), registered = await fixture.manager.request(`${taskRoot}/operations/runs/${fixture.run.runId}/workstations`, { mode: "lobby", station: "JFK" }, { headers: await fixture.headers(fixture.manager) }); assert.equal(registered.status, 201);
  const { task } = await fixture.create(); await review(fixture, task.taskId); const prepared = await awaitTask(fixture.owner, task.taskId, value => value.status === "waiting_approval");
  held = boundary.hold(); assert.equal((await taskMutation(fixture.owner, `${path(task.taskId)}/decisions`, approve(prepared))).status, 201); await held.started;
  const operationId = randomUUID(), changed = await fixture.manager.request(`${taskRoot}/operations/runs/${fixture.run.runId}/commands`, { operationId, command: "resolveHold", workstationId: registered.body.workstationId, expected: { passengerLegRevision: before.revision }, payload: { passengerLegId: before.id, reason: "Native staff independently performed the current synthetic review." } }, { headers: await fixture.headers(fixture.manager) }); assert.equal(changed.status, 200, JSON.stringify(changed.body)); assert.equal(changed.body.outcome.status, "committed");
  held.release(); const blocked = await awaitTask(fixture.owner, task.taskId, value => value.status === "suspended"); assert.equal(blocked.actions.length, 0); assert.equal(blocked.decisions[0]!.state, "invalidated");
  const after = await fixture.snapshot(); assert.equal(passenger(after).hold, null); assert.equal(passenger(after).revision, before.revision + 1); assert.equal(after.state.audit.filter(row => row.actorKind === "agent").length, 0); assert.equal(after.state.audit.filter(row => row.operationId === operationId && row.actorId === fixture.lab.actorIds.manager && row.actorKind !== "agent").length, 1);
});

test("native run reset retires the original Gate mandate and never follows a replacement passenger implicitly", async t => {
  const fixture = await gateTaskLab(); t.after(() => fixture.dispose()); const { task } = await fixture.create(); await review(fixture, task.taskId);
  const prepared = await awaitTask(fixture.owner, task.taskId, value => value.status === "waiting_approval"), request = approve(prepared), root = `${taskRoot}/operations/lab/runs/${fixture.run.runId}`;
  const registered = await fixture.manager.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers: await fixture.headers(fixture.manager) }); assert.equal(registered.status, 201);
  const reset = await fixture.manager.request(root + "/commands", { operationId: randomUUID(), command: "reset", workstationId: registered.body.workstationId, expected: {}, payload: {} }, { headers: await fixture.headers(fixture.manager) }); assert.equal(reset.status, 200); assert.equal(reset.body.outcome.status, "committed");
  const replacementId = reset.body.outcome.details.replacementRunId; assert.notEqual(replacementId, fixture.run.runId);
  assert.notEqual((await taskMutation(fixture.owner, `${path(task.taskId)}/decisions`, request)).status, 201);
  const scope = await fixture.owner.request(taskRoot + "/agent-tasks/scopes", { contractVersion: 1, profileId: "gate-operations.v1", authorityTarget: fixture.workspace.target, payload: fixture.selection }, { headers: await fixture.headers(fixture.owner) }); assert.notEqual(scope.status, 200);
  const retained = await fixture.manager.request(root + "/snapshot"); assert.equal(retained.status, 200); assert.equal(retained.body.run.status, "replaced"); assert.equal(retained.body.state.passengerLegs.find((row: { id: string }) => row.id === "pax-003-leg-102").hold.code, "REVIEW_REQUIRED"); assert.equal(retained.body.state.audit.filter((row: { actorKind: string }) => row.actorKind === "agent").length, 0);
  assert.equal((await fixture.owner.request(`${taskRoot}/operations/runs/${replacementId}/snapshot`)).status, 403, "The task owner also needs deliberate native rejoin.");
});
