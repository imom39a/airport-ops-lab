import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { agentAuthLab, agentEmployees, agentExecutionProbe, agentSetupCommand, testAgentProfile, unrestrictedAgentConstraints } from "../support/agent-auth-fixture.js";
import { identityCommand, ProductClient } from "../support/product-identity.js";
import { LabClient } from "./helpers.js";
import { agentAuthorizationSchema, agentExecutionGrantSchema, agentInstallationSchema, delegatedPrincipalReferenceSchema, productAccountListSchema, productAccountSchema, type AgentAuthorityTarget, type AgentDomainConstraints, type AgentExecutionPermission } from "@airline/contracts";
import type { ProductPlatformConfig } from "../../apps/service/src/product-platform.js";
import type { AgentAuthorizationProfile } from "../../apps/service/src/agents/authorization.js";

const root = "/api/v1/app";
const targetQuery = (target: unknown) => Buffer.from(JSON.stringify(target)).toString("base64url");
const authorizationRequest = (authorityTarget: unknown, installationId: string = randomUUID()) => ({
  contractVersion: 1, requestId: randomUUID(), authorityTarget, installationId,
  scope: { scopeTypeId: "test.resource", scopeVersion: 1, payload: { resourceId: "synthetic-marker" } },
  mode: "investigate", allowedEffects: [], durationSeconds: 1800,
});

const executionPermissions: AgentExecutionPermission[] = ["ai.context.read", "ai.tasks.create", "ai.tasks.delegate", "ai.tasks.read"];
async function mutate(client: ProductClient, path: string, input: { requestId: string; [key: string]: unknown }, method = "POST") {
  const csrf = (await client.session()).body.csrfToken;
  return client.request(root + path, input, { method, headers: { "X-CSRF-Token": csrf, "Idempotency-Key": input.requestId } });
}
async function install(lab: Awaited<ReturnType<typeof agentAuthLab>>, manager: ProductClient, target: AgentAuthorityTarget, domainConstraints = unrestrictedAgentConstraints, permissions = executionPermissions, profile = testAgentProfile) {
  lab.service.agentAuthorization.bootstrapSetupGrant(lab.actorIds.manager, { authorityTarget: target, profileIds: [profile.descriptor.profileId], delegablePermissions: permissions, domainConstraints, expectedRevision: 0 });
  const created = await mutate(manager, "/agent-installations", { contractVersion: 1, requestId: randomUUID(), authorityTarget: target, profileId: profile.descriptor.profileId, profileVersion: 1 });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const disabled = agentInstallationSchema.parse(created.body); assert.equal(disabled.enabled, false);
  const enabled = await mutate(manager, `/agent-installations/${disabled.id}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: disabled.revision, enabled: true }, "PATCH");
  assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
  const grant = await mutate(manager, `/agent-installations/${disabled.id}/grants/${lab.actorIds.owner}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: 0, permissions, domainConstraints }, "PUT");
  assert.equal(grant.status, 200, JSON.stringify(grant.body));
  return { installation: agentInstallationSchema.parse(enabled.body), grant: agentExecutionGrantSchema.parse(grant.body) };
}
async function workspaceFoundation(profile = testAgentProfile) {
  let wall = Date.now();
  const lab = await agentAuthLab({ now: () => wall, agentAuthorization: { profiles: [profile] } });
  const configurationPath = join(lab.directory, "platform.json");
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: true, enabled: true } }));
  await lab.start({ productPlatform: { configurationPath } });
  const workspace = await lab.workspace(), owner = await lab.client("owner"), manager = await lab.client("manager");
  const installed = await install(lab, manager, workspace.target, unrestrictedAgentConstraints, executionPermissions, profile);
  const created = await mutate(owner, "/agent-authorizations", { ...authorizationRequest(workspace.target, installed.installation.id), mode: "resolve", allowedEffects: ["test.setConfigurationMarker"] });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const authorization = agentAuthorizationSchema.parse(created.body);
  return { lab, owner, manager, workspace, ...installed, authorization, configurationPath, advance(seconds: number) { wall += seconds * 1000; } };
}

function heldAdministrationFlags() {
  let enabled = true, evaluationsUntilHold = 0, reached!: () => void, release!: () => void, pending: Promise<void> | undefined;
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    metadata: { name: "independent-agent-administration-flags" }, runsOn: "server",
    async resolveBooleanEvaluation(_key, _default, _context) {
      if (pending && --evaluationsUntilHold === 0) { const held = pending; pending = undefined; reached(); await held; }
      return { value: enabled, reason: "STATIC" };
    },
    async resolveStringEvaluation(_key, value) { return { value }; },
    async resolveNumberEvaluation(_key, value) { return { value }; },
    async resolveObjectEvaluation(_key, value) { return { value }; },
  };
  return { provider, disable() { enabled = false; }, enable() { enabled = true; }, hold(nth = 1) {
    evaluationsUntilHold = nth; pending = new Promise<void>(resolve => { release = resolve; });
    return { started: new Promise<void>(resolve => { reached = resolve; }), release: () => release() };
  } };
}

test("agent foundation routes require named application authentication and retain origin and CSRF checks", async (t) => {
  const lab = await agentAuthLab(); t.after(() => lab.dispose());
  const base = await lab.start(), visitor = new ProductClient(base), demo = await LabClient.create(base);
  await demo.staff();
  for (const cookie of ["", demo.cookie, "ops_agent=forged-agent-identity"]) {
    visitor.cookie = cookie;
    const denied = await visitor.request(`${root}/agents?target=${targetQuery({ kind: "platform" })}`);
    assert.equal(denied.status, 401, JSON.stringify(denied.body));
  }
  const owner = await lab.client("owner"), request = authorizationRequest({ kind: "platform" });
  const csrf = (await owner.session()).body.csrfToken;
  const missingCsrf = await owner.request(`${root}/agent-authorizations`, request);
  assert.equal(missingCsrf.status, 403);
  assert.equal(missingCsrf.body.error.code, "CSRF_REJECTED");
  const wrongOrigin = await owner.request(`${root}/agent-authorizations`, request, { headers: { Origin: "https://other.example.invalid", "X-CSRF-Token": csrf } });
  assert.equal(wrongOrigin.status, 403);
  assert.equal(wrongOrigin.body.error.code, "ORIGIN_REJECTED");
  assert.equal((await owner.session()).status, 200, "Rejected agent admission retains the real employee session.");
});

test("native roles create no implicit AI grants and setup authority is separately provisioned", async (t) => {
  const lab = await agentAuthLab(); t.after(() => lab.dispose()); await lab.start();
  const workspace = await lab.workspace(), owner = await lab.client("owner"), manager = await lab.client("manager");
  const before = await mutate(manager, "/agent-installations", { contractVersion: 1, requestId: randomUUID(), authorityTarget: workspace.target, profileId: testAgentProfile.descriptor.profileId, profileVersion: 1 });
  assert.equal(before.status, 403, "Native administrator and deployment operator rights do not imply AI setup management.");
  for (const role of ["observer", "airport-agent", "facilitator", "administrator"]) {
    assert.equal((await workspace.operator.request(`/platform/workspaces/${workspace.target.workspaceId}/grants`, { actorId: lab.actorIds.owner, role, airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] })).status, 201);
    const admission = await mutate(owner, "/agent-authorizations", authorizationRequest(workspace.target));
    assert.notEqual(admission.status, 201, `${role} cannot admit an agent task without an explicit AI grant and installation.`);
  }
  const catalog = await owner.request(`${root}/agents?target=${targetQuery(workspace.target)}`);
  assert.equal(catalog.status, 200, JSON.stringify(catalog.body));
  assert.deepEqual(catalog.body.permissions, []);
});

test("setup grants limit exact target, profile, permission ceiling and domain constraints", async (t) => {
  const lab = await agentAuthLab(); t.after(() => lab.dispose()); await lab.start();
  const north = await lab.workspace("Synthetic north AI"), south = await lab.workspace("Synthetic south AI"), manager = await lab.client("manager");
  const narrow: AgentDomainConstraints = { constraintTypeId: "test.resources", constraintVersion: 1, payload: { resourceIds: ["allowed-marker"] } };
  const permissions: AgentExecutionPermission[] = ["ai.context.read", "ai.tasks.create", "ai.tasks.read"];
  const installed = await install(lab, manager, north.target, narrow, permissions);
  const installElsewhere = await mutate(manager, "/agent-installations", { contractVersion: 1, requestId: randomUUID(), authorityTarget: south.target, profileId: "test.auth.v1", profileVersion: 1 });
  assert.equal(installElsewhere.status, 403);
  const wrongProfile = await mutate(manager, "/agent-installations", { contractVersion: 1, requestId: randomUUID(), authorityTarget: north.target, profileId: "administration.v1", profileVersion: 1 });
  assert.equal(wrongProfile.status, 403);
  for (const request of [
    { permissions: [...permissions, "ai.tasks.delegate"], domainConstraints: narrow },
    { permissions, domainConstraints: unrestrictedAgentConstraints },
    { permissions, domainConstraints: { ...narrow, payload: { resourceIds: ["allowed-marker", "outside-marker"] } } },
  ]) {
    const broadened = await mutate(manager, `/agent-installations/${installed.installation.id}/grants/${lab.actorIds.other}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: 0, ...request }, "PUT");
    assert.equal(broadened.status, 403, JSON.stringify(broadened.body));
  }
  const setupAsExecution = await mutate(manager, `/agent-installations/${installed.installation.id}/grants/${lab.actorIds.other}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: 0, permissions: ["ai.installations.manage"], domainConstraints: narrow }, "PUT");
  assert.equal(setupAsExecution.status, 400, "Execution grants cannot provision setup managers.");
  const owner = await lab.client("owner");
  const outside = await mutate(owner, "/agent-authorizations", authorizationRequest(north.target, installed.installation.id));
  assert.equal(outside.status, 403);
  const admitted = await mutate(owner, "/agent-authorizations", { ...authorizationRequest(north.target, installed.installation.id), scope: { scopeTypeId: "test.resource", scopeVersion: 1, payload: { resourceId: "allowed-marker" } } });
  assert.equal(admitted.status, 201, JSON.stringify(admitted.body));
});

test("authorization records are strict, exact and distinct from human and bearer identities", async (t) => {
  const fixture = await workspaceFoundation(); t.after(() => fixture.lab.dispose());
  const { lab, owner, workspace, installation, authorization } = fixture;
  assert.notEqual(authorization.agentActorId, lab.actorIds.owner);
  assert.equal(authorization.createdByActorId, lab.actorIds.owner);
  assert.equal(authorization.ownerActorId, lab.actorIds.owner);
  assert.equal(authorization.mandate.delegatorActorId, lab.actorIds.owner);
  assert.equal(authorization.mandate.taskId, authorization.id);
  assert.deepEqual(authorization.authorityTarget, workspace.target);
  assert.equal(authorization.agentActorId, installation.agentActorId);
  const principal = lab.service.agentAuthorization.authorizeTask(authorization.id);
  assert.equal(principal.realm, "agent"); assert.equal(principal.taskId, authorization.id);
  for (const changed of [
    { ...authorizationRequest(workspace.target, installation.id), credential: principal },
    { ...authorizationRequest(workspace.target, installation.id), actorId: lab.actorIds.other },
    { ...authorizationRequest(workspace.target, installation.id), authorityTarget: { kind: "platform", tenantId: workspace.target.tenantId } },
    { ...authorizationRequest(workspace.target, installation.id), scope: { scopeTypeId: "test.resource", scopeVersion: 1, payload: { resourceId: "synthetic-marker", extra: "forged" } } },
    { ...authorizationRequest(workspace.target, installation.id), durationSeconds: 1801 },
    { ...authorizationRequest(workspace.target, installation.id), allowedEffects: ["test.setConfigurationMarker"] },
  ]) {
    const rejected = await mutate(owner, "/agent-authorizations", changed);
    assert.equal(rejected.status, 400, JSON.stringify(rejected.body));
  }
  const anotherWorkspace = await lab.workspace("Synthetic other target");
  const mismatched = await mutate(owner, "/agent-authorizations", authorizationRequest(anotherWorkspace.target, installation.id));
  assert.notEqual(mismatched.status, 201);
  const browser = new ProductClient(lab.base); browser.cookie = `ops_agent=${Buffer.from(JSON.stringify(principal)).toString("base64url")}`;
  assert.equal((await browser.request(`${root}/agent-authorizations/${authorization.id}`)).status, 401);
  const other = await lab.client("other");
  assert.notEqual((await other.request(`${root}/agent-authorizations/${authorization.id}`)).status, 200, "Another named account cannot read the owner's delegation.");
});

test("an explicit durable mandate survives employee logout while browser access still needs login", async (t) => {
  const fixture = await workspaceFoundation(); t.after(() => fixture.lab.dispose());
  const { lab, owner, authorization } = fixture;
  const probe = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store); t.after(() => probe.close());
  const captured = await probe.capture(authorization.id);
  assert.equal((await owner.request("/api/auth/sign-out", {})).status, 200);
  assert.equal((await owner.request(`${root}/agent-authorizations/${authorization.id}`)).status, 401);
  assert.equal((await probe.read(captured)).status, 200);
  assert.equal((await probe.effect(captured)).status, 200);
  assert.deepEqual(await probe.markers(), [{ id: captured, value: 1 }]);
});

for (const revocation of ["account", "account-session-revoke", "account-password-reset", "tenant", "workspace", "native-capability", "ai-grant", "profile", "mandate", "expiry"] as const) {
  test(`${revocation} revocation during protected IO blocks data delivery and the final transaction`, async (t) => {
    const fixture = await workspaceFoundation(); t.after(() => fixture.lab.dispose());
    const { lab, owner, manager, workspace, installation, grant, authorization } = fixture;
    const read = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store);
    const effect = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store);
    t.after(() => read.close()); t.after(() => effect.close());
    const readId = await read.capture(authorization.id), effectId = await effect.capture(authorization.id);
    const readBarrier = read.boundary.hold(), effectBarrier = effect.boundary.hold();
    t.after(() => { readBarrier.release(); effectBarrier.release(); });
    const pendingRead = read.read(readId), pendingEffect = effect.effect(effectId);
    try {
      await Promise.all([readBarrier.started, effectBarrier.started]);
      switch (revocation) {
        case "account":
          await lab.service.productIdentity!.lifecycle("disable", agentEmployees.owner.username);
          break;
        case "account-session-revoke":
          await lab.service.productIdentity!.lifecycle("revoke", agentEmployees.owner.username);
          assert.equal((await owner.login(agentEmployees.owner.username, agentEmployees.owner.password)).status, 200);
          break;
        case "account-password-reset": {
          const replacement = "Synthetic-agent-reset-password-2026";
          await lab.service.productIdentity!.lifecycle("reset", agentEmployees.owner.username, replacement);
          assert.equal((await owner.login(agentEmployees.owner.username, replacement)).status, 200);
          break;
        }
        case "tenant":
          assert.equal((await workspace.operator.request(`/platform/tenants/${workspace.target.tenantId}/memberships/${lab.actorIds.owner}`, undefined, { method: "DELETE" })).status, 200);
          break;
        case "workspace":
          assert.equal((await workspace.operator.request(`/platform/workspaces/${workspace.target.workspaceId}/grants/${lab.actorIds.owner}`, undefined, { method: "DELETE" })).status, 200);
          break;
        case "native-capability":
          assert.equal((await workspace.operator.request(`/platform/workspaces/${workspace.target.workspaceId}/grants`, { actorId: lab.actorIds.owner, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: [] })).status, 201);
          break;
        case "ai-grant":
          assert.equal((await mutate(manager, `/agent-installations/${installation.id}/grants/${lab.actorIds.owner}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: grant.revision }, "DELETE")).status, 200);
          break;
        case "profile":
          assert.equal((await mutate(manager, `/agent-installations/${installation.id}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: installation.revision, enabled: false }, "PATCH")).status, 200);
          break;
        case "mandate":
          assert.equal((await mutate(owner, `/agent-authorizations/${authorization.id}/stop`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: authorization.revision })).status, 200);
          break;
        case "expiry":
          fixture.advance(1801);
          break;
      }
    } finally { readBarrier.release(); effectBarrier.release(); }
    const [deniedRead, deniedEffect] = await Promise.all([pendingRead, pendingEffect]);
    assert.ok([401, 403, 404, 409, 410].includes(deniedRead.status), JSON.stringify(deniedRead.body));
    assert.ok([401, 403, 404, 409, 410].includes(deniedEffect.status), JSON.stringify(deniedEffect.body));
    assert.equal(JSON.stringify(deniedRead.body).includes("Synthetic protected configuration"), false);
    assert.deepEqual(await effect.markers(), [], "No callback or marker transaction may run after revocation.");
  });
}

for (const action of ["disable", "reset", "revoke"] as const) {
  test(`live account ${action} fences pending delegated IO and requires an explicit renewed mandate`, async (t) => {
    const fixture = await workspaceFoundation(); t.after(() => fixture.lab.dispose());
    const { lab, owner, manager, authorization } = fixture;
    const accountsPath = `${root}/operations/platform/accounts`;
    const listed = await manager.request(`${accountsPath}?q=${encodeURIComponent(agentEmployees.owner.username)}`);
    assert.equal(listed.status, 200, JSON.stringify(listed.body));
    const account = productAccountListSchema.parse(listed.body).accounts.find(value => value.actorId === lab.actorIds.owner);
    assert.ok(account); assert.equal(account.enabled, true);
    const managerSession = await manager.session(); assert.equal(managerSession.status, 200);
    const headers = { "X-CSRF-Token": managerSession.body.csrfToken };
    const password = action === "reset" ? "Synthetic-live-agent-reset-password-2026" : agentEmployees.owner.password;
    const read = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store);
    const effect = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store);
    t.after(() => read.close()); t.after(() => effect.close());
    const originalRead = await read.capture(authorization.id), originalEffect = await effect.capture(authorization.id);
    const readBarrier = read.boundary.hold(), effectBarrier = effect.boundary.hold();
    t.after(() => { readBarrier.release(); effectBarrier.release(); });
    const pendingRead = read.read(originalRead), pendingEffect = effect.effect(originalEffect);
    try {
      await Promise.all([readBarrier.started, effectBarrier.started]);
      const changed = await manager.request(`${accountsPath}/${account.actorId}`, {
        action, expectedRevision: account.authorizationRevision, ...(action === "reset" ? { password } : {}),
      }, { headers });
      assert.equal(changed.status, 200, JSON.stringify(changed.body));
      const updated = productAccountSchema.parse(changed.body);
      assert.equal(updated.actorId, account.actorId);
      assert.equal(updated.authorizationRevision, account.authorizationRevision + 1);
      assert.equal((await owner.session()).status, 401, "The live account action ends the owner's browser session.");
      if (action === "disable") {
        assert.equal(updated.enabled, false);
        const enabled = await manager.request(`${accountsPath}/${account.actorId}`, { action: "enable", expectedRevision: updated.authorizationRevision }, { headers });
        assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
        assert.equal(productAccountSchema.parse(enabled.body).enabled, true);
      }
      assert.equal((await owner.login(agentEmployees.owner.username, password)).status, 200);
      assert.equal((await owner.session()).body.identity.actorId, account.actorId);
    } finally { readBarrier.release(); effectBarrier.release(); }
    const [deniedRead, deniedEffect] = await Promise.all([pendingRead, pendingEffect]);
    for (const denied of [deniedRead, deniedEffect]) {
      assert.equal(denied.status, 403, JSON.stringify(denied.body));
      assert.equal(denied.body.error.code, "AGENT_AUTHORITY_DENIED");
    }
    assert.equal(JSON.stringify(deniedRead.body).includes("Synthetic protected configuration"), false);
    assert.deepEqual(await effect.markers(), [], "Restored account access cannot commit the original pending effect.");
    assert.equal((await read.read(originalRead)).status, 403);
    assert.equal((await effect.effect(originalEffect)).status, 403);
    const current = await owner.request(`${root}/agent-authorizations/${authorization.id}`);
    assert.equal(current.status, 200, JSON.stringify(current.body));
    assert.equal(current.body.authorizationState, "revoked");
    const renewed = await mutate(owner, `/agent-authorizations/${authorization.id}/renew`, {
      contractVersion: 1, requestId: randomUUID(), expectedRevision: current.body.revision,
      mode: "resolve", allowedEffects: ["test.setConfigurationMarker"], durationSeconds: 1800,
    });
    assert.equal(renewed.status, 200, JSON.stringify(renewed.body));
    const replacement = agentAuthorizationSchema.parse(renewed.body);
    assert.notEqual(replacement.mandate.id, authorization.mandate.id);
    assert.ok(replacement.generation > authorization.generation);
    assert.equal(replacement.agentActorId, authorization.agentActorId);
    assert.equal((await read.read(originalRead)).status, 403);
    assert.equal((await effect.effect(originalEffect)).status, 403);
    const freshRead = await read.capture(authorization.id), freshEffect = await effect.capture(authorization.id);
    const delivered = await read.read(freshRead);
    assert.equal(delivered.status, 200, JSON.stringify(delivered.body));
    assert.deepEqual(delivered.body, { value: "Synthetic protected configuration" });
    assert.equal((await effect.effect(freshEffect)).status, 200);
    assert.deepEqual(await effect.markers(), [{ id: freshEffect, value: 1 }]);
  });
}

test("regrant cannot resurrect a captured mandate and explicit renewal fences the original principal", async (t) => {
  const fixture = await workspaceFoundation(); t.after(() => fixture.lab.dispose());
  const { lab, owner, manager, installation, grant, authorization } = fixture;
  const probe = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store); t.after(() => probe.close());
  const original = await probe.capture(authorization.id);
  const withdrawn = await mutate(manager, `/agent-installations/${installation.id}/grants/${lab.actorIds.owner}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: grant.revision }, "DELETE");
  assert.equal(withdrawn.status, 200);
  assert.notEqual((await probe.effect(original)).status, 200);
  const restored = await mutate(manager, `/agent-installations/${installation.id}/grants/${lab.actorIds.owner}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: withdrawn.body.revision, permissions: executionPermissions, domainConstraints: unrestrictedAgentConstraints }, "PUT");
  assert.equal(restored.status, 200);
  assert.notEqual((await probe.read(original)).status, 200, "Restored grants cannot revive a revoked mandate.");
  const current = await owner.request(`${root}/agent-authorizations/${authorization.id}`);
  assert.equal(current.status, 200, JSON.stringify(current.body));
  const renewed = await mutate(owner, `/agent-authorizations/${authorization.id}/renew`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: current.body.revision, mode: "resolve", allowedEffects: ["test.setConfigurationMarker"], durationSeconds: 1800 });
  assert.equal(renewed.status, 200, JSON.stringify(renewed.body));
  const replacement = agentAuthorizationSchema.parse(renewed.body);
  assert.notEqual(replacement.mandate.id, authorization.mandate.id);
  assert.ok(replacement.mandate.revision > authorization.mandate.revision);
  assert.ok(replacement.generation > authorization.generation);
  assert.notEqual((await probe.effect(original)).status, 200);
  const fresh = await probe.capture(authorization.id);
  assert.equal((await probe.effect(fresh)).status, 200);
  assert.deepEqual(await probe.markers(), [{ id: fresh, value: 1 }]);
});

test("authorization request retries retain one mandate and changed reuse or stale controls reject", async (t) => {
  const fixture = await workspaceFoundation(); t.after(() => fixture.lab.dispose());
  const { owner, installation, workspace } = fixture;
  const request = authorizationRequest(workspace.target, installation.id);
  const first = await mutate(owner, "/agent-authorizations", request), retried = await mutate(owner, "/agent-authorizations", request);
  assert.equal(first.status, 201); assert.equal(retried.status, 201);
  assert.deepEqual(retried.body, first.body);
  const changed = await mutate(owner, "/agent-authorizations", { ...request, durationSeconds: 900 });
  assert.equal(changed.status, 409);
  const stop = { contractVersion: 1, requestId: randomUUID(), expectedRevision: first.body.revision };
  const stopped = await mutate(owner, `/agent-authorizations/${first.body.id}/stop`, stop);
  assert.equal(stopped.status, 200);
  assert.deepEqual((await mutate(owner, `/agent-authorizations/${first.body.id}/stop`, stop)).body, stopped.body);
  const stale = await mutate(owner, `/agent-authorizations/${first.body.id}/renew`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: first.body.revision, mode: "investigate", allowedEffects: [], durationSeconds: 1800 });
  assert.equal(stale.status, 409);
});

test("restart restores only exact durable delegation and preserves revocation fences", async (t) => {
  const fixture = await workspaceFoundation(); t.after(() => fixture.lab.dispose());
  const { lab, owner, manager, installation, grant, authorization } = fixture;
  let probe = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store); t.after(() => probe.close());
  const captured = await probe.capture(authorization.id);
  const saved = delegatedPrincipalReferenceSchema.parse(JSON.parse(JSON.stringify(probe.reference(captured))));
  assert.equal((await owner.request("/api/auth/sign-out", {})).status, 200);
  await probe.close(); await lab.stop();
  await lab.start({ productPlatform: { configurationPath: fixture.configurationPath } });
  probe = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store);
  const restored = probe.restore(saved);
  assert.equal((await probe.read(restored)).status, 200);
  assert.equal((await probe.effect(restored)).status, 200);
  manager.base = lab.base;
  const revoked = await mutate(manager, `/agent-installations/${installation.id}/grants/${lab.actorIds.owner}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: grant.revision }, "DELETE");
  assert.equal(revoked.status, 200);
  assert.notEqual((await probe.effect(restored)).status, 200);
  await probe.close(); await lab.stop();
  await lab.start({ productPlatform: { configurationPath: fixture.configurationPath } });
  probe = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store);
  const fenced = probe.restore(saved);
  assert.notEqual((await probe.read(fenced)).status, 200);
  assert.notEqual((await probe.effect(fenced)).status, 200);
  assert.deepEqual(await probe.markers(), [{ id: restored, value: 1 }]);
  const forged = probe.restore({ ...saved, agentActorId: lab.actorIds.owner });
  assert.notEqual((await probe.effect(forged)).status, 200);
});

test("offline account disable and re-enable across restart require a fresh explicit mandate", async (t) => {
  const fixture = await workspaceFoundation(); t.after(() => fixture.lab.dispose());
  const { lab, authorization } = fixture;
  let probe = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store); t.after(() => probe.close());
  const captured = await probe.capture(authorization.id);
  const saved = delegatedPrincipalReferenceSchema.parse(JSON.parse(JSON.stringify(probe.reference(captured))));
  await probe.close(); await lab.stop();
  const disabled = identityCommand(lab.databasePath, "disable", undefined, agentEmployees.owner.username);
  assert.equal(disabled.status, 0, disabled.stderr);
  await lab.start({ productPlatform: { configurationPath: fixture.configurationPath } });
  probe = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store);
  const revoked = probe.restore(saved);
  assert.notEqual((await probe.read(revoked)).status, 200);
  assert.notEqual((await probe.effect(revoked)).status, 200);
  assert.deepEqual(await probe.markers(), []);
  await probe.close(); await lab.stop();
  const enabled = identityCommand(lab.databasePath, "enable", undefined, agentEmployees.owner.username);
  assert.equal(enabled.status, 0, enabled.stderr);
  await lab.start({ productPlatform: { configurationPath: fixture.configurationPath } });
  probe = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store);
  const stale = probe.restore(saved);
  assert.notEqual((await probe.read(stale)).status, 200);
  assert.notEqual((await probe.effect(stale)).status, 200);
  const owner = await lab.client("owner"), current = await owner.request(`${root}/agent-authorizations/${authorization.id}`);
  assert.equal(current.status, 200, JSON.stringify(current.body));
  const renewed = await mutate(owner, `/agent-authorizations/${authorization.id}/renew`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: current.body.revision, mode: "resolve", allowedEffects: ["test.setConfigurationMarker"], durationSeconds: 1800 });
  assert.equal(renewed.status, 200, JSON.stringify(renewed.body));
  assert.notEqual(renewed.body.mandate.id, saved.mandateId);
  const fresh = await probe.capture(authorization.id);
  assert.equal((await probe.effect(fresh)).status, 200);
  assert.deepEqual(await probe.markers(), [{ id: fresh, value: 1 }]);
});

test("native revoke and regrant between checks cannot silently restore the original mandate", async (t) => {
  const fixture = await workspaceFoundation(); t.after(() => fixture.lab.dispose());
  const { lab, workspace, authorization } = fixture;
  const probe = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store); t.after(() => probe.close());
  const original = await probe.capture(authorization.id);
  assert.equal((await workspace.operator.request(`/platform/workspaces/${workspace.target.workspaceId}/grants/${lab.actorIds.owner}`, undefined, { method: "DELETE" })).status, 200);
  assert.equal((await workspace.operator.request(`/platform/workspaces/${workspace.target.workspaceId}/grants`, { actorId: lab.actorIds.owner, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] })).status, 201);
  assert.notEqual((await probe.read(original)).status, 200);
  assert.notEqual((await probe.effect(original)).status, 200);
  assert.deepEqual(await probe.markers(), []);
});

test("platform and tenant adapters use exact native targets without fabricated workspace or operating context", async (t) => {
  const lab = await agentAuthLab(); t.after(() => lab.dispose());
  const assigned = identityCommand(lab.databasePath, "assign-operator", undefined, agentEmployees.owner.username);
  assert.equal(assigned.status, 0, assigned.stderr);
  await lab.start();
  const workspace = await lab.workspace(), manager = await lab.client("manager"), owner = await lab.client("owner");
  const probe = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store); t.after(() => probe.close());
  for (const target of [{ kind: "platform" }, { kind: "tenant", tenantId: workspace.target.tenantId }] as const) {
    const installed = await install(lab, manager, target);
    const created = await mutate(owner, "/agent-authorizations", { ...authorizationRequest(target, installed.installation.id), mode: "resolve", allowedEffects: ["test.setConfigurationMarker"] });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const authorization = agentAuthorizationSchema.parse(created.body);
    assert.deepEqual(authorization.authorityTarget, target);
    assert.deepEqual(authorization.scope, { scopeTypeId: "test.resource", scopeVersion: 1, payload: { resourceId: "synthetic-marker" } });
    const captured = await probe.capture(authorization.id);
    assert.equal((await probe.read(captured)).status, 200);
    assert.equal((await probe.effect(captured)).status, 200);
  }
  assert.equal((await probe.markers()).length, 2);
});

test("production catalog exposes compiled Administration without implicit execution and keeps Gate and Support reserved", async (t) => {
  const lab = await agentAuthLab({ agentAuthorization: { profiles: [] } }); t.after(() => lab.dispose()); await lab.start();
  const manager = await lab.client("manager"), authorityTarget = { kind: "platform" as const };
  const catalog = await manager.request(`${root}/agents?target=${targetQuery(authorityTarget)}`);
  assert.equal(catalog.status, 200);
  assert.ok(catalog.body.profiles.length > 0);
  const administration = catalog.body.profiles.find((profile: { profileId: string }) => profile.profileId === "administration.v1");
  assert.equal(administration.executable, true); assert.equal(administration.admitAuthorization, true);
  assert.ok(catalog.body.profiles.filter((profile: { profileId: string }) => profile.profileId !== "administration.v1")
    .every((profile: { executable: boolean; admitAuthorization: boolean; allowedEffects: unknown[] }) => !profile.executable && !profile.admitAuthorization && !profile.allowedEffects.length));
  const workspace = await lab.workspace(), workspaceCatalog = await manager.request(`${root}/agents?target=${targetQuery(workspace.target)}`);
  assert.equal(workspaceCatalog.status, 200);
  for (const profileId of ["gate-operations.v1", "system-support.v1"]) {
    const reserved = workspaceCatalog.body.profiles.find((profile: { profileId: string }) => profile.profileId === profileId);
    assert.equal(reserved.executable, false); assert.equal(reserved.admitAuthorization, false); assert.deepEqual(reserved.allowedEffects, []);
  }
  assert.deepEqual(catalog.body.installations, []);
  assert.deepEqual(catalog.body.permissions, []);
  lab.service.agentAuthorization.bootstrapSetupGrant(lab.actorIds.manager, { authorityTarget, profileIds: ["administration.v1"], delegablePermissions: [], domainConstraints: unrestrictedAgentConstraints, expectedRevision: 0 });
  const created = await mutate(manager, "/agent-installations", { contractVersion: 1, requestId: randomUUID(), authorityTarget, profileId: "administration.v1", profileVersion: 1 });
  assert.equal(created.status, 201); assert.equal(created.body.enabled, false);
  const enabled = await mutate(manager, `/agent-installations/${created.body.id}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: created.body.revision, enabled: true }, "PATCH");
  assert.equal(enabled.status, 200); assert.equal(enabled.body.enabled, true);
  const attempted = await mutate(manager, "/agent-authorizations", authorizationRequest(authorityTarget, created.body.id));
  assert.equal(attempted.status, 403);
});

test("a retained installation cannot authorize a target removed from its current compiled profile", async (t) => {
  const fixture = await workspaceFoundation(); t.after(() => fixture.lab.dispose());
  const { lab, owner, installation, workspace, authorization } = fixture;
  let probe = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store); t.after(() => probe.close());
  const captured = await probe.capture(authorization.id);
  const saved = delegatedPrincipalReferenceSchema.parse(JSON.parse(JSON.stringify(probe.reference(captured))));
  await probe.close(); await lab.stop();
  await lab.start({ productPlatform: { configurationPath: fixture.configurationPath }, agentAuthorization: { profiles: [{
    ...testAgentProfile, descriptor: { ...testAgentProfile.descriptor, authorityTargetKinds: ["platform"] },
  }] } });
  owner.base = lab.base;
  probe = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store);
  const original = probe.restore(saved);
  assert.equal((await probe.read(original)).status, 403);
  assert.equal((await probe.effect(original)).status, 403);
  const creation = await mutate(owner, "/agent-authorizations", authorizationRequest(workspace.target, installation.id));
  const renewal = await mutate(owner, `/agent-authorizations/${authorization.id}/renew`, {
    contractVersion: 1, requestId: randomUUID(), expectedRevision: authorization.revision,
    mode: "investigate", allowedEffects: [], durationSeconds: 1800,
  });
  const outcomes = JSON.stringify({ creation: creation.status, renewal: renewal.status });
  assert.equal(creation.status, 403, outcomes);
  assert.equal(renewal.status, 403, outcomes);
  assert.equal(creation.body.scope, undefined);
  assert.equal(renewal.body.scope, undefined);
  assert.deepEqual(await probe.markers(), []);
});

for (const transition of ["narrowed", "withdrawn"] as const) {
  test(`a ${transition} compiled profile cannot revive its original mandate after restoration`, async (t) => {
    const fixture = await workspaceFoundation(); t.after(() => fixture.lab.dispose());
    const { lab, owner, authorization } = fixture;
    let probe = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store); t.after(() => probe.close());
    const captured = await probe.capture(authorization.id);
    const saved = delegatedPrincipalReferenceSchema.parse(JSON.parse(JSON.stringify(probe.reference(captured))));
    await probe.close(); await lab.stop();
    const setup = agentSetupCommand(lab.databasePath, "grant", {
      authorityTarget: { kind: "platform" }, profileIds: ["administration.v1"], delegablePermissions: [],
      domainConstraints: unrestrictedAgentConstraints, expectedRevision: 0,
    });
    assert.equal(setup.status, 0, setup.stderr);
    await lab.start({ productPlatform: { configurationPath: fixture.configurationPath } });
    probe = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store);
    const stable = probe.restore(saved);
    assert.equal((await probe.read(stable)).status, 200, "Offline setup must not withdraw the service's compiled registry.");
    assert.equal((await probe.effect(stable)).status, 200, "An unchanged successful service restart preserves the original mandate.");
    await probe.close(); await lab.stop();
    const profiles: AgentAuthorizationProfile[] = transition === "narrowed" ? [{
      ...testAgentProfile, descriptor: { ...testAgentProfile.descriptor, authorityTargetKinds: ["platform"] },
    }] : [];
    await lab.start({ productPlatform: { configurationPath: fixture.configurationPath }, agentAuthorization: { profiles } });
    probe = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store);
    const withdrawn = probe.restore(saved);
    assert.notEqual((await probe.read(withdrawn)).status, 200);
    assert.notEqual((await probe.effect(withdrawn)).status, 200);
    await probe.close(); await lab.stop();
    await lab.start({ productPlatform: { configurationPath: fixture.configurationPath } });
    owner.base = lab.base;
    probe = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store);
    const original = probe.restore(saved);
    assert.equal((await probe.read(original)).status, 403);
    assert.equal((await probe.effect(original)).status, 403);
    assert.deepEqual(await probe.markers(), [{ id: stable, value: 1 }]);
    const current = await owner.request(`${root}/agent-authorizations/${authorization.id}`);
    assert.equal(current.status, 200, JSON.stringify(current.body));
    assert.equal(current.body.authorizationState, "revoked");
    const renewed = await mutate(owner, `/agent-authorizations/${authorization.id}/renew`, {
      contractVersion: 1, requestId: randomUUID(), expectedRevision: current.body.revision,
      mode: "resolve", allowedEffects: ["test.setConfigurationMarker"], durationSeconds: 1800,
    });
    assert.equal(renewed.status, 200, JSON.stringify(renewed.body));
    assert.notEqual(renewed.body.mandate.id, authorization.mandate.id);
    assert.ok(renewed.body.generation > authorization.generation);
    assert.equal((await probe.effect(original)).status, 403);
    const fresh = await probe.capture(authorization.id);
    assert.equal((await probe.effect(fresh)).status, 200);
    assert.deepEqual(await probe.markers(), [{ id: stable, value: 1 }, { id: fresh, value: 1 }].sort((a, b) => a.id.localeCompare(b.id)));
  });
}

test("administration withdrawal during final setup revalidation prevents installation", async (t) => {
  const lab = await agentAuthLab(); t.after(() => lab.dispose());
  const flags = heldAdministrationFlags(), configurationPath = join(lab.directory, "agent-platform.json");
  await lab.start({ productPlatform: { configurationPath, rolloutProvider: flags.provider } });
  const workspace = await lab.workspace(), manager = await lab.client("manager");
  lab.service.agentAuthorization.bootstrapSetupGrant(lab.actorIds.manager, { authorityTarget: workspace.target, profileIds: ["test.auth.v1"], delegablePermissions: executionPermissions, domainConstraints: unrestrictedAgentConstraints, expectedRevision: 0 });
  const barrier = flags.hold(2); t.after(() => barrier.release());
  const pending = mutate(manager, "/agent-installations", { contractVersion: 1, requestId: randomUUID(), authorityTarget: workspace.target, profileId: "test.auth.v1", profileVersion: 1 });
  try { await barrier.started; flags.disable(); } finally { barrier.release(); }
  const denied = await pending;
  assert.equal(denied.status, 404); assert.equal(denied.body.error.code, "MODULE_WITHDRAWN");
  const catalog = await manager.request(`${root}/agents?target=${targetQuery(workspace.target)}`);
  assert.equal(catalog.status, 200);
  assert.deepEqual(catalog.body.installations, []);
});

test("administration withdrawal during final grant revalidation leaves execution grants unchanged", async (t) => {
  const fixture = await workspaceFoundation(); t.after(() => fixture.lab.dispose());
  const { lab, manager, installation } = fixture, flags = heldAdministrationFlags();
  await lab.stop(); await lab.start({ productPlatform: { configurationPath: fixture.configurationPath, rolloutProvider: flags.provider } }); manager.base = lab.base;
  const barrier = flags.hold(2); t.after(() => barrier.release());
  const pending = mutate(manager, `/agent-installations/${installation.id}/grants/${lab.actorIds.other}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: 0, permissions: ["ai.tasks.read"], domainConstraints: unrestrictedAgentConstraints }, "PUT");
  try { await barrier.started; flags.disable(); } finally { barrier.release(); }
  const denied = await pending;
  assert.equal(denied.status, 404); assert.equal(denied.body.error.code, "MODULE_WITHDRAWN");
  flags.enable();
  const current = await manager.request(`${root}/agent-installations/${installation.id}/grants`);
  assert.equal(current.status, 200);
  assert.equal(current.body.grants.length, 1);
  assert.equal(current.body.grants[0].actorId, lab.actorIds.owner);
});

for (const withdrawn of ["native-admin", "setup-grant"] as const) {
  test(`${withdrawn} withdrawal during setup IO blocks installation admission`, async (t) => {
    const lab = await agentAuthLab(); t.after(() => lab.dispose());
    const flags = heldAdministrationFlags(), configurationPath = join(lab.directory, "agent-platform.json");
    await lab.start({ productPlatform: { configurationPath, rolloutProvider: flags.provider } });
    const workspace = await lab.workspace(), manager = await lab.client("manager");
    const input = { authorityTarget: workspace.target, profileIds: ["test.auth.v1"], delegablePermissions: executionPermissions, domainConstraints: unrestrictedAgentConstraints, expectedRevision: 0 };
    lab.service.agentAuthorization.bootstrapSetupGrant(lab.actorIds.manager, input);
    const barrier = flags.hold(2); t.after(() => barrier.release());
    const pending = mutate(manager, "/agent-installations", { contractVersion: 1, requestId: randomUUID(), authorityTarget: workspace.target, profileId: "test.auth.v1", profileVersion: 1 });
    try {
      await barrier.started;
      if (withdrawn === "native-admin") assert.equal((await workspace.operator.request(`/platform/tenants/${workspace.target.tenantId}/memberships/${lab.actorIds.manager}`, undefined, { method: "DELETE" })).status, 200);
      else lab.service.agentAuthorization.bootstrapSetupGrant(lab.actorIds.manager, { ...input, expectedRevision: 1, revoked: true });
    } finally { barrier.release(); }
    const denied = await pending;
    assert.equal(denied.status, withdrawn === "native-admin" ? 409 : 403, JSON.stringify(denied.body));
    if (withdrawn === "native-admin") assert.equal(denied.body.error.code, "VIEW_REPLACEMENT_REQUIRED");
    if (withdrawn === "native-admin") assert.equal((await workspace.operator.request(`/platform/tenants/${workspace.target.tenantId}/memberships`, { actorId: lab.actorIds.manager, role: "tenant-admin" })).status, 201);
    else lab.service.agentAuthorization.bootstrapSetupGrant(lab.actorIds.manager, { ...input, expectedRevision: 2 });
    const current = await manager.request(`${root}/agents?target=${targetQuery(workspace.target)}`);
    assert.equal(current.status, 200);
    assert.deepEqual(current.body.installations, []);
  });
}

test("setup manager reads remain limited to its compiled profile allowlist", async (t) => {
  const fixture = await workspaceFoundation(); t.after(() => fixture.lab.dispose());
  const { lab, manager, workspace } = fixture;
  assert.equal((await workspace.operator.request(`/platform/tenants/${workspace.target.tenantId}/memberships`, { actorId: lab.actorIds.other, role: "tenant-admin" })).status, 201);
  const other = await lab.client("other");
  lab.service.agentAuthorization.bootstrapSetupGrant(lab.actorIds.other, { authorityTarget: workspace.target, profileIds: ["administration.v1"], delegablePermissions: [], domainConstraints: unrestrictedAgentConstraints, expectedRevision: 0 });
  const created = await mutate(other, "/agent-installations", { contractVersion: 1, requestId: randomUUID(), authorityTarget: workspace.target, profileId: "administration.v1", profileVersion: 1 });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  for (const path of [`/agent-installations/${created.body.id}`, `/agent-installations/${created.body.id}/grants`]) {
    const denied = await manager.request(root + path);
    assert.equal(denied.status, 403);
    assert.equal(denied.body.grants, undefined);
  }
  const catalog = await manager.request(`${root}/agents?target=${targetQuery(workspace.target)}`);
  assert.equal(catalog.status, 200);
  assert.equal(catalog.body.installations.some((installation: { id: string }) => installation.id === created.body.id), false);
});

test("an owner can Stop after its AI grant is withdrawn without receiving protected task scope", async (t) => {
  const fixture = await workspaceFoundation(); t.after(() => fixture.lab.dispose());
  const { owner, manager, installation, grant, authorization, lab } = fixture;
  const revoked = await mutate(manager, `/agent-installations/${installation.id}/grants/${lab.actorIds.owner}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: grant.revision }, "DELETE");
  assert.equal(revoked.status, 200);
  const stopped = await mutate(owner, `/agent-authorizations/${authorization.id}/stop`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: authorization.revision });
  assert.equal(stopped.status, 200, JSON.stringify(stopped.body));
  assert.equal(stopped.body.authorizationState, "stopped");
  assert.equal(stopped.body.scope, undefined);
  assert.equal(stopped.body.mandate, undefined);
  assert.deepEqual(Object.keys(stopped.body).sort(), ["contractVersion", "generation", "id", "revision", "authorizationState"].sort());
});

test("create, renew and current views cannot disclose scope without explicit AI task read permission", async (t) => {
  const fixture = await workspaceFoundation(); t.after(() => fixture.lab.dispose());
  const { lab, owner, manager, workspace, installation, grant, authorization } = fixture;
  const restricted = await mutate(manager, `/agent-installations/${installation.id}/grants/${lab.actorIds.owner}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: grant.revision, permissions: ["ai.tasks.create", "ai.tasks.delegate"], domainConstraints: unrestrictedAgentConstraints }, "PUT");
  assert.equal(restricted.status, 200);
  for (const result of [
    await mutate(owner, "/agent-authorizations", authorizationRequest(workspace.target, installation.id)),
    await owner.request(`${root}/agent-authorizations/${authorization.id}`),
    await mutate(owner, `/agent-authorizations/${authorization.id}/renew`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: authorization.revision, mode: "investigate", allowedEffects: [], durationSeconds: 1800 }),
  ]) {
    assert.equal(result.status, 403, JSON.stringify(result.body));
    assert.equal(result.body.scope, undefined);
    assert.equal(result.body.mandate, undefined);
  }
});

test("replaying a settled Stop after renewal and AI read withdrawal preserves its original acknowledgement and replacement identity", async (t) => {
  const fixture = await workspaceFoundation(); t.after(() => fixture.lab.dispose());
  const { lab, owner, manager, installation, grant, authorization } = fixture;
  const stop = { contractVersion: 1, requestId: randomUUID(), expectedRevision: authorization.revision };
  const stopped = await mutate(owner, `/agent-authorizations/${authorization.id}/stop`, stop);
  assert.equal(stopped.status, 200);
  const renewed = await mutate(owner, `/agent-authorizations/${authorization.id}/renew`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: stopped.body.revision, mode: "investigate", allowedEffects: [], durationSeconds: 1800 });
  assert.equal(renewed.status, 200);
  const replay = await mutate(owner, `/agent-authorizations/${authorization.id}/stop`, stop);
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.body, stopped.body);
  const current = await owner.request(`${root}/agent-authorizations/${authorization.id}`);
  assert.equal(current.status, 200);
  assert.equal(current.body.authorizationState, "active");
  assert.equal(current.body.generation, renewed.body.generation);
  assert.equal(current.body.mandate.id, renewed.body.mandate.id);
  const withdrawn = await mutate(manager, `/agent-installations/${installation.id}/grants/${lab.actorIds.owner}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: grant.revision, permissions: executionPermissions.filter(permission => permission !== "ai.tasks.read"), domainConstraints: unrestrictedAgentConstraints }, "PUT");
  assert.equal(withdrawn.status, 200);
  const privateReplay = await mutate(owner, `/agent-authorizations/${authorization.id}/stop`, stop);
  assert.equal(privateReplay.status, 200, JSON.stringify(privateReplay.body));
  assert.deepEqual(privateReplay.body, stopped.body);
  assert.equal(privateReplay.body.scope, undefined);
  assert.equal(privateReplay.body.mandate, undefined);
  const restored = await mutate(manager, `/agent-installations/${installation.id}/grants/${lab.actorIds.owner}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: withdrawn.body.revision, permissions: executionPermissions, domainConstraints: unrestrictedAgentConstraints }, "PUT");
  assert.equal(restored.status, 200);
  const replacement = await owner.request(`${root}/agent-authorizations/${authorization.id}`);
  assert.equal(replacement.status, 200, JSON.stringify(replacement.body));
  assert.equal(replacement.body.mandate.id, renewed.body.mandate.id);
  assert.equal(replacement.body.generation, renewed.body.generation);
  assert.equal(replacement.body.revision, renewed.body.revision);
  assert.equal(replacement.body.authorizationState, "revoked", "Grant changes revoke usability while the old Stop replay leaves the replacement identity intact.");
});

for (const decision of ["false", "async", "object-thenable", "callable-thenable"] as const) {
  test(`a compiled domain policy returning ${decision} cannot admit or commit protected work`, async (t) => {
    let policyState: "true" | typeof decision = "true", thenInvocations = 0;
    const profile: AgentAuthorizationProfile = {
      ...testAgentProfile,
      descriptor: { ...testAgentProfile.descriptor, profileId: `test.${decision}-policy.v1` },
      authorize(context) {
        testAgentProfile.authorize(context);
        // Deliberately model an unsafe compiled adapter bypassing its return type.
        if (policyState === "async") return Promise.reject(new Error("Synthetic async policy rejection")) as unknown as true;
        if (policyState === "object-thenable") return { then() { thenInvocations++; } } as unknown as true;
        if (policyState === "callable-thenable") return Object.assign(() => undefined, { then() { thenInvocations++; } }) as unknown as true;
        return (policyState === "true") as true;
      },
    };
    const fixture = await workspaceFoundation(profile); t.after(() => fixture.lab.dispose());
    const { lab, owner, installation, workspace, authorization } = fixture;
    policyState = decision;
    const creation = await mutate(owner, "/agent-authorizations", authorizationRequest(workspace.target, installation.id));
    assert.notEqual(creation.status, 201);
    assert.equal(thenInvocations, 0, "Rejecting an arbitrary thenable must not invoke its code.");
    policyState = "true";
    const read = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store), effect = await agentExecutionProbe(lab.service.agentAuthorization, lab.service.store);
    t.after(() => read.close()); t.after(() => effect.close());
    const readId = await read.capture(authorization.id), effectId = await effect.capture(authorization.id);
    const readBarrier = read.boundary.hold(), effectBarrier = effect.boundary.hold(); t.after(() => { readBarrier.release(); effectBarrier.release(); });
    const pendingRead = read.read(readId), pendingEffect = effect.effect(effectId);
    try { await Promise.all([readBarrier.started, effectBarrier.started]); policyState = decision; }
    finally { readBarrier.release(); effectBarrier.release(); }
    assert.notEqual((await pendingRead).status, 200);
    assert.notEqual((await pendingEffect).status, 200);
    assert.deepEqual(await effect.markers(), []);
    assert.equal(thenInvocations, 0, "Final denial must not assimilate the adapter's thenable.");
  });
}

test("an async commit callback is rejected before invocation and cannot write after its gate is released", async (t) => {
  const fixture = await workspaceFoundation(); t.after(() => fixture.lab.dispose());
  const probe = await agentExecutionProbe(fixture.lab.service.agentAuthorization, fixture.lab.service.store); t.after(() => probe.close()); t.after(() => probe.releaseAsync());
  const captured = await probe.capture(fixture.authorization.id);
  const rejected = await probe.asyncEffect(captured);
  assert.equal(rejected.status, 400, JSON.stringify(rejected.body));
  assert.deepEqual(await probe.asyncState(), { entered: false }, "The callback must not begin and schedule a late continuation.");
  probe.releaseAsync();
  assert.deepEqual(await probe.markers(), [], "Public readback after release must show no delayed write.");
});

test("a callable thenable commit result rolls back and never starts its delayed continuation", async (t) => {
  const fixture = await workspaceFoundation();
  const probe = await agentExecutionProbe(fixture.lab.service.agentAuthorization, fixture.lab.service.store);
  t.after(async () => { probe.releaseAsync(); await probe.markers(); await probe.close(); await fixture.lab.dispose(); });
  const captured = await probe.capture(fixture.authorization.id);
  const rejected = await probe.thenableEffect(captured);
  assert.equal(rejected.status, 400, JSON.stringify(rejected.body));
  assert.deepEqual(await probe.thenableState(), { entered: false }, "The async return must not assimilate the callable thenable.");
  assert.deepEqual(await probe.markers(), [], "Rejecting the result must roll back the callback's synchronous write.");
  probe.releaseAsync();
  assert.deepEqual(await probe.markers(), [], "Release cannot schedule a late write through then.");
});

test("offline AI setup provisioning is explicit, writer-exclusive, durable and separately revocable", async (t) => {
  const lab = await agentAuthLab({ agentAuthorization: { profiles: [] } }); t.after(() => lab.dispose());
  const input = { authorityTarget: { kind: "platform" }, profileIds: ["administration.v1"], delegablePermissions: [], domainConstraints: unrestrictedAgentConstraints, expectedRevision: 0 };
  const assigned = agentSetupCommand(lab.databasePath, "grant", input);
  assert.equal(assigned.status, 0, assigned.stderr);
  assert.equal(JSON.parse(assigned.stdout).actorId, lab.actorIds.manager);
  assert.equal(JSON.parse(assigned.stdout).revision, 1);
  assert.equal(assigned.stdout.includes("domainConstraints"), false);
  await lab.start();
  const manager = await lab.client("manager");
  const before = await manager.request(`${root}/agents?target=${targetQuery(input.authorityTarget)}`);
  assert.deepEqual(before.body.permissions, ["ai.installations.manage"]);
  const blocked = agentSetupCommand(lab.databasePath, "revoke", { ...input, expectedRevision: 1 });
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /Another authority process owns/);
  assert.deepEqual((await manager.request(`${root}/agents?target=${targetQuery(input.authorityTarget)}`)).body.permissions, ["ai.installations.manage"]);
  await lab.stop();
  const revoked = agentSetupCommand(lab.databasePath, "revoke", { ...input, expectedRevision: 1 });
  assert.equal(revoked.status, 0, revoked.stderr);
  assert.equal(JSON.parse(revoked.stdout).revoked, true);
  manager.base = await lab.start();
  const current = await manager.request(`${root}/agents?target=${targetQuery(input.authorityTarget)}`);
  assert.equal(current.status, 200);
  assert.deepEqual(current.body.permissions, []);
  const denied = await mutate(manager, "/agent-installations", { contractVersion: 1, requestId: randomUUID(), authorityTarget: input.authorityTarget, profileId: "administration.v1", profileVersion: 1 });
  assert.equal(denied.status, 403);
});

test("a compiled scope parser cannot mutate the requested resource in place", async (t) => {
  let mutateScope = false;
  const profile: AgentAuthorizationProfile = { ...testAgentProfile, descriptor: { ...testAgentProfile.descriptor, profileId: "test.mutable-scope.v1" }, parseScope(scope) {
    if (mutateScope) { scope.payload.resourceId = "mutated-marker"; return scope; }
    return testAgentProfile.parseScope(scope);
  } };
  const fixture = await workspaceFoundation(profile); t.after(() => fixture.lab.dispose());
  const probe = await agentExecutionProbe(fixture.lab.service.agentAuthorization, fixture.lab.service.store); t.after(() => probe.close());
  const original = await probe.capture(fixture.authorization.id);
  mutateScope = true;
  const rejected = await mutate(fixture.owner, "/agent-authorizations", authorizationRequest(fixture.workspace.target, fixture.installation.id));
  assert.notEqual(rejected.status, 201);
  assert.notEqual((await probe.effect(original)).status, 200);
  assert.deepEqual(await probe.markers(), []);
  mutateScope = false;
  const current = await fixture.owner.request(`${root}/agent-authorizations/${fixture.authorization.id}`);
  assert.equal(current.status, 200);
  assert.equal(current.body.scope.payload.resourceId, "synthetic-marker");
});

test("a compiled constraint parser cannot rewrite a grant before it is stored", async (t) => {
  let mutateConstraint = false;
  const profile: AgentAuthorizationProfile = { ...testAgentProfile, descriptor: { ...testAgentProfile.descriptor, profileId: "test.mutable-constraints.v1" }, parseConstraints(value) {
    if (mutateConstraint) { value.payload.rewritten = "synthetic-unrequested-value"; return value; }
    return testAgentProfile.parseConstraints(value);
  } };
  const fixture = await workspaceFoundation(profile); t.after(() => fixture.lab.dispose());
  mutateConstraint = true;
  const rejected = await mutate(fixture.manager, `/agent-installations/${fixture.installation.id}/grants/${fixture.lab.actorIds.other}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: 0, permissions: executionPermissions, domainConstraints: unrestrictedAgentConstraints }, "PUT");
  assert.notEqual(rejected.status, 200);
  mutateConstraint = false;
  const current = await fixture.manager.request(`${root}/agent-installations/${fixture.installation.id}/grants`);
  assert.equal(current.status, 200);
  assert.equal(current.body.grants.length, 1);
  assert.deepEqual(current.body.grants[0].domainConstraints, unrestrictedAgentConstraints);
});

test("a compiled policy cannot rewrite frozen scope to establish authority", async (t) => {
  let rewrite = false;
  const profile: AgentAuthorizationProfile = { ...testAgentProfile, descriptor: { ...testAgentProfile.descriptor, profileId: "test.rewriting-policy.v1" }, authorize(context) {
    testAgentProfile.authorize(context);
    if (rewrite) context.scope.payload.resourceId = "mutated-marker";
    return true;
  } };
  const fixture = await workspaceFoundation(profile); t.after(() => fixture.lab.dispose());
  const probe = await agentExecutionProbe(fixture.lab.service.agentAuthorization, fixture.lab.service.store); t.after(() => probe.close());
  const original = await probe.capture(fixture.authorization.id);
  rewrite = true;
  const rejected = await mutate(fixture.owner, "/agent-authorizations", authorizationRequest(fixture.workspace.target, fixture.installation.id));
  assert.notEqual(rejected.status, 201);
  assert.notEqual((await probe.effect(original)).status, 200);
  assert.deepEqual(await probe.markers(), []);
});

test("a compatible trusted Administration registration uses the shared authorization and effect foundation", async (t) => {
  const profile: AgentAuthorizationProfile = {
    ...testAgentProfile,
    descriptor: { ...testAgentProfile.descriptor, profileId: "administration.v1", profileVersion: 1, domainId: "administration", label: "Trusted synthetic Administration proof", authorityTargetKinds: ["platform", "tenant", "workspace"] },
  };
  const fixture = await workspaceFoundation(profile); t.after(() => fixture.lab.dispose());
  assert.equal(fixture.authorization.profileId, "administration.v1");
  const probe = await agentExecutionProbe(fixture.lab.service.agentAuthorization, fixture.lab.service.store); t.after(() => probe.close());
  const captured = await probe.capture(fixture.authorization.id);
  assert.equal((await probe.read(captured)).status, 200);
  assert.equal((await probe.effect(captured)).status, 200);
  assert.deepEqual(await probe.markers(), [{ id: captured, value: 1 }]);
});

test("a ticking service clock still issues the exact requested maximum mandate duration", async (t) => {
  let wall = Date.now();
  const lab = await agentAuthLab({ now: () => wall++ }); t.after(() => lab.dispose()); await lab.start();
  const workspace = await lab.workspace(), owner = await lab.client("owner"), manager = await lab.client("manager");
  const installed = await install(lab, manager, workspace.target);
  const created = await mutate(owner, "/agent-authorizations", authorizationRequest(workspace.target, installed.installation.id));
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const authorization = agentAuthorizationSchema.parse(created.body);
  assert.equal(Date.parse(authorization.mandate.expiresAt) - Date.parse(authorization.mandate.issuedAt), 1_800_000);
});

for (const incompatibility of ["domain", "version", "targets", "duplicate"] as const) {
  test(`an incompatible ${incompatibility} registration fails startup and releases the writer lease`, async (t) => {
    const descriptor = { ...testAgentProfile.descriptor, profileId: "administration.v1", profileVersion: 1, domainId: "administration", authorityTargetKinds: ["platform", "tenant", "workspace"] as ("platform" | "tenant" | "workspace")[] };
    if (incompatibility === "domain") descriptor.domainId = "test.unrelated";
    if (incompatibility === "version") descriptor.profileVersion = 2;
    if (incompatibility === "targets") descriptor.authorityTargetKinds = ["workspace"];
    const profile: AgentAuthorizationProfile = { ...testAgentProfile, descriptor };
    const lab = await agentAuthLab({ agentAuthorization: { profiles: incompatibility === "duplicate" ? [profile, profile] : [profile] } }); t.after(() => lab.dispose());
    await assert.rejects(lab.start());
    await lab.start({ agentAuthorization: { profiles: [] } });
    const manager = await lab.client("manager"), catalog = await manager.request(`${root}/agents?target=${targetQuery({ kind: "platform" })}`);
    assert.equal(catalog.status, 200);
    const productionProfiles = catalog.body.profiles as { profileId: string; executable: boolean; admitAuthorization: boolean }[];
    assert.equal(productionProfiles.find(profile => profile.profileId === "administration.v1")?.executable, true,
      "The next valid startup uses the compiled Administration profile.");
    assert.equal(productionProfiles.find(profile => profile.profileId === "administration.v1")?.admitAuthorization, true);
    const workspace = await lab.workspace();
    const workspaceCatalog = await manager.request(`${root}/agents?target=${targetQuery(workspace.target)}`);
    assert.equal(workspaceCatalog.status, 200);
    for (const profileId of ["gate-operations.v1", "system-support.v1"]) {
      const reserved = (workspaceCatalog.body.profiles as typeof productionProfiles).find(profile => profile.profileId === profileId);
      assert.ok(reserved, `The reserved ${profileId} profile remains in the catalog.`);
      assert.equal(reserved.executable, false, "Rejected registration cannot activate a reserved production profile.");
      assert.equal(reserved.admitAuthorization, false);
    }
  });
}
