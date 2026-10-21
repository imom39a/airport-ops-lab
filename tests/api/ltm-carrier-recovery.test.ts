import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { productLab, ProductClient, identityCommand, employee, productSecret } from "../support/product-identity.js";
import { LabClient, testOrigin } from "./helpers.js";
import { sourceProvider, sourceProfile } from "../support/source-lab.js";
import { ScannerPeer } from "../support/scanner-peer.js";
import { stationBoardEnvelopeSchema, stationFlightDetailSchema } from "@airline/contracts";
import { BoardingPassDecoder } from "boarding-pass-kit";

test("named Station admission, carrier scope and coverage use retained identity despite conflicting display labels", async t => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const readers = ["LTM", "A1", "*"].map(carrier => ({ carrier, username: `carrier.${carrier === "*" ? "all" : carrier.toLowerCase()}` }));
  const actors = readers.map(reader => {
    const result = identityCommand(lab.databasePath, "create", { ...employee, username: reader.username, email: `${reader.username}@example.invalid` }, reader.username);
    assert.equal(result.status, 0, result.stderr); return { ...reader, actorId: JSON.parse(result.stdout).actorId as string };
  });
  const configurationPath = join(lab.directory, "station.json");
  await writeFile(configurationPath, JSON.stringify({ stationBoard: { enabled: true } }));
  let base = await lab.start({ productPlatform: { configurationPath } });
  const owner = await LabClient.create(base); await owner.staff();
  const tenant = (await owner.request("/platform/tenants", { name: "Retained Station carrier identities" })).body;
  const workspace = (await owner.request(`/platform/tenants/${tenant.id}/workspaces`, { name: "Carrier Station", mode: "demo", airlines: ["*"], stations: ["JFK"] })).body;
  const ownerId = (await owner.request("/session")).body.actorId;
  assert.equal((await owner.request(`/platform/workspaces/${workspace.id}/grants`, { actorId: ownerId, role: "facilitator", airlines: ["*"], stations: ["JFK"] })).status, 201);
  for (const reader of actors) {
    assert.equal((await owner.request(`/platform/tenants/${tenant.id}/memberships`, { actorId: reader.actorId, role: "member" })).status, 201);
    assert.equal((await owner.request(`/platform/workspaces/${workspace.id}/grants`, { actorId: reader.actorId, role: "observer", airlines: [reader.carrier], stations: ["JFK"], capabilities: ["flight.read"] })).status, 201);
  }
  const run = await owner.request("/runs", { preset: "normal", kind: "staff", workspaceId: workspace.id }); assert.equal(run.status, 201);
  await lab.stop();
  // Offline retained-fixture setup. There is no public operation for changing a presentation label.
  const db = new DatabaseSync(lab.databasePath);
  try {
    const row = db.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,(SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='initial') AS initial_state FROM runs WHERE id=?").get(run.body.runId)!;
    for (const column of ["state", "initial_state"]) {
      const state = JSON.parse(String(row[column]));
      for (const [i, carrier] of ["LTM", "A1", "LAB"].entries()) {
        state.flights[i].operatingCarrier = carrier;
        state.flights[i].displayFlight = i < 2 ? `LAB${state.flights[i].flightNumber}` : "A1308";
      }
      db.prepare('UPDATE run_payloads SET value=? WHERE run_id=? AND kind=?').run(JSON.stringify(state),run.body.runId,column==='state'?'state':'initial');
    }
  } finally { db.close(); }
  for (const reader of actors) {
    const assigned = spawnSync(process.execPath, ["--import", "tsx", "scripts/product-identity.ts", "assign-observer", "--username", reader.username, "--run-id", run.body.runId], {
      encoding: "utf8", env: { ...process.env, OPS_DATABASE_PATH: lab.databasePath, OPS_ORIGIN: testOrigin, OPS_PRODUCT_AUTH_ENABLED: "true", OPS_AUTH_SECRET: productSecret },
    });
    assert.equal(assigned.status, 0, assigned.stderr);
    assert.equal(JSON.parse(assigned.stdout).runId, run.body.runId);
  }
  base = await lab.start({ productPlatform: { configurationPath } });
  const root = `/api/v1/app/workspaces/${workspace.id}/station-board`;
  for (const reader of actors) {
    const client = new ProductClient(base); assert.equal((await client.login(reader.username, employee.password)).status, 200);
    const runs = await client.request(root + "/runs"); assert.equal(runs.status, 200); assert.deepEqual(runs.body.runs.map((r: any) => r.runId), [run.body.runId]);
    const response = await client.request(`${root}?runId=${run.body.runId}&station=JFK&date=2026-10-04`); assert.equal(response.status, 200, JSON.stringify(response.body));
    const board = stationBoardEnvelopeSchema.parse(response.body), expected = reader.carrier === "*" ? ["A1", "LAB", "LTM"] : [reader.carrier];
    assert.deepEqual(board.rows.map(r => r.flight.operatingCarrier).sort(), expected);
    assert.deepEqual([...new Set(board.coverage.bindings.map(b => b.airline))].sort(), expected);
    for (const row of board.rows) {
      const detail = await client.request(`${root}/flights/${row.reference.recordId}?runId=${run.body.runId}&station=JFK&namespace=${row.reference.namespace}&contextId=${row.reference.contextId}`);
      assert.equal(detail.status, 200); assert.deepEqual(stationFlightDetailSchema.parse(detail.body).movement.flight, row.flight);
      assert.equal(row.flight.displayFlight, row.flight.operatingCarrier === "LAB" ? "A1308" : row.flight.operatingCarrier === "LTM" ? "LAB102" : "LAB204");
    }
  }
});

test("restart migrates pre-field LAB and training carrier provenance without rewriting original receipts or issuance", async t => {
  const lab = await productLab(), source = await sourceProvider(); t.after(async () => { await lab.dispose(); await source.dispose(); });
  const records = (await source.control()).records;
  const imported = records.find((r: any) => r.kind === "flightLeg"); assert.ok(imported);
  await source.control({ record: { ...imported, airline: "A1", data: { ...imported.data, operatingCarrier: "A1", displayFlight: "A1200" } } });
  const profiles = [sourceProfile(source.base, { airlines: ["A1"] })];
  let base = await lab.start({ integrationProfiles: profiles });
  const owner = await LabClient.create(base); await owner.staff();
  const normal = await owner.createRun("normal", "staff");
  await owner.register("gate"); await owner.ready(normal.state.flights[0]!.id);
  async function original(client: LabClient, flightId: string, carrier: string) {
    const grant = (await client.request(`/runs/${client.runId}/scanner/gates`, { workstationId: client.workstationId, gateInstanceId: randomUUID() })).body;
    const presence = await ScannerPeer.connect(client, `role=gate&contextId=${grant.gateContextId}&token=${grant.gateToken}`);
    const pairing = (await client.request(`/runs/${client.runId}/scanner/pairings`, { gateContextId: grant.gateContextId, flightLegId: flightId, replace: false })).body.pairing;
    const passenger = (await client.snapshot()).state.passengerLegs.find(p => p.flightLegId === flightId && p.accepted)!;
    const pass = await client.request(`/runs/${client.runId}/scanner/pairings/${pairing.id}/passes/${passenger.id}`); assert.equal(pass.status, 200);
    assert.equal(pass.body.profile, carrier === "LAB" ? "lab-bcbp-v1" : "ltm-bcbp-v1");
    const decoder = new BoardingPassDecoder(); decoder.debug = false;
    assert.equal(decoder.decode(pass.body.rawPayload).boardingPassLegs[0]!.operatingCarrier, carrier);
    const flight = (await client.snapshot()).state.flights.find(f => f.id === flightId)!;
    const operation = await client.command("changeGate", { flightLegId: flightId, gate: "B20" }, { flightRevision: flight.revision }); assert.equal(operation.body.outcome.status, "committed");
    await presence.close(); return { runId: client.runId, pairingId: pairing.id, passengerId: passenger.id, pass: pass.body, receipt: operation.body };
  }
  const labOriginal = await original(owner, normal.state.flights[0]!.id, "LAB");
  const tenant = (await owner.request("/platform/tenants", { name: "Retained training carrier" })).body;
  const workspace = (await owner.request(`/platform/tenants/${tenant.id}/workspaces`, { name: "A1 training", mode: "training", airlines: ["A1"], stations: ["JFK"] })).body;
  const actorId = (await owner.request("/session")).body.actorId;
  assert.equal((await owner.request(`/platform/workspaces/${workspace.id}/grants`, { actorId, role: "facilitator", airlines: ["A1"], stations: ["JFK"] })).status, 201);
  const root = `/platform/workspaces/${workspace.id}`;
  const connected = await owner.request(root + "/connections", { profileId: profiles[0]!.id }); assert.equal(connected.status, 201, JSON.stringify(connected.body));
  for (const action of ["sync", "activate"]) assert.equal((await owner.request(`${root}/connections/${connected.body.id}/${action}`, {})).status, 200);
  const snapshot = (await owner.request(root + "/snapshot")).body;
  const flightRecord = snapshot.records.find((r: any) => r.kind === "flightLeg" && r.airline === "A1"); assert.ok(flightRecord);
  const training = await owner.request("/runs", { preset: "normal", kind: "staff", workspaceId: workspace.id, importRecordId: flightRecord.id }); assert.equal(training.status, 201, JSON.stringify(training.body));
  owner.runId = training.body.runId; await owner.register("gate"); await owner.ready(training.body.state.flights[0].id);
  const trainingOriginal = await original(owner, training.body.state.flights[0].id, "A1");
  await lab.stop();
  const db = new DatabaseSync(lab.databasePath);
  try {
    for (const value of [labOriginal, trainingOriginal]) {
      const row = db.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,(SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='initial') AS initial_state FROM runs WHERE id=?").get(value.runId)!;
      for (const column of ["state", "initial_state"]) {
        const state = JSON.parse(String(row[column]));
        for (const flight of state.flights) { delete flight.operatingCarrier; flight.displayFlight = "ZZ999"; }
        db.prepare('UPDATE run_payloads SET value=? WHERE run_id=? AND kind=?').run(JSON.stringify(state),value.runId,column==='state'?'state':'initial');
        assert.ok(state.flights.every((f: any) => !Object.hasOwn(f, "operatingCarrier")), "Retained fixture lacks the new field.");
      }
    }
    const retained = JSON.parse(String(db.prepare("SELECT value FROM training_imports WHERE run_id=?").get(trainingOriginal.runId)!.value));
    assert.equal(retained.importedFlight.airline, "A1"); assert.equal(retained.syntheticFlightId, training.body.state.flights[0].id);
  } finally { db.close(); }
  base = await lab.start({ integrationProfiles: profiles });
  const recovered = await LabClient.create(base); recovered.cookie = owner.cookie; recovered.csrf = owner.csrf;
  for (const [value, carrier] of [[labOriginal, "LAB"], [trainingOriginal, "A1"]] as const) {
    recovered.runId = value.runId;
    assert.ok((await recovered.snapshot()).state.flights.every(f => f.operatingCarrier === carrier && f.displayFlight === "ZZ999"));
    const receipt = await recovered.request(`/runs/${value.runId}/operations/${value.receipt.operationId}`); assert.equal(receipt.status, 200); assert.deepEqual(receipt.body, value.receipt);
    const saved = await recovered.request(`/runs/${value.runId}/scanner/pairings/${value.pairingId}/passes/${value.passengerId}`); assert.equal(saved.status, 200); assert.deepEqual(saved.body, value.pass);
  }
  recovered.runId = trainingOriginal.runId;
  const context = await recovered.request(`/runs/${recovered.runId}/context`); assert.equal(context.status, 200); assert.deepEqual(context.body.training.importedFlight, flightRecord);
  const provider = await source.control(); assert.deepEqual(provider.effects, []); assert.deepEqual(provider.partyEffects, []);
});
