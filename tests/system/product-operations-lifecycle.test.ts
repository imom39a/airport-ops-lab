import { test } from "node:test";
import assert from "node:assert/strict";
import { employee, identityCommand, ProductClient, productLab } from "../support/product-identity.js";
import { LabClient } from "../api/helpers.js";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

const platform = "/api/v1/app/operations/platform";
const dedicated = { mode: "dedicated" as const, tenantId: "named-dedicated-customer", tenantName: "Named Dedicated Customer" };
const dedicatedEnvironment = { OPS_DEPLOYMENT_MODE: "dedicated", OPS_DEDICATED_TENANT_ID: dedicated.tenantId, OPS_DEDICATED_TENANT_NAME: dedicated.tenantName };
async function administrationConfiguration(lab: Awaited<ReturnType<typeof productLab>>) {
  const configurationPath = join(lab.directory, "enabled-platform.json");
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: true, enabled: true } }));
  return { productPlatform: { configurationPath } };
}

test("dedicated initial tenant administration is offline, explicit and audited rather than granted by login", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const account = identityCommand(lab.databasePath, "create", employee, employee.username, dedicatedEnvironment);
  assert.equal(account.status, 0, account.stderr);
  const actorId = JSON.parse(account.stdout).actorId;
  const configuration = await administrationConfiguration(lab);
  const client = new ProductClient(await lab.start({ deployment: dedicated, ...configuration }));
  assert.equal((await client.login()).status, 200);
  const before = await client.request(`${platform}/context`);
  assert.equal(before.status, 200, JSON.stringify(before.body));
  assert.equal(before.body.operator, false);
  assert.deepEqual(before.body.tenants, []);
  assert.deepEqual(before.body.workspaces, []);
  await lab.stop();
  const assigned = identityCommand(lab.databasePath, "bootstrap-tenant-admin", undefined, employee.username, dedicatedEnvironment);
  assert.equal(assigned.status, 0, assigned.stderr);
  client.base = await lab.start({ deployment: dedicated, ...configuration });
  const after = await client.request(`${platform}/context`);
  assert.equal(after.status, 200, JSON.stringify(after.body));
  assert.equal(after.body.operator, false, "Tenant bootstrap supplies no deployment operator grant.");
  assert.deepEqual(after.body.tenants, [{ id: dedicated.tenantId, name: dedicated.tenantName, role: "tenant-admin" }]);
  assert.deepEqual(after.body.workspaces, [], "Tenant administration supplies no operational workspace or run.");
  const audit = await client.request(`${platform}/tenants/${dedicated.tenantId}/audit`);
  assert.equal(audit.status, 200, JSON.stringify(audit.body));
  assert.deepEqual(audit.body.entries.map((entry: any) => [entry.action, entry.actorId, entry.subject]), [["membership.provisioned-offline", "offline-provisioning", actorId]]);
  await lab.stop();
  const repeated = identityCommand(lab.databasePath, "bootstrap-tenant-admin", undefined, employee.username, dedicatedEnvironment);
  assert.equal(repeated.status, 0, repeated.stderr);
  assert.equal(JSON.parse(repeated.stdout).status, "already-provisioned");
  client.base = await lab.start({ deployment: dedicated, ...configuration });
  assert.deepEqual((await client.request(`${platform}/tenants/${dedicated.tenantId}/audit`)).body.entries, audit.body.entries, "Restart neither repeats bootstrap nor creates another audit mutation.");
});

test("operator grants are durable, offline revocable and protected by the single writer lease", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const account = identityCommand(lab.databasePath, "create", employee);
  assert.equal(account.status, 0, account.stderr);
  const actorId = JSON.parse(account.stdout).actorId;
  assert.equal(identityCommand(lab.databasePath, "assign-operator").status, 0);
  const configuration = await administrationConfiguration(lab);
  const client = new ProductClient(await lab.start(configuration));
  assert.equal((await client.login()).status, 200);
  const session = await client.session(), cookie = client.cookie;
  const tenant = await client.request(`${platform}/tenants`, { name: "Retained separately administered tenant" }, { headers: { "X-CSRF-Token": session.body.csrfToken } });
  assert.equal(tenant.status, 201, JSON.stringify(tenant.body));
  for (const action of ["assign-operator", "revoke-operator"]) {
    const blocked = identityCommand(lab.databasePath, action);
    assert.notEqual(blocked.status, 0);
    assert.match(blocked.stderr, /Another authority process owns/);
  }
  assert.equal((await client.request(`${platform}/context`)).body.operator, true, "Rejected second-writer commands have no authority effect.");
  await lab.stop();
  const revoked = identityCommand(lab.databasePath, "revoke-operator");
  assert.equal(revoked.status, 0, revoked.stderr);
  assert.deepEqual(JSON.parse(revoked.stdout), { action: "revoke-operator", actorId, operator: false });
  const audit = identityCommand(lab.databasePath, "operator-audit");
  assert.equal(audit.status, 0, audit.stderr);
  assert.deepEqual(JSON.parse(audit.stdout).entries.map((entry: any) => [entry.action, entry.subjectActorId, entry.source]), [["operator.revoked", actorId, "offline"], ["operator.assigned", actorId, "offline"]]);
  client.base = await lab.start(configuration); client.cookie = cookie;
  assert.equal((await client.session()).status, 200, "Revoking an operator role does not revoke the unrelated device credential.");
  assert.equal((await client.request(`${platform}/context`)).body.operator, false);
  const denied = await client.request(`${platform}/tenants`, { name: "Revoked operator tenant" }, { headers: { "X-CSRF-Token": session.body.csrfToken } });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, "OPERATOR_REQUIRED");
  assert.deepEqual((await client.request(`${platform}/context`)).body.tenants.map((entry: any) => entry.id), [tenant.body.id], "Operator revocation leaves the separately assigned tenant administration intact.");
  assert.equal((await client.request(`${platform}/operator-audit`)).status, 403);
});

test("dedicated offline bootstrap cannot repeat a revoked tenant administrator grant", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const account = identityCommand(lab.databasePath, "create", employee, employee.username, dedicatedEnvironment);
  assert.equal(account.status, 0, account.stderr);
  const actorId = JSON.parse(account.stdout).actorId;
  assert.equal(identityCommand(lab.databasePath, "bootstrap-tenant-admin", undefined, employee.username, dedicatedEnvironment).status, 0);
  const client = new ProductClient(await lab.start({ deployment: dedicated }));
  assert.equal((await client.login()).status, 200);
  const blocked = identityCommand(lab.databasePath, "bootstrap-tenant-admin", undefined, employee.username, dedicatedEnvironment);
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /Another authority process owns/);
  const demo = await LabClient.create(client.base); await demo.staff();
  assert.equal((await demo.request(`/platform/tenants/${dedicated.tenantId}/memberships/${actorId}`, undefined, { method: "DELETE" })).status, 200);
  assert.deepEqual((await client.request(`${platform}/context`)).body.tenants, [], "The named credential remains valid but tenant administration was revoked.");
  await lab.stop();
  const rejected = identityCommand(lab.databasePath, "bootstrap-tenant-admin", undefined, employee.username, dedicatedEnvironment);
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /Initial administration was already provisioned/);
  client.base = await lab.start({ deployment: dedicated });
  assert.equal((await client.session()).status, 200);
  assert.deepEqual((await client.request(`${platform}/context`)).body.tenants, []);
});

test("initial tenant bootstrap stays spent after administrators are explicitly demoted", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const account = identityCommand(lab.databasePath, "create", employee, employee.username, dedicatedEnvironment);
  assert.equal(account.status, 0, account.stderr);
  const actorId = JSON.parse(account.stdout).actorId;
  assert.equal(identityCommand(lab.databasePath, "bootstrap-tenant-admin", undefined, employee.username, dedicatedEnvironment).status, 0);
  const client = new ProductClient(await lab.start({ deployment: dedicated }));
  assert.equal((await client.login()).status, 200);
  const demo = await LabClient.create(client.base); await demo.staff();
  const demoActorId = (await demo.request("/session")).body.actorId;
  assert.equal((await demo.request(`/platform/tenants/${dedicated.tenantId}/memberships`, { actorId, role: "member" })).status, 201);
  assert.equal((await demo.request(`/platform/tenants/${dedicated.tenantId}/memberships`, { actorId: demoActorId, role: "member" })).status, 201);
  await lab.stop();
  const rejected = identityCommand(lab.databasePath, "bootstrap-tenant-admin", undefined, employee.username, dedicatedEnvironment);
  assert.notEqual(rejected.status, 0, "An initial-assignment command cannot override a later explicit role decision.");
  assert.match(rejected.stderr, /Initial administration was already provisioned/);
  client.base = await lab.start({ deployment: dedicated });
  assert.equal((await client.session()).status, 200);
  assert.deepEqual((await client.request(`${platform}/context`)).body.tenants, [{ id: dedicated.tenantId, name: dedicated.tenantName, role: "member" }]);
});
