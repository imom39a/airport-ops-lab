import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { employee, identityCommand, ProductClient, productLab, productSecret } from "../support/product-identity.js";
import { testOrigin } from "../api/helpers.js";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

function provision(databasePath: string, action: string, input: unknown, digest?: string, maxSteps?: number) {
  return spawnSync(process.execPath, ["--import", "tsx", "scripts/provision-ltm.ts", action, ...(digest ? ["--digest", digest] : []), ...(maxSteps ? ["--max-steps", String(maxSteps)] : [])], {
    encoding: "utf8", input: JSON.stringify(input),
    env: { ...process.env, OPS_DATABASE_PATH: databasePath, OPS_ORIGIN: testOrigin, OPS_PRODUCT_AUTH_ENABLED: "true", OPS_AUTH_SECRET: productSecret },
  });
}

test("incomplete provisioning rejects pending native access edits before any remaining effect", async t => {
  for (const edit of ["grant revocation", "membership revocation", "scope replacement"]) await t.test(edit, async t => {
    const { lab, manifest } = await setup(); t.after(() => lab.dispose());
    const username = "ltm.pending", created = identityCommand(lab.databasePath, "create", { ...employee, username, email: "pending@example.invalid" }, username);
    assert.equal(created.status, 0, created.stderr); const actorId = JSON.parse(created.stdout).actorId as string;
    const expanded = { ...manifest, employees: [...manifest.employees, { username, actorId, expectedRevision: 1, tenantRole: "member", workspaces: [
      { environment: "operations", role: "observer", airlines: ["LTM"], stations: ["JFK"], participation: "observer" },
    ] }] };
    const plan = JSON.parse(provision(lab.databasePath, "plan", expanded).stdout);
    // Stop before even the scenario workspace exists. A blocked resume must not create it.
    const partial = provision(lab.databasePath, "apply", expanded, plan.digest, 2); assert.equal(partial.status, 0, partial.stderr);
    const checkpoint = JSON.parse(partial.stdout); assert.deepEqual(checkpoint.steps, ["tenant", "workspace:operations"]);
    const configurationPath = join(lab.directory, "platform.json"); await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { enabled: true } }));
    const client = new ProductClient(await lab.start({ productPlatform: { configurationPath } })); assert.equal((await client.login()).status, 200);
    const headers = { "X-CSRF-Token": (await client.session()).body.csrfToken }, platform = "/api/v1/app/operations/platform";
    const tenantRoot = `${platform}/tenants/${checkpoint.tenantId}`, grantPath = `${platform}/workspaces/${checkpoint.workspaces.operations.workspaceId}/grants`;
    assert.equal((await client.request(tenantRoot + "/memberships", { actorId, role: "member" }, { headers })).status, 201);
    assert.equal((await client.request(grantPath, { actorId, role: "observer", airlines: ["LTM"], stations: ["JFK"] }, { headers })).status, 201);
    if (edit === "scope replacement") assert.equal((await client.request(grantPath, { actorId, role: "observer", airlines: ["LTM"], stations: ["BOS"] }, { headers })).status, 201);
    else assert.equal((await client.request((edit === "grant revocation" ? grantPath : tenantRoot + "/memberships") + "/" + actorId, undefined, { method: "DELETE", headers })).status, 200);
    const before = { grants: (await client.request(grantPath)).body, members: (await client.request(tenantRoot + "/memberships")).body, context: (await client.request(platform + "/context")).body, audit: (await client.request(tenantRoot + "/audit")).body };
    const target = new ProductClient(lab.base); assert.equal((await target.login(username, employee.password)).status, 200);
    const targetBefore = (await target.request(platform + "/context")).body;
    await lab.stop();
    const rejected = provision(lab.databasePath, "apply", expanded, plan.digest);
    assert.notEqual(rejected.status, 0, "The original manifest cannot replace a later native access decision.");
    assert.match(rejected.stderr, /native access.*changed/i);
    const db = new DatabaseSync(lab.databasePath, { readOnly: true });
    try { assert.deepEqual(JSON.parse(String(db.prepare("SELECT result FROM ltm_provisioning WHERE key=?").get(expanded.key)!.result)), checkpoint, "Retained original UUIDs, step receipts and completion state stay unchanged."); } finally { db.close(); }
    client.base = await lab.start({ productPlatform: { configurationPath } }); assert.equal((await client.login()).status, 200);
    assert.deepEqual({ grants: (await client.request(grantPath)).body, members: (await client.request(tenantRoot + "/memberships")).body, context: (await client.request(platform + "/context")).body, audit: (await client.request(tenantRoot + "/audit")).body }, before);
    target.base = lab.base; assert.equal((await target.login(username, employee.password)).status, 200);
    assert.deepEqual((await target.request(platform + "/context")).body, targetBefore);
  });
});
async function setup() {
  const lab = await productLab();
  const account = identityCommand(lab.databasePath, "create", employee);
  assert.equal(account.status, 0, account.stderr);
  const actorId = JSON.parse(account.stdout).actorId as string;
  const manifest = {
    version: 1, key: "ltm-pilot-v1", carrier: "LTM", profile: "ltm-domestic-adults-v1",
    referenceTime: "2026-10-04T12:00:00.000Z", seed: 42,
    employees: [{ username: employee.username, actorId, expectedRevision: 1, tenantRole: "tenant-admin", workspaces: [
      { environment: "operations", role: "facilitator", airlines: ["LTM"], stations: ["JFK", "BOS", "ORD", "ATL"], participation: "facilitator" },
      { environment: "scenarios", role: "facilitator", airlines: ["LTM"], stations: ["JFK", "BOS", "ORD", "ATL"], participation: "facilitator" },
    ] }],
  };
  return { lab, manifest, actorId };
}

test("the protected exact LTM provisioning plan creates one tenant and deliberate bounded demo access", async t => {
  const { lab, manifest, actorId } = await setup(); t.after(() => lab.dispose());
  const planned = provision(lab.databasePath, "plan", manifest);
  assert.equal(planned.status, 0, planned.stderr);
  const plan = JSON.parse(planned.stdout);
  assert.equal(plan.tenant.name, "LTM Airlines");
  assert.deepEqual(plan.workspaces.map((w: {name: string; mode: string}) => [w.name, w.mode]), [["LTM Operations", "demo"], ["LTM Scenarios", "demo"]]);
  assert.equal(plan.effectsApplied, false);
  const before = new ProductClient(await lab.start()); await before.login();
  assert.deepEqual((await before.request("/api/v1/app/operations/platform/context")).body.tenants, []);
  const blocked = provision(lab.databasePath, "apply", manifest, plan.digest);
  assert.notEqual(blocked.status, 0); assert.match(blocked.stderr, /Another authority process owns/);
  await lab.stop();
  const applied = provision(lab.databasePath, "apply", manifest, plan.digest);
  assert.equal(applied.status, 0, applied.stderr);
  const result = JSON.parse(applied.stdout);
  assert.equal(result.status, "complete"); assert.equal(result.employees[0].actorId, actorId);
  assert.equal((planned.stdout + applied.stdout + applied.stderr).includes(employee.password), false);
  const client = new ProductClient(await lab.start()); await client.login();
  const context = (await client.request("/api/v1/app/operations/platform/context")).body;
  assert.deepEqual(context.tenants, [{ id: result.tenantId, name: "LTM Airlines", role: "tenant-admin" }]);
  assert.equal(context.workspaces.length, 2);
  assert.deepEqual(context.workspaces.map((w: {name: string; mode: string; airlines: string[]}) => [w.name, w.mode, w.airlines]), [["LTM Operations", "demo", ["LTM"]], ["LTM Scenarios", "demo", ["LTM"]]]);
});

test("invalid native capability manifests reject before any LTM bootstrap effects", async t => {
  const { lab, manifest } = await setup(); t.after(() => lab.dispose());
  const invalidAssignments = [
    { role: "observer", participation: "observer", capabilities: ["boarding.board"] },
    { role: "facilitator", participation: "facilitator", capabilities: ["invented.execute"] },
    { role: "administrator", participation: "facilitator" },
    { role: "observer", participation: "airport-agent" },
    { role: "facilitator", participation: "facilitator", airlines: ["LAB"] },
    { role: "facilitator", participation: "facilitator", stations: ["LAX"] },
  ];
  for (const invalidAssignment of invalidAssignments) {
    const invalid = { ...manifest, employees: manifest.employees.map(e => ({ ...e, workspaces: e.workspaces.map(w => ({ ...w, ...invalidAssignment })) })) };
    const planned = provision(lab.databasePath, "plan", invalid);
    assert.notEqual(planned.status, 0, JSON.stringify(invalidAssignment));
  }
  const valid = provision(lab.databasePath, "plan", manifest);
  assert.equal(valid.status, 0, valid.stderr);
  const client = new ProductClient(await lab.start()); await client.login();
  assert.deepEqual((await client.request("/api/v1/app/operations/platform/context")).body.tenants, []);
});

test("apply checks the approved digest and exact current account revision before new effects", async t => {
  const { lab, manifest } = await setup(); t.after(() => lab.dispose());
  const plan = JSON.parse(provision(lab.databasePath, "plan", manifest).stdout);
  assert.notEqual(provision(lab.databasePath, "apply", { ...manifest, seed: 99 }, plan.digest).status, 0);
  assert.equal(identityCommand(lab.databasePath, "revoke").status, 0);
  assert.notEqual(provision(lab.databasePath, "apply", manifest, plan.digest).status, 0);
  const client = new ProductClient(await lab.start()); await client.login();
  assert.deepEqual((await client.request("/api/v1/app/operations/platform/context")).body.tenants, []);
});

test("out-of-profile reference dates reject before provisioning any tenant or access", async t => {
  const { lab, manifest } = await setup(); t.after(() => lab.dispose());
  for (const referenceTime of ["0999-10-04T12:00:00.000Z", "9999-12-31T12:00:00.000Z"]) {
    const rejected = provision(lab.databasePath, "plan", { ...manifest, referenceTime });
    assert.notEqual(rejected.status, 0, `The initial 48-hour horizon cannot encode ${referenceTime}.`);
  }
  const client = new ProductClient(await lab.start()); await client.login();
  assert.deepEqual((await client.request("/api/v1/app/operations/platform/context")).body.tenants, []);
});

test("bounded partial apply resumes original UUIDs with retained step receipts and rejects conflicting revisions", async t => {
  const { lab, manifest } = await setup(); t.after(() => lab.dispose());
  const plan = JSON.parse(provision(lab.databasePath, "plan", manifest).stdout);
  const conflicting = { ...manifest, seed: 43 };
  const conflictingPlan = JSON.parse(provision(lab.databasePath, "plan", conflicting).stdout);
  const partial = spawnSync(process.execPath, ["--import", "tsx", "scripts/provision-ltm.ts", "apply", "--digest", plan.digest, "--max-steps", "2"], {
    encoding: "utf8", input: JSON.stringify(manifest), env: { ...process.env, OPS_DATABASE_PATH: lab.databasePath, OPS_ORIGIN: testOrigin, OPS_PRODUCT_AUTH_ENABLED: "true", OPS_AUTH_SECRET: productSecret },
  });
  assert.equal(partial.status, 0, partial.stderr);
  const checkpoint = JSON.parse(partial.stdout);
  assert.equal(checkpoint.status, "incomplete"); assert.deepEqual(checkpoint.steps, ["tenant", "workspace:operations"]);
  assert.equal(checkpoint.receipts.length, 2);
  assert.notEqual(provision(lab.databasePath, "plan", conflicting).status, 0);
  assert.notEqual(provision(lab.databasePath, "apply", conflicting, plan.digest).status, 0);
  assert.notEqual(provision(lab.databasePath, "apply", conflicting, conflictingPlan.digest).status, 0, "A previously reviewed conflicting revision cannot reuse the reserved key.");
  assert.deepEqual(JSON.parse(provision(lab.databasePath, "plan", manifest).stdout).original, checkpoint);
  const resumed = provision(lab.databasePath, "apply", manifest, plan.digest);
  assert.equal(resumed.status, 0, resumed.stderr);
  const completed = JSON.parse(resumed.stdout);
  assert.equal(completed.tenantId, checkpoint.tenantId);
  assert.deepEqual(completed.workspaces.operations, checkpoint.workspaces.operations);
  assert.deepEqual(completed.receipts.slice(0, 2), checkpoint.receipts);
  assert.equal(completed.status, "complete"); assert.equal(completed.steps.length, 4);
  assert.deepEqual(JSON.parse(provision(lab.databasePath, "apply", manifest, plan.digest).stdout), completed);
  assert.notEqual(provision(lab.databasePath, "plan", { ...manifest, key: "different-bootstrap" }).status, 0, "Another key cannot create a second named LTM tenant.");
});

test("a matching rerun preserves revoked access and ordinary named Administration gates", async t => {
  const { lab, manifest, actorId } = await setup(); t.after(() => lab.dispose());
  const plan = JSON.parse(provision(lab.databasePath, "plan", manifest).stdout);
  const applied = provision(lab.databasePath, "apply", manifest, plan.digest); assert.equal(applied.status, 0, applied.stderr);
  const original = JSON.parse(applied.stdout), platform = "/api/v1/app/operations/platform";
  const configurationPath = join(lab.directory, "platform.json");
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { enabled: true } }));
  const client = new ProductClient(await lab.start({ productPlatform: { configurationPath } })); await client.login();
  const headers = { "X-CSRF-Token": (await client.session()).body.csrfToken };
  assert.equal((await client.request(`${platform}/workspaces/${original.workspaces.operations.workspaceId}/grants/${actorId}`, undefined, { method: "DELETE", headers })).status, 200);
  const grants = (await client.request(`${platform}/workspaces/${original.workspaces.operations.workspaceId}/grants`)).body.grants;
  assert.equal(grants.find((g: {actorId: string}) => g.actorId === actorId).revoked, 1);
  await lab.stop();
  assert.deepEqual(JSON.parse(provision(lab.databasePath, "apply", manifest, plan.digest).stdout), original);
  client.base = await lab.start({ legacyAdministrationTestMode: false, productPlatform: { configurationPath } }); await client.login();
  assert.deepEqual((await client.request(`${platform}/workspaces/${original.workspaces.operations.workspaceId}/grants`)).body.grants, grants);
  const attempted = await client.request(`${platform}/workspaces/${original.workspaces.operations.workspaceId}/grants`, { actorId, role: "facilitator", airlines: ["LTM"], stations: ["JFK"] }, { headers: { "X-CSRF-Token": (await client.session()).body.csrfToken } });
  assert.equal(attempted.status, 409); assert.equal(attempted.body.error.code, "AGENT_WORKFLOW_REQUIRED");
});

test("resuming later original employee steps preserves an already completed employee's disabled account and access", async t => {
  const { lab, manifest } = await setup(); t.after(() => lab.dispose());
  const targets = ["first", "later"].map(label => {
    const input = { ...employee, username: `ltm.${label}`, email: `${label}@example.invalid` };
    const created = identityCommand(lab.databasePath, "create", input, input.username); assert.equal(created.status, 0, created.stderr);
    return { input, actorId: JSON.parse(created.stdout).actorId as string };
  });
  const expanded = { ...manifest, employees: [...manifest.employees, ...targets.map(target => ({ username: target.input.username, actorId: target.actorId, expectedRevision: 1, tenantRole: "member", workspaces: [
    { environment: "operations", role: "observer", airlines: ["LTM"], stations: ["JFK"], participation: "observer" },
  ] }))] };
  const plan = JSON.parse(provision(lab.databasePath, "plan", expanded).stdout);
  const partial = spawnSync(process.execPath, ["--import", "tsx", "scripts/provision-ltm.ts", "apply", "--digest", plan.digest, "--max-steps", "5"], {
    encoding: "utf8", input: JSON.stringify(expanded), env: { ...process.env, OPS_DATABASE_PATH: lab.databasePath, OPS_ORIGIN: testOrigin, OPS_PRODUCT_AUTH_ENABLED: "true", OPS_AUTH_SECRET: productSecret },
  });
  assert.equal(partial.status, 0, partial.stderr);
  const checkpoint = JSON.parse(partial.stdout);
  assert.equal(checkpoint.status, "incomplete");
  const configurationPath = join(lab.directory, "platform.json");
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { enabled: true } }));
  const administrator = new ProductClient(await lab.start({ productPlatform: { configurationPath } })); await administrator.login();
  const headers = { "X-CSRF-Token": (await administrator.session()).body.csrfToken };
  const grantsPath = `/api/v1/app/operations/platform/workspaces/${checkpoint.workspaces.operations.workspaceId}/grants`;
  assert.equal((await administrator.request(`${grantsPath}/${targets[0]!.actorId}`, undefined, { method: "DELETE", headers })).status, 200);
  await lab.stop();
  assert.equal(identityCommand(lab.databasePath, "disable", undefined, targets[0]!.input.username).status, 0);
  const resumed = provision(lab.databasePath, "apply", expanded, plan.digest);
  assert.equal(resumed.status, 0, resumed.stderr);
  assert.equal(JSON.parse(resumed.stdout).status, "complete");
  const disabled = new ProductClient(await lab.start({ productPlatform: { configurationPath } }));
  assert.equal((await disabled.login(targets[0]!.input.username, employee.password)).status, 401);
  administrator.base = lab.base; await administrator.login();
  const grants = (await administrator.request(grantsPath)).body.grants;
  assert.equal(grants.find((g: {actorId: string}) => g.actorId === targets[0]!.actorId).revoked, 1);
  const later = new ProductClient(lab.base); assert.equal((await later.login(targets[1]!.input.username, employee.password)).status, 200);
  const context = (await later.request("/api/v1/app/operations/platform/context")).body;
  assert.equal(context.workspaces.length, 1); assert.equal(context.workspaces[0].role, "observer");
});

test("a bounded apply retains all resource receipts and finalizes its completion marker after administrator revocation", async t => {
  const { lab, manifest } = await setup(); t.after(() => lab.dispose());
  const plan = JSON.parse(provision(lab.databasePath, "plan", manifest).stdout);
  const partial = spawnSync(process.execPath, ["--import", "tsx", "scripts/provision-ltm.ts", "apply", "--digest", plan.digest, "--max-steps", "4"], {
    encoding: "utf8", input: JSON.stringify(manifest), env: { ...process.env, OPS_DATABASE_PATH: lab.databasePath, OPS_ORIGIN: testOrigin, OPS_PRODUCT_AUTH_ENABLED: "true", OPS_AUTH_SECRET: productSecret },
  });
  assert.equal(partial.status, 0, partial.stderr);
  const checkpoint = JSON.parse(partial.stdout);
  assert.equal(checkpoint.status, "incomplete"); assert.equal(checkpoint.receipts.length, 4);
  assert.equal(identityCommand(lab.databasePath, "disable").status, 0);
  const resumed = provision(lab.databasePath, "apply", manifest, plan.digest);
  assert.equal(resumed.status, 0, resumed.stderr);
  assert.deepEqual(JSON.parse(resumed.stdout), { ...checkpoint, status: "complete" });
  const client = new ProductClient(await lab.start()); assert.equal((await client.login()).status, 401);
});
