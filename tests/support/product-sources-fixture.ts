import assert from "node:assert/strict";
import { employee, identityCommand, ProductClient, productLab } from "./product-identity.js";
import { sourceProfile, sourceProvider } from "./source-lab.js";
import type { IntegrationProfile } from "../../apps/service/src/integrations/runtime.js";
import type { ProductPlatformConfig } from "../../apps/service/src/product-platform.js";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { testOrigin } from "../api/helpers.js";

/** Retain actual public request/response bytes; assertions still use the public result. */
class SourcesEvidenceClient extends ProductClient {
  constructor(base: string, private readonly evidence: string) { super(base); }
  override async request(path: string, input?: unknown, extra: RequestInit = {}) {
    const method = extra.method ?? (input === undefined ? "GET" : "POST"), encoded = input === undefined ? undefined : JSON.stringify(input);
    const response = await fetch(this.base + path, { ...extra, method, headers: { Origin: testOrigin, Cookie: this.cookie, "Content-Type": "application/json", ...extra.headers }, body: encoded });
    const raw = await response.text();
    const jar = new Map(this.cookie.split(";").map(value => value.trim()).filter(Boolean).map(value => [value.slice(0, value.indexOf("=")), value]));
    for (const header of response.headers.getSetCookie()) { const pair = header.split(";")[0]!; jar.set(pair.slice(0, pair.indexOf("=")), pair); }
    this.cookie = [...jar.values()].join("; ");
    await appendFile(join(this.evidence, "http.jsonl"), JSON.stringify({ method, path, submitted: encoded ?? null, status: response.status, returned: raw }) + "\n");
    return { status: response.status, body: JSON.parse(raw), headers: response.headers };
  }
}

export const sourcePlatform = "/api/v1/app/operations/platform";
export const sourcesRollout: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
  metadata: { name: "explicit-native-sources-fixture" }, runsOn: "server",
  async resolveBooleanEvaluation(key, value) { return { value: ["ui.sources", "ui.workspace-admin"].includes(key) ? true : value, reason: "STATIC" }; },
  async resolveStringEvaluation(_key, value) { return { value }; },
  async resolveNumberEvaluation(_key, value) { return { value }; },
  async resolveObjectEvaluation(_key, value) { return { value }; },
};

/** Actual native workspace provisioning and a separate HTTP source. No demo credential. */
export async function nativeSourcesFixture(t: { after(callback: () => Promise<void>): void }, options: {
  profiles?: (base: string) => IntegrationProfile[];
  now?: () => number;
  rollout?: NonNullable<ProductPlatformConfig["rolloutProvider"]>;
  accounts?: { username: string; role: "observer" | "airport-agent"; capabilities: string[] }[];
} = {}) {
  const evidence = join(".scratch/sources09/http", randomUUID()); await mkdir(evidence, { recursive: true });
  const provider = await sourceProvider(); t.after(async () => { await writeFile(join(evidence, "provider.json"), JSON.stringify(await provider.control())); await provider.dispose(); });
  const lab = await productLab(); t.after(() => lab.dispose());
  const created = identityCommand(lab.databasePath, "create", employee);
  assert.equal(created.status, 0, created.stderr);
  const actorId = JSON.parse(created.stdout).actorId as string;
  assert.equal(identityCommand(lab.databasePath, "assign-operator").status, 0);
  const accounts = (options.accounts ?? []).map(account => {
    const value = { ...employee, username: account.username, email: account.username + "@example.invalid" };
    const result = identityCommand(lab.databasePath, "create", value, account.username); assert.equal(result.status, 0, result.stderr);
    return { ...account, value, actorId: JSON.parse(result.stdout).actorId as string };
  });
  const profiles = options.profiles?.(provider.base) ?? [sourceProfile(provider.base)];
  const client = new SourcesEvidenceClient(await lab.start({ integrationProfiles: profiles, now: options.now, productPlatform: { rolloutProvider: options.rollout ?? sourcesRollout } }), evidence);
  assert.equal((await client.login()).status, 200);
  const headers = { "X-CSRF-Token": (await client.session()).body.csrfToken };
  const tenant = await client.request(sourcePlatform + "/tenants", { name: "Synthetic Sources09 customer" }, { headers });
  assert.equal(tenant.status, 201, JSON.stringify(tenant.body));
  const workspace = await client.request(sourcePlatform + "/tenants/" + tenant.body.id + "/workspaces", { name: "Synthetic Sources09 connected desk", mode: "connected", airlines: ["LAB"], stations: ["JFK"] }, { headers });
  assert.equal(workspace.status, 201, JSON.stringify(workspace.body));
  const workspaceId = workspace.body.id as string, tenantId = tenant.body.id as string;
  const grant = await client.request(sourcePlatform + "/workspaces/" + workspaceId + "/grants", { actorId, role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities: [...new Set(profiles.flatMap(profile => profile.capabilities))] }, { headers });
  assert.equal(grant.status, 201, JSON.stringify(grant.body));
  for (const account of accounts) {
    assert.equal((await client.request(`${sourcePlatform}/tenants/${tenantId}/memberships`, { actorId: account.actorId, role: "member" }, { headers })).status, 201);
    assert.equal((await client.request(`${sourcePlatform}/workspaces/${workspaceId}/grants`, { actorId: account.actorId, role: account.role, airlines: ["LAB"], stations: ["JFK"], capabilities: account.capabilities }, { headers })).status, 201);
  }
  assert.equal((await client.request("/api/v1/app/bootstrap")).status, 200);
  assert.equal((await client.request("/api/v1/platform/context")).status, 401);
  const inspection = await provider.control();
  assert.ok(inspection.records.length > 0, "The actual independent provider contains synthetic records.");
  assert.deepEqual(inspection.effects, []);
  await writeFile(join(evidence, "context.json"), JSON.stringify({ actorId, tenantId, workspaceId, realm: "named", credentialReference: headers["X-CSRF-Token"] }));
  return { ...provider, lab, client, headers, workspaceId, tenantId, actorId, profiles, accounts, evidence, root: sourcePlatform + "/workspaces/" + workspaceId };
}
