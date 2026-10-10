import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createService, type ServiceConfig } from "../../apps/service/src/service.js";
import { hashStaffPassword, HttpError } from "../../apps/service/src/auth.js";
import { identityCommand, ProductClient, productSecret } from "./product-identity.js";
import { LabClient, testOrigin, testPassword } from "../api/helpers.js";
import type { Store } from "../../apps/service/src/store.js";
import type { AgentAuthorizationProfile } from "../../apps/service/src/agents/authorization.js";
import type { AgentDomainConstraints, AgentTaskScope } from "@airline/contracts";

function strictObject(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key)))
    throw new HttpError(400, "TEST_CODEC_INVALID", "Use the strict compiled synthetic codec.");
  return value as Record<string, unknown>;
}
function resourceId(value: unknown): string {
  if (typeof value !== "string" || !value.length || value.length > 80) throw new HttpError(400, "TEST_CODEC_INVALID", "Use a bounded synthetic resource identity.");
  return value;
}
function resourceScope(value: AgentTaskScope) {
  strictObject(value, ["scopeTypeId", "scopeVersion", "payload"]);
  if (value.scopeTypeId !== "test.resource" || value.scopeVersion !== 1) throw new HttpError(400, "TEST_CODEC_INVALID", "Use synthetic resource scope version 1.");
  const payload = strictObject(value.payload, ["resourceId"]);
  return { scopeTypeId: "test.resource", scopeVersion: 1, payload: { resourceId: resourceId(payload.resourceId) } };
}
function constraints(value: AgentDomainConstraints): { constraintTypeId: "foundation.none"; constraintVersion: 1; payload: {} } | { constraintTypeId: "test.resources"; constraintVersion: 1; payload: { resourceIds: string[] } } {
  strictObject(value, ["constraintTypeId", "constraintVersion", "payload"]);
  if (value.constraintVersion !== 1) throw new HttpError(400, "TEST_CODEC_INVALID", "Use synthetic constraint version 1.");
  if (value.constraintTypeId === "foundation.none") {
    strictObject(value.payload, []); return { constraintTypeId: "foundation.none", constraintVersion: 1, payload: {} };
  }
  if (value.constraintTypeId !== "test.resources") throw new HttpError(400, "TEST_CODEC_INVALID", "Use a registered synthetic constraint.");
  const payload = strictObject(value.payload, ["resourceIds"]);
  if (!Array.isArray(payload.resourceIds) || !payload.resourceIds.length || payload.resourceIds.length > 8) throw new HttpError(400, "TEST_CODEC_INVALID", "Use bounded synthetic resource constraints.");
  return { constraintTypeId: "test.resources", constraintVersion: 1, payload: { resourceIds: payload.resourceIds.map(resourceId) } };
}
export const unrestrictedAgentConstraints: AgentDomainConstraints = { constraintTypeId: "foundation.none", constraintVersion: 1, payload: {} };
export const testAgentProfile: AgentAuthorizationProfile = {
  descriptor: {
    contractVersion: 1, profileId: "test.auth.v1", profileVersion: 1,
    label: "Synthetic authorization proof", domainId: "test.authorization",
    authorityTargetKinds: ["platform", "tenant", "workspace"], executable: true, admitAuthorization: true,
    permissions: ["ai.context.read", "ai.tasks.create", "ai.tasks.delegate", "ai.tasks.read", "ai.tasks.review", "ai.tasks.approve", "ai.tasks.share", "ai.tasks.takeover"],
    allowedEffects: ["test.setConfigurationMarker"],
  },
  parseScope(scope) { return resourceScope(scope); },
  parseConstraints(value) { return constraints(value); },
  containsConstraints(parent, child) {
    const ceiling = constraints(parent), requested = constraints(child);
    if (ceiling.constraintTypeId === "foundation.none") return true;
    return requested.constraintTypeId === "test.resources" && requested.payload.resourceIds.every(id => ceiling.payload.resourceIds.includes(id));
  },
  authorize(context) {
    const scope = resourceScope(context.scope), admitted = constraints(context.domainConstraints);
    if (admitted.constraintTypeId === "test.resources" && !admitted.payload.resourceIds.includes(scope.payload.resourceId))
      throw new HttpError(403, "TEST_RESOURCE_DENIED", "This synthetic resource is outside the delegation.");
    if (context.authorityTarget.kind === "workspace" && (!context.nativeAccess?.capabilities?.includes("flight.read") || context.mode === "resolve" && !context.nativeAccess.canOperate))
      throw new HttpError(403, "TEST_NATIVE_AUTHORITY_DENIED", "Current native capability and effect authority are required.");
    return true;
  },
};

export const agentEmployees = {
  manager: { username: "agent.manager", email: "agent-manager@example.invalid", name: "Synthetic AI Setup Manager", password: "Synthetic-agent-manager-password-2026" },
  owner: { username: "agent.owner", email: "agent-owner@example.invalid", name: "Synthetic AI Task Owner", password: "Synthetic-agent-owner-password-2026" },
  other: { username: "agent.other", email: "agent-other@example.invalid", name: "Synthetic Other Employee", password: "Synthetic-agent-other-password-2026" },
};
export type AgentEmployeeKey = keyof typeof agentEmployees;

/** Real product authentication and SQLite, with only registered domain IO controlled. */
export async function agentAuthLab(configuration: Partial<ServiceConfig> = {}) {
  const directory = await mkdtemp(join(tmpdir(), "airline-agent-auth-"));
  const databasePath = join(directory, "operations.sqlite");
  const configurationPath = join(directory, "agent-platform.json");
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: true, enabled: true } }));
  const actorIds = {} as Record<AgentEmployeeKey, string>;
  for (const key of Object.keys(agentEmployees) as AgentEmployeeKey[]) {
    const account = agentEmployees[key];
    const created = identityCommand(databasePath, "create", account, account.username);
    assert.equal(created.status, 0, created.stderr);
    actorIds[key] = JSON.parse(created.stdout).actorId;
  }
  const assigned = identityCommand(databasePath, "assign-operator", undefined, agentEmployees.manager.username);
  assert.equal(assigned.status, 0, assigned.stderr);
  let service: Awaited<ReturnType<typeof createService>> | undefined;
  let base = "";
  return {
    directory, databasePath, actorIds,
    get service() { assert.ok(service, "Start the fixture before using its service boundary."); return service; },
    get base() { return base; },
    async start(overrides: Partial<ServiceConfig> = {}) {
      assert.equal(service, undefined, "Stop the old writer before restarting the fixture.");
      service = await createService({ databasePath, origin: testOrigin, staffPasswordHash: hashStaffPassword(testPassword), productIdentity: { secret: productSecret }, schedulerIntervalMs: 100000, productPlatform: { configurationPath }, legacyAdministrationTestMode: true, agentAuthorization: { profiles: [testAgentProfile] }, ...configuration, ...overrides });
      service.server.listen(0, "127.0.0.1");
      await once(service.server, "listening");
      const address = service.server.address(); assert.ok(address && typeof address !== "string");
      base = `http://127.0.0.1:${address.port}`;
      return base;
    },
    async client(key: AgentEmployeeKey) {
      const client = new ProductClient(base), account = agentEmployees[key];
      assert.equal((await client.login(account.username, account.password)).status, 200);
      return client;
    },
    async workspace(name = "Synthetic AI foundation workspace") {
      const operator = await LabClient.create(base); await operator.staff();
      const tenant = await operator.request("/platform/tenants", { name: `${name} tenant` }); assert.equal(tenant.status, 201);
      const workspace = await operator.request(`/platform/tenants/${tenant.body.id}/workspaces`, { name, mode: "demo", airlines: ["LAB"], stations: ["JFK"] }); assert.equal(workspace.status, 201);
      for (const key of Object.keys(agentEmployees) as AgentEmployeeKey[]) {
        assert.equal((await operator.request(`/platform/tenants/${tenant.body.id}/memberships`, { actorId: actorIds[key], role: key === "manager" ? "tenant-admin" : "member" })).status, 201);
        assert.equal((await operator.request(`/platform/workspaces/${workspace.body.id}/grants`, { actorId: actorIds[key], role: key === "manager" ? "administrator" : "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] })).status, 201);
      }
      return { target: { kind: "workspace" as const, tenantId: tenant.body.id as string, workspaceId: workspace.body.id as string }, operator };
    },
    async stop() { await service?.close(); service = undefined; },
    async dispose() { await service?.close(); service = undefined; await rm(directory, { recursive: true, force: true }); },
  };
}

/** Hold one independent domain await. The application and its authority stay real. */
export function heldAgentBoundary() {
  let pending: { reached: () => void; released: Promise<void> } | undefined;
  return {
    async wait() {
      const boundary = pending;
      if (!boundary) return;
      pending = undefined; boundary.reached(); await boundary.released;
    },
    hold() {
      assert.equal(pending, undefined, "Release the previous domain boundary before holding another.");
      let reached!: () => void, release!: () => void;
      const started = new Promise<void>(resolve => { reached = resolve; });
      const released = new Promise<void>(resolve => { release = resolve; });
      pending = { reached, released };
      return { started, release };
    },
  };
}

interface AgentExecutionBoundary<Principal> {
  authorizeTask(taskId: string): Principal | Promise<Principal>;
  readDelegated<T>(reference: Principal, permission: "ai.context.read", read: () => Promise<T>): Promise<T>;
  executeDelegated<T>(reference: Principal, effect: string, prepare: () => Promise<() => T & (T extends PromiseLike<unknown> ? never : unknown)>): Promise<T>;
}

export function agentSetupCommand(databasePath: string, action: "grant" | "revoke", input: unknown, username = agentEmployees.manager.username) {
  return spawnSync(process.execPath, ["--import", "tsx", "scripts/agent-authorization.ts", action, "--username", username], {
    encoding: "utf8", input: JSON.stringify(input),
    env: { ...process.env, OPS_DATABASE_PATH: databasePath, OPS_ORIGIN: testOrigin, OPS_PRODUCT_AUTH_ENABLED: "true", OPS_AUTH_SECRET: productSecret },
  });
}

/**
 * The fixture domain has a public HTTP effect and readback, but no production route.
 * Principals stay server-side. Only the shared authorizer can run its local effect.
 */
export async function agentExecutionProbe<Principal>(authorization: AgentExecutionBoundary<Principal>, store: Store) {
  store.db.exec("CREATE TABLE IF NOT EXISTS test_agent_authorization_markers(id TEXT PRIMARY KEY, value INTEGER NOT NULL)");
  const references = new Map<string, Principal>();
  const boundary = heldAgentBoundary();
  let asyncEntered = false, thenableEntered = false, asyncRelease!: () => void;
  const asyncGate = new Promise<void>(resolve => { asyncRelease = resolve; });
  const server = createServer(async (request, response) => {
    const [kind, id] = (request.url ?? "").split("/").filter(Boolean);
    const send = (status: number, value: unknown) => { response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }); response.end(JSON.stringify(value)); };
    try {
      if (kind === "markers" && request.method === "GET") {
        send(200, { markers: store.all("SELECT id,value FROM test_agent_authorization_markers ORDER BY id") }); return;
      }
      if (kind === "async-state" && request.method === "GET") { send(200, { entered: asyncEntered }); return; }
      if (kind === "thenable-state" && request.method === "GET") { send(200, { entered: thenableEntered }); return; }
      const reference = id && references.get(id);
      if (!reference) { send(404, { error: { code: "PROBE_NOT_FOUND" } }); return; }
      if (kind === "read" && request.method === "GET") {
        const result = await authorization.readDelegated(reference, "ai.context.read", async () => { await boundary.wait(); return { value: "Synthetic protected configuration" }; });
        send(200, result); return;
      }
      if (kind === "effect" && request.method === "POST") {
        const result = await authorization.executeDelegated(reference, "test.setConfigurationMarker", async () => {
          await boundary.wait();
          return () => {
            store.run("INSERT INTO test_agent_authorization_markers VALUES(?,1) ON CONFLICT(id) DO UPDATE SET value=value+1", id);
            return { markerId: id, value: store.get("SELECT value FROM test_agent_authorization_markers WHERE id=?", id)!.value };
          };
        });
        send(200, result); return;
      }
      if (kind === "async-effect" && request.method === "POST") {
        const result = await authorization.executeDelegated(reference, "test.setConfigurationMarker", async () => {
          const unsafe = async () => {
            asyncEntered = true; await asyncGate;
            store.run("INSERT INTO test_agent_authorization_markers VALUES(?,1) ON CONFLICT(id) DO UPDATE SET value=value+1", id);
            return { markerId: id, value: 1 };
          };
          // Deliberately bypass the compiler to prove the runtime rejects before invocation.
          return unsafe as unknown as () => { markerId: string; value: number };
        });
        send(200, result); return;
      }
      if (kind === "thenable-effect" && request.method === "POST") {
        const result = await authorization.executeDelegated(reference, "test.setConfigurationMarker", async () => () => {
          store.run("INSERT INTO test_agent_authorization_markers VALUES(?,1)", id);
          const unsafe = Object.assign(() => undefined, { then(resolve: (value: { markerId: string; value: number }) => void) {
            thenableEntered = true;
            void asyncGate.then(() => { store.run("INSERT INTO test_agent_authorization_markers VALUES(?,1) ON CONFLICT(id) DO UPDATE SET value=value+1", id); });
            resolve({ markerId: id, value: 1 });
          } });
          // A callable thenable is also assimilated by an async return.
          return unsafe as unknown as { markerId: string; value: number };
        });
        send(200, result); return;
      }
      send(404, { error: { code: "PROBE_NOT_FOUND" } });
    } catch (error) {
      const denied = error as { status?: number; code?: string; message?: string };
      send(denied.status ?? 500, { error: { code: denied.code ?? "PROBE_FAILED", message: denied.message } });
    }
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  let closed = false;
  return {
    boundary,
    async capture(taskId: string) { const id = randomUUID(); references.set(id, await authorization.authorizeTask(taskId)); return id; },
    reference(id: string) { const reference = references.get(id); assert.ok(reference); return reference; },
    restore(reference: Principal) { const id = randomUUID(); references.set(id, reference); return id; },
    async read(id: string) { const result = await fetch(`${base}/read/${id}`); return { status: result.status, body: await result.json() }; },
    async effect(id: string) { const result = await fetch(`${base}/effect/${id}`, { method: "POST" }); return { status: result.status, body: await result.json() }; },
    async asyncEffect(id: string) { const result = await fetch(`${base}/async-effect/${id}`, { method: "POST" }); return { status: result.status, body: await result.json() }; },
    async asyncState() { const result = await fetch(`${base}/async-state`); assert.equal(result.status, 200); return await result.json() as { entered: boolean }; },
    async thenableEffect(id: string) { const result = await fetch(`${base}/thenable-effect/${id}`, { method: "POST" }); return { status: result.status, body: await result.json() }; },
    async thenableState() { const result = await fetch(`${base}/thenable-state`); assert.equal(result.status, 200); return await result.json() as { entered: boolean }; },
    releaseAsync() { asyncRelease(); },
    async markers() { const result = await fetch(`${base}/markers`); assert.equal(result.status, 200); return (await result.json()).markers as { id: string; value: number }[]; },
    async close() {
      if (closed) return;
      closed = true;
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    },
  };
}
