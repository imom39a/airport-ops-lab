import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { employee, identityCommand, ProductClient, productLab } from "../support/product-identity.js";
import { LabClient } from "./helpers.js";
import type { ServiceConfig } from "../../apps/service/src/service.js";
import type { ProductPlatformConfig } from "../../apps/service/src/product-platform.js";

const root = "/api/v1/app/operations/platform";
const newEmployee = { username: "live.employee", name: "Synthetic Live Employee", email: "live.employee@example.invalid", password: "Synthetic-live-password-2026" };
async function fixture(t: { after: (callback: () => Promise<void>) => void }, options: Partial<ServiceConfig> = {}) {
  const lab = await productLab(); t.after(() => lab.dispose());
  assert.equal(identityCommand(lab.databasePath, "create", employee).status, 0);
  assert.equal(identityCommand(lab.databasePath, "assign-operator").status, 0);
  const configurationPath = join(lab.directory, "platform.json");
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: true, enabled: true } }));
  const client = new ProductClient(await lab.start({ ...options, productPlatform: { configurationPath, ...options.productPlatform } }));
  assert.equal((await client.login()).status, 200);
  const session = (await client.session()).body;
  return { lab, client, configurationPath, actorId: session.identity.actorId as string, headers: { "X-CSRF-Token": session.csrfToken } };
}
function heldFlags() {
  let remaining = 0, pending: Promise<void> | undefined, reached!: () => void, release!: () => void;
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    metadata: { name: "independent-account-policy" }, runsOn: "server",
    async resolveBooleanEvaluation() {
      if (pending && --remaining === 0) { const wait = pending; pending = undefined; reached(); await wait; }
      return { value: true, reason: "STATIC" };
    },
    async resolveStringEvaluation(_key, value) { return { value }; },
    async resolveNumberEvaluation(_key, value) { return { value }; },
    async resolveObjectEvaluation(_key, value) { return { value }; },
  };
  return { provider, hold(nth = 3) {
    remaining = nth; pending = new Promise<void>(resolve => { release = resolve; });
    return { started: new Promise<void>(resolve => { reached = resolve; }), release: () => release() };
  } };
}
async function create(client: ProductClient, headers: Record<string, string>, username: string) {
  const result = await client.request(`${root}/accounts`, { ...newEmployee, username, email: `${username}@example.invalid` }, { headers });
  assert.equal(result.status, 201, JSON.stringify(result.body)); return result.body;
}

test("a live operator creates a named identity with no implicit access while retaining the exclusive writer", async t => {
  const { lab, client, headers, actorId } = await fixture(t);
  const created = await client.request(`${root}/accounts`, newEmployee, { headers });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.username, newEmployee.username); assert.equal(created.body.name, newEmployee.name);
  assert.equal(created.body.enabled, true); assert.notEqual(created.body.actorId, actorId);
  assert.equal(JSON.stringify(created.body).includes(newEmployee.password), false);
  const target = new ProductClient(lab.base);
  assert.equal((await target.login(newEmployee.username, newEmployee.password)).status, 200);
  assert.equal((await target.session()).body.identity.actorId, created.body.actorId);
  assert.deepEqual((await target.request(`${root}/context`)).body.tenants, []);
  assert.deepEqual((await target.request(`${root}/context`)).body.workspaces, []);
  assert.equal((await target.request(`${root}/accounts`)).status, 403);
  assert.equal(identityCommand(lab.databasePath, "create", { ...newEmployee, username: "offline.contender" }, "offline.contender").status, 1);
  const duplicate = await client.request(`${root}/accounts`, newEmployee, { headers });
  assert.equal(duplicate.status, 409);
  const audit = await client.request(`${root}/accounts/audit`);
  assert.deepEqual(audit.body.entries.filter((entry: { source: string }) => entry.source === "live").map((entry: { actorId: string; subjectActorId: string; action: string; source: string }) => [entry.actorId, entry.subjectActorId, entry.action, entry.source]), [[actorId, created.body.actorId, "account.created", "live"]]);
  assert.equal(JSON.stringify(audit.body).includes(newEmployee.password), false);
});

test("tenant discovery never leaks another tenant and no tenant or workspace administrator can change account-wide credentials", async t => {
  const { lab, client, headers } = await fixture(t);
  const accounts = await Promise.all(["tenant.admin", "workspace.admin", "multi.tenant", "other.employee"].map(username => create(client, headers, username)));
  const tenant = (await client.request(`${root}/tenants`, { name: "Synthetic Account Tenant" }, { headers })).body;
  const other = (await client.request(`${root}/tenants`, { name: "Synthetic Other Tenant" }, { headers })).body;
  const workspace = (await client.request(`${root}/tenants/${tenant.id}/workspaces`, { name: "Synthetic training", mode: "training", airlines: ["LAB"], stations: ["JFK"] }, { headers })).body;
  for (const [index, role] of [[0, "tenant-admin"], [1, "member"], [2, "member"]] as const)
    assert.equal((await client.request(`${root}/tenants/${tenant.id}/memberships`, { actorId: accounts[index].actorId, role }, { headers })).status, 201);
  for (const index of [2, 3]) assert.equal((await client.request(`${root}/tenants/${other.id}/memberships`, { actorId: accounts[index].actorId, role: "member" }, { headers })).status, 201);
  assert.equal((await client.request(`${root}/workspaces/${workspace.id}/grants`, { actorId: accounts[1].actorId, role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] }, { headers })).status, 201);
  const administrator = new ProductClient(lab.base), local = new ProductClient(lab.base);
  assert.equal((await administrator.login("tenant.admin", newEmployee.password)).status, 200);
  assert.equal((await local.login("workspace.admin", newEmployee.password)).status, 200);
  const own = { "X-CSRF-Token": (await administrator.session()).body.csrfToken };
  const listed = await administrator.request(`${root}/tenants/${tenant.id}/accounts`);
  assert.equal(listed.status, 200); assert.equal(listed.headers.get("cache-control"), "no-store");
  assert.equal(listed.body.accounts.some((account: { username: string }) => account.username === "multi.tenant"), true);
  assert.equal(JSON.stringify(listed.body).includes("other.employee"), false);
  assert.equal(JSON.stringify(listed.body).includes(other.id), false);
  assert.equal((await administrator.request(`${root}/tenants/${other.id}/accounts`)).status, 403);
  assert.deepEqual((await administrator.request(`${root}/tenants/not-a-tenant/accounts`)).body, (await administrator.request(`${root}/tenants/${other.id}/accounts`)).body);
  assert.equal((await administrator.request(`${root}/accounts`)).status, 403);
  assert.equal((await administrator.request(`${root}/accounts/audit`)).status, 403);
  assert.equal((await administrator.request(`${root}/accounts`, { ...newEmployee, username: "denied.create" }, { headers: own })).status, 403);
  for (const action of ["reset", "disable", "enable", "revoke"]) {
    const denied = await administrator.request(`${root}/accounts/${accounts[2].actorId}`, { action, expectedRevision: 1, ...(action === "reset" ? { password: "Synthetic-replacement-password" } : {}) }, { headers: own });
    assert.equal(denied.status, 403);
  }
  assert.equal((await local.request(`${root}/tenants/${tenant.id}/accounts`)).status, 403);
  assert.equal((await local.request(`${root}/accounts`)).status, 403);
  // Tenant withdrawal preserves scoped identity discovery for explicit regrant.
  assert.equal((await client.request(`${root}/tenants/${tenant.id}/memberships/${accounts[2].actorId}`, undefined, { method: "DELETE", headers })).status, 200);
  assert.equal((await administrator.request(`${root}/tenants/${tenant.id}/accounts?q=multi.tenant`)).body.accounts[0].actorId, accounts[2].actorId);
  assert.equal((await client.request(`${root}/accounts?q=multi.tenant`)).body.accounts[0].enabled, true);
});

test("live account writes require exact named CSRF and Origin and reject bounded or credential-bearing malformed input safely", async t => {
  const { lab, client, headers } = await fixture(t);
  const second = new ProductClient(lab.base); assert.equal((await second.login()).status, 200);
  const wrongDevice = { "X-CSRF-Token": (await second.session()).body.csrfToken };
  for (const requestHeaders of [{}, wrongDevice, { ...headers, Origin: "https://untrusted.invalid" }])
    assert.equal((await client.request(`${root}/accounts`, newEmployee, { headers: requestHeaders })).status, 403);
  const demo = await LabClient.create(lab.base); await demo.staff();
  const demoReply = await fetch(`${lab.base}${root}/accounts`, { headers: { Cookie: demo.cookie } }); assert.equal(demoReply.status, 401);
  assert.equal((await client.request("/api/auth/sign-up/email", newEmployee)).status, 404);
  for (const input of [{ ...newEmployee, password: "too-short" }, { ...newEmployee, operator: true }, { ...newEmployee, name: "" }]) {
    const result = await client.request(`${root}/accounts`, input, { headers });
    assert.equal(result.status, 400); assert.equal(JSON.stringify(result.body).includes(newEmployee.password), false);
  }
  assert.equal((await client.request(`${root}/accounts`, { ...newEmployee, name: "x".repeat(5000) }, { headers })).status, 413);
  assert.equal((await client.request(`${root}/accounts?q=${"x".repeat(101)}`)).status, 400);
  assert.equal((await client.request(`${root}/accounts?offset=-1`)).status, 400);
  assert.deepEqual((await client.request(`${root}/accounts?q=${encodeURIComponent("%' OR 1=1 --")}`)).body.accounts, []);
});

test("live reset disable enable and revoke preserve actors and grants while invalidating every device session", async t => {
  const { lab, client, headers } = await fixture(t);
  let target = await create(client, headers, newEmployee.username);
  const actorId = target.actorId;
  const tenant = (await client.request(`${root}/tenants`, { name: "Lifecycle tenant" }, { headers })).body;
  assert.equal((await client.request(`${root}/tenants/${tenant.id}/memberships`, { actorId, role: "member" }, { headers })).status, 201);
  const first = new ProductClient(lab.base), second = new ProductClient(lab.base);
  assert.equal((await first.login(newEmployee.username, newEmployee.password)).status, 200);
  assert.equal((await second.login(newEmployee.username, newEmployee.password)).status, 200);
  const password = "Synthetic-live-reset-password-2026";
  const change = async (action: string) => {
    const changed = await client.request(`${root}/accounts/${actorId}`, { action, expectedRevision: target.authorizationRevision, ...(action === "reset" ? { password } : {}) }, { headers });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.equal(changed.body.authorizationRevision, target.authorizationRevision + 1); assert.equal(changed.body.actorId, actorId);
    target = changed.body;
  };
  await change("reset");
  assert.equal((await first.session()).status, 401); assert.equal((await second.session()).status, 401);
  assert.equal((await first.login(newEmployee.username, password)).status, 200);
  await change("disable"); assert.equal(target.enabled, false);
  assert.equal((await first.session()).status, 401);
  await change("enable"); assert.equal(target.enabled, true); assert.equal((await first.session()).status, 401);
  assert.equal((await first.login(newEmployee.username, password)).status, 200);
  await change("revoke"); assert.equal((await first.session()).status, 401);
  // A new peer bucket is not available in this process. Inspect unchanged grants independently.
  const members = (await client.request(`${root}/tenants/${tenant.id}/memberships`)).body.memberships;
  assert.equal(members.find((member: { actorId: string }) => member.actorId === actorId).revoked, 0);
  const history = (await client.request(`${root}/accounts/audit`)).body.entries.filter((entry: { subjectActorId: string }) => entry.subjectActorId === actorId);
  assert.deepEqual(history.map((entry: { action: string }) => entry.action), ["account.revoked", "account.enabled", "account.disabled", "account.reset", "account.created"]);
  assert.equal(JSON.stringify(history).includes(password), false);
});

test("reset rejects the old password and disabling rejects fresh login with the replacement password", async t => {
  const { lab, client, headers } = await fixture(t);
  const account = await create(client, headers, newEmployee.username), password = "Synthetic-replacement-password-2026";
  const reset = await client.request(`${root}/accounts/${account.actorId}`, { action: "reset", expectedRevision: account.authorizationRevision, password }, { headers });
  assert.equal(reset.status, 200);
  const target = new ProductClient(lab.base);
  assert.equal((await target.login(newEmployee.username, newEmployee.password)).status, 401);
  assert.equal((await target.login(newEmployee.username, password)).status, 200);
  assert.equal((await client.request(`${root}/accounts/${account.actorId}`, { action: "disable", expectedRevision: reset.body.authorizationRevision }, { headers })).status, 200);
  assert.equal((await target.login(newEmployee.username, password)).status, 401);
});

test("concurrent duplicate creates commit one canonical account and one actor and never reset it", async t => {
  const { lab, client, headers } = await fixture(t);
  const responses = await Promise.all([client.request(`${root}/accounts`, newEmployee, { headers }), client.request(`${root}/accounts`, { ...newEmployee, password: "Synthetic-other-duplicate-password" }, { headers })]);
  assert.deepEqual(responses.map(result => result.status).sort(), [201, 409]);
  const winner = responses.find(result => result.status === 201)!;
  const list = (await client.request(`${root}/accounts?q=${newEmployee.username}`)).body.accounts;
  assert.equal(list.length, 1); assert.equal(list[0].actorId, winner.body.actorId);
  const history = (await client.request(`${root}/accounts/audit`)).body.entries.filter((entry: { subjectActorId: string }) => entry.subjectActorId === winner.body.actorId);
  assert.equal(history.length, 1);
  const target = new ProductClient(lab.base);
  assert.equal((await target.login(newEmployee.username, responses[0]!.status === 201 ? newEmployee.password : "Synthetic-other-duplicate-password")).status, 200);
});

test("held account creation after hashing rejects the ended exact device even while another device remains valid", async t => {
  const flags = heldFlags(), { lab, client, headers } = await fixture(t, { productPlatform: { rolloutProvider: flags.provider } });
  const second = new ProductClient(lab.base); assert.equal((await second.login()).status, 200);
  const barrier = flags.hold(), pending = client.request(`${root}/accounts`, newEmployee, { headers });
  try { await barrier.started; assert.equal((await client.request("/api/auth/sign-out", {})).status, 200); assert.equal((await second.session()).status, 200); }
  finally { barrier.release(); }
  assert.equal((await pending).status, 401);
  assert.deepEqual((await second.request(`${root}/accounts?q=${newEmployee.username}`)).body.accounts, []);
});

test("withdrawal during the final account policy wait leaves no account or audit mutation", async t => {
  const flags = heldFlags(), { client, headers, configurationPath } = await fixture(t, { productPlatform: { rolloutProvider: flags.provider } });
  const before = (await client.request(`${root}/accounts/audit`)).body;
  const barrier = flags.hold(), pending = client.request(`${root}/accounts`, newEmployee, { headers });
  try { await barrier.started; await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: false, enabled: true } })); }
  finally { barrier.release(); }
  assert.equal((await pending).status, 409);
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: true, enabled: true } }));
  assert.deepEqual((await client.request(`${root}/accounts?q=${newEmployee.username}`)).body.accounts, []);
  assert.deepEqual((await client.request(`${root}/accounts/audit`)).body, before);
});

test("a lifecycle change during reset hashing and policy wait rejects stale target intent", async t => {
  const flags = heldFlags(), { lab, client, headers } = await fixture(t, { productPlatform: { rolloutProvider: flags.provider } });
  const account = await create(client, headers, newEmployee.username);
  const barrier = flags.hold(), password = "Synthetic-stale-reset-password-2026";
  const pending = client.request(`${root}/accounts/${account.actorId}`, { action: "reset", expectedRevision: account.authorizationRevision, password }, { headers });
  try { await barrier.started; assert.equal((await client.request(`${root}/accounts/${account.actorId}`, { action: "disable", expectedRevision: account.authorizationRevision }, { headers })).status, 200); }
  finally { barrier.release(); }
  const rejected = await pending; assert.equal(rejected.status, 409); assert.equal(rejected.body.error.code, "ACCOUNT_CHANGED");
  const updated = (await client.request(`${root}/accounts?q=${newEmployee.username}`)).body.accounts[0];
  assert.equal(updated.enabled, false);
  assert.equal((await client.request(`${root}/accounts/${account.actorId}`, { action: "enable", expectedRevision: updated.authorizationRevision }, { headers })).status, 200);
  const target = new ProductClient(lab.base); assert.equal((await target.login(newEmployee.username, newEmployee.password)).status, 200);
  const audit = (await client.request(`${root}/accounts/audit`)).body.entries;
  assert.equal(audit.some((entry: { action: string }) => entry.action === "account.reset"), false);
});
