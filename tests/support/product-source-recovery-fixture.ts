import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sourceSnapshotSchema } from "@airline/contracts";
import { employee, identityCommand, ProductClient, productLab } from "./product-identity.js";
import { sourcePlatform, sourcesRollout } from "./product-sources-fixture.js";
import { sourceProfile, sourceProvider } from "./source-lab.js";
import { sourceWireRecorder } from "./source-wire-recorder.js";
import type { IntegrationProfile } from "../../apps/service/src/integrations/runtime.js";
import type { ProductPlatformConfig } from "../../apps/service/src/product-platform.js";

export const sourceFlightExternalId = "LAB102-2026-10-04-JFK-LAX";
const agent = { ...employee, username: "source.originals", email: "source.originals@example.invalid", name: "Synthetic Source Operator" };
const capabilities = ["flight.read", "flight.setGate", "operation.lookup"];

/** Real Native provisioning, a bounded operating grant and separate provider effects. */
export async function nativeSourceRecoveryFixture(t: { after(callback: () => Promise<void>): void }, options: {
  profile?: Partial<IntegrationProfile>;
  now?: () => number;
  rollout?: NonNullable<ProductPlatformConfig["rolloutProvider"]>;
  evidenceName?: string;
  start?: (databasePath: string, profile: IntegrationProfile) => Promise<{ base: string; stop(): Promise<void> }>;
} = {}) {
  const provider = await sourceProvider();
  const wire = await sourceWireRecorder(provider.base);
  const lab = await productLab();
  const evidenceRoot = process.env.OPS_SOURCE_RECOVERY_EVIDENCE;
  if (options.evidenceName) assert.match(options.evidenceName, /^[a-z0-9-]{1,80}$/);
  const evidence = evidenceRoot && (options.evidenceName ? join(evidenceRoot, options.evidenceName) : evidenceRoot);
  const facts: Record<string, unknown> = {};
  let launchedProcess: { stop(): Promise<void> } | undefined;
  t.after(async () => {
    try {
      if (evidence) {
        await mkdir(evidence, { recursive: true });
        await writeFile(join(evidence, "public-facts.json"), JSON.stringify({ ...facts, wire: wire.requests, provider: await provider.control() }, null, 2) + "\n");
      }
    } finally {
      await launchedProcess?.stop();
      await lab.dispose();
      await wire.close();
      await provider.dispose();
    }
  });
  const adminCreated = identityCommand(lab.databasePath, "create", employee);
  assert.equal(adminCreated.status, 0, "The canonical Native administrator is provisioned.");
  const adminActorId: string = JSON.parse(adminCreated.stdout).actorId;
  assert.equal(identityCommand(lab.databasePath, "assign-operator").status, 0);
  const agentCreated = identityCommand(lab.databasePath, "create", agent, agent.username);
  assert.equal(agentCreated.status, 0, "The separate Native airport agent is provisioned.");
  const actorId: string = JSON.parse(agentCreated.stdout).actorId;
  const profile = sourceProfile(wire.base, options.profile);
  let base: string;
  if (options.start) {
    const launched = await options.start(lab.databasePath, profile);
    launchedProcess = launched;
    base = launched.base;
  } else base = await lab.start({ integrationProfiles: [profile], now: options.now, productPlatform: { rolloutProvider: options.rollout ?? sourcesRollout } });
  const admin = new ProductClient(base);
  assert.equal((await admin.login()).status, 200);
  const adminHeaders = { "X-CSRF-Token": (await admin.session()).body.csrfToken };
  const tenant = await admin.request(sourcePlatform + "/tenants", { name: "Synthetic Source10 airline" }, { headers: adminHeaders });
  assert.equal(tenant.status, 201);
  const tenantId: string = tenant.body.id;
  const workspace = await admin.request(`${sourcePlatform}/tenants/${tenantId}/workspaces`, {
    name: "Synthetic Source10 connected desk", mode: "connected", airlines: ["LAB"], stations: ["JFK"],
  }, { headers: adminHeaders });
  assert.equal(workspace.status, 201);
  const workspaceId: string = workspace.body.id;
  const root = `${sourcePlatform}/workspaces/${workspaceId}`;
  assert.equal((await admin.request(root + "/grants", { actorId: adminActorId, role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities }, { headers: adminHeaders })).status, 201);
  assert.equal((await admin.request(`${sourcePlatform}/tenants/${tenantId}/memberships`, { actorId, role: "member" }, { headers: adminHeaders })).status, 201);
  assert.equal((await admin.request(root + "/grants", { actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities }, { headers: adminHeaders })).status, 201);
  const created = await admin.request(root + "/connections", { profileId: profile.id }, { headers: adminHeaders });
  assert.equal(created.status, 201);
  const connectionId: string = created.body.id;
  const connection = root + "/connections/" + connectionId;
  assert.equal((await admin.request(connection + "/test", {}, { headers: adminHeaders })).status, 200);
  assert.equal((await admin.request(connection + "/sync", {}, { headers: adminHeaders })).status, 200);
  assert.equal((await admin.request(connection + "/activate", {}, { headers: adminHeaders })).status, 200);
  const client = new ProductClient(base);
  assert.equal((await client.login(agent.username, agent.password)).status, 200);
  const headers = { "X-CSRF-Token": (await client.session()).body.csrfToken };
  const module = await client.request(`/api/v1/app/workspaces/${workspaceId}/modules/sources`);
  assert.equal(module.status, 200);
  assert.equal(module.body.module.status, "ready");
  assert.equal(module.body.workspace.role, "airport-agent");
  assert.deepEqual(module.body.workspace.capabilities, capabilities);
  assert.equal((await client.request("/api/v1/platform/context")).status, 401, "Native grants never create a Legacy staff session.");
  const current = await client.request(root + "/snapshot");
  assert.equal(current.status, 200);
  const snapshot = sourceSnapshotSchema.parse(current.body);
  assert.equal(snapshot.canOperate, true);
  const flight = snapshot.records.find(record => record.kind === "flightLeg" && record.externalId === sourceFlightExternalId);
  assert.ok(flight, "The explicit dated flight exists in the actual authorized source snapshot.");
  const owner = snapshot.bindings.find(binding => binding.capability === "flight.setGate" && binding.airline === "LAB" && binding.station === "JFK");
  assert.ok(owner?.ready && owner.available && !owner.dispatchPaused);
  assert.equal(owner.connectionId, connectionId);
  assert.equal(owner.namespace, "controlled-account");
  assert.equal(owner.installation.namespace, "controlled-account");
  assert.equal(owner.health.state, "healthy");
  assert.deepEqual((await provider.control()).effects, []);
  facts.prerequisites = { actorId, adminActorId, tenantId, workspaceId, connectionId, role: module.body.workspace.role,
    capabilities, namespace: owner.namespace, installation: owner.installation, generation: snapshot.generation,
    recordId: flight.id, externalId: flight.externalId, sourceRevision: flight.provenance.sourceRevision,
    nativeModuleStatus: module.body.module.status, nativeSnapshotStatus: current.status, legacyContextStatus: 401 };
  return { lab, provider, wire, client, headers, admin, adminHeaders, root, actorId, tenantId, workspaceId, connectionId, snapshot, flight, facts, profile };
}
