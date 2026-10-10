import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AgentAuthorityTarget } from "@airline/contracts";
import { employee, identityCommand, ProductClient, productLab, productSecret } from "../support/product-identity.js";
import { testOrigin } from "./helpers.js";

const platformTarget: AgentAuthorityTarget = { kind: "platform" };
const nativePlatform = "/api/v1/app/operations/platform";
const targetQuery = (target: AgentAuthorityTarget) => Buffer.from(JSON.stringify(target)).toString("base64url");
const setupInput = (authorityTarget: AgentAuthorityTarget = platformTarget, expectedRevision = 0) => ({
  authorityTarget, profileIds: ["administration.v1"], delegablePermissions: [],
  domainConstraints: { constraintTypeId: "foundation.none", constraintVersion: 1, payload: {} }, expectedRevision,
});

function authorizationCommand(databasePath: string, input: unknown, action = "grant", username = employee.username, environment: NodeJS.ProcessEnv = {}, raw = false) {
  return spawnSync(process.execPath, ["--import", "tsx", "scripts/agent-authorization.ts", action, "--username", username], {
    encoding: "utf8", input: raw ? String(input) : JSON.stringify(input),
    env: { ...process.env, OPS_DATABASE_PATH: databasePath, OPS_ORIGIN: testOrigin, OPS_PRODUCT_AUTH_ENABLED: "true", OPS_AUTH_SECRET: productSecret, ...environment },
  });
}
async function provision(t: TestContext, operator = true) {
  const lab = await productLab();
  t.after(() => lab.dispose());
  const created = identityCommand(lab.databasePath, "create", employee);
  assert.equal(created.status, 0, created.stderr);
  if (operator) {
    const assigned = identityCommand(lab.databasePath, "assign-operator");
    assert.equal(assigned.status, 0, assigned.stderr);
  }
  const configurationPath = join(lab.directory, "platform.json");
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: true, enabled: true } }));
  return { lab, actorId: JSON.parse(created.stdout).actorId as string, options: { productPlatform: { configurationPath } } };
}
async function namedClient(lab: Awaited<ReturnType<typeof productLab>>, options: Parameters<typeof lab.start>[0]) {
  const client = new ProductClient(await lab.start(options));
  assert.equal((await client.login()).status, 200);
  return client;
}
async function mutate(client: ProductClient, path: string, input: { requestId: string; [key: string]: unknown }, method = "POST") {
  const csrf = (await client.session()).body.csrfToken;
  return client.request(path, input, { method, headers: { "X-CSRF-Token": csrf, "Idempotency-Key": input.requestId } });
}

test("offline AI setup requires native operator authority and grants no implicit execution", async (t) => {
  const { lab, actorId, options } = await provision(t, false);
  const noNativeAuthority = authorizationCommand(lab.databasePath, setupInput());
  assert.notEqual(noNativeAuthority.status, 0);
  assert.equal(noNativeAuthority.stdout, "");
  assert.equal(identityCommand(lab.databasePath, "assign-operator").status, 0);
  const client = await namedClient(lab, options);
  const catalogPath = `/api/v1/app/agents?target=${targetQuery(platformTarget)}`;
  const initial = await client.request(catalogPath);
  assert.equal(initial.status, 200, JSON.stringify(initial.body));
  assert.deepEqual(initial.body.permissions, []);
  const create = { contractVersion: 1, requestId: randomUUID(), authorityTarget: platformTarget, profileId: "administration.v1", profileVersion: 1 };
  assert.equal((await mutate(client, "/api/v1/app/agent-installations", create)).status, 403);
  await lab.stop();
  const granted = authorizationCommand(lab.databasePath, setupInput());
  assert.equal(granted.status, 0, granted.stderr);
  assert.deepEqual(JSON.parse(granted.stdout), { action: "grant", actorId, authorityTarget: platformTarget, revision: 1, revoked: false });
  assert.equal(granted.stdout.includes("domainConstraints"), false);
  client.base = await lab.start(options);
  const current = await client.request(catalogPath);
  assert.deepEqual(current.body.permissions, ["ai.installations.manage"]);
  assert.ok(current.body.profiles.filter((profile: { profileId: string }) => profile.profileId !== "administration.v1")
    .every((profile: { executable: boolean; admitAuthorization: boolean }) => !profile.executable && !profile.admitAuthorization));
  const administration = current.body.profiles.find((profile: { profileId: string }) => profile.profileId === "administration.v1");
  assert.equal(administration.executable, true); assert.equal(administration.admitAuthorization, true);
  const installed = await mutate(client, "/api/v1/app/agent-installations", { ...create, requestId: randomUUID() });
  assert.equal(installed.status, 201, JSON.stringify(installed.body));
  assert.equal(installed.body.enabled, false);
  const enable = await mutate(client, `/api/v1/app/agent-installations/${installed.body.id}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: installed.body.revision, enabled: true }, "PATCH");
  assert.equal(enable.status, 200, JSON.stringify(enable.body));
  assert.equal(enable.body.enabled, true);
  const ungranted = await mutate(client, "/api/v1/app/agent-authorizations", { contractVersion: 1, requestId: randomUUID(), installationId: installed.body.id,
    authorityTarget: platformTarget, scope: { scopeTypeId: "administration.workflow", scopeVersion: 1, payload: {} }, mode: "investigate", durationSeconds: 60, allowedEffects: [] });
  assert.equal(ungranted.status, 403, JSON.stringify(ungranted.body));
  assert.equal(ungranted.body.error.code, "AGENT_AUTHORITY_DENIED");
  await lab.stop();
  client.base = await lab.start(options);
  const retained = await client.request(catalogPath);
  assert.equal(retained.status, 200);
  assert.deepEqual(retained.body.permissions, ["ai.installations.manage"]);
  assert.deepEqual(retained.body.installations.map((installation: { id: string; enabled: boolean }) => ({ id: installation.id, enabled: installation.enabled })), [{ id: installed.body.id, enabled: true }]);
});

test("offline AI setup grants and revocations enforce the current exact revision across restart", async (t) => {
  const { lab, actorId, options } = await provision(t);
  const grant = authorizationCommand(lab.databasePath, setupInput());
  assert.equal(grant.status, 0, grant.stderr);
  const staleGrant = authorizationCommand(lab.databasePath, setupInput());
  assert.notEqual(staleGrant.status, 0);
  assert.equal(staleGrant.stdout, "");
  const revoked = authorizationCommand(lab.databasePath, setupInput(platformTarget, 1), "revoke");
  assert.equal(revoked.status, 0, revoked.stderr);
  assert.deepEqual(JSON.parse(revoked.stdout), { action: "revoke", actorId, authorityTarget: platformTarget, revision: 2, revoked: true });
  const staleRevoke = authorizationCommand(lab.databasePath, setupInput(platformTarget, 1), "revoke");
  assert.notEqual(staleRevoke.status, 0);
  const client = await namedClient(lab, options);
  const path = `/api/v1/app/agents?target=${targetQuery(platformTarget)}`;
  assert.deepEqual((await client.request(path)).body.permissions, []);
  await lab.stop();
  const restored = authorizationCommand(lab.databasePath, setupInput(platformTarget, 2));
  assert.equal(restored.status, 0, restored.stderr);
  assert.equal(JSON.parse(restored.stdout).revision, 3);
  client.base = await lab.start(options);
  assert.deepEqual((await client.request(path)).body.permissions, ["ai.installations.manage"]);
});

test("offline AI setup rejects unknown profiles, strict input violations and oversized input without echoing values", async (t) => {
  const { lab, options } = await provision(t);
  const secret = "Synthetic-private-setup-value-never-echo";
  const input = setupInput();
  const invalidInputs = [
    { ...input, profileIds: ["missing-profile.v1"] },
    { ...input, profileIds: ["test.auth.v1"] },
    { ...input, profileIds: [] },
    { ...input, profileIds: ["administration.v1", "administration.v1"] },
    { ...input, authorityTarget: { kind: "platform", tenantId: secret } },
    { ...input, authorityTarget: { kind: "unknown" } },
    { ...input, authorityTarget: { kind: "tenant", tenantId: "missing-tenant" } },
    { ...input, authorityTarget: { kind: "workspace", tenantId: "demo-tenant", workspaceId: "demo-workspace" } },
    { ...input, delegablePermissions: ["ai.installations.manage"] },
    { ...input, delegablePermissions: ["ai.core.gate.read"] },
    { ...input, domainConstraints: { ...input.domainConstraints, payload: { secret } } },
    { ...input, domainConstraints: { ...input.domainConstraints, constraintVersion: 2 } },
    { ...input, expectedRevision: -1 },
    { ...input, expectedRevision: 0.5 },
    { ...input, revoked: true, secret },
  ];
  for (const invalid of invalidInputs) {
    const rejected = authorizationCommand(lab.databasePath, invalid);
    assert.notEqual(rejected.status, 0, JSON.stringify(invalid));
    assert.equal(rejected.stdout, "");
    assert.equal((rejected.stdout + rejected.stderr).includes(secret), false);
  }
  for (const invalid of [`{\"secret\":\"${secret}\"`, JSON.stringify({ secret, value: "x".repeat(32_768) })]) {
    const rejected = authorizationCommand(lab.databasePath, invalid, "grant", employee.username, {}, true);
    assert.notEqual(rejected.status, 0);
    assert.equal(rejected.stdout, "");
    assert.equal((rejected.stdout + rejected.stderr).includes(secret), false);
  }
  const granted = authorizationCommand(lab.databasePath, input);
  assert.equal(granted.status, 0, granted.stderr);
  assert.equal(JSON.parse(granted.stdout).revision, 1, "Rejected input never writes a setup grant.");
  const client = await namedClient(lab, options);
  assert.deepEqual((await client.request(`/api/v1/app/agents?target=${targetQuery(platformTarget)}`)).body.permissions, ["ai.installations.manage"]);
});

test("offline AI setup binds exact existing tenant and workspace identities without normalizing mismatched targets", async (t) => {
  const { lab, options } = await provision(t);
  const client = await namedClient(lab, options);
  const tenant = async (name: string) => {
    const csrf = (await client.session()).body.csrfToken;
    const response = await client.request(`${nativePlatform}/tenants`, { name }, { headers: { "X-CSRF-Token": csrf } });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body.id as string;
  };
  const north = await tenant("Synthetic CLI north"), south = await tenant("Synthetic CLI south");
  const csrf = (await client.session()).body.csrfToken;
  const workspace = await client.request(`${nativePlatform}/tenants/${north}/workspaces`, { name: "Synthetic CLI workspace", mode: "demo", airlines: ["LAB"], stations: ["JFK"] }, { headers: { "X-CSRF-Token": csrf } });
  assert.equal(workspace.status, 201, JSON.stringify(workspace.body));
  await lab.stop();
  const target: AgentAuthorityTarget = { kind: "workspace", tenantId: north, workspaceId: workspace.body.id };
  for (const invalid of [
    { ...target, tenantId: south },
    { ...target, workspaceId: randomUUID() },
    { ...target, tenantId: randomUUID() },
  ]) {
    const rejected = authorizationCommand(lab.databasePath, setupInput(invalid));
    assert.notEqual(rejected.status, 0);
    assert.equal(rejected.stdout, "");
  }
  const tenantTarget: AgentAuthorityTarget = { kind: "tenant", tenantId: north };
  for (const admitted of [tenantTarget, target]) {
    const granted = authorizationCommand(lab.databasePath, setupInput(admitted));
    assert.equal(granted.status, 0, granted.stderr);
    assert.deepEqual(JSON.parse(granted.stdout).authorityTarget, admitted);
  }
  client.base = await lab.start(options);
  for (const admitted of [tenantTarget, target])
    assert.deepEqual((await client.request(`/api/v1/app/agents?target=${targetQuery(admitted)}`)).body.permissions, ["ai.installations.manage"]);
  assert.deepEqual((await client.request(`/api/v1/app/agents?target=${targetQuery(platformTarget)}`)).body.permissions, [], "Tenant and workspace setup never grant platform authority.");
});

test("offline Gate setup accepts only its explicit effect ceiling and does not activate execution", async (t) => {
  const { lab, actorId, options } = await provision(t);
  const client = await namedClient(lab, options), headers = { "X-CSRF-Token": (await client.session()).body.csrfToken };
  const tenant = await client.request(`${nativePlatform}/tenants`, { name: "Synthetic offline Gate tenant" }, { headers });
  assert.equal(tenant.status, 201, JSON.stringify(tenant.body));
  const workspace = await client.request(`${nativePlatform}/tenants/${tenant.body.id}/workspaces`, { name: "Synthetic offline Gate workspace", mode: "demo", airlines: ["LAB"], stations: ["JFK"] }, { headers });
  assert.equal(workspace.status, 201, JSON.stringify(workspace.body));
  await lab.stop();
  const authorityTarget: AgentAuthorityTarget = { kind: "workspace", tenantId: tenant.body.id, workspaceId: workspace.body.id };
  const input = { authorityTarget, profileIds: ["gate-operations.v1"],
    delegablePermissions: ["ai.context.read", "ai.tasks.create", "ai.tasks.delegate", "ai.tasks.read", "ai.tasks.review", "ai.tasks.approve", "ai.core.gate.read", "ai.core.gate.resolveSyntheticHold"],
    domainConstraints: { constraintTypeId: "gate.effects", constraintVersion: 1, payload: { effects: ["gate.resolveSyntheticHold", "gate.assignAssistanceOwner"] } }, expectedRevision: 0 };
  const readOfflineState = () => {
    const database = new DatabaseSync(lab.databasePath, { readOnly: true });
    try { return { registry: database.prepare("SELECT descriptor_digest,epoch FROM agent_profile_authority_epochs WHERE profile_id='gate-operations.v1'").get(),
      installations: database.prepare("SELECT COUNT(*) AS count FROM agent_installations").get(),
      executionGrants: database.prepare("SELECT COUNT(*) AS count FROM agent_execution_grants").get(),
      authorizations: database.prepare("SELECT COUNT(*) AS count FROM agent_authorizations").get() }; }
    finally { database.close(); }
  };
  const before = readOfflineState();
  for (const invalid of [
    { ...input, authorityTarget: platformTarget },
    { ...input, domainConstraints: { ...input.domainConstraints, constraintVersion: 2 } },
    { ...input, domainConstraints: { ...input.domainConstraints, payload: { effects: ["gate.board"] } } },
    { ...input, domainConstraints: { ...input.domainConstraints, payload: { effects: ["gate.resolveSyntheticHold", "gate.resolveSyntheticHold"] } } },
    { ...input, domainConstraints: { ...input.domainConstraints, payload: { ...input.domainConstraints.payload, allowAnyPassenger: true } } },
  ]) {
    const rejected = authorizationCommand(lab.databasePath, invalid);
    assert.notEqual(rejected.status, 0, JSON.stringify(invalid)); assert.equal(rejected.stdout, "");
  }
  const granted = authorizationCommand(lab.databasePath, input);
  assert.equal(granted.status, 0, granted.stderr);
  assert.deepEqual(JSON.parse(granted.stdout), { action: "grant", actorId, authorityTarget, revision: 1, revoked: false });
  assert.deepEqual(readOfflineState(), before, "Setup provisions no installation, execution grant, mandate or active profile registry.");
  assert.equal(granted.stdout.includes("effects"), false);
  client.base = await lab.start(options);
  const catalog = await client.request(`/api/v1/app/agents?target=${targetQuery(authorityTarget)}`);
  assert.equal(catalog.status, 200, JSON.stringify(catalog.body));
  assert.deepEqual(catalog.body.permissions, ["ai.installations.manage"]);
  const gate = catalog.body.profiles.find((profile: { profileId: string }) => profile.profileId === "gate-operations.v1");
  assert.equal(gate.executable, false); assert.equal(gate.admitAuthorization, false);
});

test("offline AI setup rejects unknown or disabled accounts, deployment changes and a live competing writer", async (t) => {
  const { lab, options } = await provision(t);
  const input = setupInput();
  assert.notEqual(authorizationCommand(lab.databasePath, input, "grant", "missing.account").status, 0);
  assert.equal(identityCommand(lab.databasePath, "disable").status, 0);
  const disabled = authorizationCommand(lab.databasePath, input);
  assert.notEqual(disabled.status, 0);
  assert.match(disabled.stderr, /Enable this named account/);
  assert.equal(identityCommand(lab.databasePath, "enable").status, 0);
  const changedDeployment = authorizationCommand(lab.databasePath, input, "grant", employee.username, {
    OPS_DEPLOYMENT_MODE: "dedicated", OPS_DEDICATED_TENANT_ID: "synthetic-other-customer", OPS_DEDICATED_TENANT_NAME: "Synthetic Other Customer",
  });
  assert.notEqual(changedDeployment.status, 0);
  assert.match(changedDeployment.stderr, /Deployment identity cannot change/);
  const client = await namedClient(lab, options);
  const competing = authorizationCommand(lab.databasePath, input);
  assert.notEqual(competing.status, 0);
  assert.match(competing.stderr, /Another authority process owns/);
  assert.equal(competing.stdout, "");
  assert.equal((await client.session()).status, 200);
  assert.deepEqual((await client.request(`/api/v1/app/agents?target=${targetQuery(platformTarget)}`)).body.permissions, []);
  await lab.stop();
  const granted = authorizationCommand(lab.databasePath, input);
  assert.equal(granted.status, 0, granted.stderr);
  assert.equal(JSON.parse(granted.stdout).revision, 1, "Rejected account, deployment and writer attempts leave the grant absent and release their leases.");
});
