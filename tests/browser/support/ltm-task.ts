import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { agentTaskViewSchema, gateReviewRequestPayloadSchema, gateReviewPayloadSchema } from "@airline/contracts";
import { gateTaskPermissions, gateTaskConstraints } from "../../support/agent-gate-fixture.js";
export async function completedLtmTask(admin: Page, owner: Page, input: { tenantId: string; workspaceId: string; runId: string; actorId: string; adminActorId: string; adminCsrf: string; ownerCsrf: string; passengerLegId: string; flightLegId: string; assistance?: boolean; installationId?: string }) {
  const authorityTarget = { kind: "workspace", tenantId: input.tenantId, workspaceId: input.workspaceId };
  async function mutation(page: Page, route: string, data: object, method: "POST" | "PATCH" | "PUT" = "POST") {
    const requestId = randomUUID(), reply = await page.request.fetch("/api/v1/app" + route, { method, headers: { Origin: new URL(page.url()).origin, "X-CSRF-Token": page === admin ? input.adminCsrf : input.ownerCsrf, "Idempotency-Key": requestId }, data: { contractVersion: 1, requestId, ...data } });
    expect(reply.status(), await reply.text()).toBe(method === "POST" ? 201 : 200); return reply.json();
  }
  const installation = input.installationId ? {id: input.installationId} : await mutation(admin, "/agent-installations", { authorityTarget, profileId: "gate-operations.v1", profileVersion: 1 });
  if (!input.installationId) await mutation(admin, `/agent-installations/${installation.id}`, { expectedRevision: installation.revision, enabled: true }, "PATCH");
  await mutation(admin, `/agent-installations/${installation.id}/grants/${input.actorId}`, { expectedRevision: 0, permissions: gateTaskPermissions, domainConstraints: gateTaskConstraints }, "PUT");
  const parameters = new URLSearchParams({ namespace: `synthetic:${input.runId}`, runId: input.runId }), schema = `/api/v1/app/operations/platform/workspaces/${input.workspaceId}/customer-schema`;
  const permissions = ["schema.preview", "staff.reference.read", "customer.assistance.read", "customer.assistance.write", "customer.assistance.ai"], fieldId = `custom.${input.tenantId}.passengerLeg.assistance-owner`;
  async function fieldWrite(route: string, data: unknown) { const reply = await admin.request.post(`${schema}/${route}?${parameters}`, { headers: { Origin: new URL(admin.url()).origin, "X-CSRF-Token": input.adminCsrf }, data }); expect(reply.status(), await reply.text()).toBe(201); return reply.json(); }
  if (input.assistance !== false) {
  for (const id of permissions.slice(2)) await fieldWrite("registry", { id, label: id });
  const field = { fieldId, namespace: `custom.${input.tenantId}`, tenantId: input.tenantId, entityKind: "passengerLeg", definitionRevision: 1, label: "Assistance owner", meaning: "Synthetic local coordination. Physical assistance is not established.", owner: "local", localScope: "tenant", type: { kind: "reference", targetKinds: ["staffActor"], namespace: "tenant-staff", cardinality: "one", lifecycle: "unavailable-on-missing" }, nullable: true, applicability: { airlines: ["LTM"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: [permissions[2]], write: [permissions[3]], search: [], export: [], ai: [permissions[4]] }, dependencies: [], lifecycle: "active" };
  await fieldWrite("publish", { expectedActiveRevision: 0, bundle: { contractVersion: 1, tenantId: input.tenantId, bundleId: "ltm-browser-assistance", revision: 1, fields: [field], forms: [], layouts: [], packs: [], mappings: [] } });
  for (const actorId of [input.adminActorId, input.actorId]) await fieldWrite("grants", { actorId, permissions, airlines: ["LTM"], stations: ["JFK"] });
  }
  const remedies = input.assistance === false ? ["resolveSyntheticHold"] : ["resolveSyntheticHold", "assignAssistanceOwner"], tools = remedies.map(remedy => "gate." + remedy);
  const resolved = await owner.request.post("/api/v1/app/agent-tasks/scopes", { headers: { Origin: new URL(owner.url()).origin, "X-CSRF-Token": input.ownerCsrf }, data: { contractVersion: 1, profileId: "gate-operations.v1", authorityTarget, payload: { workspaceId: input.workspaceId, runId: input.runId, flightLegId: input.flightLegId, passengerLegId: input.passengerLegId } } });
  expect(resolved.status(), await resolved.text()).toBe(200); const { scope } = await resolved.json();
  const started = await mutation(owner, "/agent-tasks", { installationId: installation.id, authorityTarget, profileId: "gate-operations.v1", scope, goal: "Resolve exact LTM synthetic hold and assign local assistance owner.", recipeId: "gate.single-exception.v1", recipeVersion: 1, recipeInput: { requestedRemedies: remedies }, mode: "resolve", mandate: { durationSeconds: 1800, allowedEffects: tools } });
  async function awaitTask(matches: (task: ReturnType<typeof agentTaskViewSchema.parse>) => boolean) {
    let value: ReturnType<typeof agentTaskViewSchema.parse> | undefined;
    await expect.poll(async () => { const reply = await owner.request.get(`/api/v1/app/agent-tasks/${started.taskId}`); expect(reply.status(), await reply.text()).toBe(200); value = agentTaskViewSchema.parse(await reply.json()); return matches(value); }, { timeout: 30_000 }).toBe(true);
    return value!;
  }
  const waiting = await awaitTask(task => task.reviewRequests.length === 1), review = waiting.reviewRequests[0]!, metadata = gateReviewRequestPayloadSchema.parse(review.payload);
  await mutation(owner, `/agent-tasks/${started.taskId}/reviews`, { expectedRevision: waiting.revision, reviewRequestId: review.id, reviewTypeId: review.reviewTypeId, reviewVersion: review.reviewVersion, payload: gateReviewPayloadSchema.parse({ passengerLegRevision: metadata.passengerLegRevision, holdFingerprint: metadata.holdFingerprint, procedureId: metadata.procedureId, procedureVersion: metadata.procedureVersion, evidenceReferenceIds: metadata.evidenceReferenceIds, decision: "cleared", note: "Staff reviewed the exact fictional eligibility evidence." }) });
  for (const toolId of tools) {
    const prepared = await awaitTask(task => task.status === "waiting_approval" && task.proposals.some(item => item.toolId === toolId && item.state === "prepared")), proposal = prepared.proposals.find(item => item.toolId === toolId && item.state === "prepared")!;
    await mutation(owner, `/agent-tasks/${started.taskId}/decisions`, { expectedRevision: prepared.revision, proposalId: proposal.id, proposalRevision: proposal.revision, proposalDigest: proposal.digest, mandateId: proposal.mandateId, mandateRevision: proposal.mandateRevision, decision: "approve" });
  }
  const complete = await awaitTask(task => task.status === "completed"); expect(complete.actions).toHaveLength(tools.length); expect(complete.actions.map(action => action.state)).toEqual(tools.map(() => "committed")); return { task: complete, installationId: installation.id, fieldId, permissions, schema, parameters };
}
