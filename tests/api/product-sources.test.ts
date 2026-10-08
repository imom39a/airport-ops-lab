import { test } from "node:test";
import assert from "node:assert/strict";
import { nativeSourcesFixture, sourcesRollout } from "../support/product-sources-fixture.js";
import { sourceProfile, sourceProvider, eventually } from "../support/source-lab.js";
import { snapshotProvider } from "../support/snapshot-provider.js";
import { LabClient } from "./helpers.js";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ProductClient } from "../support/product-identity.js";
import { request as httpRequest } from "node:http";
import { testOrigin } from "./helpers.js";

test("a currently granted named source administrator reads the approved catalogue without a simulator run", async t => {
  const source = await nativeSourcesFixture(t);
  const result = await source.client.request(source.root + "/connections");
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.profiles[0].id, "controlled");
  assert.equal(result.body.profiles[0].namespace, "controlled-account");
  assert.deepEqual(result.body.connections, []);
  assert.equal(JSON.stringify(result.body).includes("source-secret"), false);
  assert.deepEqual((await source.control()).effects, []);
});

test("reviewed mapping transfer and rollback keep independent passenger owners and create fresh source generations", async t => {
  const passengerProvider = await sourceProvider(); t.after(() => passengerProvider.dispose());
  const passengerSeed = (await passengerProvider.control()).records[0];
  await passengerProvider.control({ record: { ...passengerSeed, revision: 2, deleted: true } });
  await passengerProvider.control({ record: { externalId: "synthetic-source-passenger", kind: "passenger", airline: "LAB", station: "JFK", revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { givenName: "Synthetic", familyName: "Source" } } });
  await passengerProvider.control({ record: { externalId: "synthetic-source-passenger-leg", kind: "passengerLeg", airline: "LAB", station: "JFK", revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { passengerId: "synthetic-source-passenger", operatingLegId: passengerSeed.externalId } } });
  const source = await nativeSourcesFixture(t, { profiles: base => [sourceProfile(base), sourceProfile(base, { id: "mapping-two", mappingVersion: 2 }), sourceProfile(passengerProvider.base, { id: "passengers", namespace: "passenger-account", capabilities: ["passenger.read"], relationshipNamespaces: { operatingLegId: "controlled-account" } })] });
  const create = async (profileId: string) => {
    const response = await source.client.request(source.root + "/connections", { profileId }, { headers: source.headers }); assert.equal(response.status, 201);
    const path = source.root + "/connections/" + response.body.id;
    assert.equal((await source.client.request(path + "/sync", {}, { headers: source.headers })).status, 200);
    return { id: response.body.id as string, path };
  };
  const first = await create("controlled"), passenger = await create("passengers");
  assert.equal((await source.client.request(first.path + "/activate", {}, { headers: source.headers })).status, 200);
  assert.equal((await source.client.request(passenger.path + "/activate", {}, { headers: source.headers })).status, 200);
  const before = await source.client.request(source.root + "/snapshot");
  assert.equal(before.body.generation, 2);
  const passengerRecords = before.body.records.filter((record: { provenance: { connectionId: string } }) => record.provenance.connectionId === passenger.id); assert.ok(passengerRecords.length > 0);
  const candidate = await create("mapping-two");
  const comparison = await source.client.request(candidate.path + "/comparison"); assert.equal(comparison.status, 200);
  assert.deepEqual(comparison.body.mapping.activeVersions, [1]); assert.equal(comparison.body.mapping.candidate, 2);
  assert.equal(comparison.body.recovery.lookup, true); assert.equal(comparison.body.authority.epochChanged, false);
  const selected = ["flight.read", "flight.setGate", "operation.lookup"];
  assert.equal((await source.client.request(candidate.path + "/activate", { capabilities: selected, replace: true }, { headers: source.headers })).status, 409, "Changed mapping needs a current explicit review.");
  const transferred = await source.client.request(candidate.path + "/activate", { capabilities: selected, replace: true, reviewFingerprint: comparison.body.reviewFingerprint }, { headers: source.headers }); assert.equal(transferred.status, 200, JSON.stringify(transferred.body));
  assert.equal(transferred.body.snapshot.generation, 3);
  assert.equal(transferred.body.snapshot.bindings.find((binding: { capability: string }) => binding.capability === "passenger.read").connectionId, passenger.id);
  assert.deepEqual(transferred.body.snapshot.records.filter((record: { provenance: { connectionId: string } }) => record.provenance.connectionId === passenger.id), passengerRecords);
  assert.equal((await source.client.request(first.path + "/sync", {}, { headers: source.headers })).status, 200);
  const rollbackReview = await source.client.request(first.path + "/comparison"); assert.equal(rollbackReview.status, 200);
  const rollback = await source.client.request(first.path + "/activate", { capabilities: selected, replace: true, reviewFingerprint: rollbackReview.body.reviewFingerprint }, { headers: source.headers }); assert.equal(rollback.status, 200, JSON.stringify(rollback.body));
  assert.equal(rollback.body.snapshot.generation, 4); assert.equal(rollback.body.connection.generation, 4);
  assert.equal(rollback.body.snapshot.bindings.find((binding: { capability: string }) => binding.capability === "flight.read").connectionId, first.id);
  assert.equal(rollback.body.snapshot.bindings.find((binding: { capability: string }) => binding.capability === "passenger.read").connectionId, passenger.id);
  assert.deepEqual((await source.control()).effects, []); assert.deepEqual((await source.control()).partyEffects, []);
});

test("native observers retain only explicit source capabilities and no configuration authority", async t => {
  const source = await nativeSourcesFixture(t, { accounts: [{ username: "source.observer", role: "observer", capabilities: ["flight.read"] }, { username: "source.empty", role: "observer", capabilities: [] }] });
  const connection = await source.client.request(source.root + "/connections", { profileId: "controlled" }, { headers: source.headers }); assert.equal(connection.status, 201);
  const path = source.root + "/connections/" + connection.body.id;
  assert.equal((await source.client.request(path + "/sync", {}, { headers: source.headers })).status, 200);
  assert.equal((await source.client.request(path + "/activate", {}, { headers: source.headers })).status, 200);
  const observer = new ProductClient(source.client.base), account = source.accounts[0]!;
  assert.equal((await observer.login(account.value.username, account.value.password)).status, 200);
  const view = await observer.request(source.root + "/snapshot"); assert.equal(view.status, 200); assert.ok(view.body.records.length > 0); assert.equal(view.body.canAdmin, false); assert.equal(view.body.canOperate, false);
  assert.ok(view.body.bindings.every((binding: { capability: string }) => binding.capability === "flight.read"));
  const headers = { "X-CSRF-Token": (await observer.session()).body.csrfToken };
  for (const action of ["test", "preview", "sync", "activate", "pause", "rotate", "update"]) assert.equal((await observer.request(path + "/" + action, {}, { headers })).status, 403, action);
  const empty = new ProductClient(source.client.base); assert.equal((await empty.login(source.accounts[1]!.value.username, source.accounts[1]!.value.password)).status, 200);
  assert.equal((await empty.request(source.root + "/snapshot")).status, 403);
  const legacy = await LabClient.create(source.client.base);
  const mixed = new ProductClient(source.client.base); mixed.cookie = observer.cookie + "; " + legacy.cookie;
  assert.equal((await mixed.request(source.root + "/snapshot")).status, 200);
  assert.equal((await observer.request("/api/auth/sign-out", {})).status, 200);
  assert.equal((await mixed.request(source.root + "/snapshot")).status, 401, "A valid demo cookie never supplies missing named authority.");
  assert.deepEqual((await source.control()).effects, []);
});

test("held native preview and synchronization recheck the exact device credential after independent provider waits", async t => {
  const flat = await snapshotProvider(); t.after(() => flat.close());
  const source = await nativeSourcesFixture(t, { profiles: base => [sourceProfile(base), sourceProfile(flat.base, { id: "flat", adapterId: "snapshot-inventory", namespace: "flat-account", capabilities: ["flight.read"], secretRef: "primary", secrets: { primary: "independent-inventory-secret" }, callbackSecretRef: undefined })] });
  const created = await source.client.request(source.root + "/connections", { profileId: "flat" }, { headers: source.headers }); assert.equal(created.status, 201);
  const path = source.root + "/connections/" + created.body.id;
  const second = new ProductClient(source.client.base); assert.equal((await second.login()).status, 200);
  await flat.control({ holdNextInventory: true });
  const preview = source.client.request(path + "/preview", {}, { headers: source.headers }); await eventually(() => flat.control(), value => value.heldInventories === 1);
  assert.equal((await source.client.request("/api/auth/sign-out", {})).status, 200);
  await flat.control({ releaseInventories: true }); assert.equal((await preview).status, 401);
  const sameActor = await second.request(source.root + "/snapshot"); assert.equal(sameActor.status, 200); assert.deepEqual(sameActor.body.records, []);
  const headers = { "X-CSRF-Token": (await second.session()).body.csrfToken };
  await flat.control({ holdNextInventory: true });
  const syncing = second.request(path + "/sync", {}, { headers }); await eventually(() => flat.control(), value => value.heldInventories === 1);
  assert.equal((await second.request("/api/auth/sign-out", {})).status, 200);
  await flat.control({ releaseInventories: true }); assert.equal((await syncing).status, 401);
  const third = new ProductClient(source.client.base); assert.equal((await third.login()).status, 200);
  const readback = await third.request(path); assert.equal(readback.status, 200); assert.equal(readback.body.ready, false); assert.equal(readback.body.health.lastSuccessAt, undefined); assert.equal(readback.body.checkpoint, null);
  assert.deepEqual((await flat.control()).effects, []); assert.deepEqual((await source.control()).effects, []);
});

test("native flat inventory declares its weaker protocol and preserves complete empty preview and partial retention", async t => {
  const flat = await snapshotProvider(); t.after(() => flat.close());
  const source = await nativeSourcesFixture(t, { profiles: base => [sourceProfile(base), sourceProfile(flat.base, { id: "flat", label: "Independent flat inventory", adapterId: "snapshot-inventory", namespace: "flat-account", capabilities: ["flight.read"], secretRef: "primary", secrets: { primary: "independent-inventory-secret" }, callbackSecretRef: undefined, stationBoard: { stations: { JFK: { departures: "complete", arrivals: "unknown" } } } })] });
  const catalog = await source.client.request(source.root + "/connections"); assert.equal(catalog.status, 200);
  assert.equal(catalog.body.profiles.find((profile: { id: string }) => profile.id === "flat").protocol, "snapshot-inventory");
  const created = await source.client.request(source.root + "/connections", { profileId: "flat" }, { headers: source.headers }); assert.equal(created.status, 201);
  const path = source.root + "/connections/" + created.body.id;
  await flat.control({ publication: { publicationId: "empty/opaque?1", coverage: "complete", inventory: [] } });
  const preview = await source.client.request(path + "/preview", {}, { headers: source.headers }); assert.equal(preview.status, 200);
  assert.equal(preview.body.complete, true); assert.deepEqual(preview.body.records, []); assert.equal(preview.body.checkpoint, null); assert.equal(preview.body.publicationId, "empty/opaque?1");
  await flat.control({ publication: { publicationId: "partial/opaque?2", coverage: "partial", inventory: [{ key: "weak-flight", category: "flight", carrier: "LAB", airport: "JFK", origin: "JFK", destination: "BOS", stand: "W2" }] } });
  const sync = await source.client.request(path + "/sync", {}, { headers: source.headers }); assert.equal(sync.status, 200, JSON.stringify(sync.body));
  assert.equal(sync.body.connection.ready, false); assert.equal(sync.body.connection.observationReady, true); assert.equal(sync.body.connection.observationCoverage, "partial");
  const review = await source.client.request(path + "/comparison"); assert.equal(review.body.activation.mode, "observations"); assert.deepEqual(review.body.activation.eligibleCapabilities, ["flight.read"]);
  const active = await source.client.request(path + "/activate", { capabilities: ["flight.read"], replace: true, reviewFingerprint: review.body.reviewFingerprint }, { headers: source.headers }); assert.equal(active.status, 200);
  assert.equal(active.body.snapshot.ready, false); assert.equal(active.body.snapshot.records.length, 1);
  const record = active.body.snapshot.records[0]; assert.equal(record.data.gate, "W2"); assert.equal(record.data.originDate, undefined); assert.equal(record.data.operatingFlightNumber, undefined); assert.equal(record.data.bookedCount, undefined);
  assert.deepEqual(record.provenance.sourceMetadata, { revision: "unavailable", observedAt: "unavailable", checkpoint: "unavailable", ordering: "none", publicationId: "partial/opaque?2" });
  await flat.control({ publication: { publicationId: "partial/empty?3", coverage: "partial", inventory: [] } });
  const partial = await source.client.request(path + "/sync", {}, { headers: source.headers }); assert.equal(partial.status, 200); assert.equal(partial.body.snapshot.records.length, 1);
  await flat.control({ publication: { publicationId: "complete/empty?4", coverage: "complete", inventory: [] } });
  const empty = await source.client.request(path + "/sync", {}, { headers: source.headers }); assert.equal(empty.status, 200); assert.deepEqual(empty.body.snapshot.records, []);
  const independent = await flat.control(); assert.deepEqual(independent.effects, []); assert.ok(independent.requests.every((request: { method: string; path: string }) => request.method === "GET" && ["/inventory", "/readiness"].includes(request.path)));
});

test("native maintenance cannot adopt a retained legacy unsent original when resuming dispatch", async t => {
  const source = await nativeSourcesFixture(t);
  const create = await source.client.request(source.root + "/connections", { profileId: "controlled" }, { headers: source.headers }); assert.equal(create.status, 201);
  const path = source.root + "/connections/" + create.body.id;
  assert.equal((await source.client.request(path + "/sync", {}, { headers: source.headers })).status, 200);
  const active = await source.client.request(path + "/activate", {}, { headers: source.headers }); assert.equal(active.status, 200);
  const legacy = await LabClient.create(source.client.base), legacyActor = (await legacy.request("/session")).body.actorId;
  assert.equal((await source.client.request(`/api/v1/app/operations/platform/tenants/${source.tenantId}/memberships`, { actorId: legacyActor, role: "member" }, { headers: source.headers })).status, 201);
  assert.equal((await source.client.request(source.root + "/grants", { actorId: legacyActor, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read", "flight.setGate", "operation.lookup"] }, { headers: source.headers })).status, 201);
  const legacyRoot = "/platform/workspaces/" + source.workspaceId, flight = active.body.snapshot.records.find((record: { kind: string }) => record.kind === "flightLeg");
  const original = { operationId: randomUUID(), command: "setGate", recordId: flight.id, generation: active.body.snapshot.generation, expectedRevision: flight.provenance.sourceRevision, payload: { gate: "B77" } };
  await source.control({ holdChanges: true });
  const syncing = source.client.request(path + "/sync", {}, { headers: source.headers });
  await eventually(() => source.control(), value => value.heldChanges === 1);
  const submitted = await legacy.request(legacyRoot + "/commands", original); assert.equal(submitted.status, 202, JSON.stringify(submitted.body));
  assert.equal((await source.client.request(path + "/pause", { dispatchPaused: true }, { headers: source.headers })).status, 200);
  const queued = await legacy.request(legacyRoot + "/operations/" + original.operationId);
  assert.equal(queued.body.status, "localaccepted"); assert.equal(queued.body.dispatchAdmission, "not-sent");
  const originalStore = new DatabaseSync(source.lab.databasePath, { readOnly: true });
  const storedOriginal = originalStore.prepare("SELECT operation.actor_id,operation.envelope,operation.destination,state.value FROM external_operations AS operation JOIN source_operation_state AS state ON operation.tenant_id=state.tenant_id AND operation.operation_id=state.operation_id WHERE operation.operation_id=?").get(original.operationId);
  originalStore.close();
  await writeFile(join(source.evidence, "retained-legacy-original.json"), JSON.stringify({ requestRealm: "legacy", nativeAdministrator: source.actorId, legacyActor, submitted: JSON.stringify(original), returnedReceipt: queued.body, storedOriginal }));
  await source.control({ releaseChanges: true }); assert.equal((await syncing).status, 200);
  const resumed = await source.client.request(path + "/pause", { dispatchPaused: false }, { headers: source.headers });
  assert.equal(resumed.status, 409, JSON.stringify(resumed.body)); assert.equal(resumed.body.error.code, "RECONCILIATION_REQUIRED");
  const retained = await legacy.request(legacyRoot + "/operations/" + original.operationId);
  assert.equal(retained.body.operationId, original.operationId); assert.equal(retained.body.connectionId, create.body.id); assert.equal(retained.body.status, "localaccepted"); assert.equal(retained.body.dispatchAdmission, "not-sent");
  assert.equal((await source.client.request(path)).body.dispatchPaused, true);
  assert.deepEqual((await source.control()).effects, []);
  const audit = await source.client.request(source.root + "/audit"); assert.equal(audit.status, 200);
  assert.ok(audit.body.entries.some((entry: { code: string; actorId: string; connectionId: string }) => entry.code === "connection.configured" && entry.actorId === source.actorId && entry.connectionId === create.body.id));
  assert.equal(JSON.stringify(audit.body).includes(original.operationId), false, "The native09 administration audit does not project source10 original identities or transitions.");
  assert.ok(audit.body.entries.every((entry: { code: string; connectionId: string }) => /^(connection\.|source\.)/.test(entry.code) && entry.connectionId === create.body.id));
});

test("a named source stream withdraws at current Sources rollout and never delivers original command wrappers", async t => {
  let enabled = true;
  const source = await nativeSourcesFixture(t, { rollout: { ...sourcesRollout, async resolveBooleanEvaluation(key, value) { return { value: key === "ui.sources" ? enabled : key === "ui.workspace-admin" ? true : value, reason: "STATIC" }; } } });
  const abort = new AbortController(); t.after(() => { abort.abort(); });
  const response = await fetch(source.client.base + source.root + "/events", { headers: { Cookie: source.client.cookie }, signal: abort.signal });
  assert.equal(response.status, 200);
  const reader = response.body!.getReader(), decoder = new TextDecoder();
  const first = decoder.decode((await reader.read()).value);
  assert.ok(first.includes("event: snapshot"));
  const ended = (async () => { for (;;) { const part = await reader.read(); if (part.done) return true; } })();
  enabled = false;
  let timeout: ReturnType<typeof setTimeout>;
  try { assert.equal(await Promise.race([ended, new Promise<boolean>(resolve => { timeout = setTimeout(() => resolve(false), 1500); })]), true, "Current Sources rollout withdrawal must close the protected stream."); }
  finally { clearTimeout(timeout!); abort.abort(); await ended.catch(() => {}); }
  assert.equal(first.includes('"operations"'), false, "Configuration views do not supply source10 original projections.");
  assert.equal((await source.client.request(source.root + "/snapshot")).status, 404);
  assert.deepEqual((await source.control()).effects, []);
});

test("named source preparation tests and previews independent provider facts before explicit ingestion and activation", async t => {
  const source = await nativeSourcesFixture(t);
  const created = await source.client.request(source.root + "/connections", { profileId: "controlled" }, { headers: source.headers });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const connection = source.root + "/connections/" + created.body.id;
  assert.equal(created.body.configurationVersion, 1); assert.equal(created.body.generation, 0); assert.equal(created.body.active, false);
  const tested = await source.client.request(connection + "/test", {}, { headers: source.headers });
  assert.equal(tested.status, 200, JSON.stringify(tested.body)); assert.equal(tested.body.connection.ready, false);
  const preview = await source.client.request(connection + "/preview", {}, { headers: source.headers });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  const providerRecords = (await source.control()).records;
  assert.ok(preview.body.records.length > 0);
  const flight = preview.body.records.find((record: { kind: string }) => record.kind === "flightLeg");
  const original = providerRecords.find((record: { externalId: string }) => record.externalId === flight.externalId);
  assert.equal(flight.data.gate, original.data.gate);
  assert.deepEqual((await source.client.request(source.root + "/snapshot")).body.records, [], "Preview installs no observations.");
  const synced = await source.client.request(connection + "/sync", {}, { headers: source.headers });
  assert.equal(synced.status, 200, JSON.stringify(synced.body)); assert.equal(synced.body.connection.ready, true);
  assert.deepEqual(synced.body.snapshot.records, [], "Prepared records remain inactive.");
  const activated = await source.client.request(connection + "/activate", {}, { headers: source.headers });
  assert.equal(activated.status, 200, JSON.stringify(activated.body)); assert.equal(activated.body.snapshot.generation, 1);
  assert.equal(activated.body.snapshot.bindings.find((binding: { capability: string }) => binding.capability === "flight.read").connectionId, created.body.id);
  assert.equal(activated.body.snapshot.records[0].provenance.connectionId, created.body.id);
  assert.equal(activated.body.connection.installation.id, source.tenantId + ":controlled:controlled-account");
  assert.deepEqual((await source.control()).effects, []);
});

test("held preview cannot return old candidate evidence after its credential configuration changes", async t => {
  const flat = await snapshotProvider(); t.after(() => flat.close());
  const source = await nativeSourcesFixture(t, { profiles: base => [sourceProfile(base), sourceProfile(flat.base, { id: "flat", adapterId: "snapshot-inventory", namespace: "flat-account", capabilities: ["flight.read"], secretRef: "primary", secrets: { primary: "independent-inventory-secret", next: "independent-inventory-secret" }, callbackSecretRef: undefined })] });
  const created = await source.client.request(source.root + "/connections", { profileId: "flat" }, { headers: source.headers }); assert.equal(created.status, 201);
  const path = source.root + "/connections/" + created.body.id;
  await flat.control({ holdNextInventory: true });
  const pending = source.client.request(path + "/preview", {}, { headers: source.headers });
  await eventually(() => flat.control(), value => value.heldInventories === 1);
  const rotated = await source.client.request(path + "/rotate", { secretRef: "next" }, { headers: source.headers }); assert.equal(rotated.status, 200);
  await flat.control({ releaseInventories: true });
  const obsolete = await pending;
  assert.equal(obsolete.status, 409, JSON.stringify(obsolete.body));
  assert.equal(obsolete.body.error.code, "SOURCE_CONFIGURATION_CHANGED");
  assert.deepEqual((await source.client.request(source.root + "/snapshot")).body.records, []);
  assert.deepEqual((await flat.control()).effects, []);
  assert.ok((await flat.control()).requests.every((request: { method: string; path: string }) => request.method === "GET" && ["/inventory", "/readiness"].includes(request.path)));
});

test("every native configuration entry rechecks current rollout after an incomplete HTTP body", async t => {
  let enabled = true, evaluations = 0;
  const source = await nativeSourcesFixture(t, { rollout: { ...sourcesRollout, async resolveBooleanEvaluation(key, value) { if (key === "ui.sources") evaluations++; return { value: key === "ui.sources" ? enabled : key === "ui.workspace-admin" ? true : value }; } } });
  const created = await source.client.request(source.root + "/connections", { profileId: "controlled" }, { headers: source.headers }); assert.equal(created.status, 201);
  const path = source.root + "/connections/" + created.body.id;
  const entries: [string, unknown][] = [[source.root + "/connections", { profileId: "controlled" }], [path + "/rotate", { secretRef: "primary" }], [path + "/update", { profileId: "controlled" }], [path + "/pause", { ingestionPaused: true }], ...["test", "preview", "sync", "activate"].map(action => [path + "/" + action, {}] as [string, unknown])];
  for (const [index, [url, input]] of entries.entries()) {
    const before = evaluations, body = JSON.stringify(input);
    let finish!: () => void;
    const result = new Promise<{ status: number; raw: string }>((resolve, reject) => {
      const request = httpRequest(source.client.base + url, { method: "POST", headers: { Cookie: source.client.cookie, Origin: testOrigin, ...source.headers, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } }, response => { let raw = ""; response.setEncoding("utf8"); response.on("data", part => raw += part); response.on("end", () => resolve({ status: response.statusCode!, raw })); });
      request.on("error", reject); request.write(body.slice(0, -1)); finish = () => request.end(body.slice(-1));
    });
    await eventually(async () => evaluations, count => count >= before + 2);
    enabled = false; finish();
    const denied = await result; assert.equal(denied.status, 404, url);
    await writeFile(join(source.evidence, `held-body-${index}.json`), JSON.stringify({ path: url, submitted: body, returned: denied }));
    enabled = true;
    const retained = await source.client.request(path); assert.equal(retained.status, 200); assert.equal(retained.body.configurationVersion, 1); assert.equal(retained.body.ingestionPaused, false); assert.equal(retained.body.ready, false); assert.equal(retained.body.usage.requests, 0);
    assert.equal((await source.client.request(source.root + "/connections")).body.connections.length, 1);
  }
  assert.deepEqual((await source.control()).effects, []);
});

test("source connectivity evidence cannot install after its exact credential is revoked during provider continuation admission", { timeout: 15000 }, async t => {
  const flat = await snapshotProvider(); t.after(() => flat.close());
  let evaluations = 0, holdAt = -1, release!: () => void, entered!: () => void;
  t.after(async () => { release?.(); });
  const barrier = new Promise<void>(resolve => { entered = resolve; }), held = new Promise<void>(resolve => { release = resolve; });
  const source = await nativeSourcesFixture(t, { profiles: () => [sourceProfile(flat.base, { id: "flat", adapterId: "snapshot-inventory", namespace: "flat-account", capabilities: ["flight.read"], secretRef: "primary", secrets: { primary: "independent-inventory-secret" }, callbackSecretRef: undefined })], rollout: { ...sourcesRollout, async resolveBooleanEvaluation(key, value) { if (key === "ui.sources" && ++evaluations === holdAt) { entered(); await held; } return { value: ["ui.sources", "ui.workspace-admin"].includes(key) ? true : value }; } } });
  const created = await source.client.request(source.root + "/connections", { profileId: "flat" }, { headers: source.headers }); assert.equal(created.status, 201);
  const path = source.root + "/connections/" + created.body.id, second = new ProductClient(source.client.base); assert.equal((await second.login()).status, 200);
  holdAt = evaluations + 4;
  const testing = source.client.request(path + "/test", {}, { headers: source.headers }); await barrier;
  try {
    assert.ok((await flat.control()).requests.some((item: { path: string }) => item.path === "/readiness"));
    assert.equal((await source.client.request("/api/auth/sign-out", {})).status, 200);
  } finally { release(); }
  assert.equal((await testing).status, 401);
  const readback = await second.request(path); assert.equal(readback.status, 200); assert.equal(readback.body.health.connectivity, undefined); assert.equal(readback.body.health.lastTestAt, undefined); assert.equal(readback.body.health.lastSuccessAt, undefined);
  assert.deepEqual((await flat.control()).effects, []);
});

test("source health and polling preserve known observations while connectivity cannot renew expired coverage", async t => {
  const flat = await snapshotProvider(); t.after(() => flat.close());
  let now = Date.parse("2026-10-07T19:00:00.000Z");
  const source = await nativeSourcesFixture(t, { now: () => now, profiles: () => [sourceProfile(flat.base, { id: "flat", adapterId: "snapshot-inventory", namespace: "flat-account", capabilities: ["flight.read"], secretRef: "primary", secrets: { primary: "independent-inventory-secret" }, callbackSecretRef: undefined, pollIntervalMs: 100, freshnessMs: 1000 })] });
  const created = await source.client.request(source.root + "/connections", { profileId: "flat" }, { headers: source.headers }); assert.equal(created.status, 201);
  const path = source.root + "/connections/" + created.body.id;
  const manualSync = (expectedStatus: 200 | 502) => eventually(() => source.client.request(path + "/sync", {}, { headers: source.headers }), result => {
    if (result.status === 429 && result.body.error?.code === "SOURCE_BUSY") return false;
    assert.equal(result.status, expectedStatus);
    return true;
  }, "The busy source did not release its request slot");
  assert.equal((await source.client.request(path + "/sync", {}, { headers: source.headers })).status, 200);
  const activated = await source.client.request(path + "/activate", {}, { headers: source.headers }); assert.equal(activated.status, 200);
  const originalSync = activated.body.connection.health.lastSuccessAt;
  assert.equal((await source.client.request(path + "/pause", { ingestionPaused: true }, { headers: source.headers })).status, 200);
  now += 1001;
  const tested = await source.client.request(path + "/test", {}, { headers: source.headers }); assert.equal(tested.status, 200); assert.equal(tested.body.connection.health.lastSuccessAt, originalSync);
  const expired = await source.client.request(source.root + "/snapshot"); assert.equal(expired.body.sourceHealth.stale, true); assert.equal(expired.body.records.length, activated.body.snapshot.records.length);
  await flat.control({ available: false });
  assert.equal((await source.client.request(path + "/pause", { ingestionPaused: false }, { headers: source.headers })).status, 200);
  const unavailable = await manualSync(502); assert.equal(unavailable.status, 502);
  const failed = await source.client.request(source.root + "/snapshot"); assert.equal(failed.body.sourceHealth.state, "failed"); assert.equal(failed.body.sourceHealth.code, "SOURCE_HTTP_FAILED"); assert.equal(failed.body.records.length, expired.body.records.length);
  const pausedAfterFailure = await source.client.request(path + "/pause", { ingestionPaused: true }, { headers: source.headers }); assert.equal(pausedAfterFailure.status, 200); assert.equal(pausedAfterFailure.body.health.lastSuccessAt, originalSync);
  await flat.control({ available: true });
  const connectivity = await eventually(() => source.client.request(path + "/test", {}, { headers: source.headers }), result => {
    if (result.status === 429 && result.body.error?.code === "SOURCE_BUSY") return false;
    assert.equal(result.status, 200);
    return true;
  }, "The paused source did not release its request slot");
  assert.equal(connectivity.body.connection.ready, false); assert.equal(connectivity.body.connection.health.lastSuccessAt, originalSync);
  assert.equal((await source.client.request(path + "/pause", { ingestionPaused: false }, { headers: source.headers })).status, 200);
  const recovered = await manualSync(200); assert.equal(recovered.status, 200); assert.equal(recovered.body.snapshot.sourceHealth.stale, false);
  const inspection = await flat.control();
  await flat.control({ publication: { ...inspection.publication, publicationId: "poll/current?2", inventory: inspection.publication.inventory.map((record: { stand: string }) => ({ ...record, stand: "POLL9" })) } }); now += 101;
  const current = await eventually(() => source.client.request(source.root + "/snapshot"), value => value.body.records.some((record: { data: { gate: string } }) => record.data.gate === "POLL9"));
  assert.equal(current.body.generation, 1);
  const observed = await flat.control(); assert.ok(observed.requests.length > inspection.requests.length); assert.deepEqual(observed.effects, []); assert.ok(observed.requests.every((item: { path: string }) => ["/inventory", "/readiness"].includes(item.path)));
});

test("native source scope and maintenance validation preserve account identity and independent pause axes", async t => {
  const source = await nativeSourcesFixture(t);
  for (const input of [{ profileId: "invented" }, { profileId: "controlled", namespace: "different-account" }, { profileId: "controlled", baseUrl: "http://arbitrary.invalid" }]) assert.ok([400, 422].includes((await source.client.request(source.root + "/connections", input, { headers: source.headers })).status));
  const created = await source.client.request(source.root + "/connections", { profileId: "controlled" }, { headers: source.headers }); assert.equal(created.status, 201);
  const path = source.root + "/connections/" + created.body.id;
  assert.equal((await source.client.request(path + "/rotate", { secretRef: "a-secret-value" }, { headers: source.headers })).status, 422);
  for (const input of [{ stations: [] }, { stations: ["JFK", "JFK"] }, { airlines: ["OTHER"] }, { capabilities: ["boarding.board"] }, { endpoint: "invalid" }]) assert.ok([400, 422].includes((await source.client.request(path + "/update", input, { headers: source.headers })).status));
  const synced = await source.client.request(path + "/sync", {}, { headers: source.headers }); assert.equal(synced.status, 200);
  const active = await source.client.request(path + "/activate", {}, { headers: source.headers }); assert.equal(active.status, 200);
  assert.equal((await source.client.request(path + "/update", { profileId: "controlled" }, { headers: source.headers })).status, 409);
  const rotated = await source.client.request(path + "/rotate", { secretRef: "primary" }, { headers: source.headers }); assert.equal(rotated.status, 200); assert.equal(rotated.body.id, created.body.id); assert.equal(rotated.body.namespace, created.body.namespace); assert.deepEqual(rotated.body.checkpoint, active.body.connection.checkpoint);
  const owned = (await source.client.request(source.root + "/snapshot")).body; assert.equal(owned.generation, active.body.snapshot.generation); assert.ok(owned.bindings.every((binding: { configurationVersion: number }) => binding.configurationVersion === 2));
  assert.equal((await source.client.request(path + "/pause", { ingestionPaused: true }, { headers: source.headers })).status, 200);
  const paused = await source.client.request(path + "/pause", { dispatchPaused: true }, { headers: source.headers }); assert.equal(paused.status, 200); assert.equal(paused.body.ingestionPaused, true);
  const resumedIngestion = await source.client.request(path + "/pause", { ingestionPaused: false }, { headers: source.headers }); assert.equal(resumedIngestion.status, 200); assert.equal(resumedIngestion.body.dispatchPaused, true);
  const resumedDispatch = await source.client.request(path + "/pause", { dispatchPaused: false }, { headers: source.headers }); assert.equal(resumedDispatch.status, 200); assert.equal(resumedDispatch.body.ingestionPaused, false);
  assert.deepEqual((await source.control()).effects, []); assert.deepEqual((await source.control()).partyEffects, []);
});

test("native action activation and post-provider synchronization cannot awaken an unsupported original", { timeout: 15000 }, async t => {
  let now = Date.now();
  const source = await nativeSourcesFixture(t, { now: () => now, profiles: base => [sourceProfile(base, { maxRequestsPerMinute: 3 })] });
  const save = (path: string, body: unknown) => source.client.request(path, body, { headers: source.headers });
  const created = await save(source.root + "/connections", { profileId: "controlled" }); assert.equal(created.status, 201);
  const path = source.root + "/connections/" + created.body.id;
  assert.equal((await save(path + "/sync", {})).status, 200);
  const activated = await save(path + "/activate", {}); assert.equal(activated.status, 200);
  const prior = (await source.client.request(path)).body;
  const legacy = await LabClient.create(source.client.base), legacyActor = (await legacy.request("/session")).body.actorId;
  assert.equal((await save(`/api/v1/app/operations/platform/tenants/${source.tenantId}/memberships`, { actorId: legacyActor, role: "member" })).status, 201);
  assert.equal((await save(source.root + "/grants", { actorId: legacyActor, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read", "flight.setGate", "operation.lookup"] })).status, 201);
  const flight = activated.body.snapshot.records.find((record: { kind: string }) => record.kind === "flightLeg");
  const original = { operationId: randomUUID(), command: "setGate", recordId: flight.id, generation: activated.body.snapshot.generation, expectedRevision: flight.provenance.sourceRevision, payload: { gate: "B77" } };
  const independent = await source.control(), changed = independent.records[0]; changed.revision += 1; changed.data.gate = "R88";
  await source.control({ record: changed, holdChanges: true });
  const syncing = save(path + "/sync", {});
  const readOriginal = () => { const database = new DatabaseSync(source.lab.databasePath, { readOnly: true }); try { const row = database.prepare("SELECT tenant_id,operation_id,workspace_id,actor_id,connection_id,envelope,destination FROM external_operations WHERE operation_id=?").get(original.operationId); const state = database.prepare("SELECT value FROM source_operation_state WHERE operation_id=?").get(original.operationId); return { row, state }; } finally { database.close(); } };
  let stored: ReturnType<typeof readOriginal> | undefined;
  try {
    await eventually(() => source.control(), value => value.heldChanges === 1);
    const legacyPath = `/api/v1/platform/workspaces/${source.workspaceId}/commands`, encoded = JSON.stringify(original), acceptedReply = await fetch(source.client.base + legacyPath, { method: "POST", headers: { Cookie: legacy.cookie, Origin: testOrigin, "Content-Type": "application/json", "X-CSRF-Token": legacy.csrf }, body: encoded }), raw = await acceptedReply.text(); await writeFile(join(source.evidence, "legacy-submission.json"), JSON.stringify({ requestRealm: "legacy", path: legacyPath, method: "POST", submitted: encoded, status: acceptedReply.status, returned: raw })); assert.equal(acceptedReply.status, 202, raw);
    await eventually(() => legacy.request(`/platform/workspaces/${source.workspaceId}/operations/${original.operationId}`), value => value.body.dispatchAdmission === "not-sent");
    stored = readOriginal();
    const denial = await save(path + "/activate", {}); assert.equal(denial.status, 409, JSON.stringify(denial.body)); assert.equal(denial.body.error.code, "RECONCILIATION_REQUIRED");
    assert.equal((await source.client.request(source.root + "/snapshot")).body.generation, activated.body.snapshot.generation);
    assert.deepEqual(readOriginal().row, stored.row);
    const facts = await source.control(); assert.deepEqual(facts.effects, []); assert.deepEqual(facts.operations, []);
  } finally { await source.control({ releaseChanges: true }); }
  const deniedSync = await syncing; assert.equal(deniedSync.status, 409, JSON.stringify(deniedSync.body)); assert.equal(deniedSync.body.error.code, "RECONCILIATION_REQUIRED");
  const retained = (await source.client.request(path)).body, view = (await source.client.request(source.root + "/snapshot")).body;
  assert.equal(retained.dispatchPaused, false); assert.equal(retained.configurationVersion, prior.configurationVersion); assert.deepEqual(retained.checkpoint, prior.checkpoint); assert.equal(retained.health.lastSuccessAt, prior.health.lastSuccessAt);
  assert.deepEqual(view.records, activated.body.snapshot.records); assert.equal(view.generation, activated.body.snapshot.generation); assert.deepEqual(readOriginal().row, stored!.row);
  const originalReceipt = await legacy.request(`/platform/workspaces/${source.workspaceId}/operations/${original.operationId}`); assert.equal(originalReceipt.body.status, "localaccepted"); assert.equal(originalReceipt.body.dispatchAdmission, "not-sent"); assert.equal(originalReceipt.body.attempts, 0);
  const noCommand = await source.control(); assert.deepEqual(noCommand.effects, []); assert.deepEqual(noCommand.operations, []);
  await writeFile(join(source.evidence, "bridge-held-fences.json"), JSON.stringify({ requestRealm: "legacy", legacyActor, nativeAdministrator: source.actorId, submitted: JSON.stringify(original), storedBefore: stored, storedAfter: readOriginal(), deniedSync: deniedSync.body, independent: noCommand }));
  assert.equal((await save(path + "/pause", { dispatchPaused: true })).status, 200); now += 61000;
  const ordinary = await save(path + "/sync", {}); assert.equal(ordinary.status, 200, JSON.stringify(ordinary.body)); assert.equal(ordinary.body.connection.dispatchPaused, true); assert.equal(ordinary.body.snapshot.records[0].data.gate, "R88"); assert.deepEqual(readOriginal().row, stored!.row);
  const final = await source.control(); assert.deepEqual(final.effects, []); assert.deepEqual(final.operations, []);
});
