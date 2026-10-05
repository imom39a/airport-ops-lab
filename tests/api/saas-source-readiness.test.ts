import test from "node:test";
import assert from "node:assert/strict";
import { sourceLab, gateRequest, eventually } from "../support/source-lab.js";

test("quota-deferred work waits for authoritative refresh after its admitted source becomes stale", async () => {
  let now = Date.now();
  const x = await sourceLab({ maxRequestsPerMinute: 3, freshnessMs: 1000, pollIntervalMs: 1000 }, { now: () => now });
  try {
    const { snapshot } = await x.create();
    const request = gateRequest(snapshot, "FRESH20");
    assert.equal((await x.c.request(`${x.root}/commands`, request)).status, 202);
    const queued = await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => value.body.code === "SOURCE_USAGE_LIMIT");
    assert.equal(queued.body.dispatchAdmission, "not-sent");
    assert.equal(queued.body.attempts, 0);
    await x.control({ holdChanges: true });
    now += 61000;
    await eventually(x.control, (value: any) => value.heldChanges === 1, "The stale owner was not authoritatively refreshed before eligible dispatch.");
    const waiting = (await x.c.request(`${x.root}/operations/${request.operationId}`)).body;
    assert.equal(waiting.status, "localaccepted");
    assert.equal(waiting.dispatchAdmission, "not-sent");
    assert.equal(waiting.attempts, 0);
    assert.equal((await x.c.request(`${x.root}/snapshot`)).body.sourceHealth.stale, true);
    assert.equal((await x.control()).effects.length, 0);
    await x.control({ releaseChanges: true });
    const confirmed = await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => value.body.status === "confirmed");
    assert.equal(confirmed.body.operationId, request.operationId);
    assert.equal(confirmed.body.attempts, 1);
    assert.equal((await x.c.request(`${x.root}/snapshot`)).body.sourceHealth.stale, false);
    const effects = (await x.control()).effects;
    assert.equal(effects.length, 1);
    assert.equal(effects[0].gate, "FRESH20");
  } finally { await x.control({ releaseChanges: true }); await x.dispose(); }
});

test("freshness expiring during a held original-result lookup blocks command I/O until refreshed", async () => {
  let now = Date.now();
  const x = await sourceLab({ freshnessMs: 1000, pollIntervalMs: 60000 }, { now: () => now });
  try {
    const { connection, snapshot } = await x.create();
    await x.control({ holdOperationLookup: true, holdChanges: true });
    const request = gateRequest(snapshot, "HELD21");
    assert.equal((await x.c.request(`${x.root}/commands`, request)).status, 202);
    await eventually(x.control, (value: any) => value.heldOperationLookups === 1);
    now += 1100;
    assert.equal((await x.c.request(`${x.root}/snapshot`)).body.sourceHealth.stale, true);
    await x.control({ releaseOperationLookups: true });
    const stale = await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => value.body.code === "SOURCE_STALE");
    assert.equal(stale.body.dispatchAdmission, "not-sent");
    assert.equal(stale.body.attempts, 0);
    assert.equal((await x.control()).effects.length, 0);
    const refresh = x.c.request(`${x.root}/connections/${connection.id}/sync`, {});
    await eventually(x.control, (value: any) => value.heldChanges === 1, "Expired write readiness did not queue authoritative refresh.");
    const waiting = (await x.c.request(`${x.root}/operations/${request.operationId}`)).body;
    assert.equal(waiting.status, "localaccepted");
    assert.equal(waiting.dispatchAdmission, "not-sent");
    assert.equal(waiting.attempts, 0);
    assert.equal((await x.control()).effects.length, 0);
    await x.control({ releaseChanges: true });
    assert.equal((await refresh).status, 200);
    const confirmed = await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => value.body.status === "confirmed");
    assert.equal(confirmed.body.attempts, 1);
    const effects = (await x.control()).effects;
    assert.equal(effects.length, 1);
    assert.equal(effects[0].gate, "HELD21");
  } finally { await x.control({ releaseOperationLookups: true, releaseChanges: true }); await x.dispose(); }
});

test("a paused queued original does not stop independent authoritative source ingestion", async () => {
  let now = Date.now();
  const x = await sourceLab({ maxRequestsPerMinute: 3, pollIntervalMs: 1000 }, { now: () => now });
  try {
    const { connection, snapshot } = await x.create();
    const request = gateRequest(snapshot, "QUEUED22");
    assert.equal((await x.c.request(`${x.root}/commands`, request)).status, 202);
    await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => value.body.code === "SOURCE_USAGE_LIMIT");
    assert.equal((await x.c.request(`${x.root}/connections/${connection.id}/pause`, { dispatchPaused: true })).status, 200);
    const record = (await x.control()).records[0];
    await x.control({ holdChanges: true, record: { ...record, revision: record.revision + 1, data: { ...record.data, gate: "UPSTREAM23" } } });
    now += 61000;
    await eventually(x.control, (value: any) => value.heldChanges === 1, "Dispatch-only maintenance stopped source ingestion.");
    assert.equal((await x.control()).effects.length, 0);
    await x.control({ releaseChanges: true });
    const current = await eventually(() => x.c.request(`${x.root}/snapshot`), (value) => value.body.records[0]?.data.gate === "UPSTREAM23");
    assert.equal(current.body.generation, snapshot.generation);
    assert.equal(current.body.ingestionPaused, false);
    assert.equal(current.body.dispatchPaused, true);
    const original = (await x.c.request(`${x.root}/operations/${request.operationId}`)).body;
    assert.equal(original.status, "localaccepted");
    assert.equal(original.dispatchAdmission, "not-sent");
    assert.equal(original.attempts, 0);
    assert.equal((await x.control()).effects.length, 0);
  } finally { await x.control({ releaseChanges: true }); await x.dispose(); }
});
