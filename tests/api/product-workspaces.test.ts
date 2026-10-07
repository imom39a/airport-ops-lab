import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { employee, identityCommand, ProductClient, productLab } from "../support/product-identity.js";
import { LabClient } from "./helpers.js";
import type { ServiceConfig } from "../../apps/service/src/service.js";
import type { ProductPlatformConfig } from "../../apps/service/src/product-platform.js";

const platform = "/api/v1/app/operations/platform";

async function nativeFixture(t: { after: (callback: () => Promise<void>) => void }, targetCount = 1, options: Partial<ServiceConfig> = {}) {
  const lab = await productLab(); t.after(() => lab.dispose());
  const account = identityCommand(lab.databasePath, "create", employee);
  assert.equal(account.status, 0, account.stderr);
  assert.equal(identityCommand(lab.databasePath, "assign-operator").status, 0);
  const targets = Array.from({ length: targetCount }, (_, index) => ({ ...employee, username: `named04.target${index}`, email: `target${index}@example.invalid`, name: `Synthetic04 target ${index}` })).map(input => {
    const created = identityCommand(lab.databasePath, "create", input, input.username);
    assert.equal(created.status, 0, created.stderr);
    return { input, actorId: JSON.parse(created.stdout).actorId as string };
  });
  const configurationPath = join(lab.directory, "platform.json");
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: true, enabled: true }, stationBoard: { available: true, enabled: true } }));
  const client = new ProductClient(await lab.start({ ...options, productPlatform: { configurationPath, ...options.productPlatform } }));
  assert.equal((await client.login()).status, 200);
  const headers = { "X-CSRF-Token": (await client.session()).body.csrfToken };
  const tenant = await client.request(`${platform}/tenants`, { name: "Named04 customer" }, { headers });
  assert.equal(tenant.status, 201);
  const workspace = await client.request(`${platform}/tenants/${tenant.body.id}/workspaces`, { name: "Named04 station", mode: "training", airlines: ["LAB"], stations: ["JFK", "LAX"] }, { headers });
  assert.equal(workspace.status, 201, JSON.stringify(workspace.body));
  return { lab, client, headers, targets, configurationPath, tenantId: tenant.body.id as string, workspaceId: workspace.body.id as string };
}

function heldFlags() {
  let remaining = 0, pending: Promise<void> | undefined, reached!: () => void, release!: () => void;
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    metadata: { name: "independent-workspace-policy" }, runsOn: "server",
    async resolveBooleanEvaluation() {
      if (pending && --remaining === 0) { const wait = pending; pending = undefined; reached(); await wait; }
      return { value: true, reason: "STATIC" };
    },
    async resolveStringEvaluation(_key, value) { return { value }; },
    async resolveNumberEvaluation(_key, value) { return { value }; },
    async resolveObjectEvaluation(_key, value) { return { value }; },
  };
  return { provider, hold(nth = 1) {
    remaining = nth; pending = new Promise<void>(resolve => { release = resolve; });
    return { started: new Promise<void>(resolve => { reached = resolve; }), release: () => release() };
  } };
}

test("a named tenant administrator creates a bounded workspace without an implicit operating grant", async (t) => {
  const lab = await productLab();
  t.after(() => lab.dispose());
  const account = identityCommand(lab.databasePath, "create", employee);
  assert.equal(account.status, 0, account.stderr);
  const actorId = JSON.parse(account.stdout).actorId;
  const operator = identityCommand(lab.databasePath, "assign-operator");
  assert.equal(operator.status, 0, operator.stderr);
  assert.equal(JSON.parse(operator.stdout).actorId, actorId);
  const configurationPath = join(lab.directory, "platform.json");
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: true, enabled: true } }));
  const client = new ProductClient(await lab.start({ productPlatform: { configurationPath } }));
  assert.equal((await client.login()).status, 200);
  const csrfToken = (await client.session()).body.csrfToken;
  const headers = { "X-CSRF-Token": csrfToken };
  const tenant = await client.request(`${platform}/tenants`, { name: "Named04 customer" }, { headers });
  assert.equal(tenant.status, 201, JSON.stringify(tenant.body));
  assert.deepEqual((await client.request(`${platform}/context`)).body.tenants, [{ id: tenant.body.id, name: "Named04 customer", role: "tenant-admin" }]);

  const created = await client.request(`${platform}/tenants/${tenant.body.id}/workspaces`, { name: "Named04 station", mode: "demo", airlines: ["LAB"], stations: ["JFK"] }, { headers });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.tenantId, tenant.body.id);
  assert.equal(created.body.name, "Named04 station");
  assert.equal(created.body.mode, "demo");
  assert.equal(created.body.role, "administrator");
  assert.deepEqual(created.body.airlines, ["LAB"]);
  assert.deepEqual(created.body.stations, ["JFK"]);
  const context = await client.request(`${platform}/context`);
  assert.equal(context.body.workspaces.length, 1);
  assert.equal(context.body.workspaces[0].id, created.body.id);
  const audit = await client.request(`${platform}/tenants/${tenant.body.id}/audit`);
  assert.equal(audit.status, 200, JSON.stringify(audit.body));
  assert.deepEqual(audit.body.entries.map((entry: { action: string; actorId: string }) => [entry.action, entry.actorId]), [["workspace.created", actorId], ["tenant.created", actorId]]);
});

test("native memberships and four bounded workspace roles retain exact default, empty and reissued grants", async (t) => {
  const fixture = await nativeFixture(t, 4), { client, headers, tenantId, workspaceId, targets } = fixture;
  for (const target of targets) {
    const membership = await client.request(`${platform}/tenants/${tenantId}/memberships`, { actorId: target.actorId, role: "member" }, { headers });
    assert.equal(membership.status, 201, JSON.stringify(membership.body));
  }
  const roles = ["observer", "airport-agent", "facilitator", "administrator"];
  for (const [index, role] of roles.entries()) {
    const grant = await client.request(`${platform}/workspaces/${workspaceId}/grants`, { actorId: targets[index]!.actorId, role, airlines: ["LAB"], stations: ["JFK"] }, { headers });
    assert.equal(grant.status, 201, JSON.stringify(grant.body));
    assert.equal(grant.body.role, role); assert.equal(grant.body.visibilityVersion, 1);
    assert.deepEqual(grant.body.airlines, ["LAB"]); assert.deepEqual(grant.body.stations, ["JFK"]);
    assert.ok(grant.body.capabilities.includes("flight.read"));
    assert.equal(grant.body.capabilities.includes("boarding.board"), role !== "observer");
  }
  const empty = await client.request(`${platform}/workspaces/${workspaceId}/grants`, { actorId: targets[0]!.actorId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: [] }, { headers });
  assert.equal(empty.status, 201, JSON.stringify(empty.body)); assert.deepEqual(empty.body.capabilities, []); assert.equal(empty.body.visibilityVersion, 2);
  const reissue = await client.request(`${platform}/workspaces/${workspaceId}/grants`, { actorId: targets[0]!.actorId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: [] }, { headers });
  assert.equal(reissue.status, 201); assert.equal(reissue.body.visibilityVersion, 3);
  const membershipList = await client.request(`${platform}/tenants/${tenantId}/memberships`);
  assert.equal(membershipList.status, 200); assert.equal(membershipList.body.memberships.length, 5);
  const grants = await client.request(`${platform}/workspaces/${workspaceId}/grants`);
  assert.equal(grants.status, 200, JSON.stringify(grants.body));
  assert.equal(grants.body.grants.length, 4, "Workspace creation assigned no extra operating grant.");
  assert.deepEqual(grants.body.grants.find((grant: { actorId: string }) => grant.actorId === targets[0]!.actorId).capabilities, []);
  assert.equal(grants.body.grants.find((grant: { actorId: string }) => grant.actorId === targets[1]!.actorId).capabilities, undefined, "Omitted capabilities remain role defaults on the wire.");
  const recipient = new ProductClient(fixture.lab.base); assert.equal((await recipient.login(targets[0]!.input.username)).status, 200);
  assert.equal((await recipient.request(`${platform}/workspaces/${workspaceId}/grants`)).status, 403);
  assert.equal((await recipient.request(`/api/v1/app/workspaces/${workspaceId}/modules/station-board`)).body.module?.status, undefined);
  assert.equal((await recipient.request(`/api/v1/app/workspaces/${workspaceId}/modules/station-board`)).body.error.code, "MODULE_ACCESS_DENIED");
  const outside = await client.request(`${platform}/workspaces/${workspaceId}/grants`, { actorId: targets[0]!.actorId, role: "observer", airlines: ["OUT"], stations: ["JFK"] }, { headers });
  assert.equal(outside.status, 422); assert.equal(outside.body.error.code, "SCOPE_EXCEEDS_WORKSPACE");
  const action = await client.request(`${platform}/workspaces/${workspaceId}/grants`, { actorId: targets[0]!.actorId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: ["boarding.board"] }, { headers });
  assert.equal(action.status, 422); assert.equal(action.body.error.code, "OBSERVER_CAPABILITY_INVALID");
  const unknown = await client.request(`${platform}/workspaces/${workspaceId}/grants`, { actorId: targets[0]!.actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: ["unknown.read"] }, { headers });
  assert.equal(unknown.status, 422); assert.equal(unknown.body.error.code, "CAPABILITY_UNAVAILABLE");
});

test("native invitation issuance records the exact bounded grant without installing a membership", async (t) => {
  const { client, headers, tenantId, workspaceId } = await nativeFixture(t);
  const before = (await client.request(`${platform}/tenants/${tenantId}/memberships`)).body.memberships;
  const issued = await client.request(`${platform}/workspaces/${workspaceId}/invitations`, { role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] }, { headers });
  assert.equal(issued.status, 201);
  assert.ok(typeof issued.body.token === "string" && issued.body.token.length > 20, "The invitation returns one opaque token.");
  assert.equal(issued.body.workspaceId, workspaceId); assert.equal(issued.body.role, "observer");
  assert.ok(Date.parse(issued.body.expiresAt) > Date.now() && Date.parse(issued.body.expiresAt) <= Date.now() + 900000);
  assert.deepEqual((await client.request(`${platform}/tenants/${tenantId}/memberships`)).body.memberships, before);
  assert.deepEqual((await client.request(`${platform}/workspaces/${workspaceId}/grants`)).body.grants, []);
  const audit = await client.request(`${platform}/tenants/${tenantId}/audit`);
  assert.equal(audit.body.entries[0].action, "workspace.invited"); assert.equal(audit.body.entries[0].subject, "observer");
  assert.equal(JSON.stringify(audit.body).includes(issued.body.token), false, "The bearer is absent from audit delivery.");
});

test("a zero-grant named recipient redeems once through its fixed purpose without global administration access", async (t) => {
  const { lab, client, headers, tenantId, workspaceId, targets } = await nativeFixture(t);
  const recipient = new ProductClient(lab.base);
  assert.equal((await recipient.login(targets[0]!.input.username)).status, 200);
  const recipientHeaders = { "X-CSRF-Token": (await recipient.session()).body.csrfToken };
  assert.deepEqual((await recipient.request(`${platform}/context`)).body.tenants, []);
  assert.equal((await recipient.request(`${platform}/view`)).status, 403);
  const issued = await client.request(`${platform}/workspaces/${workspaceId}/invitations`, { role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] }, { headers });
  assert.equal(issued.status, 201);
  const redeemed = await recipient.request(`${platform}/invitations/redeem`, { token: issued.body.token }, { headers: recipientHeaders });
  assert.equal(redeemed.status, 200);
  assert.deepEqual(redeemed.body, { workspaceId, tenantId, role: "observer" });
  assert.equal((await recipient.request(`${platform}/view`)).status, 403, "Redemption granted neither operator nor administrative membership.");
  const current = (await recipient.request(`${platform}/context`)).body;
  assert.equal(current.operator, false); assert.deepEqual(current.tenants, [{ id: tenantId, name: "Named04 customer", role: "member" }]);
  assert.deepEqual(current.workspaces[0].airlines, ["LAB"]); assert.deepEqual(current.workspaces[0].stations, ["JFK"]); assert.deepEqual(current.workspaces[0].capabilities, ["flight.read"]);
  const replay = await recipient.request(`${platform}/invitations/redeem`, { token: issued.body.token }, { headers: recipientHeaders });
  assert.equal(replay.status, 422); assert.equal(replay.body.error.code, "INVITATION_INVALID");
  const grants = (await client.request(`${platform}/workspaces/${workspaceId}/grants`)).body.grants;
  assert.equal(grants.length, 1); assert.equal(grants[0].actorId, targets[0]!.actorId); assert.equal(grants[0].version, 1);
  const audit = (await client.request(`${platform}/tenants/${tenantId}/audit`)).body.entries;
  assert.equal(audit.filter((entry: { action: string }) => entry.action === "invitation.redeemed").length, 1);
  assert.equal(JSON.stringify(audit).includes(issued.body.token), false);
});

test("native DELETE retains own-realm CSRF, current effects and JSON revocation without a fabricated body", async (t) => {
  const { lab, client, headers, tenantId, workspaceId, targets } = await nativeFixture(t);
  const actorId = targets[0]!.actorId;
  assert.equal((await client.request(`${platform}/tenants/${tenantId}/memberships`, { actorId, role: "member" }, { headers })).status, 201);
  assert.equal((await client.request(`${platform}/workspaces/${workspaceId}/grants`, { actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: [] }, { headers })).status, 201);
  const demo = await LabClient.create(lab.base); await demo.staff(); client.cookie += "; " + demo.cookie;
  const path = `${platform}/workspaces/${workspaceId}/grants/${actorId}`;
  for (const token of [undefined, demo.csrf]) {
    const denied = await client.request(path, undefined, { method: "DELETE", headers: token ? { "X-CSRF-Token": token } : {} });
    assert.equal(denied.status, 403); assert.equal(denied.body.error.code, "CSRF_REJECTED");
  }
  assert.equal((await client.request(path, undefined, { method: "DELETE", headers: { ...headers, Origin: "https://other.example.invalid" } })).body.error.code, "ORIGIN_REJECTED");
  assert.equal((await client.request(`${platform}/workspaces/${workspaceId}/grants`)).body.grants[0].revoked, 0);
  const revoked = await client.request(path, undefined, { method: "DELETE", headers });
  assert.equal(revoked.status, 200); assert.deepEqual(revoked.body, { status: "revoked" });
  const grants = (await client.request(`${platform}/workspaces/${workspaceId}/grants`)).body.grants;
  assert.equal(grants[0].revoked, 1); assert.equal(grants[0].version, 2);
  assert.equal((await client.request(`${platform}/tenants/${tenantId}/memberships/${actorId}`, undefined, { method: "DELETE", headers })).status, 200);
  assert.equal((await client.request(`${platform}/tenants/${tenantId}/memberships`)).body.memberships.find((member: { actorId: string }) => member.actorId === actorId).revoked, 1);
  assert.equal((await demo.request("/platform/context")).body.workspaces.some((workspace: { id: string }) => workspace.id === workspaceId), false);
});

test("invitation redemption rechecks current issuer scope and revoked membership without consuming denied tokens", async (t) => {
  const { lab, client, headers, tenantId, workspaceId, targets } = await nativeFixture(t, 2);
  const issuerActor = targets[0]!.actorId, recipientActor = targets[1]!.actorId;
  assert.equal((await client.request(`${platform}/tenants/${tenantId}/memberships`, { actorId: issuerActor, role: "member" }, { headers })).status, 201);
  const issuerGrant = (stations: string[]) => client.request(`${platform}/workspaces/${workspaceId}/grants`, { actorId: issuerActor, role: "administrator", airlines: ["LAB"], stations, capabilities: ["flight.read"] }, { headers });
  assert.equal((await issuerGrant(["JFK", "LAX"])).status, 201);
  const issuer = new ProductClient(lab.base), recipient = new ProductClient(lab.base);
  assert.equal((await issuer.login(targets[0]!.input.username)).status, 200); assert.equal((await recipient.login(targets[1]!.input.username)).status, 200);
  const issuerHeaders = { "X-CSRF-Token": (await issuer.session()).body.csrfToken }, recipientHeaders = { "X-CSRF-Token": (await recipient.session()).body.csrfToken };
  const issued = await issuer.request(`${platform}/workspaces/${workspaceId}/invitations`, { role: "observer", airlines: ["LAB"], stations: ["LAX"], capabilities: ["flight.read"] }, { headers: issuerHeaders });
  assert.equal(issued.status, 201);
  assert.equal((await issuerGrant(["JFK"])).status, 201);
  const narrowed = await recipient.request(`${platform}/invitations/redeem`, { token: issued.body.token }, { headers: recipientHeaders });
  assert.equal(narrowed.status, 403); assert.equal(narrowed.body.error.code, "SCOPE_EXCEEDS_ADMINISTRATOR");
  assert.deepEqual((await recipient.request(`${platform}/context`)).body.tenants, []);
  assert.equal((await issuerGrant(["JFK", "LAX"])).status, 201);
  assert.equal((await recipient.request(`${platform}/invitations/redeem`, { token: issued.body.token }, { headers: recipientHeaders })).status, 200);
  assert.equal((await client.request(`${platform}/tenants/${tenantId}/memberships/${recipientActor}`, undefined, { method: "DELETE", headers })).status, 200);
  const second = await client.request(`${platform}/workspaces/${workspaceId}/invitations`, { role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: [] }, { headers });
  assert.equal(second.status, 201);
  const revoked = await recipient.request(`${platform}/invitations/redeem`, { token: second.body.token }, { headers: recipientHeaders });
  assert.equal(revoked.status, 403); assert.equal(revoked.body.error.code, "MEMBERSHIP_REVOKED");
  assert.equal((await client.request(`${platform}/tenants/${tenantId}/memberships`, { actorId: recipientActor, role: "member" }, { headers })).status, 201);
  assert.equal((await recipient.request(`${platform}/invitations/redeem`, { token: second.body.token }, { headers: recipientHeaders })).status, 200);
  const current = (await client.request(`${platform}/workspaces/${workspaceId}/grants`)).body.grants.find((grant: { actorId: string }) => grant.actorId === recipientActor);
  assert.deepEqual(current.capabilities, []); assert.equal(current.revoked, 0);
});

test("expired native invitations and disabled recipient availability produce no membership", async (t) => {
  let wall = Date.now();
  const { lab, client, headers, workspaceId, targets, configurationPath } = await nativeFixture(t, 1, { now: () => wall });
  const recipient = new ProductClient(lab.base); assert.equal((await recipient.login(targets[0]!.input.username)).status, 200);
  const recipientHeaders = { "X-CSRF-Token": (await recipient.session()).body.csrfToken };
  const issued = await client.request(`${platform}/workspaces/${workspaceId}/invitations`, { role: "observer", airlines: ["LAB"], stations: ["JFK"] }, { headers });
  assert.equal(issued.status, 201); assert.equal(Date.parse(issued.body.expiresAt), wall + 900000);
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: true, enabled: false } }));
  const withdrawn = await recipient.request(`${platform}/invitations/redeem`, { token: issued.body.token }, { headers: recipientHeaders });
  assert.equal(withdrawn.status, 404); assert.equal(withdrawn.body.error.code, "MODULE_WITHDRAWN");
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: false, enabled: true } }));
  assert.equal((await recipient.request(`${platform}/invitations/admission`)).body.error.code, "MODULE_UNAVAILABLE");
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: true, enabled: true } }));
  wall += 900000;
  const expired = await recipient.request(`${platform}/invitations/redeem`, { token: issued.body.token }, { headers: recipientHeaders });
  assert.equal(expired.status, 422); assert.equal(expired.body.error.code, "INVITATION_INVALID");
  assert.deepEqual((await recipient.request(`${platform}/context`)).body.tenants, []);
});

test("held native grant admission denies the ended original device despite another valid device", async (t) => {
  const flags = heldFlags();
  const { lab, client, headers, tenantId, workspaceId, targets } = await nativeFixture(t, 1, { productPlatform: { rolloutProvider: flags.provider } });
  assert.equal((await client.request(`${platform}/tenants/${tenantId}/memberships`, { actorId: targets[0]!.actorId, role: "member" }, { headers })).status, 201);
  const second = new ProductClient(lab.base); assert.equal((await second.login()).status, 200);
  const barrier = flags.hold(2);
  const pending = client.request(`${platform}/workspaces/${workspaceId}/grants`, { actorId: targets[0]!.actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: [] }, { headers });
  try { await barrier.started; assert.equal((await client.request("/api/auth/sign-out", {})).status, 200); assert.equal((await second.session()).status, 200); }
  finally { barrier.release(); }
  assert.equal((await pending).status, 401);
  assert.deepEqual((await second.request(`${platform}/workspaces/${workspaceId}/grants`)).body.grants, []);
});

test("held native invitation redemption checks the current issuer at its shared effect", async (t) => {
  const flags = heldFlags();
  const { lab, client, headers, tenantId, workspaceId, targets } = await nativeFixture(t, 2, { productPlatform: { rolloutProvider: flags.provider } });
  const issuerActor = targets[0]!.actorId;
  assert.equal((await client.request(`${platform}/tenants/${tenantId}/memberships`, { actorId: issuerActor, role: "member" }, { headers })).status, 201);
  const grant = (stations: string[]) => client.request(`${platform}/workspaces/${workspaceId}/grants`, { actorId: issuerActor, role: "administrator", airlines: ["LAB"], stations, capabilities: ["flight.read"] }, { headers });
  assert.equal((await grant(["JFK", "LAX"])).status, 201);
  const issuer = new ProductClient(lab.base), recipient = new ProductClient(lab.base);
  assert.equal((await issuer.login(targets[0]!.input.username)).status, 200); assert.equal((await recipient.login(targets[1]!.input.username)).status, 200);
  const issued = await issuer.request(`${platform}/workspaces/${workspaceId}/invitations`, { role: "observer", airlines: ["LAB"], stations: ["LAX"], capabilities: ["flight.read"] }, { headers: { "X-CSRF-Token": (await issuer.session()).body.csrfToken } });
  assert.equal(issued.status, 201);
  const recipientHeaders = { "X-CSRF-Token": (await recipient.session()).body.csrfToken }, barrier = flags.hold(2);
  const pending = recipient.request(`${platform}/invitations/redeem`, { token: issued.body.token }, { headers: recipientHeaders });
  try { await barrier.started; assert.equal((await grant(["JFK"])).status, 201); }
  finally { barrier.release(); }
  const denied = await pending; assert.equal(denied.status, 403); assert.equal(denied.body.error.code, "SCOPE_EXCEEDS_ADMINISTRATOR");
  assert.deepEqual((await recipient.request(`${platform}/context`)).body.tenants, []);
  assert.equal((await grant(["JFK", "LAX"])).status, 201);
  assert.equal((await recipient.request(`${platform}/invitations/redeem`, { token: issued.body.token }, { headers: recipientHeaders })).status, 200);
});

test("native setup preserves all three modes and separates tenant membership from bounded workspace administration", async (t) => {
  const { lab, client, headers, tenantId, workspaceId, targets } = await nativeFixture(t, 2);
  for (const mode of ["demo", "connected"]) {
    const reply = await client.request(`${platform}/tenants/${tenantId}/workspaces`, { name: `Named04 ${mode}`, mode, airlines: ["LAB"], stations: ["JFK"] }, { headers });
    assert.equal(reply.status, 201, JSON.stringify(reply.body)); assert.equal(reply.body.mode, mode);
    assert.deepEqual((await client.request(`${platform}/workspaces/${reply.body.id}/grants`)).body.grants, []);
  }
  const workspaces = await client.request(`${platform}/tenants/${tenantId}/workspaces`);
  assert.equal(workspaces.status, 200); assert.deepEqual(workspaces.body.workspaces.map((workspace: { mode: string }) => workspace.mode), ["training", "demo", "connected"]);
  const actorId = targets[0]!.actorId;
  assert.equal((await client.request(`${platform}/tenants/${tenantId}/memberships`, { actorId, role: "member" }, { headers })).status, 201);
  assert.equal((await client.request(`${platform}/workspaces/${workspaceId}/grants`, { actorId, role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] }, { headers })).status, 201);
  const administrator = new ProductClient(lab.base); assert.equal((await administrator.login(targets[0]!.input.username)).status, 200);
  const own = { "X-CSRF-Token": (await administrator.session()).body.csrfToken };
  assert.equal((await administrator.request(`${platform}/view`)).status, 200);
  assert.equal((await administrator.request(`${platform}/tenants/${tenantId}/memberships`)).status, 403, "A workspace administrator is not a tenant administrator.");
  const extraMembership = await administrator.request(`${platform}/tenants/${tenantId}/memberships`, { actorId: targets[1]!.actorId, role: "tenant-admin" }, { headers: own });
  assert.equal(extraMembership.status, 403);
  const catalog = await administrator.request(`${platform}/workspaces/${workspaceId}/capability-catalog`);
  assert.equal(catalog.status, 200); assert.deepEqual(catalog.body.capabilities, [{ id: "flight.read", kind: "read" }]);
  const outside = await administrator.request(`${platform}/workspaces/${workspaceId}/invitations`, { role: "observer", airlines: ["LAB"], stations: ["LAX"], capabilities: ["flight.read"] }, { headers: own });
  assert.equal(outside.status, 403); assert.equal(outside.body.error.code, "SCOPE_EXCEEDS_ADMINISTRATOR");
  const exceeded = await administrator.request(`${platform}/workspaces/${workspaceId}/invitations`, { role: "airport-agent", airlines: ["LAB"], stations: ["JFK"] }, { headers: own });
  assert.equal(exceeded.status, 403); assert.equal(exceeded.body.error.code, "CAPABILITY_EXCEEDS_ADMINISTRATOR");
  assert.equal((await client.request(`${platform}/tenants/${tenantId}/memberships`, { actorId: targets[1]!.actorId, role: "tenant-admin" }, { headers })).status, 201);
  const tenantAdministrator = new ProductClient(lab.base); assert.equal((await tenantAdministrator.login(targets[1]!.input.username)).status, 200);
  assert.equal((await tenantAdministrator.request(`${platform}/workspaces/${workspaceId}/grants`)).status, 200);
  assert.equal((await tenantAdministrator.request(`${platform}/context`)).body.workspaces.length, 3);
  assert.equal((await client.request(`${platform}/workspaces/${workspaceId}/grants`)).body.grants.length, 1, "Tenant-admin discovery created no operating grant for its member.");
});
