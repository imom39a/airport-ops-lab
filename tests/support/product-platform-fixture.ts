import assert from "node:assert/strict";
import { identityCommand, productSecret } from "./product-identity.js";
import { LabClient } from "../api/helpers.js";

export const platformEmployee = { username: "platform.reader", name: "Alex Morgan", email: "alex@example.invalid", password: "Synthetic-platform-browser-password-2026" };
export const emptyEmployee = { ...platformEmployee, username: "platform.empty", name: "Jamie Chen", email: "jamie@example.invalid" };

/** Explicit synthetic setup through offline identity and public tenant APIs. */
export function provisionPlatformFixture(databasePath: string, origin: string) {
  return [platformEmployee, emptyEmployee].map(employee => {
    const created = identityCommand(databasePath, "create", employee, employee.username, { OPS_ORIGIN: origin, OPS_AUTH_SECRET: productSecret });
    assert.equal(created.status, 0, created.stderr);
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
    const workspace = await operator.request(`/platform/tenants/${tenant.body.id}/workspaces`, { name, mode: "demo", airlines: ["LAB"], stations: ["JFK"] }); assert.equal(workspace.status, 201);
    assert.equal((await operator.request(`/platform/workspaces/${workspace.body.id}/grants`, { actorId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities })).status, 201);
    workspaces[key] = { id: workspace.body.id, tenantId: tenant.body.id };
  }
  return { workspaces, actorId, operator: { cookie: operator.cookie, csrf: operator.csrf } };
}
