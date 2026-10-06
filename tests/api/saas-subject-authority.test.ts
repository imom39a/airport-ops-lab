import test from "node:test";
import assert from "node:assert/strict";
import { sourceLab, sourceProvider, sourceProfile, provisionSource, gateRequest, eventually } from "../support/source-lab.js";

type SourceLab = Awaited<ReturnType<typeof sourceLab>>;
const actions = ["flight.setGate", "operation.lookup"];

async function desk(x: SourceLab) {
  const response = await x.c.request(`/platform/tenants/${x.tenant.id}/workspaces`, {
    name: "Overlapping departure desk", mode: "connected", airlines: ["LAB"], stations: ["JFK"],
  });
  assert.equal(response.status, 201);
  const root = `/platform/workspaces/${response.body.id}`;
  assert.equal((await x.c.request(`${root}/grants`, { actorId: x.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"] })).status, 201);
  return root;
}

async function prepare(x: SourceLab, root: string, profileId: string) {
  const configured = await x.c.request(`${root}/connections`, { profileId });
  assert.equal(configured.status, 201);
  assert.equal((await x.c.request(`${root}/connections/${configured.body.id}/sync`, {})).status, 200);
  return configured.body.id as string;
}

async function activation(x: SourceLab, root: string, connectionId: string, capabilities?: string[]) {
  const comparison = (await x.c.request(`${root}/connections/${connectionId}/comparison`)).body;
  return x.c.request(`${root}/connections/${connectionId}/activate`, { replace: true, reviewFingerprint: comparison.reviewFingerprint, ...(capabilities ? { capabilities } : {}) });
}

test("an unresolved effect fences another workspace's account replacement and remains recoverable", async () => {
  const other = await sourceProvider();
  const x = await sourceLab({}, { profiles: [sourceProfile(other.base, { id: "replacement", namespace: "replacement-account" })] });
  try {
    const original = await x.create();
    await x.control({ behavior: "pending" });
    const request = gateRequest(original.snapshot, "ORIGINAL");
    assert.equal((await x.c.request(`${x.root}/commands`, request)).status, 202);
    await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), response => response.body.status === "externallyaccepted");
    const otherRoot = await desk(x), candidate = await prepare(x, otherRoot, "replacement");
    const observation = await activation(x, otherRoot, candidate, ["flight.read"]);
    assert.equal(observation.status, 200);
    assert.equal(observation.body.snapshot.records[0].operatingSubject.id, original.snapshot.records[0].operatingSubject.id);
    const blocked = await activation(x, otherRoot, candidate, actions);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.code, "UNRESOLVED_OPERATIONS");
    assert.equal((await other.control()).effects.length, 0);
    const remote = (await x.control()).operations[0];
    await x.control({ resolveOperationId: remote.operationId });
    assert.equal((await x.c.request(`${x.root}/operations/${request.operationId}`)).body.status, "confirmed");
    assert.equal((await x.control()).effects.length, 1);
    const stillOwned = await activation(x, otherRoot, candidate, actions);
    assert.equal(stillOwned.body.error.code, "SOURCE_OWNER_CONFLICT");
  } finally { await x.dispose(); await other.dispose(); }
});

test("different accounts can observe one departure but cannot own its action in different workspaces", async () => {
  const other = await sourceProvider();
  const x = await sourceLab({}, { profiles: [sourceProfile(other.base, { id: "other", namespace: "other-account" })] });
  try {
    const original = await x.create(), otherRoot = await desk(x), candidate = await prepare(x, otherRoot, "other");
    const observed = await activation(x, otherRoot, candidate, ["flight.read"]);
    assert.equal(observed.status, 200);
    assert.equal(observed.body.snapshot.records[0].operatingSubject.id, original.snapshot.records[0].operatingSubject.id);
    const blocked = await activation(x, otherRoot, candidate, actions);
    assert.equal(blocked.status, 409); assert.equal(blocked.body.error.code, "SOURCE_OWNER_CONFLICT");
    assert.equal((await x.control()).effects.length, 0); assert.equal((await other.control()).effects.length, 0);
  } finally { await x.dispose(); await other.dispose(); }
});

test("overlapping workspaces share one authoritative account and can perform sequential actions", async () => {
  const x = await sourceLab();
  try {
    const original = await x.create(), otherRoot = await desk(x), candidate = await prepare(x, otherRoot, "controlled");
    const shared = await activation(x, otherRoot, candidate);
    assert.equal(shared.status, 200);
    assert.equal(shared.body.snapshot.records[0].id, original.snapshot.records[0].id);
    const first = gateRequest(original.snapshot, "SHARED1");
    await x.c.request(`${x.root}/commands`, first);
    await eventually(() => x.c.request(`${x.root}/operations/${first.operationId}`), response => response.body.status === "confirmed");
    assert.equal((await x.c.request(`${otherRoot}/connections/${candidate}/sync`, {})).status, 200);
    const current = (await x.c.request(`${otherRoot}/snapshot`)).body;
    const second = gateRequest(current, "SHARED2");
    await x.c.request(`${otherRoot}/commands`, second);
    await eventually(() => x.c.request(`${otherRoot}/operations/${second.operationId}`), response => response.body.status === "confirmed");
    assert.equal((await x.control()).effects.length, 2);
  } finally { await x.dispose(); }
});

test("distinct dated departures at one station can use different action accounts", async () => {
  const other = await sourceProvider();
  const x = await sourceLab({}, { profiles: [sourceProfile(other.base, { id: "other", namespace: "other-account" })] });
  try {
    const seed = (await other.control()).records[0];
    await other.control({ record: { ...seed, revision: 2, data: { ...seed.data, operatingFlightNumber: "103", flightNumber: "103", displayFlight: "LAB 103" } } });
    const original = await x.create(), otherRoot = await desk(x), candidate = await prepare(x, otherRoot, "other");
    const distinct = await activation(x, otherRoot, candidate);
    assert.equal(distinct.status, 200);
    assert.notEqual(distinct.body.snapshot.records[0].operatingSubject.id, original.snapshot.records[0].operatingSubject.id);
    const request = gateRequest(distinct.body.snapshot, "OTHER");
    assert.equal((await x.c.request(`${otherRoot}/commands`, request)).status, 202);
    await eventually(() => x.c.request(`${otherRoot}/operations/${request.operationId}`), response => response.body.status === "confirmed");
    assert.equal((await other.control()).effects.length, 1); assert.equal((await x.control()).effects.length, 0);
  } finally { await x.dispose(); await other.dispose(); }
});

test("matching departure facts in distinct tenants do not share action authority", async () => {
  const other = await sourceProvider();
  const x = await sourceLab({}, { profiles: [sourceProfile(other.base, { id: "other", namespace: "other-account" })] });
  try {
    const original = await x.create(), separate = await provisionSource(x.c), candidate = await prepare(x, separate.root, "other");
    const authorized = await activation(x, separate.root, candidate);
    assert.equal(authorized.status, 200);
    assert.notEqual(authorized.body.snapshot.records[0].operatingSubject.id, original.snapshot.records[0].operatingSubject.id);
    const request = gateRequest(authorized.body.snapshot, "TENANT2");
    await x.c.request(`${separate.root}/commands`, request);
    await eventually(() => x.c.request(`${separate.root}/operations/${request.operationId}`), response => response.body.status === "confirmed");
    assert.equal((await other.control()).effects.length, 1); assert.equal((await x.control()).effects.length, 0);
  } finally { await x.dispose(); await other.dispose(); }
});

for (const outcome of ["confirmed", "rejected"] as const) {
  test(`a ${outcome} receipt permits a reviewed same-workspace account cutover`, async () => {
    const other = await sourceProvider();
    const x = await sourceLab({}, { profiles: [sourceProfile(other.base, { id: "replacement", namespace: "replacement-account" })] });
    try {
      const original = await x.create();
      if (outcome === "rejected") await x.control({ behavior: "reject" });
      const request = gateRequest(original.snapshot, "BEFORE"); await x.c.request(`${x.root}/commands`, request);
      await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), response => response.body.status === outcome);
      const candidate = await prepare(x, x.root, "replacement"), changed = await activation(x, x.root, candidate);
      assert.equal(changed.status, 200);
      const second = gateRequest(changed.body.snapshot, "AFTER"); await x.c.request(`${x.root}/commands`, second);
      await eventually(() => x.c.request(`${x.root}/operations/${second.operationId}`), response => response.body.status === "confirmed");
      assert.equal((await other.control()).effects.length, 1);
      assert.equal((await x.c.request(`${x.root}/operations/${request.operationId}`)).body.status, outcome);
    } finally { await x.dispose(); await other.dispose(); }
  });
}

test("command acceptance rechecks subject ownership after an active observation changes identity", async () => {
  const other = await sourceProvider();
  const x = await sourceLab({}, { profiles: [sourceProfile(other.base, { id: "other", namespace: "other-account" })] });
  try {
    const seed = (await other.control()).records[0];
    await other.control({ record: { ...seed, revision: 2, data: { ...seed.data, operatingFlightNumber: "103", flightNumber: "103" } } });
    await x.create(); const otherRoot = await desk(x), candidate = await prepare(x, otherRoot, "other");
    assert.equal((await activation(x, otherRoot, candidate)).status, 200);
    await other.control({ record: { ...seed, revision: 3 } });
    assert.equal((await x.c.request(`${otherRoot}/connections/${candidate}/sync`, {})).status, 200);
    const request = gateRequest((await x.c.request(`${otherRoot}/snapshot`)).body);
    const blocked = await x.c.request(`${otherRoot}/commands`, request);
    assert.equal(blocked.status, 409); assert.equal(blocked.body.error.code, "SOURCE_OWNER_CONFLICT");
    assert.equal((await other.control()).effects.length, 0);
  } finally { await x.dispose(); await other.dispose(); }
});

test("dispatch rechecks tenant subject ownership after awaiting original-result lookup", async () => {
  const other = await sourceProvider();
  const x = await sourceLab({}, { profiles: [sourceProfile(other.base, { id: "other", namespace: "other-account" })] });
  try {
    const seed = (await other.control()).records[0];
    await other.control({ record: { ...seed, revision: 2, data: { ...seed.data, operatingFlightNumber: "103", flightNumber: "103" } } });
    const original = await x.create(), otherRoot = await desk(x), candidate = await prepare(x, otherRoot, "other");
    const distinct = await activation(x, otherRoot, candidate); assert.equal(distinct.status, 200);
    await other.control({ holdOperationLookup: true });
    const request = gateRequest(distinct.body.snapshot, "HELD");
    assert.equal((await x.c.request(`${otherRoot}/commands`, request)).status, 202);
    await eventually(other.control, value => value.heldOperationLookups === 1);
    const old = (await x.control()).records[0];
    await x.control({ record: { ...old, revision: 2, data: { ...old.data, operatingFlightNumber: "103", flightNumber: "103" } } });
    assert.equal((await x.c.request(`${x.root}/connections/${original.connection.id}/sync`, {})).status, 200);
    await other.control({ releaseOperationLookups: true });
    const blocked = await eventually(() => x.c.request(`${otherRoot}/operations/${request.operationId}`), response => ["confirmed", "rejected"].includes(response.body.status));
    assert.equal(blocked.body.status, "rejected"); assert.equal(blocked.body.code, "SOURCE_OWNER_CONFLICT");
    assert.equal(blocked.body.dispatchAdmission, "not-sent");
    assert.equal((await other.control()).effects.length, 0); assert.equal((await x.control()).effects.length, 0);
  } finally { await other.control({ releaseOperationLookups: true }); await x.dispose(); await other.dispose(); }
});

for (const change of ["withdrawal", "identity replacement"] as const) {
  test(`an unresolved original subject fences another account after current-record ${change}`, async () => {
    const other = await sourceProvider();
    const x = await sourceLab({}, { profiles: [sourceProfile(other.base, { id: "replacement", namespace: "replacement-account" })] });
    try {
      const original = await x.create(); await x.control({ behavior: "pending" });
      const request = gateRequest(original.snapshot, "PENDING"); await x.c.request(`${x.root}/commands`, request);
      await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), response => response.body.status === "externallyaccepted");
      const seed = (await x.control()).records[0];
      await x.control({ record: { ...seed, revision: 2, ...(change === "withdrawal" ? { deleted: true } : { data: { ...seed.data, operatingFlightNumber: "103", flightNumber: "103" } }) } });
      assert.equal((await x.c.request(`${x.root}/connections/${original.connection.id}/sync`, {})).status, 200);
      const current = (await x.c.request(`${x.root}/snapshot`)).body;
      assert.ok(current.records.every((record: any) => record.operatingSubject?.id !== original.snapshot.records[0].operatingSubject.id));
      const otherRoot = await desk(x), candidate = await prepare(x, otherRoot, "replacement");
      const blocked = await activation(x, otherRoot, candidate);
      assert.equal(blocked.status, 409); assert.equal(blocked.body.error.code, "UNRESOLVED_OPERATIONS");
      const originalReceipt = (await x.c.request(`${x.root}/operations/${request.operationId}`)).body;
      assert.equal(originalReceipt.status, "externallyaccepted"); assert.equal(originalReceipt.connectionId, original.connection.id);
      assert.equal((await other.control()).effects.length, 0); assert.equal((await x.control()).effects.length, 0);
    } finally { await x.dispose(); await other.dispose(); }
  });
}

test("incomplete flight identity remains observable and cannot enable an action", async () => {
  const x = await sourceLab();
  try {
    const seed = (await x.control()).records[0];
    await x.control({ record: { ...seed, revision: 2, data: { gate: "PARTIAL" } } });
    const candidate = await prepare(x, x.root, "controlled");
    const observed = await activation(x, x.root, candidate, ["flight.read"]);
    assert.equal(observed.status, 200); assert.deepEqual(observed.body.snapshot.records[0].data, { gate: "PARTIAL" });
    assert.equal(observed.body.snapshot.records[0].operatingSubject, undefined);
    const blocked = await activation(x, x.root, candidate, actions);
    assert.equal(blocked.status, 409); assert.equal(blocked.body.error.code, "OPERATING_SUBJECT_UNRESOLVED");
    assert.equal((await x.control()).effects.length, 0);
  } finally { await x.dispose(); }
});

test("an active source losing its operating identity cannot accept fresh actions", async () => {
  const x = await sourceLab();
  try {
    const original = await x.create(), seed = (await x.control()).records[0];
    await x.control({ record: { ...seed, revision: 2, data: { gate: "PARTIAL" } } });
    assert.equal((await x.c.request(`${x.root}/connections/${original.connection.id}/sync`, {})).status, 200);
    const request = gateRequest((await x.c.request(`${x.root}/snapshot`)).body);
    const blocked = await x.c.request(`${x.root}/commands`, request);
    assert.equal(blocked.status, 409); assert.equal(blocked.body.error.code, "OPERATING_SUBJECT_UNRESOLVED");
    assert.equal((await x.control()).effects.length, 0);
  } finally { await x.dispose(); }
});

// These missing fields represent the destination shape before tenant subject guards.
function removePinnedSubject(x: SourceLab, operationId: string) {
  const row = x.h.store.get("SELECT destination FROM external_operations WHERE tenant_id=? AND operation_id=?", x.tenant.id, operationId)!;
  const destination = JSON.parse(row.destination); delete destination.namespace; delete destination.operatingSubjectId;
  x.h.store.run("UPDATE external_operations SET destination=? WHERE tenant_id=? AND operation_id=?", JSON.stringify(destination), x.tenant.id, operationId);
}

test("a legacy destination without a pinned subject still recovers its original remote outcome", async () => {
  const x = await sourceLab();
  try {
    const original = await x.create(); await x.control({ behavior: "pending" });
    const request = gateRequest(original.snapshot, "LEGACY"); await x.c.request(`${x.root}/commands`, request);
    await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), response => response.body.status === "externallyaccepted");
    removePinnedSubject(x, request.operationId);
    const remote = (await x.control()).operations[0]; await x.control({ resolveOperationId: remote.operationId });
    const receipt = (await x.c.request(`${x.root}/operations/${request.operationId}`)).body;
    assert.equal(receipt.status, "confirmed"); assert.equal(receipt.connectionId, original.connection.id);
    assert.equal((await x.control()).effects.length, 1);
    assert.equal((await x.c.request(`${x.root}/commands`, request)).body.status, "confirmed");
    assert.equal((await x.control()).effects.length, 1);
  } finally { await x.dispose(); }
});

test("a known-unsent legacy destination without a pinned subject cannot resume external dispatch", async () => {
  let now = Date.now(); const x = await sourceLab({ maxRequestsPerMinute: 3 }, { now: () => now });
  try {
    const original = await x.create(), request = gateRequest(original.snapshot, "LEGACY");
    await x.c.request(`${x.root}/commands`, request);
    const queued = await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), response => response.body.code === "SOURCE_USAGE_LIMIT");
    assert.equal(queued.body.dispatchAdmission, "not-sent");
    await x.c.request(`${x.root}/connections/${original.connection.id}/pause`, { dispatchPaused: true });
    removePinnedSubject(x, request.operationId);
    // Dispatch pause leaves automatic ingestion eligible after the clock advances.
    await x.control({ holdChanges: true }); now += 61000;
    await eventually(() => x.control(), inspection => inspection.heldChanges === 1);
    const busy = await x.c.request(`${x.root}/connections/${original.connection.id}/sync`, {});
    assert.equal(busy.status, 429); assert.equal(busy.body.error.code, "SOURCE_BUSY");
    await x.control({ releaseChanges: true });
    const sync = await eventually(() => x.c.request(`${x.root}/connections/${original.connection.id}/sync`, {}), response => {
      if (response.status === 200) return true;
      assert.equal(response.status, 429, JSON.stringify(response.body));
      assert.equal(response.body.error.code, "SOURCE_BUSY");
      return false;
    });
    assert.equal(sync.status, 200);
    assert.equal((await x.c.request(`${x.root}/connections/${original.connection.id}/pause`, { dispatchPaused: false })).status, 200);
    const fenced = await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), response => response.body.status === "rejected");
    assert.equal(fenced.body.code, "DISPATCH_FENCED"); assert.equal(fenced.body.dispatchAdmission, "not-sent"); assert.equal(fenced.body.attempts, 0);
    assert.equal((await x.control()).effects.length, 0); assert.equal((await x.control()).operations.length, 0);
  } finally { await x.control({ releaseChanges: true }); await x.dispose(); }
});
