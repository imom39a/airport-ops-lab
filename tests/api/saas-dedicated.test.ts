import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startProcess } from "../system/process.js";
import { LabClient } from "./helpers.js";

test("dedicated deployments use the same application and isolate tenant context, provisioning, runs and stores", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "airline-dedicated-"));
  const deployed = [] as Awaited<ReturnType<typeof startProcess>>[];
  t.after(async () => {
    await Promise.all(deployed.map((process) => process.stop()));
    await rm(directory, { recursive: true, force: true });
  });
  const tenantId = "customer-operation";
  const alpha = await startProcess(join(directory, "alpha.sqlite"), undefined, undefined, {
    OPS_DEPLOYMENT_MODE: "dedicated", OPS_DEDICATED_TENANT_ID: tenantId, OPS_DEDICATED_TENANT_NAME: "Alpha dedicated",
  });
  deployed.push(alpha);
  const beta = await startProcess(join(directory, "beta.sqlite"), undefined, undefined, {
    OPS_DEPLOYMENT_MODE: "dedicated", OPS_DEDICATED_TENANT_ID: tenantId, OPS_DEDICATED_TENANT_NAME: "Beta dedicated",
  });
  deployed.push(beta);
  const a = await LabClient.create(alpha.base), b = await LabClient.create(beta.base);
  const anonymous = (await a.request("/platform/context")).body;
  assert.deepEqual(anonymous.tenants, []);
  assert.deepEqual(anonymous.workspaces, []);
  assert.equal((await a.request("/runs", {})).status, 403);
  await a.staff(); await b.staff();
  assert.deepEqual((await a.request("/platform/context")).body.tenants.map((tenant: any) => [tenant.id, tenant.name]), [[tenantId, "Alpha dedicated"]]);
  assert.deepEqual((await b.request("/platform/context")).body.tenants.map((tenant: any) => [tenant.id, tenant.name]), [[tenantId, "Beta dedicated"]]);
  assert.equal((await a.request("/platform/tenants", { name: "Unrouted customer" })).status, 403);
  assert.equal((await a.request("/platform/tenants/demo-tenant/workspaces", { name: "Public demo leak", mode: "demo", airlines: ["LAB"], stations: ["JFK"] })).status, 403);
  const aw = (await a.request(`/platform/tenants/${tenantId}/workspaces`, { name: "Alpha desk", mode: "demo", airlines: ["LAB"], stations: ["JFK"] })).body;
  const bw = (await b.request(`/platform/tenants/${tenantId}/workspaces`, { name: "Beta desk", mode: "demo", airlines: ["LAB"], stations: ["JFK"] })).body;
  assert.ok(aw.id && bw.id);
  for (const client of [a, b]) {
    assert.equal((await client.request("/platform/workspaces/demo-workspace")).status, 403);
  }
  const actorId = (await a.request("/session")).body.actorId;
  assert.equal((await a.request(`/platform/workspaces/${aw.id}/grants`, { actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"] })).status, 201);
  const run = await a.request("/runs", { kind: "staff", workspaceId: aw.id });
  assert.equal(run.status, 201); a.runId = run.body.runId; await a.register();
  assert.equal((await a.seat("pax-001-leg-102", "20A")).body.outcome.status, "committed");
  const betaActorId = (await b.request("/session")).body.actorId;
  assert.equal((await b.request(`/platform/workspaces/${bw.id}/grants`, { actorId: betaActorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"] })).status, 201);
  const betaRun = await b.request("/runs", { kind: "staff", workspaceId: bw.id });
  assert.equal(betaRun.status, 201); b.runId = betaRun.body.runId; await b.register();
  assert.equal((await b.seat("pax-001-leg-102", "20B")).body.outcome.status, "committed");
  assert.equal((await b.request(`/platform/workspaces/${aw.id}`)).status, 404);
  assert.equal((await b.request(`/runs/${a.runId}/snapshot`)).status, 404);
  assert.equal((await a.request(`/platform/workspaces/${bw.id}`)).status, 404);
  const foreign = await LabClient.create(beta.base); foreign.cookie = a.cookie; foreign.csrf = a.csrf;
  assert.equal((await foreign.request("/platform/context")).status, 401);
  assert.deepEqual((await b.request("/platform/context")).body.workspaces.map((workspace: any) => workspace.name), ["Beta desk"]);
  assert.equal((await a.snapshot()).state.passengerLegs.find((leg: any) => leg.id === "pax-001-leg-102")?.seat, "20A");
  assert.equal((await b.snapshot()).state.passengerLegs.find((leg: any) => leg.id === "pax-001-leg-102")?.seat, "20B");
});

test("dedicated startup rejects ambiguous routing configuration and reusing a shared operational store", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "airline-dedicated-startup-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await assert.rejects(startProcess(join(directory, "invalid.sqlite"), undefined, undefined, { OPS_DEPLOYMENT_MODE: "dedicated", OPS_DEDICATED_TENANT_ID: "", OPS_DEDICATED_TENANT_NAME: "" }), /Dedicated deployment requires/);
  const databasePath = join(directory, "shared.sqlite");
  const shared = await startProcess(databasePath, undefined, undefined, { OPS_DEPLOYMENT_MODE: "shared", OPS_DEDICATED_TENANT_ID: "", OPS_DEDICATED_TENANT_NAME: "" });
  const visitor = await LabClient.create(shared.base); await visitor.createRun(); await shared.stop();
  await assert.rejects(startProcess(databasePath, undefined, undefined, { OPS_DEPLOYMENT_MODE: "dedicated", OPS_DEDICATED_TENANT_ID: "customer", OPS_DEDICATED_TENANT_NAME: "Customer" }), /Deployment identity cannot change/);
});

test("a dedicated process exposes only its approved source catalog and cannot create another customer's source", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "airline-dedicated-sources-"));
  const profilePath = join(directory, "profiles.json");
  const profile = { label: "Customer source", namespace: "customer-account", baseUrl: "http://127.0.0.1:1", secretRef: "primary", secrets: { primary: "Synthetic-catalog-secret" }, capabilities: ["flight.read"], airlines: ["LAB"], stations: ["JFK"] };
  await writeFile(profilePath, JSON.stringify([
    { ...profile, id: "own", tenantIds: ["customer"] },
    { ...profile, id: "other", label: "Other customer private source", namespace: "other-account", tenantIds: ["other-customer"] },
  ]), { mode: 0o600 });
  const deployed = await startProcess(join(directory, "customer.sqlite"), undefined, undefined, { OPS_DEPLOYMENT_MODE: "dedicated", OPS_DEDICATED_TENANT_ID: "customer", OPS_DEDICATED_TENANT_NAME: "Dedicated source customer", OPS_INTEGRATION_PROFILES_FILE: profilePath });
  t.after(async () => { await deployed.stop(); await rm(directory, { recursive: true, force: true }); });
  const owner = await LabClient.create(deployed.base); await owner.staff();
  const workspace = await owner.request("/platform/tenants/customer/workspaces", { name: "Source desk", mode: "connected", airlines: ["LAB"], stations: ["JFK"] });
  assert.equal(workspace.status, 201);
  const root = `/platform/workspaces/${workspace.body.id}`;
  const catalog = await owner.request(`${root}/connections`);
  assert.equal(catalog.status, 200); assert.deepEqual(catalog.body.profiles.map((entry: any) => entry.id), ["own"]);
  assert.ok(!JSON.stringify(catalog.body).includes("Other customer private source"));
  assert.ok(!JSON.stringify(catalog.body).includes("Synthetic-catalog-secret"));
  assert.equal((await owner.request(`${root}/connections`, { profileId: "other" })).status, 422);
  assert.equal((await owner.request(`${root}/connections`, { profileId: "own" })).status, 201);
  const sourceSnapshot = (await owner.request(`${root}/snapshot`)).body;
  assert.equal(sourceSnapshot.ready, false); assert.deepEqual(sourceSnapshot.records, []);
});
