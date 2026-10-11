import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { BoardingPassDecoder } from "boarding-pass-kit";
import { ScannerPeer } from "../support/scanner-peer.ts";
import { armReader } from "../support/scanner-lab.ts";
import { decodePdf417 } from "../support/pdf417-decoder.ts";
import { parseLabBcbp } from "@airline/contracts";
import { issuedPassSchema } from "../../packages/contracts/src/scanner.ts";
import { harness, LabClient, testOrigin, testPassword } from "./helpers.ts";
import { createService } from "../../apps/service/src/server.ts";
import { hashStaffPassword } from "../../apps/service/src/auth.ts";
import { rm } from "node:fs/promises";

const input = { flightNumber: "410", departureStation: "JFK", arrivalStation: "BOS", departureLocalDate: "2026-10-04", departureLocalTime: "15:00", durationMinutes: 75, gate: "B20", layoutId: "demo-narrowbody-120", profile: "small" };

test("explicit LTM and digit-containing carriers survive admission and scoped native and typed reads", async t => {
  const lab = await harness({ schedulerIntervalMs: 100000 }); t.after(() => lab.dispose());
  const owner = await lab.client(); await owner.staff();
  const tenant = (await owner.request("/platform/tenants", { name: "LTM carrier test" })).body;
  const workspace = (await owner.request(`/platform/tenants/${tenant.id}/workspaces`, { name: "LTM desk", mode: "demo", airlines: ["LTM", "A1"], stations: ["JFK"] })).body;
  const actorId = (await owner.request("/session")).body.actorId;
  assert.equal((await owner.request(`/platform/workspaces/${workspace.id}/grants`, { actorId, role: "facilitator", airlines: ["LTM", "A1"], stations: ["JFK"] })).status, 201);
  assert.equal((await owner.request(`/platform/workspaces/${workspace.id}/customer-schema/grants`, { actorId, permissions: ["schema.preview"], airlines: ["LTM", "A1"], stations: ["JFK"] })).status, 201);
  const created = await owner.request("/runs", { preset: "empty-lab", kind: "staff", workspaceId: workspace.id });
  assert.equal(created.status, 201); owner.runId = created.body.runId; await owner.register();
  for (const [index, operatingCarrier] of ["LTM", "A1"].entries()) {
    const preview = await owner.request(`/runs/${owner.runId}/flights/preview`, { ...input, flightNumber: String(410 + index), operatingCarrier });
    assert.equal(preview.status, 201, JSON.stringify(preview.body));
    assert.equal(preview.body.flight.operatingCarrier, operatingCarrier);
    assert.equal((await owner.command("addFlight", { previewId: preview.body.previewId })).body.outcome.status, "committed");
  }
  assert.deepEqual((await owner.snapshot()).state.flights.map(f => f.operatingCarrier), ["LTM", "A1"]);
  const projection = await owner.request(`/platform/workspaces/${workspace.id}/customer-schema/query?runId=${owner.runId}`, { contractVersion: 1, kind: "flightLeg", fields: { required: [], optional: [] }, filters: [], sorts: [], limit: 100, reader: { versions: [1], features: [] } });
  assert.equal(projection.status, 200, JSON.stringify(projection.body));
  assert.deepEqual(projection.body.records.map((r: any) => r.record.data.operatingCarrier).sort(), ["A1", "LTM"]);
  assert.deepEqual(projection.body.records.map((r: any) => r.record.scope.airline).sort(), ["A1", "LTM"]);
  const before = await owner.snapshot();
  for (const operatingCarrier of ["OUT", "L-TM", "", "LTMM"]) {
    assert.ok((await owner.request(`/runs/${owner.runId}/flights/preview`, { ...input, flightNumber: "412", operatingCarrier })).status >= 400);
    assert.deepEqual(await owner.snapshot(), before, "Invalid admission preserves the accessible operation.");
  }
});


test("generated LTM six-character PNRs produce independently decoded passes and original paired-reader recovery", async t => {
  const lab = await harness({ schedulerIntervalMs: 100000 }); t.after(() => lab.dispose());
  const client = await lab.client(); await client.staff(); await client.createRun("empty-lab", "staff"); await client.register();
  const legs: string[] = [];
  for (const flightNumber of ["410", "411"]) {
    const preview = await client.request(`/runs/${client.runId}/flights/preview`, { ...input, flightNumber, operatingCarrier: "LTM" });
    assert.equal(preview.status, 201, JSON.stringify(preview.body));
    assert.ok(preview.body.records.reservations.every((r: any) => /^[A-Z0-9]{6}$/.test(r.locator)), "All new PNR locators fit the declared six-character profile.");
    assert.equal((await client.command("addFlight", { previewId: preview.body.previewId })).body.outcome.status, "committed");
    legs.push(preview.body.flight.id);
  }
  await client.register("gate"); await client.ready(legs[0]!);
  const grant = (await client.request(`/runs/${client.runId}/scanner/gates`, { workstationId: client.workstationId, gateInstanceId: randomUUID() })).body;
  const presence = await ScannerPeer.connect(client, `role=gate&contextId=${grant.gateContextId}&token=${grant.gateToken}`); t.after(() => presence.close());
  const launch = (await client.request(`/runs/${client.runId}/scanner/pairings`, { gateContextId: grant.gateContextId, flightLegId: legs[0], replace: false })).body;
  const emulator = await ScannerPeer.connect(client, `role=emulator&pairingId=${launch.pairing.id}&token=${launch.emulatorToken}`); t.after(() => emulator.close());
  const arm = (await armReader(client, grant.gateContextId, launch.pairing.id)).body;
  const passenger = (await client.snapshot()).state.passengerLegs.filter(p => p.flightLegId === legs[0] && p.accepted)[1]!;
  const response = await client.request(`/runs/${client.runId}/scanner/pairings/${launch.pairing.id}/passes/${passenger.id}`);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const original = issuedPassSchema.parse(response.body);
  assert.equal(original.profile, "ltm-bcbp-v1"); assert.equal(original.rawPayload.slice(36, 39), "LTM");
  assert.equal(parseLabBcbp(original.rawPayload).issuanceReference, original.issuedReference);
  const decoder = new BoardingPassDecoder(); decoder.debug = false;
  const independent = decoder.decode(original.rawPayload);
  assert.equal(independent.boardingPassLegs[0]!.operatingCarrier, "LTM");
  assert.equal(independent.boardingPassLegs[0]!.pnrCode, original.reservationLocator);
  assert.equal(Buffer.from(await decodePdf417(Buffer.from(original.barcode!.dataUrl.split(",")[1]!, "base64"))).toString("ascii"), original.rawPayload);
  const freeSeat = (await client.snapshot()).state.seats.find(s => s.flightLegId === legs[0] && s.cabin === "Premium" && !s.passengerLegId)!;
  assert.equal((await client.seat(passenger.id, freeSeat.label)).body.outcome.status, "committed");
  await client.advance(legs[0]!, "boarding-open"); await client.ready(legs[0]!);
  const flight = (await client.snapshot()).state.flights.find(f => f.id === legs[0])!;
  assert.equal((await client.command("startBoarding", { flightLegId: flight.id, readerId: client.readerId }, { flightRevision: flight.revision })).body.outcome.status, "committed");
  for (const [fault, expected] of [["wrong-flight", "WRONG_FLIGHT"], ["outdated-pass", "DOCUMENT_OUTDATED"], ["malformed-payload", "BCBP_MALFORMED"]]) {
    const prepared = await client.request(`/runs/${client.runId}/scanner/pairings/${launch.pairing.id}/faults`, { fault, ...(fault === "outdated-pass" ? { passengerLegId: passenger.id } : {}) });
    assert.equal(prepared.status, 200, JSON.stringify(prepared.body));
    if (fault === "outdated-pass") assert.equal(prepared.body.rawPayload, original.rawPayload);
    const scanId = randomUUID(); emulator.send({ type: "scan", scanId, armId: arm.armId, rawPayload: prepared.body.rawPayload });
    const rejected = (await emulator.waitFor(m => m.type === "scan" && m.scan.scanId === scanId && m.scan.status === "rejected")).scan;
    assert.equal(rejected.error.code, expected);
  }
  const unsupportedId = randomUUID();
  emulator.send({ type: "scan", scanId: unsupportedId, armId: arm.armId, rawPayload: original.rawPayload.replace(">60B", ">80B") });
  assert.equal((await emulator.waitFor(m => m.type === "scan" && m.scan.scanId === unsupportedId && m.scan.status === "rejected")).scan.error.code, "BCBP_UNSUPPORTED_VERSION");
  const mismatchedProfileId = randomUUID();
  emulator.send({ type: "scan", scanId: mismatchedProfileId, armId: arm.armId, rawPayload: original.rawPayload.replace("BLTM2A", "BXYZ2A") });
  assert.equal((await emulator.waitFor(m => m.type === "scan" && m.scan.scanId === mismatchedProfileId && m.scan.status === "rejected")).scan.error.code, "BCBP_MALFORMED");
  const current = (await client.request(`/runs/${client.runId}/scanner/pairings/${launch.pairing.id}/passes/${passenger.id}`)).body;
  assert.notEqual(current.issuedReference, original.issuedReference);
  assert.equal((await client.request(`/runs/${client.runId}/scanner/pairings/${launch.pairing.id}/faults`, { fault: "lost-reply" })).status, 200);
  const frame = { type: "scan", scanId: randomUUID(), armId: arm.armId, rawPayload: current.rawPayload };
  const closed = once(emulator.socket, "close", { signal: AbortSignal.timeout(5000) }); emulator.send(frame); await closed;
  const recovery = await client.request(`/runs/${client.runId}/scanner/recover`, { pairingId: launch.pairing.id, scanId: frame.scanId, armId: frame.armId, rawPayload: frame.rawPayload });
  assert.equal(recovery.body.scan.status, "boarded"); assert.equal(recovery.body.scan.issuedPass.issuedReference, current.issuedReference);
  const receipt = (await client.request(`/runs/${client.runId}/operations/${recovery.body.scan.operationId}`)).body;
  assert.deepEqual(recovery.body.scan.receipt, receipt);
  assert.deepEqual((await client.request(`/runs/${client.runId}/scanner/recover`, { pairingId: launch.pairing.id, scanId: frame.scanId, armId: frame.armId, rawPayload: frame.rawPayload })).body, recovery.body);
  assert.equal((await client.snapshot()).state.passengerLegs.filter(p => p.flightLegId === legs[0] && p.boarded && p.id === passenger.id).length, 1);
});


test("colliding dated schedules, unsupported profiles and excess legs preserve existing original operations", async t => {
  const lab = await harness({ schedulerIntervalMs: 100000 }); t.after(() => lab.dispose());
  const client = await lab.client(); await client.staff(); await client.createRun("empty-lab", "staff"); await client.register();
  const first = await client.request(`/runs/${client.runId}/flights/preview`, { ...input, operatingCarrier: "LTM" });
  const competing = await client.request(`/runs/${client.runId}/flights/preview`, { ...input, arrivalStation: "ORD", operatingCarrier: "LTM" });
  assert.equal(first.status, 201); assert.equal(competing.status, 201);
  const accepted = await client.command("addFlight", { previewId: first.body.previewId });
  assert.equal(accepted.body.outcome.status, "committed");
  const before = await client.snapshot();
  const rejected = await client.command("addFlight", { previewId: competing.body.previewId });
  assert.equal(rejected.body.outcome.code, "DUPLICATE_FLIGHT");
  assert.deepEqual((await client.snapshot()).state.flights, before.state.flights);
  assert.deepEqual((await client.request(`/runs/${client.runId}/operations/${accepted.body.operationId}`)).body, accepted.body);
  for (const patch of [{ operatingCarrier: "LTM", arrivalStation: "ORD" }, { operatingCarrier: "LTM", profile: "unsupported" }, { operatingCarrier: "LTM", layoutId: "unknown" }, { operatingCarrier: "LTM", boardingPassProfile: "unknown" }]) {
    const prior = await client.snapshot();
    assert.equal((await client.request(`/runs/${client.runId}/flights/preview`, { ...input, ...patch })).status, 422);
    assert.deepEqual(await client.snapshot(), prior);
  }
  for (const flightNumber of ["411", "412"]) {
    const preview = await client.request(`/runs/${client.runId}/flights/preview`, { ...input, flightNumber, operatingCarrier: "LTM" });
    assert.equal(preview.status, 201);
    assert.equal((await client.command("addFlight", { previewId: preview.body.previewId })).body.outcome.status, "committed");
  }
  const full = await client.snapshot();
  assert.equal((await client.request(`/runs/${client.runId}/flights/preview`, { ...input, flightNumber: "413", operatingCarrier: "LTM" })).body.error.code, "FLIGHT_LIMIT_REACHED");
  assert.deepEqual(await client.snapshot(), full);
});

test("LAB originals keep their profile and frozen payload through restart while new LAB generation fits the reader", async t => {
  const lab = await harness({ schedulerIntervalMs: 100000 });
  let restarted: Awaited<ReturnType<typeof createService>> | undefined;
  t.after(async () => { if (restarted) { await restarted.close(); await rm(lab.directory, { recursive: true, force: true }); } else await lab.dispose(); });
  const client = await lab.client(); await client.staff(); await client.createRun("normal", "staff"); await client.register("gate"); await client.ready("leg-102-20261004");
  const grant = (await client.request(`/runs/${client.runId}/scanner/gates`, { workstationId: client.workstationId, gateInstanceId: randomUUID() })).body;
  const oldPresence = await ScannerPeer.connect(client, `role=gate&contextId=${grant.gateContextId}&token=${grant.gateToken}`);
  const pairing = (await client.request(`/runs/${client.runId}/scanner/pairings`, { gateContextId: grant.gateContextId, flightLegId: "leg-102-20261004", replace: false })).body.pairing;
  const originalLeg = (await client.snapshot()).state.passengerLegs.find(p => p.flightLegId === "leg-102-20261004" && p.accepted)!;
  const first = (await client.request(`/runs/${client.runId}/scanner/pairings/${pairing.id}/passes/${originalLeg.id}`));
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.profile, "lab-bcbp-v1"); assert.equal(first.body.rawPayload.slice(36, 39), "LAB"); assert.ok(first.body.rawPayload.includes("LAB1:"));
  await oldPresence.close(); await lab.close();
  restarted = await createService({ databasePath: lab.databasePath, origin: testOrigin, staffPasswordHash: hashStaffPassword(testPassword), legacyAdministrationTestMode: true, schedulerIntervalMs: 100000 });
  restarted.server.listen(0, "127.0.0.1"); await once(restarted.server, "listening");
  const address = restarted.server.address(); assert.ok(address && typeof address !== "string");
  const recovered = await LabClient.create(`http://127.0.0.1:${address.port}`);
  recovered.cookie = client.cookie; recovered.csrf = client.csrf; recovered.runId = client.runId; recovered.workstationId = client.workstationId;
  const saved = await recovered.request(`/runs/${recovered.runId}/scanner/pairings/${pairing.id}/passes/${originalLeg.id}`);
  assert.equal(saved.status, 200); assert.equal(saved.body.rawPayload, first.body.rawPayload); assert.equal(saved.body.issuedReference, first.body.issuedReference); assert.equal(saved.body.profile, "lab-bcbp-v1");
  assert.ok((await recovered.snapshot()).state.flights.every(f => f.operatingCarrier === "LAB"));
  await recovered.createRun("empty-lab", "staff"); await recovered.register();
  const preview = await recovered.request(`/runs/${recovered.runId}/flights/preview`, input);
  assert.equal(preview.status, 201); assert.equal(preview.body.flight.operatingCarrier, "LAB");
  assert.ok(preview.body.records.reservations.every((r: any) => /^[A-Z0-9]{6}$/.test(r.locator)));
  assert.equal((await recovered.command("addFlight", { previewId: preview.body.previewId })).body.outcome.status, "committed");
  await recovered.register("gate"); await recovered.ready(preview.body.flight.id);
  const nextGrant = (await recovered.request(`/runs/${recovered.runId}/scanner/gates`, { workstationId: recovered.workstationId, gateInstanceId: randomUUID() })).body;
  const nextPresence = await ScannerPeer.connect(recovered, `role=gate&contextId=${nextGrant.gateContextId}&token=${nextGrant.gateToken}`);
  const nextPairing = (await recovered.request(`/runs/${recovered.runId}/scanner/pairings`, { gateContextId: nextGrant.gateContextId, flightLegId: preview.body.flight.id, replace: false })).body.pairing;
  const pass = await recovered.request(`/runs/${recovered.runId}/scanner/pairings/${nextPairing.id}/passes/${preview.body.records.passengerLegs[0].id}`);
  assert.equal(pass.status, 200, JSON.stringify(pass.body)); assert.equal(pass.body.profile, "lab-bcbp-v1"); assert.equal(pass.body.rawPayload.slice(36, 39), "LAB");
  await nextPresence.close();
});
