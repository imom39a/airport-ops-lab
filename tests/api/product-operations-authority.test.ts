import { test } from "node:test";
import assert from "node:assert/strict";
import { IncomingMessage } from "node:http";
import { Socket } from "node:net";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { employee, identityCommand, ProductClient, productLab, productSecret } from "../support/product-identity.js";
import { LabClient, testOrigin } from "./helpers.js";
import { createService } from "../../apps/service/src/service.js";
import { CredentialAuthorities } from "../../apps/service/src/credential-authority.js";
import type { ProductPlatformConfig } from "../../apps/service/src/product-platform.js";
import { productAdministrationContextSchema } from "@airline/contracts";

const platform = "/api/v1/app/operations/platform";
async function administrationConfiguration(lab: Awaited<ReturnType<typeof productLab>>) {
  const configurationPath = join(lab.directory, "enabled-platform.json");
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: true, enabled: true } }));
  return { productPlatform: { configurationPath } };
}

/** Hold only the external OpenFeature evaluation; application modules stay real. */
function heldFlags() {
  let enabled = true, remaining = 0, pending: Promise<void> | undefined, reached!: () => void, release!: () => void;
  const evaluations: { key: string; actorId: unknown }[] = [];
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    metadata: { name: "independent-administration-flags" }, runsOn: "server",
    async resolveBooleanEvaluation(key, _default, context) {
      evaluations.push({ key, actorId: context.targetingKey });
      if (pending && --remaining === 0) { const wait = pending; pending = undefined; reached(); await wait; }
      return { value: enabled, reason: "STATIC" };
    },
    async resolveStringEvaluation(_key, value) { return { value }; },
    async resolveNumberEvaluation(_key, value) { return { value }; },
    async resolveObjectEvaluation(_key, value) { return { value }; },
  };
  return { provider, evaluations, setEnabled(value: boolean) { enabled = value; }, hold(nth = 1) {
    remaining = nth; pending = new Promise<void>(resolve => { release = resolve; });
    return { started: new Promise<void>(resolve => { reached = resolve; }), release: () => release() };
  } };
}

test("an explicitly assigned named deployment operator creates a tenant without demo authority", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const account = identityCommand(lab.databasePath, "create", employee);
  assert.equal(account.status, 0, account.stderr);
  const actorId = JSON.parse(account.stdout).actorId;
  const operator = identityCommand(lab.databasePath, "assign-operator");
  assert.equal(operator.status, 0, operator.stderr);
  assert.equal(JSON.parse(operator.stdout).actorId, actorId);
  const client = new ProductClient(await lab.start(await administrationConfiguration(lab)));
  assert.equal((await client.login()).status, 200);
  const session = await client.session();
  const context = await client.request(`${platform}/context`);
  assert.equal(context.status, 200, JSON.stringify(context.body));
  assert.equal(context.body.operator, true);
  assert.deepEqual(context.body.tenants, []);
  assert.deepEqual(context.body.workspaces, []);
  const created = await client.request(`${platform}/tenants`, { name: "Named operator customer" }, { headers: { "X-CSRF-Token": session.body.csrfToken } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const current = await client.request(`${platform}/context`);
  assert.deepEqual(current.body.tenants, [{ id: created.body.id, name: "Named operator customer", role: "tenant-admin" }]);
  const audit = await client.request(`${platform}/operator-audit`);
  assert.equal(audit.status, 200, JSON.stringify(audit.body));
  assert.deepEqual(audit.body.entries.map((entry: any) => [entry.action, entry.subjectActorId, entry.source]), [["operator.assigned", actorId, "offline"]]);
  assert.equal((await client.request("/api/v1/platform/context")).status, 401, "A named operator still has no legacy credential.");
  assert.equal((await client.request("/api/v1/app/bootstrap")).body.workspaces.some((workspace: any) => workspace.id === "demo-workspace"), false);
});

test("named administrative effects require configured global module rollout and availability", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  assert.equal(identityCommand(lab.databasePath, "create", employee).status, 0);
  assert.equal(identityCommand(lab.databasePath, "assign-operator").status, 0);
  const configurationPath = join(lab.directory, "platform.json");
  await writeFile(configurationPath, JSON.stringify({}));
  const client = new ProductClient(await lab.start({ productPlatform: { configurationPath } }));
  assert.equal((await client.login()).status, 200);
  const session = await client.session();
  const submit = (name: string) => client.request(`${platform}/tenants`, { name }, { headers: { "X-CSRF-Token": session.body.csrfToken } });
  const withdrawn = await submit("Withdrawn administration tenant");
  assert.equal(withdrawn.status, 404);
  assert.equal(withdrawn.body.error.code, "MODULE_WITHDRAWN");
  assert.deepEqual((await client.request(`${platform}/context`)).body.tenants, []);
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: true, enabled: true } }));
  const accepted = await submit("Enabled administration tenant");
  assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: false, enabled: true } }));
  const unavailable = await submit("Unavailable administration tenant");
  assert.equal(unavailable.status, 404);
  assert.equal(unavailable.body.error.code, "MODULE_UNAVAILABLE");
  assert.equal((await client.request(`${platform}/tenants/${accepted.body.id}/audit`)).body.error.code, "MODULE_UNAVAILABLE");
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: true, enabled: false } }));
  assert.equal((await client.request(`${platform}/operator-audit`)).body.error.code, "MODULE_WITHDRAWN");
  assert.deepEqual((await client.request(`${platform}/context`)).body.tenants.map((tenant: any) => tenant.id), [accepted.body.id], "Withdrawal neither undoes the admitted tenant nor grants another effect.");
});

test("the named administration view gates private module projections while shell grant discovery remains current", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  assert.equal(identityCommand(lab.databasePath, "create", employee).status, 0);
  assert.equal(identityCommand(lab.databasePath, "assign-operator").status, 0);
  const configuration = await administrationConfiguration(lab), client = new ProductClient(await lab.start(configuration));
  assert.equal((await client.login()).status, 200);
  const csrf = (await client.session()).body.csrfToken;
  const created = await client.request(`${platform}/tenants`, { name: "Current global module view" }, { headers: { "X-CSRF-Token": csrf } });
  assert.equal(created.status, 201);
  const admitted = await client.request(`${platform}/view`);
  assert.equal(admitted.status, 200, JSON.stringify(admitted.body));
  const view = productAdministrationContextSchema.parse(admitted.body);
  assert.equal(view.operator, true); assert.equal(view.deploymentMode, "shared");
  assert.deepEqual(view.workspaces, []);
  assert.deepEqual(view.tenants, [{ id: created.body.id, name: "Current global module view", role: "tenant-admin" }]);
  await writeFile(configuration.productPlatform.configurationPath, JSON.stringify({ workspaceAdmin: { available: true, enabled: false } }));
  const withdrawn = await client.request(`${platform}/view`);
  assert.equal(withdrawn.status, 404); assert.equal(withdrawn.body.error.code, "MODULE_WITHDRAWN");
  assert.equal(withdrawn.body.tenants, undefined);
  assert.deepEqual((await client.request(`${platform}/context`)).body.tenants.map((tenant: { id: string }) => tenant.id), [created.body.id]);
});

test("ordinary named login creates no grants and mixed demo credentials never supply named application authority", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const account = identityCommand(lab.databasePath, "create", employee);
  assert.equal(account.status, 0, account.stderr);
  const client = new ProductClient(await lab.start());
  const demo = await LabClient.create(client.base); await demo.staff();
  client.cookie = demo.cookie;
  assert.equal((await client.request(`${platform}/context`)).status, 401);
  assert.equal((await client.request(`${platform}/tenants`, { name: "Forbidden demo fallback" }, { headers: { "X-CSRF-Token": demo.csrf } })).status, 401);
  assert.equal((await client.login()).status, 200);
  const session = await client.session(), context = await client.request(`${platform}/context`);
  assert.equal(context.status, 200);
  assert.equal(context.body.operator, false);
  assert.deepEqual(context.body.tenants, []);
  assert.deepEqual(context.body.workspaces, []);
  const denied = await client.request(`${platform}/tenants`, { name: "Ordinary login cannot provision" }, { headers: { "X-CSRF-Token": session.body.csrfToken } });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, "MODULE_ACCESS_DENIED");
  const canonical = client.cookie;
  client.cookie = canonical.split(";").map(pair => pair.trim().startsWith("ops_product.") ? pair.slice(0, pair.indexOf("=") + 1) + "invalid" : pair).join(";");
  const invalid = await client.request(`${platform}/context`);
  assert.equal(invalid.status, 401);
  assert.equal(invalid.body.error.code, "PRODUCT_SESSION_REQUIRED");
  assert.equal((await demo.request("/platform/context")).body.operator, true, "The deliberately selected demo realm retains its separate staff role.");
  client.cookie = canonical;
  assert.equal((await client.request(`${platform}/context`)).body.operator, false);
  assert.equal((await client.request(`${platform}/operator-audit`)).status, 403);
});

test("named tenant creation attributes the admitted product actor and rejects wrong origin or CSRF despite valid demo staff", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const account = identityCommand(lab.databasePath, "create", employee);
  assert.equal(account.status, 0, account.stderr);
  const actorId = JSON.parse(account.stdout).actorId;
  assert.equal(identityCommand(lab.databasePath, "assign-operator").status, 0);
  const client = new ProductClient(await lab.start(await administrationConfiguration(lab))), demo = await LabClient.create(client.base);
  await demo.staff(); client.cookie = demo.cookie;
  assert.equal((await client.login()).status, 200);
  const session = await client.session();
  assert.equal((await client.request(`${platform}/tenants`, { name: "Wrong CSRF tenant" }, { headers: { "X-CSRF-Token": demo.csrf } })).body.error.code, "CSRF_REJECTED");
  assert.equal((await client.request(`${platform}/tenants`, { name: "Wrong origin tenant" }, { headers: { "Origin": "https://other.example.invalid", "X-CSRF-Token": session.body.csrfToken } })).body.error.code, "ORIGIN_REJECTED");
  assert.deepEqual((await client.request(`${platform}/context`)).body.tenants, []);
  const created = await client.request(`${platform}/tenants`, { name: "Exact named creator" }, { headers: { "X-CSRF-Token": session.body.csrfToken } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const audit = await client.request(`${platform}/tenants/${created.body.id}/audit`);
  assert.equal(audit.status, 200);
  assert.deepEqual(audit.body.entries.map((entry: any) => [entry.actorId, entry.action, entry.subject]), [[actorId, "tenant.created", actorId]]);
  assert.deepEqual((await demo.request("/platform/context")).body.tenants.filter((tenant: any) => tenant.id === created.body.id), [], "The unrelated demo actor did not receive the named creator's tenant.");
});

test("the public credential reference seam restores only the exact canonical device and retains staff zero", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const account = identityCommand(lab.databasePath, "create", employee);
  assert.equal(account.status, 0, account.stderr);
  const actorId = JSON.parse(account.stdout).actorId;
  const service = await createService({ databasePath: lab.databasePath, origin: testOrigin, productIdentity: { secret: productSecret }, schedulerIntervalMs: 100000 });
  t.after(() => service.close());
  service.server.listen(0, "127.0.0.1"); await once(service.server, "listening");
  const address = service.server.address(); assert.ok(address && typeof address !== "string");
  const client = new ProductClient(`http://127.0.0.1:${address.port}`), second = new ProductClient(client.base);
  assert.equal((await client.login()).status, 200);
  assert.equal((await second.login()).status, 200);
  const request = new IncomingMessage(new Socket()); request.headers.cookie = client.cookie;
  const credentials = new CredentialAuthorities(service.store, service.productIdentity, testOrigin, Date.now);
  const admission = await credentials.product(request);
  const original = JSON.parse(JSON.stringify(admission.reference));
  assert.deepEqual(credentials.restore(original).current(), { actor_id: actorId, staff: 0 });
  assert.throws(() => credentials.restore({ ...original, actorId: "another-actor" }), { code: "PRODUCT_SESSION_REQUIRED" });
  assert.throws(() => credentials.restore({ ...original, realm: "legacy" }), { code: "SESSION_REQUIRED" });
  assert.equal((await client.request("/api/auth/sign-out", {})).status, 200);
  assert.equal((await second.session()).status, 200);
  assert.throws(() => admission.current(), { code: "PRODUCT_SESSION_REQUIRED" });
  assert.throws(() => credentials.restore(original), { code: "PRODUCT_SESSION_REQUIRED" }, "Another current session for the actor cannot replace the original.");
  assert.equal((await client.login()).status, 200);
  assert.throws(() => credentials.restore(original), { code: "PRODUCT_SESSION_REQUIRED" }, "Even the original device's new login does not restore its old credential.");
  request.destroy();
});

test("a held administrative revalidation retains the original credential despite another valid device and demo staff", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const account = identityCommand(lab.databasePath, "create", employee); assert.equal(account.status, 0, account.stderr);
  const actorId = JSON.parse(account.stdout).actorId;
  assert.equal(identityCommand(lab.databasePath, "assign-operator").status, 0);
  const configuration = await administrationConfiguration(lab), flags = heldFlags();
  const client = new ProductClient(await lab.start({ productPlatform: { ...configuration.productPlatform, rolloutProvider: flags.provider } }));
  const second = new ProductClient(client.base), demo = await LabClient.create(client.base); await demo.staff();
  assert.equal((await client.login()).status, 200); assert.equal((await second.login()).status, 200);
  client.cookie += "; " + demo.cookie;
  const session = await client.session(), barrier = flags.hold(2);
  const pending = client.request(`${platform}/tenants`, { name: "Ended original device tenant" }, { headers: { "X-CSRF-Token": session.body.csrfToken } });
  try {
    await barrier.started;
    assert.equal((await client.request("/api/auth/sign-out", {})).status, 200);
    assert.equal((await second.session()).status, 200);
    assert.equal((await demo.request("/platform/context")).body.operator, true);
  } finally { barrier.release(); }
  const denied = await pending;
  assert.equal(denied.status, 401);
  assert.equal(denied.body.error.code, "PRODUCT_SESSION_REQUIRED");
  assert.deepEqual((await second.request(`${platform}/context`)).body.tenants, []);
  const current = await second.session();
  const created = await second.request(`${platform}/tenants`, { name: "Current second device tenant" }, { headers: { "X-CSRF-Token": current.body.csrfToken } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.deepEqual((await second.request(`${platform}/context`)).body.tenants.map((tenant: any) => tenant.name), ["Current second device tenant"]);
  assert.ok(flags.evaluations.every(evaluation => evaluation.key === "ui.workspace-admin" && evaluation.actorId === actorId));
});

test("global administration withdrawal during a held effect admission leaves the exact original unsent", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  assert.equal(identityCommand(lab.databasePath, "create", employee).status, 0);
  assert.equal(identityCommand(lab.databasePath, "assign-operator").status, 0);
  const configuration = await administrationConfiguration(lab), flags = heldFlags();
  const client = new ProductClient(await lab.start({ productPlatform: { ...configuration.productPlatform, rolloutProvider: flags.provider } }));
  assert.equal((await client.login()).status, 200);
  const session = await client.session(), barrier = flags.hold(2);
  const pending = client.request(`${platform}/tenants`, { name: "Withdrawn original administration" }, { headers: { "X-CSRF-Token": session.body.csrfToken } });
  try {
    await barrier.started;
    flags.setEnabled(false);
  } finally { barrier.release(); }
  const denied = await pending;
  assert.equal(denied.status, 404);
  assert.equal(denied.body.error.code, "MODULE_WITHDRAWN");
  assert.deepEqual((await client.request(`${platform}/context`)).body.tenants, []);
});

test("tenant grant revocation during global module IO denies protected audit delivery under the current named credential", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const account = identityCommand(lab.databasePath, "create", employee); assert.equal(account.status, 0, account.stderr);
  const actorId = JSON.parse(account.stdout).actorId;
  const configuration = await administrationConfiguration(lab), flags = heldFlags();
  const client = new ProductClient(await lab.start({ productPlatform: { ...configuration.productPlatform, rolloutProvider: flags.provider } }));
  const demo = await LabClient.create(client.base); await demo.staff();
  const tenant = await demo.request("/platform/tenants", { name: "Current named tenant audit" });
  assert.equal(tenant.status, 201);
  assert.equal((await demo.request(`/platform/tenants/${tenant.body.id}/memberships`, { actorId, role: "tenant-admin" })).status, 201);
  assert.equal((await client.login()).status, 200);
  const barrier = flags.hold();
  const pending = client.request(`${platform}/tenants/${tenant.body.id}/audit`);
  try {
    await barrier.started;
    assert.equal((await demo.request(`/platform/tenants/${tenant.body.id}/memberships/${actorId}`, undefined, { method: "DELETE" })).status, 200);
  } finally { barrier.release(); }
  const denied = await pending;
  assert.equal(denied.status, 409);
  assert.equal(denied.body.error.code, "VIEW_REPLACEMENT_REQUIRED");
  assert.equal(denied.body.entries, undefined);
  assert.equal((await client.session()).status, 200);
  assert.deepEqual((await client.request(`${platform}/context`)).body.tenants, []);
});
