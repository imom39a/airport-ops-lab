import { Store } from "../../apps/service/src/store.js";
import { Tenancy } from "../../apps/service/src/tenancy.js";
import { ProductIdentity } from "../../apps/service/src/product-identity.js";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { employee, identityCommand, ProductClient, productLab, productSecret } from "./product-identity.js";
import { labRolloutProvider } from "./product-desk-fixture.js";
import { testOrigin } from "../api/helpers.js";
import { modelFixture, agentCommand, adminConstraints } from "./administration-agent-fixture.js";
import { ADMINISTRATION_PERMISSIONS } from "../../apps/service/src/agents/administration-profile.js";
import { gateTaskPermissions, gateTaskConstraints } from "./agent-gate-fixture.js";
import type { ServiceConfig } from "../../apps/service/src/service.js";
export const operationsPath = "/api/v1/app/operations";
const stations = ["JFK", "BOS", "ORD", "ATL"];
export async function ltmEnvironmentFixture(t: { after(callback: () => Promise<void>): void }, options: Partial<ServiceConfig> = {}, enableGate = false, foreignTenant = false, externalStart?: false | ((lab: {directory:string;databasePath:string}) => Promise<string>), manifestOptions: Record<string, unknown> = {}, fixtureOptions: { operator?: boolean } = {}) {
  const releases = new Set<() => void>();
  const lab = await productLab(); t.after(async () => { for (const release of releases) release(); await lab.dispose(); });
  const accounts = [
    { name: "administrator", role: "administrator", participation: undefined, tenantRole: "tenant-admin" },
    { name: "facilitator", role: "facilitator", participation: "facilitator", tenantRole: "member" },
    { name: "desk", role: "airport-agent", participation: "airport-agent", tenantRole: "member" },
    { name: "observer", role: "observer", participation: "observer", tenantRole: "member" },
    { name: "member", role: "airport-agent", participation: undefined, tenantRole: "member" },
  ].map(input => {
    const username = `ltm.${input.name}`, created = identityCommand(lab.databasePath, "create", { ...employee, username, email: `${input.name}@example.invalid` }, username);
    assert.equal(created.status, 0, created.stderr);
    return { ...input, username, actorId: JSON.parse(created.stdout).actorId as string };
  });
  const manifest = { version: 1, key: "ltm-environment-fixture", carrier: "LTM", profile: "ltm-domestic-adults-v1", referenceTime: "2026-10-04T12:00:00.000Z", seed: 42, ...manifestOptions,
    employees: accounts.map(account => ({ username: account.username, actorId: account.actorId, expectedRevision: 1, tenantRole: account.tenantRole,
      workspaces: ["operations", "scenarios"].map(environment => ({ environment, role: account.role, airlines: ["LTM"], stations, ...(account.participation ? { participation: account.participation } : {}) })) })) };
  function provision(action: string, digest?: string, selectedManifest: unknown = manifest) {
    return spawnSync(process.execPath, ["--import", "tsx", "scripts/provision-ltm.ts", action, ...(digest ? ["--digest", digest] : [])], { encoding: "utf8", input: JSON.stringify(selectedManifest),
      env: { ...process.env, OPS_DATABASE_PATH: lab.databasePath, OPS_ORIGIN: testOrigin, OPS_PRODUCT_AUTH_ENABLED: "true", OPS_AUTH_SECRET: productSecret } });
  }
  const plan = provision("plan"); assert.equal(plan.status, 0, plan.stderr);
  const applied = provision("apply", JSON.parse(plan.stdout).digest); assert.equal(applied.status, 0, applied.stderr);
  const resources = JSON.parse(applied.stdout);
  if(foreignTenant){
    const username="ltm.foreign",created=identityCommand(lab.databasePath,"create",{...employee,username,email:"foreign@example.invalid"},username);assert.equal(created.status,0,created.stderr);
    const account={name:"foreign",role:"airport-agent",participation:"airport-agent",tenantRole:"member",username,actorId:JSON.parse(created.stdout).actorId as string};accounts.push(account);
    const store=new Store(lab.databasePath);
    try{
      const identity=await ProductIdentity.create(store,{secret:productSecret},testOrigin),tenancy=new Tenancy(store,Date.now,{mode:"shared"},actorId=>identity.actorExists(actorId));
      const bootstrap={actor_id:account.actorId,staff:1};
      const tenant=tenancy.createTenant(bootstrap,{name:"Other synthetic tenant",administratorActorId:account.actorId});
      const workspace=tenancy.createWorkspace(tenant.id,bootstrap,{name:"Foreign operation",mode:"demo",airlines:["LTM"],stations});
      tenancy.setGrant(workspace.id,bootstrap,{actorId:account.actorId,role:"airport-agent",airlines:["LTM"],stations});
    }finally{store.close();}
  }
  let operatorInstallationId: string | undefined;
  // Optional independent platform operator belongs only to test setup, outside the pilot roster.
  if (fixtureOptions.operator) {
    const username="ltm.operator",created=identityCommand(lab.databasePath,"create",{...employee,username,email:"operator@example.invalid"},username);assert.equal(created.status,0,created.stderr);
    assert.equal(identityCommand(lab.databasePath,"assign-operator",undefined,username).status,0);
    accounts.push({name:"operator",role:"administrator",participation:undefined,tenantRole:"member",username,actorId:JSON.parse(created.stdout).actorId as string});
    const authorityTarget={kind:"platform"};
    const granted=agentCommand(lab.databasePath,"grant",{authorityTarget,profileIds:["administration.v1"],delegablePermissions:ADMINISTRATION_PERMISSIONS,domainConstraints:adminConstraints,expectedRevision:0},username);assert.equal(granted.status,0,granted.stderr);
    const installed=agentCommand(lab.databasePath,"install",{authorityTarget,profileId:"administration.v1",enabled:true,permissions:ADMINISTRATION_PERMISSIONS,domainConstraints:adminConstraints,expectedInstallationRevision:0,expectedGrantRevision:0},username);assert.equal(installed.status,0,installed.stderr);operatorInstallationId=JSON.parse(installed.stdout).installationId;

  }
  const administrator = accounts[0]!;
  const target = { kind: "tenant", tenantId: resources.tenantId };
  const granted = agentCommand(lab.databasePath, "grant", { authorityTarget: target, profileIds: ["administration.v1"], delegablePermissions: ADMINISTRATION_PERMISSIONS, domainConstraints: adminConstraints, expectedRevision: 0 }, administrator.username);
  assert.equal(granted.status, 0, granted.stderr);
  const installed = agentCommand(lab.databasePath, "install", { authorityTarget: target, profileId: "administration.v1", enabled: true, permissions: ADMINISTRATION_PERMISSIONS, domainConstraints: adminConstraints, expectedInstallationRevision: 0, expectedGrantRevision: 0 }, administrator.username);
  assert.equal(installed.status, 0, installed.stderr);
  if (enableGate) {
    const target={kind:"workspace",tenantId:resources.tenantId,workspaceId:resources.workspaces.operations.workspaceId};
    const setup=agentCommand(lab.databasePath,"grant",{authorityTarget:target,profileIds:["gate-operations.v1"],delegablePermissions:gateTaskPermissions,domainConstraints:gateTaskConstraints,expectedRevision:0},"ltm.administrator");assert.equal(setup.status,0,setup.stderr);
  }
  const model = await modelFixture(); t.after(() => model.close());
  const configurationPath = join(lab.directory, "platform.json");
  await writeFile(configurationPath, JSON.stringify(Object.fromEntries(["home", "passengerDesk", "gate", "lab", "stationBoard", "customerFields", "workspaceAdmin", "agentWork"].map(name => [name, { available: true, enabled: true }]))));
  let barrier: { actorId: string; key?: string; skip: number; reached(): void; wait: Promise<void> } | undefined;
  const evaluations: { key: string; actorId?: string; blocked: boolean }[] = [], rollouts = new Map<string, boolean>();
  const provider = { ...labRolloutProvider, async resolveBooleanEvaluation(key: string, value: boolean, context?: {targetingKey?: string}) {
    const evaluation = { key, actorId: context?.targetingKey, blocked: false }; evaluations.push(evaluation);
    if (barrier && context?.targetingKey === barrier.actorId && (!barrier.key || barrier.key === key)) {
      if (barrier.skip) barrier.skip--;
      else { const held = barrier; barrier = undefined; evaluation.blocked = true; held.reached(); await held.wait; }
    }
    return { value: rollouts.get(key) ?? (key.startsWith("ui.") ? true : value), reason: "STATIC" };
  } };
  // false retains the genuinely provisioned inventory before its first service start.
  const serviceOptions = { legacyAdministrationTestMode: false, ...(enableGate ? {agentRuntime:{}} : {}), administrationAgentModel: model, productPlatform: { configurationPath, rolloutProvider: provider }, ...options };
  const base = externalStart === false ? "" : externalStart ? await externalStart(lab) : await lab.start(serviceOptions);
  const clients = new Map<string, { client: ProductClient; headers: {"X-CSRF-Token": string}; actorId: string }>();
  async function client(name: string) {
    if (clients.has(name)) return clients.get(name)!;
    const account = accounts.find(account => account.name === name)!;
    const client = new ProductClient(base); assert.equal((await client.login(account.username)).status, 200);
    const result = { client, headers: { "X-CSRF-Token": (await client.session()).body.csrfToken }, actorId: account.actorId }; clients.set(name, result); return result;
  }
  return { lab, resources, accounts, client, manifest, model, serviceOptions, operatorInstallationId, provision, evaluations, setRollout(key: string, value: boolean) { rollouts.set(key, value); }, planDigest:JSON.parse(plan.stdout).digest as string, async restart(){await lab.stop();const next=await lab.start(serviceOptions);for(const saved of clients.values())saved.client.base=next;return next;}, hold(actorId: string, options: { key?: string; skip?: number } = {}) {
    assert.ok(Number.isSafeInteger(options.skip ?? 0) && (options.skip ?? 0) >= 0);
    let reached!: () => void, release!: () => void;
    const started = new Promise<void>(resolve => { reached = resolve; }), wait = new Promise<void>(resolve => { release = resolve; });
    releases.add(release);
    barrier = { actorId, key: options.key, skip: options.skip ?? 0, reached, wait }; return { started, release };
  }, installationId: JSON.parse(installed.stdout).installationId as string };
}
