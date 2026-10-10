import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createServer, request as httpRequest } from "node:http";
import { once } from "node:events";
import {
  agentInstallationSchema, agentTaskViewSchema, agentTaskPayloadSchema, type AgentExecutionPermission,
  type AgentTaskAction, type AgentTaskCreate, type AgentTaskScope, type AgentTypedValue,
} from "@airline/contracts";
import type { AgentRecipeContext, AgentRuntimeDomain, AgentToolContext, TaskPayload } from "../../apps/service/src/agents/runtime-types.js";
import type { Store } from "../../apps/service/src/store.js";
import { canonical, HttpError } from "../../apps/service/src/auth.js";
import type { ServiceConfig } from "../../apps/service/src/service.js";
import { agentAuthLab, heldAgentBoundary, testAgentProfile, unrestrictedAgentConstraints } from "./agent-auth-fixture.js";
import { testOrigin } from "../api/helpers.js";
import { identityCommand, ProductClient } from "./product-identity.js";

export const taskRoot = "/api/v1/app";
export const configurationProfileId = "test-platform-config.v1";
export const configurationEffect = "test.setConfigurationMarker";
export const configurationPermissions: AgentExecutionPermission[] = ["ai.context.read", "ai.tasks.create", "ai.tasks.delegate", "ai.tasks.read", "ai.tasks.review", "ai.tasks.approve"];
function strictRecord(value: unknown, names: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== names.length || names.some(name => !Object.hasOwn(value, name)))
    throw new HttpError(400, "TEST_CONFIG_CODEC_INVALID", "Use the exact compiled scalar configuration codec.");
  return value as Record<string, unknown>;
}
function boundedText(value: unknown, maximum = 80) {
  if (typeof value !== "string" || value.length < 1 || value.length > maximum)
    throw new HttpError(400, "TEST_CONFIG_CODEC_INVALID", "Use a bounded scalar configuration value.");
  return value;
}
function markerRevision(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new HttpError(400, "TEST_CONFIG_CODEC_INVALID", "Use a current marker revision.");
  return value;
}
const markerInput = { parse(value: unknown) { const row = strictRecord(value, ["value"]); return { value: boundedText(row.value) }; } };
const markerInputSchema = agentTaskPayloadSchema.transform(value => markerInput.parse(value));
const markerToolInput = { parse(value: unknown) { const row = strictRecord(value, ["value", "markerId", "expectedRevision"]); return { value: boundedText(row.value), markerId: boundedText(row.markerId), expectedRevision: markerRevision(row.expectedRevision) }; } };
const markerReview = { parse(value: unknown) {
  const row = strictRecord(value, ["markerRevision", "value", "decision", "note"]), note = boundedText(row.note, 500).trim();
  if (note.length < 3 || row.decision !== "cleared" && row.decision !== "not-cleared") throw new HttpError(400, "TEST_CONFIG_CODEC_INVALID", "Record an actual bounded staff review.");
  return { markerRevision: markerRevision(row.markerRevision), value: boundedText(row.value), decision: row.decision, note };
} };
function fingerprint(value: unknown) { return createHash("sha256").update(canonical(value)).digest("hex"); }
export function agentTargetQuery(value: unknown) { return Buffer.from(JSON.stringify(value)).toString("base64url"); }
function resource(scope: AgentTaskScope) {
  const payload = strictRecord(scope.payload, ["resourceId"]);
  if (scope.scopeTypeId !== "test.resource" || scope.scopeVersion !== 1) throw new HttpError(400, "TEST_CONFIG_SCOPE_INVALID", "Use the registered platform marker scope.");
  return boundedText(payload.resourceId);
}

/** The second domain uses scalar configuration state and no Gate/operating identity. */
export function configurationTaskDomain() {
  let database: Store | undefined;
  const controlled = heldAgentBoundary();
  let releaseHeld = () => {};
  const boundary = { wait: () => controlled.wait(), hold() { const held = controlled.hold(); releaseHeld = held.release; return held; }, release() { releaseHeld(); } };
  const store = () => { assert.ok(database, "Initialize the isolated configuration authority before submitting tasks."); return database; };
  const marker = (id: string) => store().get<{ id: string; value: string; revision: number; effect_count: number }>("SELECT id,value,revision,effect_count FROM test_agent_task_markers WHERE id=?", id) ?? { id, value: "initial", revision: 0, effect_count: 0 };
  const observation = (context: Omit<AgentRecipeContext, "observation">): TaskPayload => {
    const row = marker(resource(context.task.scope));
    return { markerId: row.id, value: row.value, revision: row.revision, effectCount: row.effect_count };
  };
  const dependencies = (context: AgentRecipeContext) => fingerprint(context.observation);
  const original = (operationId: string): AgentTypedValue | undefined => {
    const saved = store().get<{ receipt: string }>("SELECT receipt FROM test_agent_task_marker_originals WHERE operation_id=?", operationId);
    return saved ? JSON.parse(saved.receipt) as AgentTypedValue : undefined;
  };
  const validateReceipt = (receipt: AgentTypedValue, action: AgentTaskAction, scope: AgentTaskScope) => {
    if (receipt.typeId !== "test.config-marker-receipt" || receipt.version !== 1 || receipt.payload.operationId !== action.operationId
      || receipt.payload.markerId !== resource(scope) || receipt.payload.taskId !== action.taskId || receipt.payload.actionId !== action.id
      || receipt.payload.agentActorId !== action.execution.agentActorId || receipt.payload.intentDigest !== action.intentDigest)
      throw new HttpError(409, "ORIGINAL_MISMATCH", "The configuration original and receipt must match exactly.");
  };
  function initialize(value: Store) {
    database = value;
    value.db.exec("CREATE TABLE IF NOT EXISTS test_agent_task_markers(id TEXT PRIMARY KEY,value TEXT NOT NULL,revision INTEGER NOT NULL,effect_count INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS test_agent_task_marker_originals(operation_id TEXT PRIMARY KEY,receipt TEXT NOT NULL CHECK(json_valid(receipt)))");
  }
  const domain: AgentRuntimeDomain = {
    initialize,
    profile: {
      ...testAgentProfile,
      descriptor: { ...testAgentProfile.descriptor, profileId: configurationProfileId, domainId: "test.configuration", label: "Synthetic platform configuration proof", authorityTargetKinds: ["platform"] },
      authorize(context) {
        if (context.authorityTarget.kind !== "platform") throw new HttpError(403, "TEST_CONFIG_TARGET_INVALID", "This configuration proof has a platform target.");
        return testAgentProfile.authorize(context);
      },
    },
    recipes: [{
      id: "test.config-marker.v1", version: 1, scopeTypeId: "test.resource", scopeVersion: 1, readPermission: "ai.context.read",
      inputSchema: markerInputSchema, controlInputSchema: markerInputSchema,
      validateInput(input, mode, allowedEffects) {
        markerInput.parse(input);
        if (mode === "resolve" && (allowedEffects.length !== 1 || allowedEffects[0] !== configurationEffect)
          || mode === "investigate" && allowedEffects.length !== 0)
          throw new HttpError(400, "TEST_CONFIG_EFFECT_INVALID", "Select the exact scalar marker effect for resolution.");
      },
      async inspect(context) { return observation(context); },
      async revalidate(context) { resource(context.task.scope); },
      review(context, request, payload) {
        const parsed = markerReview.parse(payload), input = markerInput.parse(context.task.recipeInput);
        if (request.reviewTypeId !== "test.config-marker-review" || request.reviewVersion !== 1
          || request.dependenciesDigest !== dependencies(context) || parsed.markerRevision !== context.observation.revision || parsed.value !== input.value)
          throw new HttpError(409, "REVIEW_STALE", "Review the exact current scalar marker revision and change.");
        return parsed;
      },
      next(context) {
        const input = markerInput.parse(context.task.recipeInput), row = marker(resource(context.task.scope));
        const action = context.task.actions.find(value => value.toolId === configurationEffect && value.state === "committed");
        if (action) {
          assert.ok(action.receipt); validateReceipt(action.receipt, action, context.task.scope);
          const confirmed = row.value === input.value && row.revision === action.receipt.payload.revision;
          return { kind: "complete", status: confirmed ? "completed" : "partial", disposition: confirmed ? "resolved" : "needs_human",
            summary: confirmed ? "The reviewed synthetic configuration marker is verified." : "The original marker receipt is retained; current configuration needs human review.",
            criteria: [{ id: "test.marker-confirmed", status: confirmed ? "satisfied" : "handed_off", reason: confirmed ? "Exact receipt and independent marker readback match." : "Current readback differs from the original committed receipt." }],
            artifacts: [{ artifactTypeId: "test.config-marker-result", artifactVersion: 1, payload: { markerId: row.id, value: row.value, revision: row.revision, operationId: action.operationId } }] };
        }
        if (context.task.mode === "investigate") return { kind: "complete", status: "completed", disposition: "needs_human", summary: "The synthetic configuration marker was inspected without changes.", criteria: [{ id: "test.marker-inspected", status: "satisfied", reason: "The bounded scalar marker observation was read." }], artifacts: [] };
        const review = context.task.reviews.find(value => value.reviewTypeId === "test.config-marker-review" && value.state === "active" && value.generation === context.task.generation && value.dependenciesDigest === dependencies(context));
        if (!review) return { kind: "review", reviewTypeId: "test.config-marker-review", reviewVersion: 1, label: "Review configuration marker", payload: { markerRevision: row.revision, value: input.value }, dependenciesDigest: dependencies(context) };
        if (review.payload.decision !== "cleared") return { kind: "complete", status: "partial", disposition: "needs_human", summary: "Staff declined the marker change; no configuration effect was admitted.", criteria: [{ id: "test.marker-confirmed", status: "handed_off", reason: "The actual staff review did not clear the requested change." }], artifacts: [] };
        return { kind: "proposal", toolId: configurationEffect, toolVersion: 1, input: { markerId: row.id, expectedRevision: row.revision, value: input.value }, presentation: { typeId: "test.config-marker-diff", version: 1, payload: { markerId: row.id, before: row.value, after: input.value, expectedRevision: row.revision } }, dependenciesDigest: dependencies(context), reviewId: review.id };
      },
      tools: [{
        id: configurationEffect, version: 1, effect: configurationEffect, permission: "ai.tasks.delegate",
        parseInput(value) { return markerToolInput.parse(value); },
        async prepare(context: AgentToolContext) {
          const input = markerToolInput.parse(context.proposal.input);
          await boundary.wait();
          return { commit: () => {
            context.finalWitness();
            const row = marker(input.markerId);
            if (row.revision !== input.expectedRevision) throw new HttpError(409, "TEST_CONFIG_REVISION_CONFLICT", "The scalar marker changed before effect admission.");
            const receipt: AgentTypedValue = { typeId: "test.config-marker-receipt", version: 1, payload: { operationId: context.proposal.operationId, markerId: input.markerId, value: input.value, revision: row.revision + 1, effectCount: row.effect_count + 1, taskId: context.task.taskId, actionId: context.execution.actionId, agentActorId: context.execution.agentActorId, intentDigest: fingerprint({ typeId: configurationEffect, version: 1, payload: context.proposal.input }), execution: context.execution } };
            store().run("INSERT INTO test_agent_task_markers(id,value,revision,effect_count) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value,revision=excluded.revision,effect_count=excluded.effect_count", input.markerId, input.value, row.revision + 1, row.effect_count + 1);
            store().run("INSERT INTO test_agent_task_marker_originals(operation_id,receipt) VALUES(?,?)", context.proposal.operationId, JSON.stringify(receipt));
            return receipt;
          } };
        },
        recover(action, scope) { const receipt = original(action.operationId); if (receipt) validateReceipt(receipt, action, scope); return receipt; },
        validateReceipt(receipt, context) { validateReceipt(receipt, context.action, context.scope); },
      }],
    }],
  };
  return { domain, boundary, initialize, read: marker, original,
    mutateMarker(markerId: string, value: string) { const row = marker(markerId); store().run("INSERT INTO test_agent_task_markers VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value,revision=excluded.revision,effect_count=excluded.effect_count", markerId, value, row.revision + 1, row.effect_count); } };
}

export async function taskMutation(client: ProductClient, path: string, input: { requestId: string; [key: string]: unknown }, method = "POST") {
  const csrf = (await client.session()).body.csrfToken;
  return client.request(taskRoot + path, input, { method, headers: { "X-CSRF-Token": csrf, "Idempotency-Key": input.requestId } });
}
export async function taskRead(client: ProductClient, taskId: string) {
  const reply = await client.request(`${taskRoot}/agent-tasks/${taskId}`);
  assert.equal(reply.status, 200, JSON.stringify(reply.body)); return agentTaskViewSchema.parse(reply.body);
}
export async function awaitTask(client: ProductClient, taskId: string, predicate: (value: ReturnType<typeof agentTaskViewSchema.parse>) => boolean) {
  for (let attempt = 0; attempt < 500; attempt++) {
    const value = await taskRead(client, taskId);
    if (predicate(value)) return value;
    await new Promise<void>(resolve => setTimeout(resolve, 10));
  }
  throw new Error(`Task ${taskId} did not reach the public expected state.`);
}
export function configurationTaskRequest(installationId: string, overrides: Partial<AgentTaskCreate> = {}): AgentTaskCreate {
  return { contractVersion: 1, requestId: randomUUID(), installationId, authorityTarget: { kind: "platform" }, profileId: configurationProfileId,
    scope: { scopeTypeId: "test.resource", scopeVersion: 1, payload: { resourceId: "synthetic-marker" } }, goal: "Set the reviewed synthetic configuration marker.", recipeId: "test.config-marker.v1", recipeVersion: 1, recipeInput: { value: "approved-marker" }, mode: "resolve", mandate: { durationSeconds: 1_800, allowedEffects: [configurationEffect] }, ...overrides };
}

/** Real named HTTP task routes; only the configuration domain wait is controlled. */
export async function configurationTaskLab(options: Partial<ServiceConfig> = {}) {
  const adapter = configurationTaskDomain();
  const lab = await agentAuthLab({ ...options, agentAuthorization: { profiles: [adapter.domain.profile] }, agentRuntime: { ...options.agentRuntime, domains: [adapter.domain, ...(options.agentRuntime?.domains ?? [])] } });
  assert.equal(identityCommand(lab.databasePath, "assign-operator", undefined, "agent.owner").status, 0);
  await lab.start(); adapter.initialize(lab.service.store);
  const owner = await lab.client("owner"), manager = await lab.client("manager"), other = await lab.client("other");
  const target = { kind: "platform" as const };
  lab.service.agentAuthorization.bootstrapSetupGrant(lab.actorIds.manager, { authorityTarget: target, profileIds: [configurationProfileId], delegablePermissions: configurationPermissions, domainConstraints: unrestrictedAgentConstraints, expectedRevision: 0 });
  const created = await taskMutation(manager, "/agent-installations", { contractVersion: 1, requestId: randomUUID(), authorityTarget: target, profileId: configurationProfileId, profileVersion: 1 });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const installation = agentInstallationSchema.parse(created.body);
  const enabled = await taskMutation(manager, `/agent-installations/${installation.id}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: installation.revision, enabled: true }, "PATCH"); assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
  const grant = await taskMutation(manager, `/agent-installations/${installation.id}/grants/${lab.actorIds.owner}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: 0, permissions: configurationPermissions, domainConstraints: unrestrictedAgentConstraints }, "PUT"); assert.equal(grant.status, 200, JSON.stringify(grant.body));
  const observationServer = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://fixture.invalid"), id = url.searchParams.get("id") ?? "synthetic-marker";
    if (request.method === "PUT") {
      try {
        const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
        const input = markerInput.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        adapter.mutateMarker(id, input.value);
      } catch { response.writeHead(400, { "Content-Type": "application/json" }); response.end(JSON.stringify({ error: "TEST_SOURCE_INPUT_INVALID" })); return; }
    }
    response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }); response.end(JSON.stringify(adapter.read(id)));
  });
  observationServer.listen(0, "127.0.0.1"); await once(observationServer, "listening");
  const address = observationServer.address(); assert.ok(address && typeof address !== "string");
  let disposed = false;
  return { lab, adapter, owner, manager, other, target, installation: agentInstallationSchema.parse(enabled.body), grant: grant.body,
    async marker(id = "synthetic-marker") { const response = await fetch(`http://127.0.0.1:${address.port}/marker?id=${encodeURIComponent(id)}`); return await response.json() as ReturnType<typeof adapter.read>; },
    async setMarker(value: string, id = "synthetic-marker") { const response = await fetch(`http://127.0.0.1:${address.port}/marker?id=${encodeURIComponent(id)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value }) }); assert.equal(response.status, 200); return await response.json() as ReturnType<typeof adapter.read>; },
    async restart() { await lab.stop(); await lab.start(); adapter.initialize(lab.service.store); owner.base = lab.base; manager.base = lab.base; other.base = lab.base; },
    async dispose() { if (disposed) return; disposed = true; adapter.boundary.release(); await new Promise<void>((resolve, reject) => observationServer.close(error => error ? reject(error) : resolve())); await lab.dispose(); } };
}

/** Discard a real committed HTTP response; a later lookup must recover its identity. */
export async function discardTaskReply(client: ProductClient, path: string, input: { requestId: string; [key: string]: unknown }, expectedStatus: number) {
  const csrf = (await client.session()).body.csrfToken;
  await new Promise<void>((resolve, reject) => {
    const request = httpRequest(client.base + taskRoot + path, { method: "POST", headers: { Cookie: client.cookie, Origin: testOrigin, "Content-Type": "application/json", "X-CSRF-Token": csrf, "Idempotency-Key": input.requestId } }, response => {
      try { assert.equal(response.statusCode, expectedStatus); response.destroy(); resolve(); } catch (error) { response.destroy(); reject(error); }
    });
    request.on("error", reject); request.end(JSON.stringify(input));
  });
}

/** Hold the original HTTP POST before the authority sees it, then forward unchanged. */
export async function delayedTaskMutation(client: ProductClient, path: string, input: { requestId: string; [key: string]: unknown }) {
  const csrf = (await client.session()).body.csrfToken;
  let reached!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { reached = resolve; }), released = new Promise<void>(resolve => { release = resolve; });
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const exactBody = Buffer.concat(chunks).toString("utf8");
    reached(); await released;
    try {
      const upstream = await fetch(client.base + taskRoot + path, { method: "POST", headers: { Cookie: client.cookie, Origin: testOrigin, "Content-Type": "application/json", "X-CSRF-Token": csrf, "Idempotency-Key": input.requestId }, body: exactBody });
      response.writeHead(upstream.status, { "Content-Type": "application/json" }); response.end(await upstream.text());
    } catch {
      response.writeHead(502, { "Content-Type": "application/json" }); response.end(JSON.stringify({ error: { code: "FIXTURE_UPSTREAM_CLOSED" } }));
    }
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening"); const address = server.address(); assert.ok(address && typeof address !== "string");
  const pending = fetch(`http://127.0.0.1:${address.port}/delayed`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }).then(async response => ({ status: response.status, body: await response.json() }));
  return { started, release, pending, async close() { release(); await pending; await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); } };
}
