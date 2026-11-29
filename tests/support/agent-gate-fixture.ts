import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  agentInstallationSchema, agentTaskViewSchema, customerProjectionSchema, customerSchemaContextSchema,
  FULL_RUN_READ_CAPABILITIES, GATE_EFFECTS, gateScopePayloadSchema, snapshotSchema,
  type AgentTaskCreate, type AgentExecutionPermission, type FieldDefinition,
} from "@airline/contracts";
import type { ServiceConfig } from "../../apps/service/src/service.js";
import { agentAuthLab } from "./agent-auth-fixture.js";
import { taskMutation, taskRoot } from "./agent-task-fixture.js";

const platform = taskRoot + "/operations/platform", operating = taskRoot + "/operations";
export const gateTaskPermissions: AgentExecutionPermission[] = ["ai.context.read", "ai.tasks.create", "ai.tasks.delegate", "ai.tasks.read", "ai.tasks.review", "ai.tasks.approve", "ai.core.gate.read", "ai.core.gate.resolveSyntheticHold"];
export const gateTaskConstraints = { constraintTypeId: "gate.effects", constraintVersion: 1, payload: { effects: [...GATE_EFFECTS] } } as const;
export async function gateTaskLab(options: Partial<ServiceConfig> = {}) {
  const lab = await agentAuthLab({ agentRuntime: {}, ...options }), configurationPath = join(lab.directory, "gate-agent-platform.json");
  try {
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: true, enabled: true }, home: { available: true, enabled: true }, passengerDesk: { available: true, enabled: true }, gate: { available: true, enabled: true }, lab: { available: true, enabled: true }, customerFields: { available: true, enabled: true } }));
  await lab.start({ productPlatform: { configurationPath, ...options.productPlatform } });
  const workspace = await lab.workspace("Synthetic Gate AI task workspace"), owner = await lab.client("owner"), manager = await lab.client("manager");
  const headers = (client: typeof owner) => client.session().then(value => ({ "X-CSRF-Token": value.body.csrfToken }));
  for (const [key, role] of [["owner", "airport-agent"], ["manager", "facilitator"]] as const) {
    const saved = await workspace.operator.request(`/platform/workspaces/${workspace.target.workspaceId}/grants`, { actorId: lab.actorIds[key], role, airlines: ["LAB"], stations: ["JFK"], capabilities: [...FULL_RUN_READ_CAPABILITIES] }); assert.equal(saved.status, 201, JSON.stringify(saved.body));
  }
  const createdRun = await manager.request(operating + "/runs", { preset: "normal", kind: "staff", workspaceId: workspace.target.workspaceId }, { headers: await headers(manager) }); assert.equal(createdRun.status, 201, JSON.stringify(createdRun.body));
  const run = snapshotSchema.parse(createdRun.body);
  const invitation = await manager.request(`${operating}/runs/${run.runId}/invitations`, { role: "airport-agent" }, { headers: await headers(manager) }); assert.equal(invitation.status, 201, JSON.stringify(invitation.body));
  const joined = await owner.request(operating + "/invitations/redeem", { token: invitation.body.token }, { headers: await headers(owner) }); assert.equal(joined.status, 200, JSON.stringify(joined.body));
  lab.service.agentAuthorization.bootstrapSetupGrant(lab.actorIds.manager, { authorityTarget: workspace.target, profileIds: ["gate-operations.v1"], delegablePermissions: gateTaskPermissions, domainConstraints: { ...gateTaskConstraints, payload: { effects: [...GATE_EFFECTS] } }, expectedRevision: 0 });
  const created = await taskMutation(manager, "/agent-installations", { contractVersion: 1, requestId: randomUUID(), authorityTarget: workspace.target, profileId: "gate-operations.v1", profileVersion: 1 }); assert.equal(created.status, 201, JSON.stringify(created.body));
  const installation = agentInstallationSchema.parse(created.body);
  const enabled = await taskMutation(manager, `/agent-installations/${installation.id}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: installation.revision, enabled: true }, "PATCH"); assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
  const grant = await taskMutation(manager, `/agent-installations/${installation.id}/grants/${lab.actorIds.owner}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: 0, permissions: gateTaskPermissions, domainConstraints: { ...gateTaskConstraints, payload: { effects: [...GATE_EFFECTS] } } }, "PUT"); assert.equal(grant.status, 200, JSON.stringify(grant.body));
  const selection = { workspaceId: workspace.target.workspaceId, runId: run.runId, flightLegId: "leg-102-20261004", passengerLegId: "pax-003-leg-102" };
  const resolved = await owner.request(taskRoot + "/agent-tasks/scopes", { contractVersion: 1, profileId: "gate-operations.v1", authorityTarget: workspace.target, payload: selection }, { headers: await headers(owner) }); assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
  const scope = resolved.body.scope ?? resolved.body; gateScopePayloadSchema.parse(scope.payload);
  const schemaRoot = `${platform}/workspaces/${workspace.target.workspaceId}/customer-schema`, params = new URLSearchParams({ namespace: `synthetic:${run.runId}`, runId: run.runId }), selected = (route: string) => `${schemaRoot}/${route}?${params}`;
  async function publishAssistance() {
    const read = "customer.assistance.read", write = "customer.assistance.write", ai = "customer.assistance.ai";
    for (const id of [read, write, ai]) { const reply = await manager.request(`${schemaRoot}/registry`, { id, label: id }, { headers: await headers(manager) }); assert.equal(reply.status, 201, JSON.stringify(reply.body)); }
    const namespace = `custom.${workspace.target.tenantId}`, field: FieldDefinition = { fieldId: `${namespace}.passengerLeg.assistance-owner`, namespace, tenantId: workspace.target.tenantId, entityKind: "passengerLeg", definitionRevision: 1,
      label: "Assistance owner", meaning: "Synthetic local coordination assignment. Physical assistance is not established.", owner: "local", localScope: "tenant", type: { kind: "reference", targetKinds: ["staffActor"], namespace: "tenant-staff", cardinality: "one", lifecycle: "unavailable-on-missing" }, nullable: true,
      applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: [read], write: [write], search: [], export: [], ai: [ai] }, dependencies: [], lifecycle: "active" };
    const bundle = { contractVersion: 1, tenantId: workspace.target.tenantId, bundleId: "synthetic-gate-assistance", revision: 1, fields: [field], forms: [], layouts: [], packs: [], mappings: [] };
    const published = await manager.request(`${schemaRoot}/publish?${params}`, { expectedActiveRevision: 0, bundle }, { headers: await headers(manager) }); assert.equal(published.status, 201, JSON.stringify(published.body));
    for (const actorId of [lab.actorIds.manager, lab.actorIds.owner]) {
      const saved = await manager.request(`${schemaRoot}/grants?${params}`, { actorId, permissions: ["schema.preview", "staff.reference.read", read, write, ai], airlines: ["LAB"], stations: ["JFK"] }, { headers: await headers(manager) }); assert.equal(saved.status, 201, JSON.stringify(saved.body));
    }
    const context = await owner.request(selected("context")); assert.equal(context.status, 200); const parsed = customerSchemaContextSchema.parse(context.body);
    return { field, permissions: ["schema.preview", "staff.reference.read", read, write, ai], context: parsed };
  }
  async function fieldReadback(fieldId: string) {
    const selectedId = gateScopePayloadSchema.parse(scope.payload).passengerLeg.id;
    const query = { contractVersion: 1, kind: "passengerLeg", fields: { required: [fieldId], optional: [] }, filters: [], sorts: [], limit: 100, reader: { versions: [1], features: [] } };
    const cursors = new Set<string>();
    let cursor: string | undefined, viewId: string | undefined, viewCursor: string | undefined;
    // Canonical IDs include the run namespace. The selected traveller may be
    // beyond the first bounded page; return its actual public projection.
    for (let page = 0; page < 20; page++) {
      const reply = await manager.request(selected("query"), { ...query, ...(cursor ? { cursor } : {}) }, { headers: await headers(manager) }); assert.equal(reply.status, 200, JSON.stringify(reply.body));
      const projection = customerProjectionSchema.parse(reply.body);
      viewId ??= projection.viewId; viewCursor ??= projection.cursor;
      assert.equal(projection.viewId, viewId); assert.equal(projection.cursor, viewCursor);
      if (projection.records.some(row => row.record.id === selectedId)) return projection;
      if (!projection.nextCursor) break;
      assert.equal(cursors.has(projection.nextCursor), false, "Readback cannot repeat a query cursor.");
      cursors.add(projection.nextCursor); cursor = projection.nextCursor;
    }
    assert.fail("The selected canonical passenger is absent from the bounded public field view.");
  }
  function request(overrides: Partial<AgentTaskCreate> = {}): AgentTaskCreate {
    return { contractVersion: 1, requestId: randomUUID(), installationId: installation.id, authorityTarget: workspace.target, profileId: "gate-operations.v1", scope,
      goal: "Resolve the selected synthetic hold for Lina Patel after staff review.", recipeId: "gate.single-exception.v1", recipeVersion: 1,
      recipeInput: { requestedRemedies: ["resolveSyntheticHold"] }, mode: "resolve", mandate: { durationSeconds: 1800, allowedEffects: ["gate.resolveSyntheticHold"] }, ...overrides };
  }
  return { lab, owner, manager, workspace, run, scope, selection, installation: agentInstallationSchema.parse(enabled.body), grant: grant.body, headers, configurationPath, schemaRoot, selected, publishAssistance, fieldReadback, request,
    async create(overrides: Partial<AgentTaskCreate> = {}) { const input = request(overrides), reply = await taskMutation(owner, "/agent-tasks", input); assert.equal(reply.status, 201, JSON.stringify(reply.body)); return { input, task: agentTaskViewSchema.parse(reply.body) }; },
    async snapshot() { const reply = await manager.request(`${operating}/runs/${run.runId}/snapshot`); assert.equal(reply.status, 200); return snapshotSchema.parse(reply.body); },
    async restart() { await lab.stop(); await lab.start({ productPlatform: { configurationPath, ...options.productPlatform } }); owner.base = lab.base; manager.base = lab.base; },
    async dispose() { await lab.dispose(); } };
  } catch (error) { await lab.dispose(); throw error; }
}
