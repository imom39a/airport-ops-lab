import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";
import { snapshotSchema, type CommandName } from "@airline/contracts";
import { issuedPassSchema, scannerGateEnrollmentReplySchema, scannerHistorySchema, scannerPairingReplySchema, scannerRecoveryReplySchema, scannerRosterSchema, scannerServerFrameSchema, scannerStateSchema, type ScannerServerFrame } from "@airline/contracts/scanner";
import { nativeDeskFixture, labRolloutProvider } from "../support/product-desk-fixture.js";
import { ProductClient } from "../support/product-identity.js";
import { testOrigin } from "./helpers.js";
import type { ProductPlatformConfig } from "../../apps/service/src/product-platform.js";

const flightId = "leg-102-20261004";
const native = "/api/v1/app/operations";

function scannerPolicy(enabled: () => boolean | Promise<boolean> = () => true): NonNullable<ProductPlatformConfig["rolloutProvider"]> {
  return { ...labRolloutProvider, metadata: { name: "explicit-native-reader-fixture" },
    async resolveBooleanEvaluation(key, value, context, logger) {
      return key === "ui.gate" ? { value: await enabled(), reason: "STATIC" } : labRolloutProvider.resolveBooleanEvaluation(key, value, context, logger);
    },
  };
}

async function readerPeer(client: ProductClient, path: string) {
  const socket = new WebSocket(client.base.replace(/^http/, "ws") + path, { headers: { Cookie: client.cookie, Origin: testOrigin } });
  const messages: ScannerServerFrame[] = [], events = new EventEmitter();
  socket.on("message", data => { const frame = scannerServerFrameSchema.parse(JSON.parse(String(data))); messages.push(frame); events.emit("frame", frame); });
  socket.on("error", () => {});
  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve); socket.once("error", reject);
    socket.once("unexpected-response", (_request, response) => { socket.terminate(); reject(Error(`Native scanner upgrade rejected: ${response.statusCode}`)); });
  });
  return {
    socket, messages,
    waitFor(predicate: (frame: ScannerServerFrame) => boolean) {
      const seen = messages.find(predicate); if (seen) return Promise.resolve(seen);
      return new Promise<ScannerServerFrame>((resolve, reject) => {
        const receive = (frame: ScannerServerFrame) => { if (predicate(frame)) { clearTimeout(timer); events.off("frame", receive); resolve(frame); } };
        const timer = setTimeout(() => { events.off("frame", receive); reject(Error("The Native reader did not deliver the expected frame.")); }, 5000);
        events.on("frame", receive);
      });
    },
    async close() { if (socket.readyState === WebSocket.CLOSED) return; await new Promise<void>(resolve => { socket.once("close", () => resolve()); socket.close(); }); },
  };
}

async function nativeReaderFixture(t: { after(callback: () => Promise<void>): void }, enabled?: () => boolean | Promise<boolean>) {
  const desk = await nativeDeskFixture(t, [], scannerPolicy(enabled));
  const created = await desk.client.request(native + "/runs", { preset: "normal", kind: "staff", workspaceId: desk.workspaceId }, { headers: desk.headers });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const run = snapshotSchema.parse(created.body), root = `${native}/runs/${run.runId}`;
  const registered = await desk.client.request(root + "/workstations", { mode: "gate", station: "JFK" }, { headers: desk.headers });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  const workstationId = registered.body.workstationId as string, readerId = registered.body.readerId as string;
  const snapshot = async () => {
    const response = await desk.client.request(root + "/snapshot"); assert.equal(response.status, 200, JSON.stringify(response.body)); return snapshotSchema.parse(response.body);
  };
  const command = async (name: CommandName, payload: Record<string, unknown>, expected: Record<string, number> = {}) => {
    const response = await desk.client.request(root + "/commands", { operationId: randomUUID(), command: name, workstationId, payload, expected }, { headers: desk.headers });
    assert.ok([200, 202].includes(response.status), JSON.stringify(response.body));
    let receipt = response.body;
    for (let attempt = 0; receipt.outcome.status === "pending" && attempt < 200; attempt++) {
      await delay(10);
      const original = await desk.client.request(`${native}/originals/runs/${run.runId}/operations/${receipt.operationId}`);
      assert.equal(original.status, 200, JSON.stringify(original.body)); receipt = original.body.receipt;
    }
    assert.equal(receipt.outcome.status, "committed", JSON.stringify(receipt)); return receipt;
  };
  let current = await snapshot(), flight = current.state.flights.find(row => row.id === flightId)!, reader = current.state.devices.find(row => row.id === readerId)!;
  await command("bindReader", { flightLegId: flightId, readerId }, { flightRevision: flight.revision, readerBindingRevision: reader.bindingRevision ?? 1 });
  for (const task of ["gatePrepared", "aircraftAcknowledged", "readerAcknowledged"]) {
    current = await snapshot(); flight = current.state.flights.find(row => row.id === flightId)!; reader = current.state.devices.find(row => row.id === readerId)!;
    await command("acknowledgeReadiness", { flightLegId: flightId, readerId, task }, { flightRevision: flight.revision, readerBindingRevision: reader.bindingRevision ?? 1 });
  }
  return { ...desk, root, run, workstationId, readerId, snapshot, command };
}

async function pairNativeReader(desk: Awaited<ReturnType<typeof nativeReaderFixture>>, t: { after(callback: () => Promise<void>): void }) {
  const enrolled = await desk.client.request(desk.root + "/scanner/gates", { workstationId: desk.workstationId, gateInstanceId: randomUUID() }, { headers: desk.headers });
  assert.equal(enrolled.status, 201, JSON.stringify(enrolled.body));
  const grant = scannerGateEnrollmentReplySchema.parse(enrolled.body);
  const gate = await readerPeer(desk.client, `${desk.root}/scanner/socket?${new URLSearchParams({ role: "gate", contextId: grant.gateContextId, token: grant.gateToken })}`); t.after(() => gate.close());
  const paired = await desk.client.request(desk.root + "/scanner/pairings", { gateContextId: grant.gateContextId, flightLegId: flightId, replace: false }, { headers: desk.headers });
  assert.equal(paired.status, 201, JSON.stringify(paired.body));
  const launch = scannerPairingReplySchema.parse(paired.body);
  assert.equal(launch.pairing.actorId, desk.actorId); assert.equal(launch.pairing.runId, desk.run.runId); assert.equal(launch.pairing.readerId, desk.readerId);
  const emulator = await readerPeer(desk.client, `${desk.root}/scanner/socket?${new URLSearchParams({ role: "emulator", pairingId: launch.pairing.id, token: launch.emulatorToken })}`); t.after(() => emulator.close());
  const state = scannerStateSchema.parse((await desk.client.request(`${desk.root}/scanner/state?gateContextId=${grant.gateContextId}`)).body);
  assert.equal(state.gateOnline, true); assert.equal(state.emulatorOnline, true); assert.equal(state.armed, false);
  const armed = await desk.client.request(desk.root + "/scanner/arm", { gateContextId: grant.gateContextId, pairingId: launch.pairing.id, armVersion: state.armVersion }, { headers: desk.headers });
  assert.equal(armed.status, 200, JSON.stringify(armed.body)); assert.equal(scannerStateSchema.parse(armed.body).canScan, true);
  await emulator.waitFor(frame => frame.type === "state" && frame.state.canScan);
  return { grant, launch, gate, emulator, armed: scannerStateSchema.parse(armed.body) };
}

test("a named Gate enrolls, pairs, arms and pauses its real Native reader sockets", async t => {
  const desk = await nativeReaderFixture(t), { grant, launch, emulator } = await pairNativeReader(desk, t);
  const paused = await desk.client.request(desk.root + "/scanner/pause", { gateContextId: grant.gateContextId }, { headers: desk.headers });
  assert.equal(paused.status, 200, JSON.stringify(paused.body));
  const result = scannerStateSchema.parse(paused.body); assert.equal(result.armed, false); assert.equal(result.canScan, false);
  assert.equal(result.pairing?.id, launch.pairing.id); assert.equal(result.pairing?.status, "active");
  await emulator.waitFor(frame => frame.type === "state" && frame.state.armVersion === result.armVersion && !frame.state.armed);
  assert.equal((await desk.client.request(`/api/v1/runs/${desk.run.runId}/scanner/state?gateContextId=${grant.gateContextId}`)).status, 401, "Native credentials never authorize Legacy scanner routes.");
});

function savedReaderRecords(databasePath: string, runId: string) {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    return {
      gates: database.prepare("SELECT id,actor_id,session_hash,credential_realm FROM scanner_gates WHERE run_id=? ORDER BY id").all(runId),
      attempts: database.prepare("SELECT scan_id,session_hash,credential_realm,operation_envelope FROM scanner_attempts WHERE run_id=? ORDER BY scan_id").all(runId),
      counts: Object.fromEntries(["scanner_gates", "scanner_pairings", "scanner_attempts", "scanner_slots", "receipts", "intents", "journal"].map(table => [table, database.prepare(`SELECT count(*) AS count FROM ${table} WHERE run_id=?`).get(runId)?.count])),
    };
  } finally { database.close(); }
}

function heldGatePolicy() {
  let enabled = true, next: { entered(): void; response: Promise<void> } | undefined;
  return {
    async evaluate() {
      const captured = enabled, held = next; next = undefined;
      if (held) { held.entered(); await held.response; }
      return captured;
    },
    withdraw() { enabled = false; },
    restore() { enabled = true; },
    holdNext() {
      let entered!: () => void, release!: () => void;
      const observed = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(Error("The actual Gate admission did not reach its controlled evaluation.")), 5000);
        entered = () => { clearTimeout(timer); resolve(); };
      });
      const response = new Promise<void>(resolve => { release = resolve; });
      next = { entered, response }; return { entered: observed, release };
    },
  };
}

test("Native HTTP allocation rechecks Gate withdrawal after a held admission returns its old decision", async t => {
  const policy = heldGatePolicy(), desk = await nativeReaderFixture(t, policy.evaluate);
  const before = await desk.snapshot(), records = savedReaderRecords(desk.lab.databasePath, desk.run.runId), held = policy.holdNext();
  try {
    const enrollment = desk.client.request(desk.root + "/scanner/gates", { workstationId: desk.workstationId, gateInstanceId: randomUUID() }, { headers: desk.headers });
    await held.entered; policy.withdraw(); held.release();
    const denied = await enrollment;
    assert.equal(denied.status, 404); assert.equal(denied.body.error.code, "MODULE_WITHDRAWN");
    assert.deepEqual(savedReaderRecords(desk.lab.databasePath, desk.run.runId), records);
    assert.deepEqual((await desk.snapshot()).state, before.state);
  } finally { held.release(); }
});

test("a Native socket stays unallocated when Gate withdraws during its held upgrade admission", async t => {
  const policy = heldGatePolicy(), desk = await nativeReaderFixture(t, policy.evaluate);
  const enrollment = await desk.client.request(desk.root + "/scanner/gates", { workstationId: desk.workstationId, gateInstanceId: randomUUID() }, { headers: desk.headers });
  assert.equal(enrollment.status, 201); const grant = scannerGateEnrollmentReplySchema.parse(enrollment.body);
  const records = savedReaderRecords(desk.lab.databasePath, desk.run.runId), held = policy.holdNext();
  try {
    const denied = assert.rejects(readerPeer(desk.client, `${desk.root}/scanner/socket?${new URLSearchParams({ role: "gate", contextId: grant.gateContextId, token: grant.gateToken })}`), /upgrade rejected: 404/);
    await held.entered; policy.withdraw(); held.release(); await denied;
    assert.deepEqual(savedReaderRecords(desk.lab.databasePath, desk.run.runId), records);
    policy.restore();
    const state = await desk.client.request(`${desk.root}/scanner/state?gateContextId=${grant.gateContextId}`);
    assert.equal(state.status, 200); assert.equal(scannerStateSchema.parse(state.body).gateOnline, false);
  } finally { held.release(); }
});

async function openNativeBoarding(desk: Awaited<ReturnType<typeof nativeReaderFixture>>) {
  await desk.command("advance", { flightLegId: flightId, milestone: "boarding-open" });
  for (const task of ["gatePrepared", "aircraftAcknowledged", "readerAcknowledged"]) {
    const current = await desk.snapshot(), flight = current.state.flights.find(row => row.id === flightId)!, reader = current.state.devices.find(row => row.id === desk.readerId)!;
    await desk.command("acknowledgeReadiness", { flightLegId: flightId, readerId: reader.id, task }, { flightRevision: flight.revision, readerBindingRevision: reader.bindingRevision ?? 1 });
  }
  const flight = (await desk.snapshot()).state.flights.find(row => row.id === flightId)!;
  await desk.command("startBoarding", { flightLegId: flightId, readerId: desk.readerId }, { flightRevision: flight.revision });
}

async function issuedNativePass(desk: Awaited<ReturnType<typeof nativeReaderFixture>>, pairingId: string) {
  const response = await desk.client.request(`${desk.root}/scanner/pairings/${pairingId}/roster`);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const roster = scannerRosterSchema.parse(response.body), selected = roster.passengers.find(row => row.currentIssuedReference && !row.boarded && !row.holdReason);
  assert.ok(selected);
  const pass = await desk.client.request(`${desk.root}/scanner/pairings/${pairingId}/passes/${selected.passengerLegId}`);
  assert.equal(pass.status, 200, JSON.stringify(pass.body)); return issuedPassSchema.parse(pass.body);
}

function waitForNativeRevocation(socket:WebSocket,scanId:string):Promise<{type:"error";frame:Extract<ScannerServerFrame,{type:"error"}>}|{type:"closed"}>{
 return new Promise((resolve,reject)=>{
  const cleanup=()=>{clearTimeout(timer);socket.off("message",message);socket.off("close",closed);};
  const closed=()=>{cleanup();resolve({type:"closed"});};
  const message=(data:unknown)=>{try{const frame=scannerServerFrameSchema.parse(JSON.parse(String(data)));if(frame.type==="error"&&frame.scanId===scanId){cleanup();resolve({type:"error",frame});}}catch(error){cleanup();reject(error);}};
  const timer=setTimeout(()=>{cleanup();reject(Error("The Native reader did not deliver a refusal or close."));},5000);
  socket.on("message",message);socket.once("close",closed);if(socket.readyState===WebSocket.CLOSED)closed();
 });
}

test("Gate withdrawal rejects Native allocation, socket upgrade and fresh input without an effect", async t => {
 for(const retiredFirst of [false,true])await t.test(retiredFirst?"retirement precedes fresh input":"fresh input races retirement",async t=>{
  let enabled = true;
  const desk = await nativeReaderFixture(t, () => enabled), reader = await pairNativeReader(desk, t);
  const before = await desk.snapshot(), records = savedReaderRecords(desk.lab.databasePath, desk.run.runId);
  const scanId = randomUUID(),refusal=waitForNativeRevocation(reader.emulator.socket,scanId);
  enabled = false;
  const closed=retiredFirst?await refusal:undefined;
  if(retiredFirst)assert.equal(closed?.type,"closed");
  reader.emulator.socket.send(JSON.stringify({ type: "scan", scanId, armId: reader.armed.armId, rawPayload: "M1withdrawn" }));
  const rejected = closed ?? await refusal;
  if(rejected.type==="error")assert.equal(rejected.frame.error.code,"MODULE_WITHDRAWN");else assert.equal(reader.emulator.socket.readyState,WebSocket.CLOSED);
  if(retiredFirst)assert.equal(rejected.type,"closed");
  process.stdout.write(JSON.stringify({probe:"withdrawn-native-transport",retiredFirst,observed:rejected.type})+"\n");
  const denied = await desk.client.request(desk.root + "/scanner/gates", { workstationId: desk.workstationId, gateInstanceId: randomUUID() }, { headers: desk.headers });
  assert.equal(denied.status, 404); assert.equal(denied.body.error.code, "MODULE_WITHDRAWN");
  await assert.rejects(readerPeer(desk.client, `${desk.root}/scanner/socket?${new URLSearchParams({ role: "gate", contextId: reader.grant.gateContextId, token: reader.grant.gateToken })}`), /upgrade rejected: 404/);
  const history = await desk.client.request(`${desk.root}/scanner/pairings/${reader.launch.pairing.id}/history`);
  assert.equal(history.status, 200); assert.deepEqual(scannerHistorySchema.parse(history.body).current, []);
  assert.deepEqual((await desk.snapshot()).state, before.state);
  assert.deepEqual(savedReaderRecords(desk.lab.databasePath, desk.run.runId).counts, records.counts);
 });
});

test("another named login cannot arm or upgrade the first device's saved Gate credential", async t => {
  const desk = await nativeReaderFixture(t), reader = await pairNativeReader(desk, t), before = await desk.snapshot();
  const second = new ProductClient(desk.client.base); assert.equal((await second.login()).status, 200);
  const headers = { "X-CSRF-Token": (await second.session()).body.csrfToken as string };
  const arm = await second.request(desk.root + "/scanner/arm", { gateContextId: reader.grant.gateContextId, pairingId: reader.launch.pairing.id, armVersion: reader.armed.armVersion }, { headers });
  assert.equal(arm.status, 403); assert.equal(arm.body.error.code, "SCANNER_GRANT_REJECTED");
  await assert.rejects(readerPeer(second, `${desk.root}/scanner/socket?${new URLSearchParams({ role: "emulator", pairingId: reader.launch.pairing.id, token: reader.launch.emulatorToken })}`), /upgrade rejected: 403/);
  assert.equal((await desk.client.request("/api/auth/sign-out", {})).status, 200);
  const afterSignout = await second.request(desk.root + "/scanner/arm", { gateContextId: reader.grant.gateContextId, pairingId: reader.launch.pairing.id, armVersion: reader.armed.armVersion }, { headers });
  assert.equal(afterSignout.status, 403); assert.equal(afterSignout.body.error.code, "SCANNER_GRANT_REJECTED");
  const current = await second.request(desk.root + "/snapshot"); assert.equal(current.status, 200); assert.deepEqual(snapshotSchema.parse(current.body).state, before.state);
});

test("a persisted Native lost-reply original recovers after restart and device revocation with Gate withdrawn", async t => {
  let enabled = true;
  const desk = await nativeReaderFixture(t, () => enabled); await openNativeBoarding(desk);
  const reader = await pairNativeReader(desk, t), pass = await issuedNativePass(desk, reader.launch.pairing.id), before = await desk.snapshot();
  const fault = await desk.client.request(`${desk.root}/scanner/pairings/${reader.launch.pairing.id}/faults`, { fault: "lost-reply" }, { headers: desk.headers }); assert.equal(fault.status, 200);
  const frame = { type: "scan", scanId: randomUUID(), armId: reader.armed.armId!, rawPayload: pass.rawPayload };
  const disconnected = once(reader.emulator.socket, "close"); reader.emulator.socket.send(JSON.stringify(frame)); await disconnected;
  const history = await desk.client.request(`${desk.root}/scanner/pairings/${reader.launch.pairing.id}/history`); assert.equal(history.status, 200);
  const unknown = scannerHistorySchema.parse(history.body).current.find(scan => scan.scanId === frame.scanId)!;
  assert.equal(unknown.status, "outcome-unknown"); assert.equal(unknown.receipt, null); assert.ok(unknown.operationId);
  const exact = await desk.client.request(`${native}/originals/runs/${desk.run.runId}/operations/${unknown.operationId}`); assert.equal(exact.status, 200);
  assert.equal(exact.body.receipt.outcome.status, "committed");
  const saved = savedReaderRecords(desk.lab.databasePath, desk.run.runId);
  assert.equal(saved.attempts[0]?.credential_realm, "product"); assert.equal(saved.attempts[0]?.session_hash, saved.gates[0]?.session_hash);
  const second = new ProductClient(desk.client.base); assert.equal((await second.login()).status, 200);
  assert.equal((await desk.client.request("/api/auth/sign-out", {})).status, 200);
  enabled = false; await desk.lab.stop();
  second.base = await desk.lab.start({ productPlatform: { configurationPath: desk.configurationPath, rolloutProvider: scannerPolicy(() => enabled) } });
  const headers = { "X-CSRF-Token": (await second.session()).body.csrfToken as string };
  const input = { pairingId: reader.launch.pairing.id, scanId: frame.scanId, armId: frame.armId, rawPayload: frame.rawPayload };
  const recovered = await second.request(desk.root + "/scanner/recover", input, { headers }); assert.equal(recovered.status, 200, JSON.stringify(recovered.body));
  const result = scannerRecoveryReplySchema.parse(recovered.body); assert.ok(result.admission === "admitted");
  assert.equal(result.scan.status, "boarded"); assert.equal(result.scan.operationId, unknown.operationId);
  assert.deepEqual(result.scan.receipt, exact.body.receipt); assert.deepEqual(result.scan.issuedPass, unknown.issuedPass); assert.equal(result.scan.rawPayload, pass.rawPayload);
  assert.equal(result.scan.pairingId, reader.launch.pairing.id); assert.equal(result.scan.armId, frame.armId);
  const repeated = await second.request(desk.root + "/scanner/recover", input, { headers }); assert.equal(repeated.status, 200); assert.deepEqual(repeated.body, recovered.body);
  const after = await second.request(desk.root + "/snapshot"); assert.equal(after.status, 200);
  assert.equal(snapshotSchema.parse(after.body).state.passengerLegs.filter(row => row.boarded).length, before.state.passengerLegs.filter(row => row.boarded).length + 1);
  const restored = savedReaderRecords(desk.lab.databasePath, desk.run.runId); assert.deepEqual(restored.attempts, saved.attempts); assert.equal(restored.counts.receipts, saved.counts.receipts);
});

test("a second device cannot revive a Native original held before dispatch after its exact credential ends", async t => {
  const directory = join(".scratch/native-scanner-foundation01/barriers", randomUUID()), marker = join(directory, "before-dispatch.json");
  await mkdir(directory, { recursive: true });
  const environment = { NODE_ENV: "test", OPS_SCANNER_TEST_BARRIERS: "1", OPS_SCANNER_TEST_PHASE: "before-command-dispatch", OPS_SCANNER_TEST_BARRIER_FILE: marker };
  const prior = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]])); Object.assign(process.env, environment);
  t.after(async () => { await writeFile(marker + ".release", "release"); for (const [key, value] of Object.entries(prior)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
  const desk = await nativeReaderFixture(t); await openNativeBoarding(desk);
  const reader = await pairNativeReader(desk, t), pass = await issuedNativePass(desk, reader.launch.pairing.id), before = await desk.snapshot();
  const frame = { type: "scan", scanId: randomUUID(), armId: reader.armed.armId!, rawPayload: pass.rawPayload }; reader.emulator.socket.send(JSON.stringify(frame));
  for (let attempt = 0; !existsSync(marker) && attempt < 250; attempt++) await delay(20);
  assert.ok(existsSync(marker), "The real persisted original reached its controlled pre-dispatch boundary.");
  assert.equal(JSON.parse(await readFile(marker, "utf8")).scanId, frame.scanId);
  const saved = savedReaderRecords(desk.lab.databasePath, desk.run.runId); assert.ok(saved.attempts[0]?.operation_envelope);
  const second = new ProductClient(desk.client.base); assert.equal((await second.login()).status, 200);
  assert.equal((await desk.client.request("/api/auth/sign-out", {})).status, 200);
  await writeFile(marker + ".release", "release");
  const recovered = await second.request(desk.root + "/scanner/recover", { pairingId: reader.launch.pairing.id, scanId: frame.scanId, armId: frame.armId, rawPayload: frame.rawPayload }, { headers: { "X-CSRF-Token": (await second.session()).body.csrfToken } });
  assert.equal(recovered.status, 200, JSON.stringify(recovered.body));
  const result = scannerRecoveryReplySchema.parse(recovered.body); assert.ok(result.admission === "admitted"); assert.equal(result.scan.status, "rejected"); assert.equal(result.scan.error?.code, "PRODUCT_SESSION_REQUIRED"); assert.equal(result.scan.receipt, null);
  const current = await second.request(desk.root + "/snapshot"); assert.equal(current.status, 200); assert.deepEqual(snapshotSchema.parse(current.body).state, before.state);
  const after = savedReaderRecords(desk.lab.databasePath, desk.run.runId); assert.deepEqual(after.attempts, saved.attempts); assert.equal(after.counts.receipts, saved.counts.receipts); assert.equal(after.counts.intents, saved.counts.intents); assert.equal(after.counts.journal, saved.counts.journal);
});
