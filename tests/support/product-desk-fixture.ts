import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { employee, identityCommand, ProductClient, productLab } from "./product-identity.js";
import type { ProductPlatformConfig } from "../../apps/service/src/product-platform.js";
import assert from "node:assert/strict";
const platform="/api/v1/app/operations/platform";
/** Operator-owned external policy explicitly enables the native operating fixtures. */
export const rolloutProvider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
  metadata: { name: "explicit-native-home-fixture" }, runsOn: "server",
  async resolveBooleanEvaluation(key, value) {
    return { value: ["ui.home", "ui.passenger-desk", "ui.workspace-admin"].includes(key) ? true : value, reason: "STATIC" };
  },
  async resolveStringEvaluation(_key, value) { return { value }; },
  async resolveNumberEvaluation(_key, value) { return { value }; },
  async resolveObjectEvaluation(_key, value) { return { value }; },
};
/** Privileged simulator cohorts opt in explicitly; ordinary Home and Passenger remain independent. */
export const labRolloutProvider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
  ...rolloutProvider, metadata: { name: "explicit-native-lab-fixture" },
  async resolveBooleanEvaluation(key, value) { return { value: ["ui.lab", "ui.home", "ui.passenger-desk", "ui.workspace-admin"].includes(key) ? true : value, reason: "STATIC" }; },
};

export async function nativeDeskFixture(t: { after: (callback: () => Promise<void>) => void }, additional: {username:string;role:"airport-agent"|"observer";capabilities?:string[]}[] = [], provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = rolloutProvider) {
  const lab = await productLab(); t.after(() => lab.dispose());
  const account = identityCommand(lab.databasePath, "create", employee);
  assert.equal(account.status, 0, account.stderr);
  const actorId = JSON.parse(account.stdout).actorId as string;
  assert.equal(identityCommand(lab.databasePath, "assign-operator").status, 0);
  const accounts=additional.map(input=>{const value={...employee,username:input.username,email:input.username+"@example.invalid"};const created=identityCommand(lab.databasePath,"create",value,input.username);assert.equal(created.status,0,created.stderr);return {...input,actorId:JSON.parse(created.stdout).actorId as string,value};});
  const configurationPath = join(lab.directory, "native-home.json");
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: true, enabled: true } }));
  const client = new ProductClient(await lab.start({ productPlatform: { configurationPath, rolloutProvider: provider } }));
  assert.equal((await client.login()).status, 200);
  const headers = { "X-CSRF-Token": (await client.session()).body.csrfToken };
  const tenant = await client.request(platform + "/tenants", { name: "Native05 operating customer" }, { headers });
  assert.equal(tenant.status, 201, JSON.stringify(tenant.body));
  const workspace = await client.request(platform + "/tenants/" + tenant.body.id + "/workspaces", {
    name: "Native05 nonpublic operating lab", mode: "demo", airlines: ["LAB"], stations: ["JFK", "ATL", "BOS", "ORD", "LAX"],
  }, { headers });
  assert.equal(workspace.status, 201, JSON.stringify(workspace.body));
  const grant = await client.request(platform + "/workspaces/" + workspace.body.id + "/grants", {
    actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK", "ATL", "BOS", "ORD", "LAX"],
  }, { headers });
  assert.equal(grant.status, 201, JSON.stringify(grant.body));
  const grants = await client.request(platform + "/workspaces/" + workspace.body.id + "/grants");
  assert.equal(grants.status, 200);
  assert.equal(grants.body.grants.find((entry: { actorId: string }) => entry.actorId === actorId).role, "facilitator");
  assert.equal((await client.request("/api/v1/platform/context")).status, 401, "Named setup does not create a demo credential.");
  for(const account of accounts){assert.equal((await client.request(platform+"/tenants/"+tenant.body.id+"/memberships",{actorId:account.actorId,role:"member"},{headers})).status,201);assert.equal((await client.request(platform+"/workspaces/"+workspace.body.id+"/grants",{actorId:account.actorId,role:account.role,airlines:["LAB"],stations:["JFK","ATL","BOS","ORD","LAX"],...(account.capabilities?{capabilities:account.capabilities}:{})},{headers})).status,201);}
  return { lab, client, headers, actorId, accounts, workspaceId: workspace.body.id as string, tenantId: tenant.body.id as string, configurationPath };
}
