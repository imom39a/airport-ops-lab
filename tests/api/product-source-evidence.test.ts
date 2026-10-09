import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { currentNamingSchema, productBootstrapSchema, sourceOperationReceiptSchema, sourceOriginalResultSchema } from "@airline/contracts";
import { namingHeaders } from "@airline/operational-client";
import { nativeSourceRecoveryFixture, sourceFlightExternalId } from "../support/product-source-recovery-fixture.js";
import { sourcesRollout } from "../support/product-sources-fixture.js";
import { eventually } from "../support/source-lab.js";

const retentionClasses = ["auditEntries", "diagnosticEntries", "viewEntries", "completedOperationDetails", "operationTransitions", "callbackEntries"];
function storedOriginals(databasePath: string, workspaceId: string) {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    return database.prepare("SELECT operation_id AS operationId,actor_id AS actorId,envelope,receipt FROM external_operations WHERE workspace_id=? ORDER BY rowid").all(workspaceId)
      .map(row => ({ operationId: row.operationId, actorId: row.actorId, archived: String(row.envelope).startsWith("archived:"), status: JSON.parse(String(row.receipt)).status }));
  } finally { database.close(); }
}

function storedDiscoveryStates(databasePath: string, workspaceId: string) {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    return database.prepare("SELECT operation.operation_id AS operationId,operation.actor_id AS actorId,operation.envelope,operation.destination,operation.receipt,state.value AS dispatchState FROM external_operations AS operation LEFT JOIN source_operation_state AS state ON state.tenant_id=operation.tenant_id AND state.operation_id=operation.operation_id WHERE operation.workspace_id=? ORDER BY operation.rowid").all(workspaceId)
      .map(row => {
        const receipt = JSON.parse(String(row.receipt));
        const state = row.dispatchState === null ? null : JSON.parse(String(row.dispatchState));
        return { operationId: row.operationId, actorId: row.actorId, envelopeDigest: createHash("sha256").update(String(row.envelope)).digest("hex"),
          destinationDigest: createHash("sha256").update(String(row.destination)).digest("hex"), providerKey: JSON.parse(String(row.destination)).requestKey, status: receipt.status, code: receipt.code ?? null,
          admission: state?.admission ?? null, attempts: state?.attempts ?? null };
      });
  } finally { database.close(); }
}

test("Native administrator discovery pages all 105 unresolved originals under its current independent recovery purpose", async t => {
  let sourceEnabled = true;
  const source = await nativeSourceRecoveryFixture(t, { evidenceName: "unresolved-pages", profile: { maxRequestsPerMinute: 1000 },
    rollout: { ...sourcesRollout, async resolveBooleanEvaluation(key, value) {
      return { value: key === "ui.sources" ? sourceEnabled : key === "ui.workspace-admin" ? true : value, reason: "STATIC" };
    } } });
  await source.provider.control({ behavior: "pending" });
  const inputs = [];
  const pendingIdentities: { operationId: string; providerKey: string; status: string; admission: string; attempts: number }[] = [];
  for (let index = 0; index < 105; index++) {
    const input = { operationId: randomUUID(), command: "setGate", recordId: source.flight.id,
      generation: source.snapshot.generation, expectedRevision: 1, payload: { gate: "P" + index } };
    const admitted = await source.client.request(source.root + "/commands", input, { headers: source.headers });
    assert.equal(admitted.status, 202, "Each independent unresolved identity is admitted by the real current Native command authority.");
    assert.equal(admitted.body.operationId, input.operationId); inputs.push(input);
    const captured = storedDiscoveryStates(source.lab.databasePath, source.workspaceId).find(row => row.operationId === input.operationId);
    assert.ok(captured); assert.equal(typeof captured.providerKey, "string");
    const settled = await eventually(async () => ({ provider: await source.provider.control(),
      original: storedDiscoveryStates(source.lab.databasePath, source.workspaceId).find(row => row.operationId === input.operationId) }), value =>
      value.original?.status === "externallyaccepted" && value.provider.operations.some((operation: { operationId: string; status: string }) =>
        operation.operationId === captured.providerKey && operation.status === "accepted"),
    "Each exact original must reach the independent pending provider before discovery withdrawal.");
    assert.ok(settled.original); assert.equal(settled.original.providerKey, captured.providerKey);
    assert.equal(settled.original.admission, "io-started"); assert.equal(settled.original.attempts, 1);
    assert.deepEqual(settled.provider.effects, []);
    pendingIdentities.push({ operationId: input.operationId, providerKey: captured.providerKey, status: "accepted", admission: "io-started", attempts: 1 });
  }
  const independentlyPending = await source.provider.control();
  assert.deepEqual(independentlyPending.operations.map((operation: { operationId: string }) => operation.operationId).sort(),
    pendingIdentities.map(original => original.providerKey).sort());
  assert.equal(pendingIdentities.length, 105); assert.equal(new Set(pendingIdentities.map(original => original.providerKey)).size, 105);
  assert.ok(independentlyPending.operations.every((operation: { status: string }) => operation.status === "accepted"));
  const admittedProviderPosts = source.wire.requests.filter(request => request.method === "POST" && request.path === "/commands");
  assert.equal(admittedProviderPosts.length, 105);
  assert.deepEqual(admittedProviderPosts.map(request => request.command?.operationId).sort(), pendingIdentities.map(original => original.providerKey).sort());
  assert.deepEqual(independentlyPending.effects, []);
  source.facts.independentPendingBeforeWithdrawal = { identities: pendingIdentities, providerPosts: admittedProviderPosts.length,
    providerOperations: independentlyPending.operations, effects: independentlyPending.effects.length };
  const oldestBare = await source.client.request(source.root + "/operations/" + inputs[0]!.operationId);
  const parsedReceipt = sourceOperationReceiptSchema.safeParse(oldestBare.body);
  source.facts.oldestBare = { status: oldestBare.status, body: oldestBare.body,
    receiptIssues: parsedReceipt.success ? [] : parsedReceipt.error.issues.map(issue => ({ code: issue.code, path: issue.path, message: issue.message })) };
  const oldest = await source.client.request(source.root + "/operations/" + inputs[0]!.operationId + "/original");
  source.facts.oldestTyped = { status: oldest.status, body: oldest.body, originalId: inputs[0]!.operationId, admittedCount: inputs.length };
  assert.equal(oldest.status, 202); assert.equal(oldest.body.realm, "named"); assert.equal(oldest.body.actorId, source.actorId);
  assert.deepEqual(oldest.body.envelope, inputs[0]);
  const before = storedOriginals(source.lab.databasePath, source.workspaceId);
  assert.equal(before.length, 105); assert.deepEqual(before.map(row => row.operationId), inputs.map(input => input.operationId));
  assert.deepEqual((await source.provider.control()).effects, []);
  const first = await source.admin.request(source.root + "/operations?limit=37");
  source.facts.firstDiscovery = { status: first.status, code: first.body.error?.code ?? null, originalIds: before.map(row => row.operationId),
    oldestTypedStatus: oldest.status, oldestRealm: oldest.body.realm, providerEffects: 0 };
  assert.equal(first.status, 200, "A lawful Native administrator can discover current permitted originals through the migrated public adapter.");
  assert.equal(first.body.operations.length, 37); assert.equal(first.body.operations[0].operationId, inputs[0]!.operationId);
  assert.equal(typeof first.body.nextCursor, "string");
  source.facts.beforeWithdrawalStates = storedDiscoveryStates(source.lab.databasePath, source.workspaceId);
  sourceEnabled = false;
  assert.equal((await source.client.request(`/api/v1/app/workspaces/${source.workspaceId}/modules/sources`)).status, 404);
  const second = await source.admin.request(source.root + "/operations?limit=37&after=" + encodeURIComponent(first.body.nextCursor));
  assert.equal(second.status, 200); assert.equal(second.body.operations.length, 37);
  const third = await source.admin.request(source.root + "/operations?limit=37&after=" + encodeURIComponent(second.body.nextCursor));
  assert.equal(third.status, 200); assert.equal(third.body.operations.length, 31); assert.equal(third.body.nextCursor, null);
  const found = [...first.body.operations, ...second.body.operations, ...third.body.operations];
  assert.deepEqual(found.map(row => row.operationId), inputs.map(input => input.operationId));
  assert.equal(new Set(found.map(row => row.operationId)).size, 105);
  assert.equal((await source.admin.request(source.root + "/operations?limit=101")).status, 400);
  assert.equal((await source.admin.request(source.root + "/operations?limit=37&after=foreign")).status, 400);
  source.facts.beforeGrantChangeStates = storedDiscoveryStates(source.lab.databasePath, source.workspaceId);
  const adminActorId = (await source.admin.session()).body.identity.actorId;
  assert.equal((await source.admin.request(source.root + "/grants", { actorId: adminActorId, role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] }, { headers: source.adminHeaders })).status, 201);
  const changed = await source.admin.request(source.root + "/operations?limit=37&after=" + encodeURIComponent(first.body.nextCursor));
  assert.equal(changed.status, 409); assert.equal(changed.body.error.code, "OPERATION_CURSOR_SCOPE_CHANGED");
  const after = storedOriginals(source.lab.databasePath, source.workspaceId);
  assert.deepEqual(after.map(({ status, ...identity }) => identity), before.map(({ status, ...identity }) => identity));
  source.facts.finalDiscoveryStates = storedDiscoveryStates(source.lab.databasePath, source.workspaceId);
  assert.ok(after.every(row => ["localaccepted", "dispatched", "externallyaccepted", "unknown"].includes(row.status)), "Provider and scheduler evidence may progress, while every original remains independently unresolved.");
  assert.deepEqual((await source.provider.control()).effects, []);
  source.facts.completedDiscovery = { pages: [first.body.operations.length, second.body.operations.length, third.body.operations.length],
    originalIds: found.map(row => row.operationId), sourceWithdrawn: true, changedCursorStatus: changed.status, effects: 0 };
});

test("Native evidence and all six retention classes preserve exact archived original identity and idempotency", async t => {
  const source = await nativeSourceRecoveryFixture(t, { evidenceName: "native-evidence-retention" });
  const input = { operationId: randomUUID(), command: "setGate", recordId: source.flight.id,
    generation: source.snapshot.generation, expectedRevision: 1, payload: { gate: "E61" } };
  assert.equal((await source.client.request(source.root + "/commands", input, { headers: source.headers })).status, 202);
  const committed = await eventually(() => source.client.request(source.root + "/operations/" + input.operationId), value => value.body.status === "confirmed");
  assert.equal(committed.status, 200); assert.equal((await source.provider.control()).effects.length, 1);
  const diagnostics = await source.admin.request(source.root + "/diagnostics"), exported = await source.admin.request(source.root + "/export"),
    retention = await source.admin.request(source.root + "/retention"), audit = await source.admin.request(source.root + "/audit?purpose=originals");
  source.facts.evidenceReads = { original: input, originalStatus: committed.status, originalOutcome: committed.body.status,
    diagnosticsStatus: diagnostics.status, exportStatus: exported.status, retentionStatus: retention.status, auditStatus: audit.status,
    auditCodes: audit.body.entries?.map((entry: { code: string }) => entry.code) ?? [], providerEffects: 1 };
  for (const value of [diagnostics, exported, retention, audit]) assert.equal(value.status, 200, "Current Native administration exposes migrated original evidence and retention.");
  assert.equal(diagnostics.body.workspaceId, source.workspaceId); assert.equal(exported.body.workspaceId, source.workspaceId);
  assert.deepEqual(retention.body.protectedClasses, ["unresolvedRequests", "operationIdentities", "currentRecords"]);
  assert.deepEqual(Object.keys(retention.body.retention).sort(), [...retentionClasses].sort());
  assert.ok(audit.body.entries.some((entry: { subject: string }) => entry.subject === input.operationId), "Original admission and result history are visible in the explicit original audit purpose.");
  const minimum = Object.fromEntries(retentionClasses.map(name => [name, 1]));
  const configured = await source.admin.request(source.root + "/retention", minimum, { headers: source.adminHeaders });
  assert.equal(configured.status, 200); assert.deepEqual(configured.body.retention, minimum);
  for (const name of retentionClasses) {
    assert.equal((await source.admin.request(source.root + "/retention", { [name]: 0 }, { headers: source.adminHeaders })).status, 400);
    assert.equal((await source.admin.request(source.root + "/retention", { [name]: 10001 }, { headers: source.adminHeaders })).status, 400);
  }
  assert.equal((await source.admin.request(`${source.root}/connections/${source.connectionId}/sync`, {}, { headers: source.adminHeaders })).status, 200);
  await source.provider.control({ behavior: "reject" });
  const rejectedInput = { ...input, operationId: randomUUID(), expectedRevision: 2, payload: { gate: "E62" } };
  assert.equal((await source.client.request(source.root + "/commands", rejectedInput, { headers: source.headers })).status, 202);
  const rejected = await eventually(() => source.client.request(source.root + "/operations/" + rejectedInput.operationId), value => value.body.status === "rejected");
  assert.equal(rejected.status, 200); assert.equal(rejected.body.code, "PROVIDER_REJECTED");
  const archived = await source.client.request(source.root + "/operations/" + input.operationId + "/original");
  assert.equal(archived.status, 200); assert.equal(archived.body.state, "archived"); assert.equal(archived.body.realm, "named");
  assert.equal(archived.body.actorId, source.actorId); assert.equal(archived.body.receipt.operationId, input.operationId);
  assert.equal(archived.body.receipt.detailsArchived, true); assert.equal(archived.body.receipt.result, undefined);
  assert.equal((await source.client.request(source.root + "/commands", input, { headers: source.headers })).status, 202);
  assert.equal((await source.client.request(source.root + "/commands", { ...input, payload: { gate: "E63" } }, { headers: source.headers })).status, 409);
  const stored = storedOriginals(source.lab.databasePath, source.workspaceId);
  assert.equal(stored.length, 2); assert.equal(stored.find(row => row.operationId === input.operationId)?.archived, true);
  assert.equal(source.wire.requests.filter(request => request.method === "POST" && request.path === "/commands").length, 2);
  assert.equal((await source.provider.control()).effects.length, 1);
  source.facts.retentionOutcome = { classes: configured.body.retention, archivedState: archived.body.state, archivedReceipt: archived.body.receipt,
    stored, providerEffects: 1, commandPosts: 2 };
});

const namedSourcesRollout: typeof sourcesRollout = {
  ...sourcesRollout,
  metadata: { name: "explicit-native-source-attribution-fixture" },
  async resolveBooleanEvaluation(key, value) {
    return { value: ["ui.sources", "ui.workspace-admin", "ui.client-naming"].includes(key) ? true : value, reason: "STATIC" };
  },
};

test("A scoped Native administrator preserves a closed source actor's immutable naming attribution in original recovery, diagnostics and export", async t => {
  const source = await nativeSourceRecoveryFixture(t, { evidenceName: "closed-source-actor", rollout: namedSourcesRollout });
  const prefix = source.root + "/client-naming";
  const profile = await source.client.request(prefix + "/profiles", { operationId: randomUUID(), kind: "portable", friendlyLabel: "Frozen closed source actor" }, { headers: source.headers });
  assert.equal(profile.status, 201);
  const currentReply = await source.client.request(prefix + "/current"); assert.equal(currentReply.status, 200);
  const current = currentNamingSchema.parse(currentReply.body); assert.equal(current.state, "unnamed");
  const associated = await source.client.request(prefix + "/associations", { operationId: randomUUID(), profileId: profile.body.value.id, station: "JFK", expectedBrowserRevision: current.reference.bindingRevision }, { headers: source.headers });
  assert.equal(associated.status, 201);
  const named = currentNamingSchema.parse((await source.client.request(prefix + "/current")).body);
  assert.equal(named.state, "named"); if (named.state !== "named") throw Error("The Native original requires an actual submitting-browser association.");
  const naming = { associationId: named.association.associationId, captureReference: named.association.captureReference };
  await source.provider.control({ behavior: "pending" });
  const input = { operationId: randomUUID(), command: "setGate", recordId: source.flight.id, generation: source.snapshot.generation, expectedRevision: source.flight.provenance.sourceRevision, payload: { gate: "D91" } };
  const admitted = await source.client.request(source.root + "/commands", input, { headers: { ...source.headers, ...namingHeaders(naming) } });
  assert.equal(admitted.status, 202);
  await eventually(() => source.client.request(source.root + "/operations/" + input.operationId), value => value.body.status === "externallyaccepted");
  const key = createHash("sha256").update(JSON.stringify([source.tenantId, input.operationId])).digest("hex").slice(0, 32);
  const before = await source.provider.control();
  assert.deepEqual(before.effects, []); assert.deepEqual(before.operations, [{ operationId: key, status: "accepted" }]);
  assert.equal(source.wire.requests.filter(request => request.method === "POST" && request.path === "/commands").length, 1);
  const originalReply = await source.admin.request(source.root + "/operations/" + input.operationId + "/original");
  assert.equal(originalReply.status, 202);
  const original = sourceOriginalResultSchema.parse(originalReply.body);
  assert.equal(original.state, "retained"); if (original.state !== "retained") throw Error("The admitted Native original must retain its exact details.");
  assert.equal(original.actorId, source.actorId); assert.deepEqual(original.envelope, input);
  assert.equal(original.target.externalId, sourceFlightExternalId); assert.equal(original.target.providerOperationId, key);
  const attribution = original.clientAttribution;
  assert.ok(attribution, "The typed immutable original must include its actual admitted naming capture.");
  assert.equal(attribution.actorId, source.actorId); assert.equal(attribution.operationId, input.operationId);
  assert.equal(attribution.clientAttribution?.code, profile.body.value.code);
  assert.equal(attribution.clientAttribution?.friendlyLabel, "Frozen closed source actor");
  assert.equal((await source.admin.request(prefix + "/profiles/" + profile.body.value.id + "/retire", { operationId: randomUUID(), expectedRevision: 1 }, { headers: source.adminHeaders })).status, 201);
  assert.equal((await source.client.request("/api/auth/sign-out", {})).status, 200);
  assert.equal((await source.client.session()).status, 401);
  const bootstrap = productBootstrapSchema.parse((await source.admin.request("/api/v1/app/bootstrap")).body);
  assert.notEqual(bootstrap.identity.actorId, source.actorId);
  assert.equal(bootstrap.workspaces.find(value => value.id === source.workspaceId)?.role, "administrator");
  assert.equal((await source.admin.request(source.root + "/snapshot")).body.canAdmin, true);
  const discovery = await source.admin.request(source.root + "/operations?limit=20"); assert.equal(discovery.status, 200);
  assert.deepEqual(discovery.body.operations.map((value: { operationId: string }) => value.operationId), [input.operationId]);
  const recoveredReply = await source.admin.request(source.root + "/operations/" + input.operationId + "/original"); assert.equal(recoveredReply.status, 202);
  const recovered = sourceOriginalResultSchema.parse(recoveredReply.body); assert.equal(recovered.state, "retained");
  if (recovered.state !== "retained") throw Error("Closing the actor cannot remove the admitted immutable original.");
  assert.deepEqual(recovered.envelope, input); assert.deepEqual(recovered.target, original.target); assert.deepEqual(recovered.clientAttribution, attribution);
  assert.equal(recovered.resumption, "unavailable");
  const diagnostics = await source.admin.request(source.root + "/diagnostics"), exported = await source.admin.request(source.root + "/export"), audit = await source.admin.request(source.root + "/audit?purpose=originals");
  assert.equal(diagnostics.status, 200); assert.equal(exported.status, 200); assert.equal(audit.status, 200);
  assert.deepEqual(diagnostics.body.operations.map((value: { operationId: string }) => value.operationId), [input.operationId]);
  assert.deepEqual(exported.body.operations.map((value: { operationId: string }) => value.operationId), [input.operationId]);
  source.facts.closedActorPrerequisites = { input, originalActor: source.actorId, currentAdministrator: bootstrap.identity.actorId, attribution, recovered, discovery: discovery.body, diagnostics: diagnostics.body, exported: exported.body, actorSessionStatus: 401, retiredProfile: profile.body.value.id, providerOriginals: before.operations, providerCommandPosts: 1, providerEffects: 0 };
  assert.deepEqual(diagnostics.body.clientAttributions, [attribution], "Scoped diagnostics must preserve the original closed actor's captured naming, rather than look up the current administrator's attribution.");
  assert.deepEqual(exported.body.clientAttributions, [attribution]);
  assert.ok(audit.body.entries.some((entry: { actorId: string; subject: string; code: string }) => entry.actorId === source.actorId && entry.subject === input.operationId && entry.code.startsWith("operation.")));
  assert.deepEqual((await source.provider.control()).effects, []);
  assert.equal(source.wire.requests.filter(request => request.method === "POST" && request.path === "/commands").length, 1);
  source.facts.closedActorRecovered = { original: recovered, attribution, diagnosticsAttributions: diagnostics.body.clientAttributions, exportedAttributions: exported.body.clientAttributions, providerCommandPosts: 1, providerEffects: 0 };
});
