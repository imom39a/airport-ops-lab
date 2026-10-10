import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { FULL_RUN_READ_CAPABILITIES, GATE_EFFECTS, agentInstallationSchema, snapshotSchema, type AgentExecutionPermission } from "@airline/contracts";
import type { createService } from "../../apps/service/src/service.js";
import { ProductClient } from "./product-identity.js";
import { administrationEmployee } from "./product-platform-fixture.js";

/** The dedicated AI browser cohort alone admits one exact synthetic installation. */
export async function grantGateBrowserFixture(service: Awaited<ReturnType<typeof createService>>, base: string, origin: string) {
  const client = new ProductClient(base, origin);
  assert.equal((await client.login(administrationEmployee.username, administrationEmployee.password)).status, 200);
  const session = await client.session(); assert.equal(session.status, 200);
  const actorId = session.body.identity?.actorId ?? session.body.actorId, csrf = session.body.csrfToken;
  assert.equal(typeof actorId, "string");
  const native = "/api/v1/app/operations", platform = native + "/platform";
  const post = (path: string, data: unknown) => client.request(path, data, { headers: { "X-CSRF-Token": csrf } });
  const tenant = await post(platform + "/tenants", { name: "Synthetic Gate agent customer" }); assert.equal(tenant.status, 201, JSON.stringify(tenant.body));
  const workspace = await post(`${platform}/tenants/${tenant.body.id}/workspaces`, { name: "Synthetic Gate agent operation", mode: "demo", airlines: ["LAB"], stations: ["JFK", "BOS"] }); assert.equal(workspace.status, 201, JSON.stringify(workspace.body));
  const nativeGrant = await post(`${platform}/workspaces/${workspace.body.id}/grants`, { actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK", "BOS"], capabilities: [...FULL_RUN_READ_CAPABILITIES, "boarding.board", "operation.lookup"] }); assert.equal(nativeGrant.status, 201, JSON.stringify(nativeGrant.body));
  const createdRun = await post(native + "/runs", { preset: "normal", kind: "staff", workspaceId: workspace.body.id }); assert.equal(createdRun.status, 201, JSON.stringify(createdRun.body));
  const run = snapshotSchema.parse(createdRun.body), target = { kind: "workspace" as const, tenantId: tenant.body.id, workspaceId: workspace.body.id };
  const permissions: AgentExecutionPermission[] = ["ai.context.read", "ai.tasks.create", "ai.tasks.delegate", "ai.tasks.read", "ai.tasks.review", "ai.tasks.approve", "ai.core.gate.read", "ai.core.gate.resolveSyntheticHold"];
  const domainConstraints = { constraintTypeId: "gate.effects", constraintVersion: 1, payload: { effects: [...GATE_EFFECTS] } };
  // This test-only service factory is an explicit offline operator authority.
  service.agentAuthorization.bootstrapSetupGrant(actorId, { authorityTarget: target, profileIds: ["gate-operations.v1"], delegablePermissions: permissions, domainConstraints, expectedRevision: 0 });
  const mutate = (path: string, data: { requestId: string; [key: string]: unknown }, method = "POST") => client.request("/api/v1/app" + path, data, { method, headers: { "X-CSRF-Token": csrf, "Idempotency-Key": data.requestId } });
  const created = await mutate("/agent-installations", { contractVersion: 1, requestId: randomUUID(), authorityTarget: target, profileId: "gate-operations.v1", profileVersion: 1 }); assert.equal(created.status, 201, JSON.stringify(created.body));
  const installation = agentInstallationSchema.parse(created.body);
  const enabled = await mutate(`/agent-installations/${installation.id}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: installation.revision, enabled: true }, "PATCH"); assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
  const grant = await mutate(`/agent-installations/${installation.id}/grants/${actorId}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: 0, permissions, domainConstraints }, "PUT"); assert.equal(grant.status, 200, JSON.stringify(grant.body));
  return { tenantId: tenant.body.id as string, workspaceId: workspace.body.id as string, runId: run.runId, installationId: installation.id, actorId: actorId as string };
}
