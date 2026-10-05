import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { sourceLab, sourceProvider, sourceProfile, gateRequest, eventually } from "../support/source-lab.js";

test("nonoverlapping airline capability owners expose scoped union views and dispatch to the selected owner", async () => {
  const other = await sourceProvider();
  const profile = sourceProfile(other.base, { id: "zz-source", namespace: "zz-account", airlines: ["ZZ"] });
  const x = await sourceLab({}, { profiles: [profile], scope: { airlines: ["LAB", "ZZ"] } });
  try {
    const seed = (await other.control()).records[0];
    await other.control({ record: { ...seed, airline: "ZZ", data: { ...seed.data, operatingCarrier: "ZZ", displayFlight: "ZZ 102" }, revision: 2 } });
    const a = await x.create();
    const b = await x.create("zz-source", { capabilities: ["flight.read", "flight.setGate", "operation.lookup"] });
    assert.equal(b.snapshot.records.length, 2);
    assert.equal(new Set(b.snapshot.records.map((record: any) => record.id)).size, 2);
    await x.c.request(`${x.root}/connections/${a.connection.id}/pause`, { dispatchPaused: true });
    const union = (await x.c.request(`${x.root}/snapshot`)).body;
    assert.equal(union.bindings.find((binding: any) => binding.airline === "LAB" && binding.capability === "flight.setGate").available, false);
    assert.equal(union.bindings.find((binding: any) => binding.airline === "ZZ" && binding.capability === "flight.setGate").available, true);
    assert.ok(union.capabilities.includes("flight.setGate"));
    const target = union.records.find((record: any) => record.airline === "ZZ");
    const request = gateRequest({ ...union, records: [target] }, "ZZ20");
    await x.c.request(`${x.root}/commands`, request);
    const receipt = await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => value.body.status === "confirmed");
    assert.equal(receipt.body.connectionId, b.connection.id);
    assert.equal((await other.control()).effects.length, 1); assert.equal((await x.control()).effects.length, 0);
    await x.c.request(`${x.root}/grants`, { actorId: x.actorId, role: "facilitator", airlines: ["ZZ"], stations: ["JFK"] });
    const scoped = (await x.c.request(`${x.root}/snapshot`)).body;
    assert.ok(scoped.bindings.every((binding: any) => binding.airline === "ZZ"));
    assert.ok(scoped.records.every((record: any) => record.airline === "ZZ"));
    assert.notEqual(scoped.connectionId, a.connection.id);
    assert.equal((await x.c.request(`${x.root}/commands`, gateRequest(a.snapshot))).body.error.code, "STALE_GENERATION");
  } finally { await x.dispose(); await other.dispose(); }
});

test("a competing owner requires explicit replacement while independent read and command owners remain bound", async () => {
  const x = await sourceLab();
  try {
    const a = await x.create("controlled", { capabilities: ["flight.read"] });
    const b = (await x.c.request(`${x.root}/connections`, { profileId: "controlled" })).body;
    await x.c.request(`${x.root}/connections/${b.id}/sync`, {});
    assert.equal((await x.c.request(`${x.root}/connections/${b.id}/activate`, { capabilities: ["flight.read"] })).body.error.code, "SOURCE_OWNER_CONFLICT");
    const commandOwner = await x.c.request(`${x.root}/connections/${b.id}/activate`, { capabilities: ["flight.setGate", "operation.lookup"] });
    assert.equal(commandOwner.status, 200);
    const view = commandOwner.body.snapshot;
    assert.equal(view.bindings.find((binding: any) => binding.capability === "flight.read").connectionId, a.connection.id);
    assert.equal(view.bindings.find((binding: any) => binding.capability === "flight.setGate").connectionId, b.id);
    const request = gateRequest(view); await x.c.request(`${x.root}/commands`, request);
    assert.equal((await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => value.body.status === "confirmed")).body.connectionId, b.id);
    assert.equal((await x.control()).effects.length, 1);
  } finally { await x.dispose(); }
});

test("independent passenger and flight owners form one authorized view only through an approved namespace relationship", async () => {
  const passengers = await sourceProvider(), unrelated = await sourceProvider();
  const passengerProfile = sourceProfile(passengers.base, { id: "passengers", namespace: "passenger-account", capabilities: ["passenger.read"], relationshipNamespaces: { operatingLegId: "controlled-account" } });
  const otherProfile = sourceProfile(unrelated.base, { id: "unrelated", namespace: "unrelated-account", capabilities: ["passenger.read"] });
  const x = await sourceLab({}, { profiles: [passengerProfile, otherProfile] });
  try {
    const flight = await x.create();
    for (const provider of [passengers, unrelated]) {
      const seed = (await provider.control()).records[0]; await provider.control({ record: { ...seed, revision: 2, deleted: true } });
      await provider.control({ record: { externalId: "same-passenger-leg", kind: "passengerLeg", airline: "LAB", station: "JFK", revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { passengerId: "same-passenger", operatingLegId: seed.externalId } } });
    }
    const passenger = await x.create("passengers", { capabilities: ["passenger.read"] });
    assert.equal(passenger.snapshot.records.length, 2);
    const leg = passenger.snapshot.records.find((record: any) => record.kind === "passengerLeg");
    assert.equal(leg.relationships.operatingLegId.id, flight.snapshot.records[0].id);
    assert.equal(leg.provenance.connectionId, passenger.connection.id);
    const replacement = (await x.c.request(`${x.root}/connections`, { profileId: "unrelated" })).body;
    await x.c.request(`${x.root}/connections/${replacement.id}/sync`, {});
    const comparison = (await x.c.request(`${x.root}/connections/${replacement.id}/comparison`)).body;
    const replaced = await x.c.request(`${x.root}/connections/${replacement.id}/activate`, { capabilities: ["passenger.read"], replace: true, reviewFingerprint: comparison.reviewFingerprint });
    const unlinked = replaced.body.snapshot.records.find((record: any) => record.kind === "passengerLeg");
    assert.notEqual(unlinked.id, leg.id);
    assert.notEqual(unlinked.relationships.operatingLegId.id, flight.snapshot.records[0].id);
    assert.equal(replaced.body.snapshot.records.find((record: any) => record.kind === "flightLeg").provenance.connectionId, flight.connection.id);
    const request = gateRequest(replaced.body.snapshot, "OWNED"); await x.c.request(`${x.root}/commands`, request);
    assert.equal((await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => value.body.status === "confirmed")).body.connectionId, flight.connection.id);
    assert.equal((await x.control()).effects.length, 1); assert.equal((await passengers.control()).effects.length, 0); assert.equal((await unrelated.control()).effects.length, 0);
  } finally { await x.dispose(); await passengers.dispose(); await unrelated.dispose(); }
});

test("reviewed mapping cutover updates equal-revision provenance and rollback creates a fresh fenced generation", async () => {
  const x = await sourceLab({}, { profiles: (base) => [sourceProfile(base, { id: "mapping-two", mappingVersion: 2 })] });
  try {
    const a = await x.create();
    const candidate = (await x.c.request(`${x.root}/connections`, { profileId: "controlled" })).body;
    assert.equal((await x.c.request(`${x.root}/connections/${a.connection.id}/update`, { capabilities: ["flight.read"] })).body.error.code, "SOURCE_UPDATE_REQUIRES_CANDIDATE");
    const updated = await x.c.request(`${x.root}/connections/${candidate.id}/update`, { profileId: "mapping-two", capabilities: ["flight.read"] });
    assert.equal(updated.body.configurationVersion, 2);
    assert.notEqual(updated.body.configurationFingerprint, a.connection.configurationFingerprint);
    await x.c.request(`${x.root}/connections/${candidate.id}/sync`, {});
    const comparison = (await x.c.request(`${x.root}/connections/${candidate.id}/comparison`)).body;
    assert.equal(comparison.coverage.candidate.flightLeg, 1); assert.equal(comparison.mapping.candidate, 2); assert.equal(comparison.policy.candidate, 1);
    assert.equal((await x.c.request(`${x.root}/connections/${candidate.id}/activate`, { capabilities: ["flight.read"], replace: true })).body.error.code, "SOURCE_REVIEW_REQUIRED");
    const changed = await x.c.request(`${x.root}/connections/${candidate.id}/activate`, { capabilities: ["flight.read"], replace: true, reviewFingerprint: comparison.reviewFingerprint });
    assert.equal(changed.status, 200); assert.equal(changed.body.snapshot.generation, 2);
    assert.equal(changed.body.snapshot.records[0].provenance.connectionId, candidate.id);
    assert.equal(changed.body.snapshot.records[0].provenance.mappingVersion, 2);
    assert.equal((await x.c.request(`${x.root}/connections/${a.connection.id}/activate`, { capabilities: ["flight.read"], replace: true, reviewFingerprint: comparison.reviewFingerprint })).body.error.code, "SOURCE_REVIEW_STALE");
    await x.c.request(`${x.root}/connections/${a.connection.id}/sync`, {});
    const rollback = (await x.c.request(`${x.root}/connections/${a.connection.id}/comparison`)).body;
    const restored = await x.c.request(`${x.root}/connections/${a.connection.id}/activate`, { capabilities: ["flight.read"], replace: true, reviewFingerprint: rollback.reviewFingerprint });
    assert.equal(restored.status, 200); assert.equal(restored.body.snapshot.generation, 3);
    assert.equal(restored.body.snapshot.records[0].provenance.connectionId, a.connection.id);
    assert.equal((await x.c.request(`${x.root}/commands`, gateRequest(a.snapshot))).body.error.code, "STALE_GENERATION");
    assert.equal((await x.control()).effects.length, 0);
  } finally { await x.dispose(); }
});

test("failed replacement preparation leaves the old source and capability owner active", async () => {
  const x = await sourceLab();
  try {
    const a = await x.create(), candidate = (await x.c.request(`${x.root}/connections`, { profileId: "controlled" })).body;
    await x.control({ complete: false });
    assert.equal((await x.c.request(`${x.root}/connections/${candidate.id}/sync`, {})).body.error.code, "SNAPSHOT_INCOMPLETE");
    assert.equal((await x.c.request(`${x.root}/connections/${candidate.id}/activate`, {})).body.error.code, "SOURCE_NOT_READY");
    const retained = (await x.c.request(`${x.root}/snapshot`)).body;
    assert.equal(retained.connectionId, a.connection.id); assert.equal(retained.generation, 1);
    assert.ok(retained.bindings.every((binding: any) => binding.connectionId === a.connection.id));
  } finally { await x.dispose(); }
});

test("late retired-source evidence stays on its original checkpoint while the replacement view and original receipt remain stable", async () => {
  const x = await sourceLab();
  try {
    const a = await x.create(), request = gateRequest(a.snapshot, "EVIDENCE");
    await x.control({ behavior: "lose-reply" }); await x.c.request(`${x.root}/commands`, request);
    await eventually(x.control, (value: any) => value.effects.length === 1);
    const confirmed = await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => value.body.status === "confirmed");
    const candidate = (await x.c.request(`${x.root}/connections`, { profileId: "controlled" })).body;
    const prepared = (await x.c.request(`${x.root}/connections/${candidate.id}/sync`, {})).body.connection;
    const record = (await x.control()).records[0];
    await x.control({ record: { ...record, revision: record.revision + 1, data: { ...record.data, gate: "LATE" } }, holdChanges: true });
    const late = x.c.request(`${x.root}/connections/${a.connection.id}/sync`, {});
    await eventually(x.control, (value: any) => value.heldChanges === 1);
    assert.equal((await x.c.request(`${x.root}/connections/${candidate.id}/activate`, {})).status, 200);
    await x.control({ releaseChanges: true }); assert.equal((await late).status, 200);
    const retired = (await x.c.request(`${x.root}/connections/${a.connection.id}`)).body;
    assert.equal(retired.active, false); assert.ok(retired.checkpoint.cursor > prepared.checkpoint.cursor);
    const current = (await x.c.request(`${x.root}/snapshot`)).body;
    assert.equal(current.records[0].data.gate, "EVIDENCE"); assert.equal(current.records[0].provenance.connectionId, candidate.id);
    const original = (await x.c.request(`${x.root}/operations/${request.operationId}`)).body;
    assert.equal(original.connectionId, a.connection.id); assert.deepEqual(original.result, confirmed.body.result);
    assert.equal((await x.c.request(`${x.root}/connections/${a.connection.id}/pause`, { dispatchPaused: false })).body.error.code, "DISPATCH_OWNER_FENCED");
    assert.equal((await x.control()).effects.length, 1);
  } finally { await x.control({ releaseChanges: true }); await x.dispose(); }
});

test("callback replay evidence outlives admission age through the complete signature validity window", async () => {
  let now = Date.now(); const x = await sourceLab({}, { now: () => now });
  try {
    const { connection } = await x.create(); const url = `${x.h.base}/api/v1/source-callbacks/${connection.id}`;
    const text = JSON.stringify({ eventId: "future-notice", occurredAt: new Date(now + 299999).toISOString(), event: "source.changed" });
    const headers = { "Content-Type": "application/json", "X-Source-Signature": "sha256=" + createHmac("sha256", "source-callback-secret").update(text).digest("hex") };
    const original = await fetch(url, { method: "POST", headers, body: text }); assert.equal(original.status, 202); await original.body?.cancel();
    now += 300001;
    const replay = await fetch(url, { method: "POST", headers, body: text }); assert.equal(replay.status, 409); assert.equal((await replay.json()).error.code, "CALLBACK_REPLAY");
  } finally { await x.dispose(); }
});

test("callbacks cannot select a tenant, revive retired ingestion, or bypass tenant admission bounds", async () => {
  const x = await sourceLab({ maxRequestsPerMinute: 10000 });
  const send = async (id: string, value: unknown) => {
    const text = JSON.stringify(value);
    const response = await fetch(`${x.h.base}/api/v1/source-callbacks/${id}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Source-Signature": "sha256=" + createHmac("sha256", "source-callback-secret").update(text).digest("hex") }, body: text });
    return { status: response.status, body: await response.json() };
  };
  try {
    const a = await x.create(), b = await x.create(); const occurredAt = new Date().toISOString();
    assert.equal((await send(b.connection.id, { eventId: "wrong-scope", occurredAt, event: "source.changed", tenantId: "another-tenant" })).body.error.code, "CALLBACK_SCHEMA_INVALID");
    assert.equal((await send(a.connection.id, { eventId: "retired", occurredAt, event: "source.changed" })).body.error.code, "CALLBACK_SOURCE_FENCED");
    for (let i = 0; i < 240; i++) assert.equal((await send(b.connection.id, { eventId: `bounded-${i}`, occurredAt, event: "source.changed" })).status, 202);
    assert.equal((await send(b.connection.id, { eventId: "overloaded", occurredAt, event: "source.changed" })).body.error.code, "CALLBACK_TENANT_ADMISSION_LIMIT");
    assert.equal((await send(b.connection.id, { eventId: "bounded-0", occurredAt, event: "source.changed" })).body.error.code, "CALLBACK_REPLAY");
    assert.equal((await x.c.request(`${x.root}/snapshot`)).body.connectionId, b.connection.id);
    assert.equal((await x.control()).effects.length, 0);
  } finally { await x.dispose(); }
});

test("elapsed source freshness is distinct from transport activity and pending counts respect actor visibility", async () => {
  let now = Date.now(); const x = await sourceLab({ freshnessMs: 1000 }, { now: () => now });
  try {
    const { snapshot, connection } = await x.create(); now += 1100;
    const stale = (await x.c.request(`${x.root}/snapshot`)).body;
    assert.equal(stale.sourceHealth.stale, true); assert.equal(stale.sourceHealth.ageMs, 1100);
    assert.ok(!stale.capabilities.includes("flight.setGate"));
    assert.equal((await x.c.request(`${x.root}/commands`, gateRequest(stale))).body.error.code, "SOURCE_STALE");
    await x.c.request(`${x.root}/connections/${connection.id}/sync`, {});
    const fresh = (await x.c.request(`${x.root}/snapshot`)).body;
    assert.equal(fresh.sourceHealth.stale, false); assert.equal(fresh.sourceHealth.ageMs, 0);
    await x.control({ behavior: "pending" }); const request = gateRequest(fresh); await x.c.request(`${x.root}/commands`, request);
    await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => value.body.status === "externallyaccepted");
    assert.equal((await x.c.request(`${x.root}/snapshot`)).body.sourceHealth.backlog, 1);
    const observer = await x.h.client(); const actorId = (await observer.request("/session")).body.actorId;
    assert.equal((await x.c.request(`/platform/tenants/${x.tenant.id}/memberships`, { actorId, role: "member" })).status, 201);
    assert.equal((await x.c.request(`${x.root}/grants`, { actorId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] })).status, 201);
    assert.equal((await observer.request(`${x.root}/snapshot`)).body.sourceHealth.backlog, 0);
    assert.equal((await observer.request(`${x.root}/operations/${request.operationId}`)).status, 404);
  } finally { await x.dispose(); }
});
