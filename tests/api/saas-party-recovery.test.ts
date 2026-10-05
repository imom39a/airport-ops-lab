import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { copyFile, rm } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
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
    try { durable.exec("VACUUM INTO '" + backup.replaceAll("'", "''") + "'"); } finally { durable.close(); }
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
