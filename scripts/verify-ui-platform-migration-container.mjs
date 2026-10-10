import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";
import { commandEnvelopeSchema, originalRunResultSchema, snapshotSchema } from "@airline/contracts";
import { scannerGateEnrollmentReplySchema, scannerPairingReplySchema, scannerStateSchema, scannerServerFrameSchema, scannerHistorySchema, scannerRecoveryReplySchema, issuedPassSchema } from "@airline/contracts/scanner";
import { verifyUIPlatformContainer } from "./verify-ui-platform-container.mjs";

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== "--receipt" || !args[1])) throw new Error("Usage: verify-ui-platform-migration-container.mjs [--receipt PATH]");

async function readerPeer(base, client, path, signal) {
  const socket = new WebSocket(base.replace(/^http/, "ws") + path, { headers: { Cookie: client.cookie, Origin: base } });
  const frames = [], events = new EventEmitter();
  socket.on("message", data => { const frame = scannerServerFrameSchema.parse(JSON.parse(String(data))); frames.push(frame); events.emit("frame", frame); });
  socket.on("error", () => {});
  await new Promise((resolve, reject) => {
    socket.once("open", resolve); socket.once("error", reject);
    socket.once("unexpected-response", (_request, response) => { socket.terminate(); reject(Error(`Reader upgrade rejected: ${response.statusCode}`)); });
    signal.addEventListener("abort", () => { socket.terminate(); reject(signal.reason); }, { once: true });
  });
  return {
    socket,
    waitFor(predicate) {
      const found = frames.find(predicate); if (found) return Promise.resolve(found);
      return new Promise((resolve, reject) => {
        const listener = frame => { if (predicate(frame)) { clearTimeout(timer); events.off("frame", listener); resolve(frame); } };
        const timer = setTimeout(() => { events.off("frame", listener); reject(Error("Expected real reader frame was not delivered.")); }, 5000);
        events.on("frame", listener);
      });
    },
    async close() { if (socket.readyState === WebSocket.CLOSED) return; const closed = once(socket, "close"); socket.close(); await closed; },
  };
}

async function verifyMigratedOperations({ employee, operator, account, base, document, passed, backupAndRestore, protectSecret, signal }) {
  const native = "/api/v1/app/operations", platform = native + "/platform", stations = ["JFK", "ATL", "BOS", "ORD"];
  const bootstrap = await employee.request("/api/v1/app/bootstrap"); assert.equal(bootstrap.status, 200); employee.csrf = bootstrap.body.csrfToken;
  const tenant = await employee.request(platform + "/tenants", { name: "Packaged migration airline" }); assert.equal(tenant.status, 201);
  const workspace = await employee.request(`${platform}/tenants/${tenant.body.id}/workspaces`, { name: "Packaged native departure", mode: "demo", airlines: ["LAB"], stations }); assert.equal(workspace.status, 201);
  assert.equal((await employee.request(`${platform}/workspaces/${workspace.body.id}/grants`, { actorId: account.actorId, role: "facilitator", airlines: ["LAB"], stations })).status, 201);
  const created = await employee.request(native + "/runs", { workspaceId: workspace.body.id, kind: "staff", preset: "normal" }); assert.equal(created.status, 201);
  const run = snapshotSchema.parse(created.body), root = `${native}/runs/${run.runId}`, flightId = "leg-102-20261004";
  const lobby = await employee.request(root + "/workstations", { mode: "lobby", station: "JFK" }); assert.equal(lobby.status, 201);
  async function snapshot() { const value = await employee.request(root + "/snapshot"); assert.equal(value.status, 200); return snapshotSchema.parse(value.body); }
  const commands = [];
  async function command(name, payload, expected = {}, workstationId = lobby.body.workstationId) {
    const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: name, workstationId, payload, expected });
    const response = await employee.request(root + "/commands", envelope); assert.ok([200, 202].includes(response.status), JSON.stringify(response.body));
    let original;
    for (let attempt = 0; attempt < 200; attempt++) {
      const value = await employee.request(`${native}/originals/runs/${run.runId}/operations/${envelope.operationId}`); assert.equal(value.status, 200);
      original = originalRunResultSchema.parse(value.body); assert.deepEqual(original.envelope, envelope);
      if (original.receipt.outcome.status !== "pending") break;
      await delay(10, undefined, { signal });
    }
    assert.equal(original.receipt.outcome.status, "committed"); commands.push({ envelope, receipt: original.receipt }); return original;
  }
  let current = await snapshot(), leg = current.state.passengerLegs.find(row => row.id === "pax-001-leg-102");
  const seat = current.state.seats.find(row => row.flightLegId === flightId && row.label === "20A"); assert.equal(seat.passengerLegId, null);
  await command("assignSeat", { passengerLegId: leg.id, seat: seat.label }, { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision });
  leg = (await snapshot()).state.passengerLegs.find(row => row.id === leg.id);
  await command("checkIn", { passengerLegId: leg.id }, { passengerLegRevision: leg.revision });
  await command("advance", { flightLegId: flightId, milestone: "boarding-open" });
  const registered = await employee.request(root + "/workstations", { mode: "gate", station: "JFK" }); assert.equal(registered.status, 201);
  const workstationId = registered.body.workstationId, readerId = registered.body.readerId;
  current = await snapshot(); let flight = current.state.flights.find(row => row.id === flightId), reader = current.state.devices.find(row => row.id === readerId);
  await command("bindReader", { flightLegId: flightId, readerId }, { flightRevision: flight.revision, readerBindingRevision: reader.bindingRevision ?? 1 }, workstationId);
  for (const task of ["gatePrepared", "aircraftAcknowledged", "readerAcknowledged"]) {
    current = await snapshot(); flight = current.state.flights.find(row => row.id === flightId); reader = current.state.devices.find(row => row.id === readerId);
    await command("acknowledgeReadiness", { flightLegId: flightId, readerId, task }, { flightRevision: flight.revision, readerBindingRevision: reader.bindingRevision ?? 1 }, workstationId);
  }
  flight = (await snapshot()).state.flights.find(row => row.id === flightId);
  await command("startBoarding", { flightLegId: flightId, readerId }, { flightRevision: flight.revision }, workstationId);
  const before = await snapshot(); assert.equal(before.state.passengerLegs.find(row => row.id === leg.id).boarded, false);
  const enrollment = await employee.request(root + "/scanner/gates", { workstationId, gateInstanceId: randomUUID() }); assert.equal(enrollment.status, 201);
  const grant = scannerGateEnrollmentReplySchema.parse(enrollment.body); protectSecret(grant.gateToken);
  const gate = await readerPeer(base, employee, `${root}/scanner/socket?${new URLSearchParams({ role: "gate", contextId: grant.gateContextId, token: grant.gateToken })}`, signal);
  let emulator;
  let unknown, original, launch, presentation;
  try {
    const paired = await employee.request(root + "/scanner/pairings", { gateContextId: grant.gateContextId, flightLegId: flightId, replace: false }); assert.equal(paired.status, 201);
    launch = scannerPairingReplySchema.parse(paired.body); protectSecret(launch.emulatorToken);
    emulator = await readerPeer(base, employee, `${root}/scanner/socket?${new URLSearchParams({ role: "emulator", pairingId: launch.pairing.id, token: launch.emulatorToken })}`, signal);
    const issued = await employee.request(`${root}/scanner/pairings/${launch.pairing.id}/passes/${leg.id}`); assert.equal(issued.status, 200); const pass = issuedPassSchema.parse(issued.body);
    const state = scannerStateSchema.parse((await employee.request(`${root}/scanner/state?gateContextId=${grant.gateContextId}`)).body);
    const armed = await employee.request(root + "/scanner/arm", { gateContextId: grant.gateContextId, pairingId: launch.pairing.id, armVersion: state.armVersion }); assert.equal(armed.status, 200);
    const armedState = scannerStateSchema.parse(armed.body); assert.equal(armedState.canScan, true); await emulator.waitFor(frame => frame.type === "state" && frame.state.canScan);
    assert.equal((await employee.request(`${root}/scanner/pairings/${launch.pairing.id}/faults`, { fault: "lost-reply" })).status, 200);
    presentation = { pairingId: launch.pairing.id, scanId: randomUUID(), armId: armedState.armId, rawPayload: pass.rawPayload };
    const disconnected = once(emulator.socket, "close"); emulator.socket.send(JSON.stringify({ type: "scan", scanId: presentation.scanId, armId: presentation.armId, rawPayload: presentation.rawPayload })); await disconnected;
    const history = scannerHistorySchema.parse((await employee.request(`${root}/scanner/pairings/${launch.pairing.id}/history`)).body);
    unknown = history.current.find(row => row.scanId === presentation.scanId); assert.equal(unknown.status, "outcome-unknown"); assert.equal(unknown.receipt, null); assert.ok(unknown.operationId);
    original = originalRunResultSchema.parse((await employee.request(`${native}/originals/runs/${run.runId}/operations/${unknown.operationId}`)).body);
    assert.equal(original.receipt.outcome.status, "committed"); assert.equal(original.actorId, account.actorId);
    assert.equal(original.envelope.payload.token, before.state.boardingDocuments.find(row => row.passengerLegId === leg.id).token);
    const observed = await snapshot(); assert.equal(observed.state.passengerLegs.filter(row => row.boarded).length, before.state.passengerLegs.filter(row => row.boarded).length + 1);
    assert.deepEqual(observed.state.bags, before.state.bags); assert.deepEqual(observed.state.boardingDocuments, before.state.boardingDocuments);
  } finally { await emulator?.close(); await gate.close(); }
  const operational = await snapshot();
  const demo = await operator.request("/api/v1/demo/bootstrap"); assert.equal(demo.status, 200); operator.csrf = demo.body.csrfToken;
  assert.equal(demo.body.realm, "demo"); assert.equal(demo.body.staff, true); assert.notEqual(demo.body.identity.actorId, account.actorId);
  const demoRun = await operator.request("/api/v1/demo/operations/lab/runs", { workspaceId: "demo-workspace", kind: "staff", preset: "normal" }); assert.equal(demoRun.status, 201);
  const demoSnapshot = snapshotSchema.parse(demoRun.body); assert.equal(demoSnapshot.clock.state, "paused"); assert.notEqual(demoSnapshot.runId, run.runId);
  const demoDesk = await operator.request(`/api/v1/demo/operations/runs/${demoSnapshot.runId}/workstations`, { mode: "lobby", station: "JFK" }); assert.equal(demoDesk.status, 201);
  const demoEnvelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: "pause", workstationId: demoDesk.body.workstationId, expected: {}, payload: {} });
  const demoReceipt = await operator.request(`/api/v1/demo/operations/runs/${demoSnapshot.runId}/commands`, demoEnvelope); assert.equal(demoReceipt.status, 200); assert.equal(demoReceipt.body.outcome.status, "committed");
  const demoOriginalPath = `/api/v1/demo/operations/originals/runs/${demoSnapshot.runId}/operations/${demoEnvelope.operationId}`;
  const demoOriginal = await operator.request(demoOriginalPath); assert.equal(demoOriginal.status, 200); assert.deepEqual(demoOriginal.body.envelope, demoEnvelope); assert.deepEqual(demoOriginal.body.receipt, demoReceipt.body);
  const registeredDemo = snapshotSchema.parse((await operator.request(`/api/v1/demo/operations/runs/${demoSnapshot.runId}/snapshot`)).body);
  assert.equal((await operator.request(`${native}/originals/runs/${run.runId}/operations/${original.envelope.operationId}`)).status, 401);
  assert.equal((await employee.request(`/api/v1/demo/operations/runs/${demoSnapshot.runId}/snapshot`)).status, 401);
  for (const path of ["/app/administration", "/app/demo", `/app/workspaces/${workspace.body.id}/home?runId=${run.runId}`, `/app/workspaces/${workspace.body.id}/passenger-desk?runId=${run.runId}`, `/app/workspaces/${workspace.body.id}/gate/flights/${flightId}/boarding?runId=${run.runId}`, "/app/scanner", "/app/demo/scanner"]) await document(path, "Airline Ops · Platform");
  passed("migrated-native-demo-and-reader-original", { actorId: account.actorId, runId: run.runId, demoRunId: demoSnapshot.runId, operationId: original.envelope.operationId, scanId: presentation.scanId, oneBoardingEffect: true });
  const stages = [];
  await backupAndRestore(async stage => {
    const read = await employee.request(`${native}/originals/runs/${run.runId}/operations/${original.envelope.operationId}`); assert.equal(read.status, 200); assert.deepEqual(read.body, original);
    const recovered = await employee.request(root + "/scanner/recover", presentation); assert.equal(recovered.status, 200);
    const result = scannerRecoveryReplySchema.parse(recovered.body); assert.equal(result.admission, "admitted");
    assert.equal(result.scan.scanId, unknown.scanId); assert.equal(result.scan.operationId, unknown.operationId); assert.equal(result.scan.rawPayload, unknown.rawPayload); assert.deepEqual(result.scan.issuedPass, unknown.issuedPass); assert.deepEqual(result.scan.receipt, original.receipt);
    assert.deepEqual((await employee.request(root + "/scanner/recover", presentation)).body, recovered.body);
    const observed = await snapshot(); assert.deepEqual(observed.state, operational.state); assert.deepEqual(observed.run, operational.run);
    assert.equal(observed.clock.state, "paused"); assert.equal(observed.clock.simulationTime, operational.clock.simulationTime);
    assert.equal(observed.state.audit.filter(row => row.operationId === original.envelope.operationId && row.command === "boardPassenger").length, 1);
    for (const command of commands) { const value = await employee.request(`${native}/originals/runs/${run.runId}/operations/${command.envelope.operationId}`); assert.equal(value.status, 200); assert.deepEqual(value.body.envelope, command.envelope); assert.deepEqual(value.body.receipt, command.receipt); }
    const retainedDemo = await operator.request(`/api/v1/demo/operations/runs/${demoSnapshot.runId}/snapshot`); assert.equal(retainedDemo.status, 200); assert.deepEqual(snapshotSchema.parse(retainedDemo.body).state, registeredDemo.state);
    assert.deepEqual((await operator.request(demoOriginalPath)).body, demoOriginal.body);
    stages.push({ stage, sameOriginalReceipt: true, sameIssuedBytes: true, exactRecovery: true, oneEffect: true, demoRetained: true });
  });
  return { native: { actorId: account.actorId, tenantId: tenant.body.id, workspaceId: workspace.body.id, runId: run.runId, original, scanner: { presentation, unknown } }, demo: { actorId: demo.body.identity.actorId, runId: demoSnapshot.runId }, stages };
}

await verifyUIPlatformContainer({ planPath: "docs/agents/acceptance/ui-platform-full-migration.json", receiptFile: args[1] ?? ".scratch/ui-platform-full-migration/container/receipt.json", platformModules: true, verifyAdditional: verifyMigratedOperations });
