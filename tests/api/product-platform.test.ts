import { test } from "node:test";
import assert from "node:assert/strict";
import { employee, identityCommand, ProductClient, productLab } from "../support/product-identity.js";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { LabClient } from "./helpers.js";
import type { ProductPlatformConfig } from "../../apps/service/src/product-platform.js";

/** The external OpenFeature provider boundary controls completion ordering. */
function externalFlags() {
  let release!: () => void, reached!: () => void;
  let pending: Promise<void> | undefined;
  const requests: { targetingKey: unknown; tenantId: unknown; workspaceId: unknown }[] = [];
  const homeRequests: typeof requests = [];
  const labRequests: typeof requests = [];
  const passengerRequests: typeof requests = [];
  const sourceRequests: typeof requests = [];
  const namingRequests: typeof requests = [];
  const fieldsRequests: typeof requests = [];
  const gateRequests: typeof requests = [];
  const agentWorkRequests: typeof requests = [];
  const globalRequests: { key: string; targetingKey: unknown; realm: unknown; tenantId: unknown; workspaceId: unknown }[] = [];
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    metadata: { name: "independent-synthetic-flags" }, runsOn: "server",
    async resolveBooleanEvaluation(key, _default, context) {
      const target = { targetingKey: context.targetingKey, tenantId: context.tenantId, workspaceId: context.workspaceId };
      if (key === "ui.station-board") requests.push(target);
      else if (key === "ui.home") homeRequests.push(target);
      else if (key === "ui.lab") labRequests.push(target);
      else if (key === "ui.passenger-desk") passengerRequests.push(target);
      else if (key === "ui.sources") sourceRequests.push(target);
      else if (key === "ui.client-naming") namingRequests.push(target);
      else if (key === "ui.customer-fields") fieldsRequests.push(target);
      else if (key === "ui.gate") gateRequests.push(target);
      else if (key === "ui.agent-work") agentWorkRequests.push(target);
      else globalRequests.push({ key, ...target, realm: context.realm });
      if (pending) { const hold = pending; pending = undefined; reached(); await hold; }
      return { value: true, reason: "STATIC" };
    },
    async resolveStringEvaluation(_key, value) { return { value }; },
    async resolveNumberEvaluation(_key, value) { return { value }; },
    async resolveObjectEvaluation(_key, value) { return { value }; },
  };
  return { provider, requests, homeRequests, labRequests, passengerRequests, sourceRequests, namingRequests, fieldsRequests, gateRequests, agentWorkRequests, globalRequests, holdNext() { pending = new Promise<void>(resolve => { release = resolve; }); const started = new Promise<void>(resolve => { reached = resolve; }); return { started, release: () => release() }; } };
}

async function workspace(operator: LabClient, actorId: string, tenantName: string, name: string, capabilities = ["flight.read"]) {
  const tenant = await operator.request("/platform/tenants", { name: tenantName });
  assert.equal(tenant.status, 201);
  assert.equal((await operator.request(`/platform/tenants/${tenant.body.id}/memberships`, { actorId, role: "member" })).status, 201);
  const created = await operator.request(`/platform/tenants/${tenant.body.id}/workspaces`, { name, mode: "demo", airlines: ["LAB"], stations: ["JFK"] });
  assert.equal(created.status, 201);
  assert.equal((await operator.request(`/platform/workspaces/${created.body.id}/grants`, { actorId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities })).status, 201);
  return { tenantId: tenant.body.id as string, id: created.body.id as string };
}

test("product bootstrap restores named identity without inventing public demo access", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  assert.equal(identityCommand(lab.databasePath, "create", employee).status, 0);
  const client = new ProductClient(await lab.start());
  assert.equal((await client.request("/api/v1/app/bootstrap")).status, 401);
  assert.equal((await client.login()).status, 200);
  const bootstrap = await client.request("/api/v1/app/bootstrap");
  assert.equal(bootstrap.status, 200);
  assert.equal(bootstrap.body.contractVersion, 1);
  assert.equal(bootstrap.body.identity.username, "station.reader");
  assert.deepEqual(bootstrap.body.tenants, []);
  assert.deepEqual(bootstrap.body.workspaces, []);
  assert.equal(JSON.stringify(bootstrap.body).includes("Public demo"), false);
  assert.equal((await client.request("/api/v1/app/workspaces/demo-workspace/modules/station-board")).status, 403);
});

test("module decisions keep tenant availability, permission and rollout independent on bootstrap and direct admission", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const created = identityCommand(lab.databasePath, "create", employee); assert.equal(created.status, 0);
  const actorId = JSON.parse(created.stdout).actorId;
  const configurationPath = join(lab.directory, "platform.json");
  await writeFile(configurationPath, JSON.stringify({ stationBoard: { available: true, enabled: true } }));
  const base = await lab.start({ productPlatform: { configurationPath } });
  const operator = await LabClient.create(base); await operator.staff();
  const first = await workspace(operator, actorId, "Synthetic North", "North Desk");
  const second = await workspace(operator, actorId, "Synthetic South", "South Desk", []);
  const unrelated = await operator.request("/platform/tenants", { name: "Hidden synthetic tenant" });
  assert.equal(unrelated.status, 201);
  const client = new ProductClient(base); assert.equal((await client.login()).status, 200);
  const bootstrap = await client.request("/api/v1/app/bootstrap");
  assert.equal(bootstrap.status, 200);
  assert.deepEqual(bootstrap.body.tenants.map((x: any) => x.name).sort(), ["Synthetic North", "Synthetic South"]);
  assert.deepEqual(bootstrap.body.workspaces.map((x: any) => x.name).sort(), ["North Desk", "South Desk"]);
  const north = bootstrap.body.workspaces.find((x: any) => x.id === first.id);
  const south = bootstrap.body.workspaces.find((x: any) => x.id === second.id);
  assert.equal(north.modules[0].status, "ready");
  assert.equal(south.modules[0].available, true); assert.equal(south.modules[0].rollout, true); assert.equal(south.modules[0].authorized, false);
  assert.equal((await client.request(`/api/v1/app/workspaces/${first.id}/modules/station-board`)).status, 200);
  const denied = await client.request(`/api/v1/app/workspaces/${second.id}/modules/station-board`);
  assert.equal(denied.status, 403); assert.equal(denied.body.error.code, "MODULE_ACCESS_DENIED");
  await writeFile(configurationPath, JSON.stringify({ stationBoard: { available: true, enabled: false } }));
  const withdrawn = await client.request(`/api/v1/app/workspaces/${first.id}/modules/station-board`);
  assert.equal(withdrawn.status, 404); assert.equal(withdrawn.body.error.code, "MODULE_WITHDRAWN");
  await operator.createRun("normal");
  const legacy = await operator.request(`/platform/workspaces/demo-workspace/station-board?runId=${operator.runId}&contractVersion=1&station=JFK&direction=departures&date=2026-10-04&limit=20`);
  assert.equal(legacy.status, 200, JSON.stringify(legacy.body));
  await writeFile(configurationPath, JSON.stringify({ stationBoard: { available: false, enabled: true } }));
  const unavailable = await client.request(`/api/v1/app/workspaces/${first.id}/modules/station-board`);
  assert.equal(unavailable.status, 404); assert.equal(unavailable.body.error.code, "MODULE_UNAVAILABLE");
  await writeFile(configurationPath, JSON.stringify({ stationBoard: { available: true, enabled: false, tenants: { [first.tenantId]: { enabled: true }, [second.tenantId]: { available: false, enabled: true } } } }));
  const targeted = await client.request("/api/v1/app/bootstrap");
  assert.equal(targeted.body.workspaces.find((x: any) => x.id === first.id).modules[0].status, "ready");
  const scoped = targeted.body.workspaces.find((x: any) => x.id === second.id).modules[0];
  assert.equal(scoped.rollout, true); assert.equal(scoped.available, false); assert.equal(scoped.authorized, false);
  assert.equal((await client.request(`/api/v1/app/workspaces/${first.id}/modules/not-compiled`)).status, 404);
  assert.equal((await client.request("/api/v1/app/bootstrap?actorId=other&tenantId=demo-tenant")).body.identity.actorId, actorId);
});

test("current principal and workspace grants are rechecked after external rollout completes", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const created = identityCommand(lab.databasePath, "create", employee); assert.equal(created.status, 0);
  const actorId = JSON.parse(created.stdout).actorId, flags = externalFlags();
  const base = await lab.start({ productPlatform: { rolloutProvider: flags.provider } });
  const operator = await LabClient.create(base); await operator.staff();
  const north = await workspace(operator, actorId, "North authority", "North authority desk");
  const south = await workspace(operator, actorId, "South authority", "South authority desk");
  const client = new ProductClient(base); assert.equal((await client.login()).status, 200);
  assert.equal((await client.request("/api/v1/app/bootstrap")).status, 200);
  assert.deepEqual(flags.requests.map(value => value.tenantId).sort(), [north.tenantId, south.tenantId].sort());
  assert.ok(flags.requests.every(value => value.targetingKey === actorId));
  assert.deepEqual(flags.homeRequests.map(value => [value.targetingKey, value.tenantId, value.workspaceId]).sort(), [
    [actorId, north.tenantId, north.id], [actorId, south.tenantId, south.id],
  ].sort());
  assert.deepEqual(flags.labRequests.map(value => [value.targetingKey, value.tenantId, value.workspaceId]).sort(), [
    [actorId, north.tenantId, north.id], [actorId, south.tenantId, south.id],
  ].sort());
  assert.deepEqual(flags.sourceRequests.map(value => [value.targetingKey, value.tenantId, value.workspaceId]).sort(), [
    [actorId, north.tenantId, north.id], [actorId, south.tenantId, south.id],
  ].sort());
  assert.deepEqual(flags.passengerRequests.map(value => [value.targetingKey, value.tenantId, value.workspaceId]).sort(), [
    [actorId, north.tenantId, north.id], [actorId, south.tenantId, south.id],
  ].sort());
  assert.deepEqual(flags.namingRequests.map(value => [value.targetingKey, value.tenantId, value.workspaceId]).sort(), [
    [actorId, north.tenantId, north.id], [actorId, south.tenantId, south.id],
  ].sort());
  assert.deepEqual(flags.fieldsRequests.map(value => [value.targetingKey, value.tenantId, value.workspaceId]).sort(), [
    [actorId, north.tenantId, north.id], [actorId, south.tenantId, south.id],
  ].sort());
  assert.deepEqual(flags.gateRequests.map(value => [value.targetingKey, value.tenantId, value.workspaceId]).sort(), [
    [actorId, north.tenantId, north.id], [actorId, south.tenantId, south.id],
  ].sort());
  assert.deepEqual(flags.agentWorkRequests.map(value => [value.targetingKey, value.tenantId, value.workspaceId]).sort(), [
    [actorId, north.tenantId, north.id], [actorId, south.tenantId, south.id],
  ].sort());
  assert.deepEqual(flags.globalRequests, [{ key: "ui.workspace-admin", targetingKey: actorId, realm: "product", tenantId: undefined, workspaceId: undefined }]);
  const held = flags.holdNext();
  const result = client.request(`/api/v1/app/workspaces/${north.id}/modules/station-board`);
  await held.started;
  assert.equal((await operator.request(`/platform/workspaces/${north.id}/grants/${actorId}`, undefined, { method: "DELETE" })).status, 200);
  held.release();
  assert.equal((await result).status, 403);
  const bootstrap = await client.request("/api/v1/app/bootstrap");
  assert.deepEqual(bootstrap.body.workspaces.map((value: any) => value.id), [south.id]);
  const heldLogout = flags.holdNext();
  const afterLogout = client.request(`/api/v1/app/workspaces/${south.id}/modules/station-board`);
  await heldLogout.started;
  assert.equal((await client.request("/api/auth/sign-out", {})).status, 200);
  heldLogout.release();
  assert.equal((await afterLogout).status, 401);
});

test("Agent work is explicitly enabled for native readers and does not infer an AI delegation grant", async t => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const created = identityCommand(lab.databasePath, "create", employee); assert.equal(created.status, 0);
  const actorId = JSON.parse(created.stdout).actorId, configurationPath = join(lab.directory, "agent-work.json");
  await writeFile(configurationPath, JSON.stringify({}));
  const base = await lab.start({ productPlatform: { configurationPath }, agentRuntime: {} });
  const operator = await LabClient.create(base); await operator.staff();
  const scope = await workspace(operator, actorId, "Synthetic Agent customer", "Agent work desk");
  const client = new ProductClient(base); assert.equal((await client.login()).status, 200);
  const route = `/api/v1/app/workspaces/${scope.id}/modules/agent-work`;
  assert.notEqual((await client.request(route)).status, 200);
  await writeFile(configurationPath, JSON.stringify({ agentWork: { available: true, enabled: true } }));
  const enabled = await client.request(route); assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
  assert.equal(enabled.body.module.id, "agent-work"); assert.equal(enabled.body.module.status, "ready");
  const target = Buffer.from(JSON.stringify({ kind: "workspace", tenantId: scope.tenantId, workspaceId: scope.id })).toString("base64url");
  const catalog = await client.request(`/api/v1/app/agents?target=${target}`); assert.equal(catalog.status, 200, JSON.stringify(catalog.body));
  assert.deepEqual(catalog.body.installations, []); assert.deepEqual(catalog.body.permissions, []);
});

test("configuration failures are explicit and one service lifecycle cannot clear another service rollout", async (t) => {
  const first = await productLab(), second = await productLab(); t.after(async () => { await first.dispose(); await second.dispose(); });
  for (const lab of [first, second]) assert.equal(identityCommand(lab.databasePath, "create", employee).status, 0);
  const path = join(second.directory, "platform.json"); await writeFile(path, JSON.stringify({ stationBoard: { enabled: true } }));
  await first.start();
  const client = new ProductClient(await second.start({ productPlatform: { configurationPath: path } }));
  const actorId = (await client.login(), (await client.session()).body.identity.actorId);
  const operator = await LabClient.create(client.base); await operator.staff();
  const desk = await workspace(operator, actorId, "Lifecycle tenant", "Lifecycle desk");
  assert.equal((await client.request(`/api/v1/app/workspaces/${desk.id}/modules/station-board`)).status, 200);
  await first.stop();
  assert.equal((await client.request(`/api/v1/app/workspaces/${desk.id}/modules/station-board`)).status, 200);
  await writeFile(path, "{broken}");
  const failure = await client.request("/api/v1/app/bootstrap");
  assert.equal(failure.status, 503); assert.equal(failure.body.error.code, "PLATFORM_CONFIGURATION_UNAVAILABLE");
  assert.equal(JSON.stringify(failure.body).includes(path), false);
  await second.stop();
  await assert.rejects(second.start({ productPlatform: { configurationPath: path } }), /availability cannot be confirmed/);
});
