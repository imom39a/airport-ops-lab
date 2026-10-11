import assert from "node:assert/strict";
import { identityCommand, productSecret } from "./product-identity.js";
import { LabClient } from "../api/helpers.js";
import { spawnSync } from "node:child_process";

export const platformEmployee = { username: "platform.reader", name: "Alex Morgan", email: "alex@example.invalid", password: "Synthetic-platform-browser-password-2026" };
export const emptyEmployee = { ...platformEmployee, username: "platform.empty", name: "Jamie Chen", email: "jamie@example.invalid" };
export const administrationEmployee = { ...platformEmployee, username: "platform.operator", name: "Taylor Reed", email: "taylor@example.invalid" };

/** Explicit synthetic setup through offline identity and public tenant APIs. */
export function provisionPlatformFixture(databasePath: string, origin: string) {
  return [platformEmployee, emptyEmployee, administrationEmployee].map(employee => {
    const created = identityCommand(databasePath, "create", employee, employee.username, { OPS_ORIGIN: origin, OPS_AUTH_SECRET: productSecret });
    assert.equal(created.status, 0, created.stderr);
    if (employee.username === administrationEmployee.username) {
      const assigned = identityCommand(databasePath, "assign-operator", undefined, employee.username, { OPS_ORIGIN: origin, OPS_AUTH_SECRET: productSecret });
      assert.equal(assigned.status, 0, assigned.stderr);
    }
    return JSON.parse(created.stdout) as { actorId: string; username: string };
  });
}
export async function grantPlatformFixture(base: string, origin: string, staffPassword: string, actorId: string) {
  const operator = await LabClient.create(base, origin);
  const signedIn = await operator.request("/session/staff", { password: staffPassword });
  assert.equal(signedIn.status, 200); operator.csrf = signedIn.body.csrfToken;
  const workspaces: Record<string, { id: string; tenantId: string }> = {};
  for (const [key, tenantName, name, capabilities] of [
    ["north", "North Air", "North station desk", ["flight.read"]],
    ["south", "South Air", "South station desk", ["flight.read"]],
    ["denied", "Limited Air", "Restricted desk", []],
    ["unavailable", "Unavailable Air", "Unavailable desk", ["flight.read"]],
    ["withdrawn", "Pilot Air", "Pilot desk", ["flight.read"]],
  ] as const) {
    const tenant = await operator.request("/platform/tenants", { name: tenantName }); assert.equal(tenant.status, 201);
    assert.equal((await operator.request(`/platform/tenants/${tenant.body.id}/memberships`, { actorId, role: "member" })).status, 201);
    const workspace = await operator.request(`/platform/tenants/${tenant.body.id}/workspaces`, { name, mode: "demo", airlines: ["LAB"], stations: ["JFK", "BOS", "ATL", "ORD"] }); assert.equal(workspace.status, 201);
    assert.equal((await operator.request(`/platform/workspaces/${workspace.body.id}/grants`, { actorId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities })).status, 201);
    workspaces[key] = { id: workspace.body.id, tenantId: tenant.body.id };
  }
  return { workspaces, actorId, operator: { cookie: operator.cookie, csrf: operator.csrf } };
}

export async function grantStationFixture(base: string, origin: string, fixture: Awaited<ReturnType<typeof grantPlatformFixture>>) {
  const operator = await LabClient.create(base, origin); operator.cookie = fixture.operator.cookie; operator.csrf = fixture.operator.csrf;
  const operatorId = (await operator.request("/session")).body.actorId;
  const runs: Record<string, string> = {};
  for (const key of ["north", "south"]) {
    const workspaceId = fixture.workspaces[key]!.id;
    assert.equal((await operator.request(`/platform/workspaces/${workspaceId}/grants`, { actorId: operatorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK", "BOS", "ATL", "ORD"] })).status, 201);
    const run = await operator.request("/runs", { preset: "station-operations", kind: "staff", workspaceId }); assert.equal(run.status, 201, JSON.stringify(run.body));
    runs[key] = run.body.runId;
  }
  const connected = await operator.request(`/platform/tenants/${fixture.workspaces.north!.tenantId}/workspaces`, { name: "Connected station desk", mode: "connected", airlines: ["LAB"], stations: ["JFK"] }); assert.equal(connected.status, 201);
  for (const actorId of [fixture.actorId, operatorId])
    assert.equal((await operator.request(`/platform/workspaces/${connected.body.id}/grants`, { actorId, role: actorId === fixture.actorId ? "observer" : "facilitator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] })).status, 201);
  fixture.workspaces.connected = { id: connected.body.id, tenantId: fixture.workspaces.north!.tenantId };
  const root = `/platform/workspaces/${connected.body.id}`;
  const connections: Record<string, string> = {};
  const syncResults: Record<string, {status:number;body:unknown}> = {};
  for (const [key, profileId] of [["active", "browser-connector-controlled"], ["candidate", "browser-connector-flat"]]) {
    const connection = await operator.request(`${root}/connections`, { profileId }); assert.equal(connection.status, 201);
    const synced = await operator.request(`${root}/connections/${connection.body.id}/sync`, {});
    assert.equal(synced.status, 200, JSON.stringify(synced.body));
    syncResults[key!] = synced;
    if (key === "active") assert.equal((await operator.request(`${root}/connections/${connection.body.id}/activate`, {})).status, 200);
    connections[key!] = connection.body.id;
  }
  return { runs, connections, syncResults };
}

/** The service must release its writer lease before this explicit operator phase. */
export function assignStationFixture(databasePath: string, origin: string, runs: Record<string, string>) {
  for (const runId of Object.values(runs)) {
    const assigned = spawnSync(process.execPath, ["--import", "tsx", "scripts/product-identity.ts", "assign-observer", "--username", platformEmployee.username, "--run-id", runId], { encoding: "utf8", env: { ...process.env, OPS_DATABASE_PATH: databasePath, OPS_ORIGIN: origin, OPS_PRODUCT_AUTH_ENABLED: "true", OPS_AUTH_SECRET: productSecret } });
    assert.equal(assigned.status, 0, assigned.stderr);
  }
}
