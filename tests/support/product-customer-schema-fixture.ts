import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { employee, identityCommand, ProductClient, productLab } from "./product-identity.js";
import { sourceProfile, sourceProvider } from "./source-lab.js";
import { testOrigin } from "../api/helpers.js";
import type { ProductPlatformConfig } from "../../apps/service/src/product-platform.js";
import type { IntegrationProfile } from "../../apps/service/src/integrations/runtime.js";

const platform = "/api/v1/app/operations/platform";
export const schemaRollout: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
  metadata: { name: "explicit-native-schema-fixture" }, runsOn: "server",
  async resolveBooleanEvaluation(key, value) { return { value: ["ui.customer-fields", "ui.sources", "ui.workspace-admin"].includes(key) ? true : value, reason: "STATIC" }; },
  async resolveStringEvaluation(_key, value) { return { value }; },
  async resolveNumberEvaluation(_key, value) { return { value }; },
  async resolveObjectEvaluation(_key, value) { return { value }; },
};

/** Hold the external rollout decision after the route has captured its schema context and body. */
export function heldSchemaRollout(t: { after(callback: () => Promise<void>): void }) {
  let pending: { skip: number; reached: () => void; waiting: Promise<void> } | undefined;
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    ...schemaRollout,
    async resolveBooleanEvaluation(key, value, context, options) {
      if (key === "ui.customer-fields" && pending) {
        if (pending.skip > 0) pending.skip--;
        else { const held = pending; pending = undefined; held.reached(); await held.waiting; }
      }
      return schemaRollout.resolveBooleanEvaluation(key, value, context, options);
    },
  };
  return {
    provider,
    afterBody() {
      let reached!: () => void, release!: () => void;
      const started = new Promise<void>(resolve => { reached = resolve; });
      const waiting = new Promise<void>(resolve => { release = resolve; });
      pending = { skip: 1, reached, waiting };
      t.after(async () => { release(); });
      return { started, release };
    },
  };
}

/** Public effect evidence omits cookies and authentication responses. */
class SchemaEvidenceClient extends ProductClient {
  constructor(base: string, private readonly evidence: string) { super(base); }
  override async request(path: string, input?: unknown, extra: RequestInit = {}) {
    const result = await super.request(path, input, extra);
    if (path.startsWith("/api/v1/app/operations/") || path === "/api/v1/app/bootstrap") {
      await appendFile(join(this.evidence, "http.jsonl"), JSON.stringify({ method: extra.method ?? (input === undefined ? "GET" : "POST"), path, submitted: input ?? null, status: result.status, returned: result.body }) + "\n");
    }
    return result;
  }
}

/** A canonical named actor and independent HTTP provider, with private ephemeral stores. */
export async function nativeCustomerSchemaFixture(t: { after(callback: () => Promise<void>): void }, options: {
  stations?: string[]; rollout?: ProductPlatformConfig["rolloutProvider"]; memberAdministrator?: boolean; capabilities?: IntegrationProfile["capabilities"];
  start?: (databasePath: string, profile: IntegrationProfile) => Promise<{ base: string; stop(): Promise<void> }>;
} = {}) {
  const evidence = join(".scratch/schema11/http", randomUUID());
  await mkdir(evidence, { recursive: true });
  const provider = await sourceProvider();
  t.after(async () => { await writeFile(join(evidence, "provider.json"), JSON.stringify(await provider.control())); await provider.dispose(); });
  const lab = await productLab();
  let launched: { stop(): Promise<void> } | undefined;
  t.after(async () => { await launched?.stop(); await lab.dispose(); });
  const created = identityCommand(lab.databasePath, "create", employee);
  assert.equal(created.status, 0, created.stderr);
  const actorId = JSON.parse(created.stdout).actorId as string;
  assert.equal(identityCommand(lab.databasePath, "assign-operator").status, 0);
  const schemaMember = { username: "schema.publisher", email: "publisher@example.invalid", name: "Synthetic Schema Publisher", password: "Synthetic-schema-publisher-password-2026" };
  const memberCreated = options.memberAdministrator ? identityCommand(lab.databasePath, "create", schemaMember, schemaMember.username) : undefined;
  if (memberCreated) assert.equal(memberCreated.status, 0, memberCreated.stderr);
  const memberActorId = memberCreated ? JSON.parse(memberCreated.stdout).actorId as string : undefined;
  const stations = options.stations ?? ["JFK"];
  const profile = sourceProfile(provider.base, { capabilities: options.capabilities ?? ["flight.read"], stations });
  let base: string;
  if (options.start) { const process = await options.start(lab.databasePath, profile); launched = process; base = process.base; }
  else base = await lab.start({ integrationProfiles: [profile], productPlatform: { rolloutProvider: options.rollout ?? schemaRollout } });
  const client = new SchemaEvidenceClient(base, evidence);
  assert.equal((await client.login()).status, 200);
  const headers = { "X-CSRF-Token": (await client.session()).body.csrfToken };
  const tenant = await client.request(`${platform}/tenants`, { name: "Synthetic schema customer" }, { headers });
  assert.equal(tenant.status, 201, JSON.stringify(tenant.body));
  const tenantId = tenant.body.id as string;
  const workspace = await client.request(`${platform}/tenants/${tenantId}/workspaces`, { name: "Synthetic schema administration", mode: "connected", airlines: ["LAB"], stations }, { headers });
  assert.equal(workspace.status, 201, JSON.stringify(workspace.body));
  const workspaceId = workspace.body.id as string;
  const sourceRoot = `${platform}/workspaces/${workspaceId}`;
  const grant = await client.request(`${sourceRoot}/grants`, { actorId, role: "administrator", airlines: ["LAB"], stations, capabilities: ["flight.read"] }, { headers });
  assert.equal(grant.status, 201, JSON.stringify(grant.body));
  assert.equal((await client.request("/api/v1/app/bootstrap")).status, 200);
  const connection = await client.request(`${sourceRoot}/connections`, { profileId: profile.id }, { headers });
  assert.equal(connection.status, 201, JSON.stringify(connection.body));
  assert.equal((await client.request(`${sourceRoot}/connections/${connection.body.id}/sync`, {}, { headers })).status, 200);
  const activation = await client.request(`${sourceRoot}/connections/${connection.body.id}/activate`, {}, { headers });
  assert.equal(activation.status, 200, JSON.stringify(activation.body));
  assert.ok(activation.body.snapshot.records.some((record: { kind: string }) => record.kind === "flightLeg"));
  assert.deepEqual((await provider.control()).effects, []);
  assert.equal((await client.request("/api/v1/platform/context")).status, 401);
  let member;
  if (memberActorId) {
    assert.equal((await client.request(`${platform}/tenants/${tenantId}/memberships`, { actorId: memberActorId, role: "member" }, { headers })).status, 201);
    assert.equal((await client.request(`${sourceRoot}/grants`, { actorId: memberActorId, role: "administrator", airlines: ["LAB"], stations, capabilities: ["flight.read"] }, { headers })).status, 201);
    const memberClient = new SchemaEvidenceClient(base, evidence);
    assert.equal((await memberClient.login(schemaMember.username, schemaMember.password)).status, 200);
    member = { client: memberClient, actorId: memberActorId, headers: { "X-CSRF-Token": (await memberClient.session()).body.csrfToken } };
  }
  await writeFile(join(evidence, "context.json"), JSON.stringify({ realm: "product", actorId, tenantId, workspaceId, namespace: profile.namespace, sourceGeneration: activation.body.snapshot.generation }));
  return { ...provider, lab, client, headers, workspaceId, tenantId, actorId, profile, sourceRoot, root: `${sourceRoot}/customer-schema`, evidence, connection: connection.body, snapshot: activation.body.snapshot, origin: testOrigin, member };
}
