import {registerWorkLedgerScalar} from "../../apps/service/src/work-ledger-json.js";
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { copyFile, rm } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { Store } from "../../apps/service/src/store.js";
import { PartyOperations, type PartyHooks, type PinnedPartyTarget } from "../../apps/service/src/integrations/party-operations.js";
import { ControlledPartyAdapter } from "../../apps/service/src/integrations/adapters/controlled-party.js";
import { AdapterError } from "../../apps/service/src/integrations/adapters/index.js";
import type { IntegrationContext } from "../../apps/service/src/integrations/runtime.js";
import { LabClient, harness } from "./helpers.js";
import { sourceProvider, sourceProfile, provisionSource, eventually } from "../support/source-lab.js";

const capabilities = ["flight.read", "passenger.read", "reservation.read", "entitlement.read", "acceptance.read", "boarding.read", "acceptance.checkIn", "boarding.board", "operation.lookup"];
async function launch(database: string, profiles: unknown[], now: number) {
  const child = spawn(process.execPath, ["--import", "tsx", resolve("tests/support/source-process.ts")], { env: { ...process.env, SOURCE_PROCESS_DB: database, SOURCE_PROCESS_PROFILES: JSON.stringify(profiles), SOURCE_PROCESS_NOW: String(now) }, stdio: ["ignore", "pipe", "pipe"] });
  let error = ""; child.stderr!.on("data", (chunk) => error += chunk);
  const base = await new Promise<string>((resolve, reject) => { let output = ""; const timer = setTimeout(() => reject(new Error(error || "Application failed to start")), 5000); child.once("exit", () => { clearTimeout(timer); reject(new Error(error)); }); child.stdout!.on("data", (chunk) => { output += chunk; try { const ready = JSON.parse(output.split("\n")[0]); clearTimeout(timer); resolve(ready.base); } catch {} }); });
  return { child, base };
}
async function kill(child: ChildProcess) { if (child.exitCode === null && child.signalCode === null) { const exited = once(child, "exit"); child.kill("SIGKILL"); await exited; } }
async function prepare(c: LabClient, root: string, actorId: string) {
  const connection = (await c.request(root + "/connections", { profileId: "controlled" })).body;
  assert.equal((await c.request(root + "/connections/" + connection.id + "/sync", {})).status, 200);
  const active = await c.request(root + "/connections/" + connection.id + "/activate", {});
  assert.equal(active.status, 200, JSON.stringify(active.body));
  assert.equal((await c.request(root + "/customer-schema/grants", { actorId, permissions: ["source.actions.approve"], airlines: ["LAB"], stations: ["JFK"] })).status, 201);
  assert.equal((await c.request(root + "/connections/" + connection.id + "/party-approval", { action: "checkIn" })).status, 201);
  const record = active.body.snapshot.records.find((r: any) => r.kind === "passengerLeg");
  return { connection, request: { contractVersion: 1, operationId: randomUUID(), action: "checkIn", items: [{ itemId: "original-item", passengerLegId: record.id, expectedRevision: record.provenance.sourceRevision, input: {} }] } };
}

test("a killed party process recovers the immutable original account despite a changed configured endpoint", async () => {
  const source = await sourceProvider(), replacement = await sourceProvider();
  let app: Awaited<ReturnType<typeof launch>> | undefined;
  const now = Date.now(), database = join(source.directory, "party-app.sqlite"), profile = sourceProfile(source.base, { capabilities });
  try {
    await source.control({ fixture: "party-passengers", partyBehavior: { "original-item": "pending" } });
    app = await launch(database, [profile], now);
    const c = await LabClient.create(app.base), { root, actorId } = await provisionSource(c);
    const { connection, request } = await prepare(c, root, actorId);
    assert.equal((await c.request(root + "/party-operations", request)).status, 202);
    const original = await eventually(() => c.request(root + "/party-operations/" + request.operationId), (r) => r.body.items?.[0].status === "externallyaccepted");
    assert.equal((await source.control()).partyEffects.length, 0);
    await kill(app.child);
    app = await launch(database, [{ ...profile, baseUrl: replacement.base }], now);
    const recovered = await LabClient.create(app.base); recovered.cookie = c.cookie; recovered.csrf = c.csrf;
    const pending = await recovered.request(root + "/party-operations/" + request.operationId);
    assert.equal(pending.status, 200); assert.equal(pending.body.resolution, "unresolved");
    assert.equal((await recovered.request(root + "/connections/" + connection.id + "/pause", { dispatchPaused: false })).status, 409);
    assert.equal((await replacement.control()).partyOperations.length, 0);
    await source.control({ resolvePartyOperation: { operationId: original.body.groups[0].externalKey } });
    const receipt = await recovered.request(root + "/party-operations/" + request.operationId);
    assert.equal(receipt.body.outcome, "confirmed"); assert.deepEqual(receipt.body.groups, original.body.groups);
    assert.equal((await source.control()).partyEffects.length, 1); assert.equal((await replacement.control()).partyEffects.length, 0);
    assert.equal((await recovered.request(root + "/party-operations", request)).body.outcome, "confirmed");
    assert.equal((await source.control()).partyOperations.length, 1);
  } finally { if (app) await kill(app.child); await replacement.dispose(); await source.dispose(); }
});

for (const mismatch of ["operationId", "externalId", "operatingLegId", "airline", "station"] as const) test("party evidence cannot recover another " + mismatch, async () => {
  const source = await sourceProvider(); let corrupt = true;
  await source.control({ fixture: "party-passengers" });
  const relay = createServer(async (req, res) => {
    try {
      let body = ""; for await (const chunk of req) body += chunk.toString();
      const upstream = await fetch(source.base + req.url, { method: req.method, headers: { Authorization: "Bearer source-secret", "Content-Type": "application/json" }, body: req.method === "POST" ? body : undefined });
      const result = await upstream.json();
      if (corrupt && result.status === "known") {
        if (mismatch === "operationId") result.operationId = "wrong-original-group";
        else if (result.items?.length) result.items[0][mismatch] = mismatch === "airline" ? "ZZ" : mismatch === "station" ? "LAX" : "other-target";
      }
      res.writeHead(upstream.status, { "Content-Type": "application/json" }); res.end(JSON.stringify(result));
    } catch { res.writeHead(502, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: "relay-unavailable" })); }
  });
  relay.listen(0, "127.0.0.1"); await once(relay, "listening");
  const h = await harness({ integrationProfiles: [sourceProfile("http://127.0.0.1:" + (relay.address() as any).port, { capabilities })] });
  try {
    const c = await h.client(), { root, actorId } = await provisionSource(c), { request } = await prepare(c, root, actorId);
    await c.request(root + "/party-operations", request);
    await eventually(source.control, (r: any) => r.partyEffects.length === 1);
    const unknown = await eventually(() => c.request(root + "/party-operations/" + request.operationId), (r) => r.body.items?.[0].status === "unknown");
    assert.equal(unknown.body.outcome, "pending"); assert.equal(unknown.body.resolution, "unresolved");
    corrupt = false;
    const recovered = await c.request(root + "/party-operations/" + request.operationId);
    assert.equal(recovered.body.outcome, "confirmed"); assert.deepEqual(recovered.body.groups, unknown.body.groups);
    assert.equal((await source.control()).partyEffects.length, 1); assert.equal((await source.control()).partyOperations.length, 1);
  } finally { await h.dispose(); await new Promise<void>((resolve) => relay.close(() => resolve())); await source.dispose(); }
});

for (const transition of ["resume", "revocation", "positive evidence"] as const) test(`retained credentialless party lookup stays fenced through ${transition}`, async () => {
  const source = await sourceProvider();
  const database = join(source.directory, "historical-party.sqlite"), now = Date.now();
  const profile = sourceProfile(source.base, { capabilities });
  let app: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    await source.control({ fixture: "party-passengers", holdPartyLookup: true });
    app = await launch(database, [profile], now);
    const c = await LabClient.create(app.base), { root, actorId, tenant } = await provisionSource(c);
    const { connection, request } = await prepare(c, root, actorId);
    assert.equal((await c.request(root + "/party-operations", request)).status, 202);
    await eventually(source.control, value => value.heldPartyLookups === 1);
    assert.equal((await c.request(`${root}/connections/${connection.id}/pause`, { dispatchPaused: true })).status, 200);
    await source.control({ releasePartyLookups: true });
    const queued = await eventually(() => c.request(`${root}/party-operations/${request.operationId}`), reply => reply.body.items?.[0].code === "SOURCE_DISPATCH_PAUSED");
    await kill(app.child);
    // Represent a real pre-credential admission while preserving its immutable intent.
    const durable = new DatabaseSync(database);
    let historicalGroup: { externalKey: string; requestHash: string; targets: PinnedPartyTarget[] };
    let originalAuthorization: unknown;
    try {
      const row = durable.prepare("SELECT envelope,value FROM party_operations WHERE operation_id=?").get(request.operationId) as { envelope: string; value: string };
      const saved = JSON.parse(row.value); delete saved.credential; delete saved.realm;
      delete saved.authorization.canAdmin; delete saved.authorization.canOperate;
      originalAuthorization = saved.authorization;
      historicalGroup = saved.groups[0];
      durable.prepare("UPDATE party_operations SET value=? WHERE operation_id=?").run(JSON.stringify(saved), request.operationId);
      assert.deepEqual(JSON.parse(row.envelope), request);
    } finally { durable.close(); }
    app = await launch(database, [profile], now);
    let reader = await LabClient.create(app.base); reader.cookie = c.cookie; reader.csrf = c.csrf;
    assert.equal((await reader.request(`${root}/connections/${connection.id}/sync`, {})).status, 200);
    const recovered = await reader.request(`${root}/party-operations/${request.operationId}`);
    assert.equal(recovered.status, 200);
    assert.equal(recovered.body.items[0].status, "unknown");
    assert.equal(recovered.body.items[0].code, "ORIGINAL_CREDENTIAL_REQUIRED");
    assert.deepEqual(recovered.body.groups, queued.body.groups);
    assert.equal((await reader.request(`${root}/connections/${connection.id}/pause`, { dispatchPaused: false })).status, 409);
    assert.deepEqual((await source.control()).partyEffects, []);
    assert.deepEqual((await source.control()).partyOperations, []);
    const other = await LabClient.create(app.base);
    const otherActor = (await other.request("/session")).body.actorId;
    assert.equal((await reader.request(`/platform/tenants/${tenant.id}/memberships`, { actorId: otherActor, role: "tenant-admin" })).status, 201);
    assert.equal((await reader.request(root + "/grants", { actorId: otherActor, role: "facilitator", airlines: ["LAB"], stations: ["JFK"] })).status, 201);
    assert.equal((await other.request(`${root}/party-operations/${request.operationId}`)).body.items[0].code, "ORIGINAL_CREDENTIAL_REQUIRED");
    assert.equal((await other.request(`${root}/party-operations/${request.operationId}/resume`, {})).status, 403);
    if (transition === "revocation") {
      await source.control({ holdPartyLookup: true });
      const completing = reader.request(`${root}/party-operations/${request.operationId}/resume`, {});
      await eventually(source.control, value => value.heldPartyLookups === 1);
      assert.equal((await other.request(`${root}/grants/${actorId}`, undefined, { method: "DELETE" })).status, 200);
      await source.control({ releasePartyLookups: true });
      const refused = await completing;
      assert.equal(refused.status, 409);
      assert.equal(refused.body.error.code, "VIEW_SCOPE_CHANGED");
      assert.deepEqual((await source.control()).partyEffects, []);
      assert.deepEqual((await source.control()).partyOperations, []);
      const retained = new DatabaseSync(database, { readOnly: true });
      try {
        const saved = JSON.parse((retained.prepare("SELECT value FROM party_operations WHERE operation_id=?").get(request.operationId) as { value: string }).value);
        assert.equal(saved.groups[0].recoveryRequired, true);
        assert.equal(saved.dispatchCredential, undefined);
      } finally { retained.close(); }
      return;
    }
    if (transition === "positive evidence") {
      const original = historicalGroup!;
      const independent = await fetch(source.base + "/party-commands", { method: "POST", headers: { Authorization: "Bearer source-secret", "Content-Type": "application/json" }, body: JSON.stringify({ operationId: original.externalKey, requestHash: original.requestHash, action: request.action, items: original.targets.map(target => ({ itemId: target.itemId, externalId: target.externalId, operatingLegId: target.operatingLegId, airline: target.airline, station: target.station, expectedRevision: target.expectedRevision })) }) });
      assert.equal(independent.status, 200);
      assert.equal((await reader.request(`${root}/party-operations/${request.operationId}/resume`, {})).status, 409);
      assert.equal((await reader.request(`${root}/party-operations/${request.operationId}`)).body.outcome, "confirmed");
      assert.equal((await source.control()).partyEffects.length, 1);
      assert.equal((await source.control()).partyOperations.length, 1);
      return;
    }
    const resumed = await reader.request(`${root}/party-operations/${request.operationId}/resume`, {});
    assert.equal(resumed.status, 202, JSON.stringify(resumed.body));
    await kill(app.child);
    app = await launch(database, [profile], now);
    reader = await LabClient.create(app.base); reader.cookie = c.cookie; reader.csrf = c.csrf;
    assert.equal((await reader.request(`${root}/connections/${connection.id}/sync`, {})).status, 200);
    const afterSecondRestart = await reader.request(`${root}/party-operations/${request.operationId}`);
    assert.equal(afterSecondRestart.body.items[0].status, "localaccepted");
    assert.equal(afterSecondRestart.body.items[0].code, "RECOVERED_NOT_SENT");
    assert.deepEqual(afterSecondRestart.body.groups, queued.body.groups);
    assert.deepEqual((await source.control()).partyEffects, []);
    assert.equal((await reader.request(`${root}/connections/${connection.id}/pause`, { dispatchPaused: false })).status, 200);
    const result = await eventually(() => reader.request(`${root}/party-operations/${request.operationId}`), reply => reply.body.outcome === "confirmed");
    assert.deepEqual(result.body.groups, queued.body.groups);
    assert.equal((await source.control()).partyEffects.length, 1);
    assert.equal((await source.control()).partyOperations.length, 1);
    const retained = new DatabaseSync(database, { readOnly: true });
    try {
      const row = retained.prepare("SELECT envelope,value FROM party_operations WHERE operation_id=?").get(request.operationId) as { envelope: string; value: string };
      const saved = JSON.parse(row.value);
      assert.equal(saved.credential, undefined);
      assert.deepEqual(saved.authorization, originalAuthorization);
      assert.equal(saved.dispatchAuthorization.canOperate, true);
      assert.deepEqual(JSON.parse(row.envelope), request);
      assert.equal(saved.dispatchCredential.actorId, actorId);
      assert.equal(saved.explicitlyResumedUnsent, true);
      const audit = retained.prepare("SELECT * FROM source_audit WHERE subject=? AND code='party.operation'").all(request.operationId);
      assert.ok(audit.some(row => JSON.stringify(row).includes("explicitResume")));
    } finally { retained.close(); }
  } finally { await source.control({ releasePartyLookups: true }); if (app) await kill(app.child); await source.dispose(); }
});


test("positive original party evidence keeps a stale not-sent backup fenced when later lookup claims absence", async () => {
  const source = await sourceProvider(); let absent = false;
  await source.control({ fixture: "party-passengers", partyBehavior: { "original-item": "pending" }, holdPartyLookup: true });
  const relay = createServer(async (req, res) => {
    try {
      let body = ""; for await (const chunk of req) body += chunk.toString();
      const upstream = await fetch(source.base + req.url, { method: req.method, headers: { Authorization: "Bearer source-secret", "Content-Type": "application/json" }, body: req.method === "POST" ? body : undefined });
      let result = await upstream.json();
      if (absent && req.url?.startsWith("/party-operations/")) result = { operationId: result.operationId, status: "not-found" };
      res.writeHead(upstream.status, { "Content-Type": "application/json" }); res.end(JSON.stringify(result));
    } catch { res.writeHead(502, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: "relay-unavailable" })); }
  });
  relay.listen(0, "127.0.0.1"); await once(relay, "listening");
  const profile = sourceProfile("http://127.0.0.1:" + (relay.address() as any).port, { capabilities });
  const database = join(source.directory, "stale-party.sqlite"), backup = join(source.directory, "before-party-io.sqlite"), now = Date.now();
  let app: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    app = await launch(database, [profile], now);
    const c = await LabClient.create(app.base), { root, actorId } = await provisionSource(c), { connection, request } = await prepare(c, root, actorId);
    await c.request(root + "/party-operations", request);
    await eventually(source.control, (i: any) => i.heldPartyLookups === 1);
    const durable = new DatabaseSync(database);
    try { registerWorkLedgerScalar(durable);durable.exec("VACUUM INTO '" + backup.replaceAll("'", "''") + "'"); } finally { durable.close(); }
    await source.control({ releasePartyLookups: true });
    const accepted = await eventually(() => c.request(root + "/party-operations/" + request.operationId), (r) => r.body.items?.[0].status === "externallyaccepted");
    await kill(app.child);
    await copyFile(backup, database); await rm(database + "-wal", { force: true }); await rm(database + "-shm", { force: true });
    app = await launch(database, [profile], now);
    const recovered = await LabClient.create(app.base); recovered.cookie = c.cookie; recovered.csrf = c.csrf;
    const positive = await recovered.request(root + "/party-operations/" + request.operationId);
    assert.equal(positive.body.items[0].status, "externallyaccepted");
    assert.deepEqual(positive.body.groups, accepted.body.groups);
    absent = true;
    const uncertain = await recovered.request(root + "/party-operations/" + request.operationId);
    assert.equal(uncertain.body.items[0].status, "unknown"); assert.notEqual(uncertain.body.items[0].code, "RECOVERED_NOT_SENT");
    assert.equal((await recovered.request(root + "/connections/" + connection.id + "/pause", { dispatchPaused: false })).body.error.code, "RECONCILIATION_REQUIRED");
    assert.equal((await source.control()).partyEffects.length, 0); assert.equal((await source.control()).partyOperations.length, 1);
    absent = false; await source.control({ resolvePartyOperation: { operationId: accepted.body.groups[0].externalKey } });
    assert.equal((await recovered.request(root + "/party-operations/" + request.operationId)).body.outcome, "confirmed");
    assert.equal((await source.control()).partyEffects.length, 1);
  } finally { await source.control({ releasePartyLookups: true }); if (app) await kill(app.child); await new Promise<void>((resolve) => relay.close(() => resolve())); await source.dispose(); }
});

for (const invalid of ["not-found items", "not-found empty items", "not-found hash", "known missing hash"] as const) test("party codec rejects " + invalid, async () => {
  const value: any = { operationId: "original", status: invalid.startsWith("not-found") ? "not-found" : "known" };
  if (invalid === "not-found hash") value.requestHash = "original-hash";
  if (invalid === "not-found items") value.items = [{ itemId: "one", externalId: "passenger", operatingLegId: "flight", airline: "LAB", station: "JFK", status: "confirmed" }];
  if (invalid === "not-found empty items") value.items = [];
  const adapter = new ControlledPartyAdapter(async () => value);
  await assert.rejects(() => adapter.lookup("original"), (error) => error instanceof AdapterError && error.code === "PARTY_RESULT_INVALID");
});

test("contradictory absence from a bypassed adapter preserves the durable recovery fence", async () => {
  const store = new Store(":memory:");
  store.db.exec("CREATE TABLE external_operations(tenant_id TEXT,operation_id TEXT)");
  const ctx: IntegrationContext = { tenantId: "tenant", workspaceId: "desk", actorId: "actor", canAdmin: true, canOperate: true, airlines: ["LAB"], stations: ["JFK"], authorize: () => true };
  const target: PinnedPartyTarget = { itemId: "one", passengerLegId: "canonical-passenger", externalId: "passenger", operatingLegId: "flight", canonicalOperatingLegId: "canonical-flight", operatingSubjectId: "dated-flight", airline: "LAB", station: "JFK", expectedRevision: 1, connectionId: "connection", namespace: "account", profileId: "profile", baseUrl: "http://airline-ops-lab.invalid", secretRef: "secret", configurationFingerprint: "config", mappingVersion: 1, policyVersion: 1, schemaRevision: 0, adapterId: "controlled-http" };
  let submits = 0;
  const hooks: PartyHooks = { resolve: () => target, check: () => {}, visible: () => true, emit: () => {}, sanitize: (_, value) => value, adapter: (group) => ({ lookup: async () => ({ operationId: group.externalKey, status: "not-found", requestHash: group.requestHash, items: [{ itemId: "one", externalId: "passenger", operatingLegId: "flight", airline: "LAB", station: "JFK", status: "confirmed" }] }), submit: async () => { submits++; throw new Error("Recovery must not submit."); } }) as unknown as ControlledPartyAdapter };
  const original = new PartyOperations(store, hooks);
  await original.close();
  const id = randomUUID();
  const admitted = original.submit(ctx, { contractVersion: 1, operationId: id, action: "checkIn", items: [{ itemId: "one", passengerLegId: "canonical-passenger", expectedRevision: 1, input: {} }] });
  const restarted = new PartyOperations(store, hooks);
  try {
    const recovered = await restarted.get(ctx, id);
    assert.equal(recovered.items[0].status, "unknown");
    assert.notEqual(recovered.items[0].code, "RECOVERED_NOT_SENT");
    assert.deepEqual(recovered.groups, admitted.groups);
    const saved = JSON.parse(store.get("SELECT value FROM party_operations WHERE operation_id=?", id)!.value);
    assert.equal(saved.groups[0].recoveryRequired, true);
    assert.equal(saved.groups[0].admission, "not-sent");
    restarted.poll(); await restarted.close();
    assert.equal(submits, 0);
  } finally { await restarted.close(); store.close(); }
});

test("known original party results may omit item evidence without inventing completion", async () => {
  const adapter = new ControlledPartyAdapter(async () => ({ operationId: "original", status: "known", requestHash: "original-hash" }));
  const result = await adapter.lookup("original");
  assert.equal(result.status, "known");
  assert.equal(result.requestHash, "original-hash");
  assert.equal(result.items, undefined);
});

for (const action of ["checkIn", "board"] as const) test("restarted proven-unsent " + action + " rejects a newly completed effect and clears its safe recovery fence", async () => {
  const source = await sourceProvider();
  const database = join(source.directory, "deferred-restart.sqlite"), now = Date.now();
  const profile = sourceProfile(source.base, { capabilities, maxRequestsPerMinute: 3, freshnessMs: 120000 });
  let app: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    await source.control({ fixture: "party-passengers" });
    if (action === "board") {
      const acceptance = (await source.control()).records.find((record: any) => record.externalId === "acceptance-party-leg-1");
      acceptance.revision++; acceptance.data.status = "accepted"; acceptance.data.acceptedAt = "2026-10-04T11:00:00.000Z";
      await source.control({ record: acceptance });
    }
    app = await launch(database, [profile], now);
    const c = await LabClient.create(app.base), { root, actorId } = await provisionSource(c);
    const { connection } = await prepare(c, root, actorId);
    if (action === "board") assert.equal((await c.request(root + "/connections/" + connection.id + "/party-approval", { action })).status, 201);
    const snapshot = (await c.request(root + "/snapshot")).body, passenger = snapshot.records.find((record: any) => record.externalId === "party-leg-1");
    const request = { contractVersion: 1, operationId: randomUUID(), action, items: [{ itemId: "original-item", passengerLegId: passenger.id, expectedRevision: 1, input: action === "board" ? { operatingLegId: passenger.relationships.operatingLegId.id } : {} }] };
    assert.equal((await c.request(root + "/party-operations", request)).status, 202);
    const deferred = await eventually(() => c.request(root + "/party-operations/" + request.operationId), (result) => result.body.items?.[0].code === "SOURCE_USAGE_LIMIT");
    assert.equal(deferred.body.items[0].status, "localaccepted");
    await kill(app.child);
    const fact = (await source.control()).records.find((record: any) => record.externalId === (action === "checkIn" ? "acceptance-" : "boarding-") + "party-leg-1");
    fact.revision++; fact.data.status = action === "checkIn" ? "accepted" : "boarded";
    fact.data[action === "checkIn" ? "acceptedAt" : "boardedAt"] = "2026-10-04T12:00:00.000Z";
    await source.control({ record: fact });
    const before = await source.control();
    app = await launch(database, [profile], now + 61000);
    const recovered = await LabClient.create(app.base); recovered.cookie = c.cookie; recovered.csrf = c.csrf;
    assert.equal((await recovered.request(root + "/connections/" + connection.id + "/sync", {})).status, 200);
    const eligible = await recovered.request(root + "/party-operations/" + request.operationId);
    assert.equal(eligible.body.items[0].status, "localaccepted");
    assert.equal(eligible.body.items[0].code, "RECOVERED_NOT_SENT");
    // Restart pauses dispatch. Safe absence now permits an explicit resume instead of stranding the fence.
    assert.equal((await recovered.request(root + "/connections/" + connection.id + "/pause", { dispatchPaused: false })).status, 200);
    const receipt = await eventually(() => recovered.request(root + "/party-operations/" + request.operationId), (result) => result.body.resolution === "resolved");
    assert.equal(receipt.body.outcome, "rejected");
    assert.equal(receipt.body.items[0].code, action === "checkIn" ? "ALREADY_ACCEPTED" : "ALREADY_BOARDED");
    assert.deepEqual(receipt.body.groups, deferred.body.groups);
    const durable = new DatabaseSync(database, { readOnly: true });
    try {
      const saved = JSON.parse((durable.prepare("SELECT value FROM party_operations WHERE operation_id=?").get(request.operationId) as { value: string }).value);
      assert.equal(saved.groups[0].recoveryRequired, false);
      assert.equal(saved.groups[0].admission, "not-sent");
    } finally { durable.close(); }
    assert.equal((await recovered.request(root + "/connections/" + connection.id + "/pause", { dispatchPaused: false })).status, 200);
    const after = await source.control();
    assert.equal(after.partyEffects.length, 0); assert.equal(after.partyOperations.length, 0);
    assert.deepEqual(after.records, before.records);
  } finally { if (app) await kill(app.child); await source.dispose(); }
});
