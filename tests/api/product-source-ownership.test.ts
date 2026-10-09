import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { productBootstrapSchema, retainedOriginalIndexSchema, sourceOriginalResultSchema, sourceSnapshotSchema } from "@airline/contracts";
import { createOperationalTransport, OperationalContext } from "@airline/operational-client";
import { OriginalOperations, NamingController } from "../../apps/platform-ui/src/runtime/index.js";
import { SourcesController } from "../../apps/platform-ui/src/modules/sources/controller.js";
import { SourceRequestsController } from "../../apps/platform-ui/src/modules/sources/requests-controller.js";
import { nativeSourceRecoveryFixture, sourceFlightExternalId } from "../support/product-source-recovery-fixture.js";
import { eventually } from "../support/source-lab.js";
import { testOrigin } from "./helpers.js";

test("Native Requests retains one held committed original, preserves a newer gate draft and reconciles its exact body and provider route after index reload", async t => {
  const source = await nativeSourceRecoveryFixture(t, { evidenceName: "requests-owner" });
  const bootstrap = productBootstrapSchema.parse((await source.client.request("/api/v1/app/bootstrap")).body);
  const workspace = bootstrap.workspaces.find(value => value.id === source.workspaceId)!;
  assert.equal(workspace.modules.find(value => value.id === "sources")?.status, "ready");
  const context = new OperationalContext({ realm: "named", actorId: source.actorId, credentialReference: "synthetic-owned-source-device",
    tenantId: source.tenantId, workspaceId: source.workspaceId, runId: null, installationId: null, sourceGeneration: source.snapshot.generation,
    visibilityVersion: workspace.visibilityVersion, moduleId: "sources" });
  let release!: () => void, arrived!: () => void;
  const replyHeld = new Promise<void>(resolve => { release = resolve; }), replyArrived = new Promise<void>(resolve => { arrived = resolve; });
  t.after(async () => { release(); context.close(); });
  const requests: { method: string; path: string; input?: unknown; status: number }[] = [];
  const transport = createOperationalTransport({ realm: "named", origin: source.client.base, csrfToken: () => bootstrap.csrfToken, fetch: async (input, init) => {
    const path = new URL(String(input)).pathname, method = init?.method ?? "GET";
    const response = await fetch(input, { ...init, headers: { ...init?.headers, Cookie: source.client.cookie, Origin: testOrigin } });
    requests.push({ method, path, ...(init?.body ? { input: JSON.parse(String(init.body)) } : {}), status: response.status });
    if (method === "POST" && path === source.root + "/commands") { assert.equal(response.status, 202); arrived(); await replyHeld; }
    return response;
  } });
  const values = new Map<string, string>(), storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  const owner = new OriginalOperations({ realm: "named", actorId: source.actorId, transport, capture: () => context.capture(), storage });
  const naming = new NamingController({ realm: "named", actorId: source.actorId, tenantId: source.tenantId, workspaceId: source.workspaceId,
    transport, capture: () => context.capture(), originals: owner });
  const sources = new SourcesController({ workspaceId: source.workspaceId, transport, capture: () => context.capture(), refreshAccess: async () => {} });
  await sources.refresh();
  assert.equal(sources.snapshot().view?.canOperate, true);
  assert.equal(sources.snapshot().view?.records.find(value => value.id === source.flight.id)?.externalId, sourceFlightExternalId);
  const controller = new SourceRequestsController({ workspaceId: source.workspaceId, tenantId: source.tenantId, actorId: source.actorId,
    transport, capture: () => context.capture(), captureNaming: () => naming.capture(), originals: owner, sources, refreshAccess: async () => {} });
  t.after(async () => { controller.dispose(); sources.dispose(); naming.dispose(); });
  controller.setActive(true); controller.chooseRecord(source.flight.id); controller.editGate("B41");
  assert.equal(controller.unavailable(), "");
  const submitted = controller.submit();
  await replyArrived;
  const retained = owner.sourceSnapshot()[0]!;
  assert.ok(retained);
  assert.equal(retained.envelope.payload.gate, "B41");
  assert.equal(retained.envelope.recordId, source.flight.id);
  assert.equal(retained.state, "uncertain");
  assert.equal(retained.naming, null, "The actual current Native browser is deliberately unbound.");
  const providerKey = createHash("sha256").update(JSON.stringify([source.tenantId, retained.envelope.operationId])).digest("hex").slice(0, 32);
  assert.equal(retained.target.providerOperationId, providerKey);
  assert.equal(retained.target.connectionId, source.connectionId);
  assert.deepEqual(retained.target.installation, source.snapshot.bindings.find(value => value.capability === "flight.setGate")!.installation);
  await eventually(() => source.provider.control(), value => value.effects.length === 1);
  controller.editGate("B42"); release(); await submitted;
  assert.equal(controller.snapshot().gate, "B42", "The committed older reply cannot erase a newer gate intent.");
  await controller.resolve();
  assert.equal(controller.snapshot().problem, "");
  const observed = owner.sourceSnapshot()[0]!;
  assert.equal(observed.state, "terminal");
  assert.equal(observed.receipt?.status, "confirmed");
  assert.equal(observed.receipt?.attempts, 1);
  const result = sourceOriginalResultSchema.parse(observed.observation);
  assert.equal(result.state, "retained");
  if (result.state !== "retained") throw Error("The fresh original must retain its exact detailed evidence.");
  assert.deepEqual(result.envelope, retained.envelope);
  assert.deepEqual(result.target, retained.target);
  assert.equal(result.actorId, source.actorId);
  assert.equal(result.tenantId, source.tenantId);
  assert.equal(result.workspaceId, source.workspaceId);
  assert.equal(result.realm, "named");
  assert.equal(result.resumption, "unavailable");
  assert.equal(result.clientAttribution, null);
  const saved = [...values.values()][0]!;
  const safe = retainedOriginalIndexSchema.parse(JSON.parse(saved));
  assert.equal(safe.length, 1);
  assert.equal(safe[0]!.kind, "source-command");
  assert.equal(saved.includes(bootstrap.csrfToken), false);
  assert.equal(saved.includes(source.client.cookie), false);
  assert.equal(saved.includes('"receipt"'), false);
  assert.equal(saved.includes('"result"'), false);
  assert.equal(saved.includes('"message"'), false);
  const reloaded = new OriginalOperations({ realm: "named", actorId: source.actorId, transport, capture: () => context.capture(), storage });
  assert.equal(reloaded.sourceSnapshot()[0]!.receipt, undefined);
  assert.equal(reloaded.sourceSnapshot()[0]!.observation, undefined);
  assert.equal(reloaded.sourceSnapshot()[0]!.state, "terminal");
  await reloaded.resolveSource(reloaded.sourceSnapshot()[0]!);
  assert.equal(reloaded.sourceSnapshot()[0]!.receipt?.status, "confirmed");
  assert.deepEqual((await source.provider.control()).effects, [{ operationId: providerKey, externalId: sourceFlightExternalId, gate: "B41" }]);
  assert.equal(requests.filter(request => request.method === "POST" && request.path === source.root + "/commands").length, 1);
  assert.equal(source.wire.requests.filter(request => request.method === "POST" && request.path === "/commands").length, 1);
  reloaded.acknowledgeSource(reloaded.sourceSnapshot()[0]!);
  assert.deepEqual(reloaded.sourceSnapshot(), []);
  assert.equal(new OriginalOperations({ realm: "named", actorId: source.actorId, transport, capture: () => context.capture(), storage }).sourceSnapshot().length, 0);
  source.facts.owner = { original: result, newerGateDraft: controller.snapshot().gate, requests, providerKey, commandPosts: 1, providerEffects: 1, terminalAcknowledged: true, safeIndex: safe };
});

test("A Native original owner recovers the exact archived terminal original after index reload without repeating its provider command", async t => {
  const source = await nativeSourceRecoveryFixture(t, { evidenceName: "archived-owner" });
  const bootstrap = productBootstrapSchema.parse((await source.client.request("/api/v1/app/bootstrap")).body);
  const workspace = bootstrap.workspaces.find(value => value.id === source.workspaceId)!;
  assert.equal(workspace.modules.find(value => value.id === "sources")?.status, "ready");
  const context = new OperationalContext({ realm: "named", actorId: source.actorId, credentialReference: "synthetic-owned-archived-device",
    tenantId: source.tenantId, workspaceId: source.workspaceId, runId: null, installationId: null, sourceGeneration: source.snapshot.generation,
    visibilityVersion: workspace.visibilityVersion, moduleId: "sources" });
  const requests: { path: string; method: string; status: number }[] = [];
  const transport = createOperationalTransport({ realm: "named", origin: source.client.base, csrfToken: () => bootstrap.csrfToken,
    fetch: async (input, init) => {
      const response = await fetch(input, { ...init, headers: { ...init?.headers, Cookie: source.client.cookie, Origin: testOrigin } });
      requests.push({ path: new URL(String(input)).pathname, method: init?.method ?? "GET", status: response.status }); return response;
    } });
  const values = new Map<string, string>(), storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  const owner = new OriginalOperations({ realm: "named", actorId: source.actorId, transport, capture: () => context.capture(), storage });
  const naming = new NamingController({ realm: "named", actorId: source.actorId, tenantId: source.tenantId, workspaceId: source.workspaceId,
    transport, capture: () => context.capture(), originals: owner });
  const sources = new SourcesController({ workspaceId: source.workspaceId, transport, capture: () => context.capture(), refreshAccess: async () => {} });
  await sources.refresh(); assert.equal(sources.snapshot().view?.canOperate, true);
  const controller = new SourceRequestsController({ workspaceId: source.workspaceId, tenantId: source.tenantId, actorId: source.actorId,
    transport, capture: () => context.capture(), captureNaming: () => naming.capture(), originals: owner, sources, refreshAccess: async () => {} });
  t.after(async () => { controller.dispose(); sources.dispose(); naming.dispose(); context.close(); });
  controller.setActive(true); controller.chooseRecord(source.flight.id); controller.editGate("C81");
  assert.equal(controller.unavailable(), ""); await controller.submit();
  const retained = owner.sourceSnapshot()[0]!; assert.ok(retained);
  const input = structuredClone(retained.envelope), target = structuredClone(retained.target);
  const key = createHash("sha256").update(JSON.stringify([source.tenantId, input.operationId])).digest("hex").slice(0, 32);
  assert.equal(input.payload.gate, "C81"); assert.equal(target.providerOperationId, key);
  await eventually(() => source.client.request(source.root + "/operations/" + input.operationId), value => value.body.status === "confirmed");
  await owner.resolveSource(retained, context.capture());
  assert.equal(owner.sourceSnapshot()[0]!.receipt?.status, "confirmed");
  assert.deepEqual((await source.provider.control()).effects, [{ operationId: key, externalId: sourceFlightExternalId, gate: "C81" }]);
  const minimum = { auditEntries: 1, diagnosticEntries: 1, viewEntries: 1, completedOperationDetails: 1, operationTransitions: 1, callbackEntries: 1 };
  assert.equal((await source.admin.request(source.root + "/retention", minimum, { headers: source.adminHeaders })).status, 200);
  assert.equal((await source.admin.request(`${source.root}/connections/${source.connectionId}/sync`, {}, { headers: source.adminHeaders })).status, 200);
  const current = sourceSnapshotSchema.parse((await source.client.request(source.root + "/snapshot")).body);
  const currentFlight = current.records.find(value => value.id === input.recordId)!;
  assert.equal(currentFlight.provenance.sourceRevision, 2);
  await source.provider.control({ behavior: "reject" });
  const second = { operationId: randomUUID(), command: "setGate", recordId: currentFlight.id,
    generation: current.generation, expectedRevision: currentFlight.provenance.sourceRevision, payload: { gate: "C82" } };
  assert.equal((await source.client.request(source.root + "/commands", second, { headers: source.headers })).status, 202);
  await eventually(() => source.client.request(source.root + "/operations/" + second.operationId), value => value.body.status === "rejected");
  const raw = await source.client.request(source.root + "/operations/" + input.operationId + "/original");
  assert.equal(raw.status, 200);
  const archived = sourceOriginalResultSchema.parse(raw.body);
  assert.equal(archived.state, "archived"); assert.equal(archived.realm, "named"); assert.equal(archived.actorId, source.actorId);
  assert.equal(archived.receipt.operationId, input.operationId); assert.equal(archived.receipt.status, "confirmed");
  assert.equal(archived.receipt.detailsArchived, true); assert.equal(archived.receipt.result, undefined);
  const reloaded = new OriginalOperations({ realm: "named", actorId: source.actorId, transport, capture: () => context.capture(), storage });
  assert.equal(reloaded.sourceSnapshot()[0]!.receipt, undefined);
  assert.deepEqual(reloaded.sourceSnapshot()[0]!.envelope, input); assert.deepEqual(reloaded.sourceSnapshot()[0]!.target, target);
  const beforePosts = source.wire.requests.filter(value => value.method === "POST" && value.path === "/commands").length;
  assert.equal(beforePosts, 2);
  source.facts.archivedPrerequisites = { input, target, currentActor: source.actorId, archived, indexReloaded: true, providerPosts: beforePosts, providerEffects: 1, requests };
  const recovered = await reloaded.resolveSource(reloaded.sourceSnapshot()[0]!, context.capture());
  assert.equal(recovered.status, "confirmed"); assert.equal(recovered.detailsArchived, true); assert.equal(recovered.result, undefined);
  assert.equal(reloaded.sourceSnapshot()[0]!.observation?.state, "archived");
  assert.deepEqual(reloaded.sourceSnapshot()[0]!.envelope, input); assert.deepEqual(reloaded.sourceSnapshot()[0]!.target, target);
  reloaded.acknowledgeSource(reloaded.sourceSnapshot()[0]!); assert.deepEqual(reloaded.sourceSnapshot(), []);
  assert.equal(source.wire.requests.filter(value => value.method === "POST" && value.path === "/commands").length, beforePosts);
  assert.deepEqual((await source.provider.control()).effects, [{ operationId: key, externalId: sourceFlightExternalId, gate: "C81" }]);
  source.facts.archivedRecovered = { receipt: recovered, archived: true, original: input, target, providerPosts: 2, providerEffects: 1, acknowledged: true };
});
