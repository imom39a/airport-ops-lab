import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { harness, counts } from './helpers.ts';
import { ScannerPeer } from '../support/scanner-peer.ts';
import { pairedReader } from '../support/scanner-lab.ts';
import { decodePdf417 } from '../support/pdf417-decoder.ts';

test('a fresh Gate page enrolls its own reader and revokes its previous page context', async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const gate = await lab.client(); await gate.createRun(); await gate.register('gate');
  const first = await gate.request(`/runs/${gate.runId}/scanner/gates`, { workstationId: gate.workstationId, gateInstanceId: randomUUID() });
  assert.equal(first.status, 201);
  assert.equal(first.body.readerId, gate.readerId);
  assert.equal(first.body.workstationId, gate.workstationId);
  const next = await gate.request(`/runs/${gate.runId}/scanner/gates`, { workstationId: gate.workstationId, gateInstanceId: randomUUID() });
  assert.equal(next.status, 201);
  assert.notEqual(next.body.gateContextId, first.body.gateContextId);
  const old = await gate.request(`/runs/${gate.runId}/scanner/state?gateContextId=${first.body.gateContextId}`);
  assert.equal(old.body.armed, false);
  assert.equal(old.body.canScan, false);
  assert.equal(old.body.reason, 'GATE_CONTEXT_REVOKED');
  const foreign = await lab.client(); await foreign.createRun(); await foreign.register('gate');
  const unauthorized = await foreign.request(`/runs/${gate.runId}/scanner/gates`, { workstationId: gate.workstationId, gateInstanceId: randomUUID() });
  assert.equal(unauthorized.status, 403);
});

test('Received retains exact malformed bytes and redelivery keeps one durable presentation', async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close());
  const scanId = randomUUID(), rawPayload = 'malformed pass with final padding   ';
  const frame = { type: 'scan', scanId, armId: reader.state.armId, rawPayload };
  reader.emulator.send(frame);
  const received = (await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === scanId && m.scan.status === 'received')).scan;
  assert.equal(received.rawPayload, rawPayload);
  assert.equal(received.flightLegId, 'leg-102-20261004');
  assert.equal(received.readerId, client.readerId);
  const before = await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`);
  assert.equal(before.status, 200); assert.equal(before.body.current.length, 1);
  reader.emulator.send(frame);
  reader.emulator.send({ ...frame, rawPayload: 'changed' });
  assert.equal((await reader.emulator.waitFor(m => m.type === 'error' && m.scanId === scanId)).error.code, 'SCAN_ID_REUSED');
  assert.equal((await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).body.current.length, 1);
});

test('malformed presentations retain scanner rejection history without a boarding receipt', async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close());
  const scanId = randomUUID();
  reader.emulator.send({ type: 'scan', scanId, armId: reader.state.armId, rawPayload: 'M1broken   ' });
  const rejected = (await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === scanId && m.scan.status === 'rejected')).scan;
  assert.equal(rejected.error.code, 'BCBP_MALFORMED');
  assert.equal(rejected.operationId, null); assert.equal(rejected.receipt, null); assert.equal(rejected.issuedPass, null);
  const history = (await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).body;
  assert.equal(history.current[0].status, 'rejected'); assert.equal(history.current[0].rawPayload, 'M1broken   ');
  assert.equal((await client.request(`/runs/${client.runId}/scanner/state?pairingId=${reader.launch.pairing.id}`)).body.unresolvedScanId, null);
});

test('an existing issued barcode boards through the original correlated operation only once', async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close());
  const roster = await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/roster`);
  assert.equal(roster.status, 200); assert.equal(roster.body.passengers.length, 96);
  const noPass = roster.body.passengers.find((p: any) => !p.currentIssuedReference);
  assert.ok(noPass);
  assert.equal((await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/passes/${noPass.passengerLegId}`)).body.error.code, 'PASS_NOT_ISSUED');
  await client.advance('leg-102-20261004', 'boarding-open'); await client.ready('leg-102-20261004');
  const flight = (await client.snapshot()).state.flights.find(f => f.id === 'leg-102-20261004')!;
  assert.equal((await client.command('startBoarding', { flightLegId: flight.id, readerId: client.readerId }, { flightRevision: flight.revision })).body.outcome.status, 'committed');
  const selected = roster.body.passengers.find((p: any) => p.currentIssuedReference && !p.holdReason);
  const issued = await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/passes/${selected.passengerLegId}`);
  assert.equal(issued.status, 200); assert.ok(issued.body.rawPayload.includes('LAB1:'));
  const boardedBefore = counts(await client.snapshot()).boarded;
  const scanId = randomUUID();
  const frame = { type: 'scan', scanId, armId: reader.state.armId, rawPayload: issued.body.rawPayload };
  reader.emulator.send(frame);
  const boarded = (await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === scanId && m.scan.status === 'boarded')).scan;
  assert.equal(boarded.issuedPass.issuedReference, issued.body.issuedReference);
  assert.equal(boarded.receipt.outcome.status, 'committed'); assert.ok(boarded.operationId);
  const original = await client.request(`/runs/${client.runId}/operations/${boarded.operationId}`);
  assert.deepEqual(boarded.receipt, original.body); assert.equal(counts(await client.snapshot()).boarded, boardedBefore + 1);
  reader.emulator.send(frame);
  const recovered = await client.request(`/runs/${client.runId}/scanner/recover`, { pairingId: reader.launch.pairing.id, scanId, armId: frame.armId, rawPayload: frame.rawPayload });
  assert.equal(recovered.body.admission, 'admitted'); assert.deepEqual(recovered.body.scan.receipt, original.body);
  assert.equal(counts(await client.snapshot()).boarded, boardedBefore + 1);
});

test('Not received fences delayed ingress rather than treating an operation 404 as proof', async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close());
  const scanId = randomUUID(), rawPayload = 'M1delayed';
  assert.equal((await client.request(`/runs/${client.runId}/operations/${randomUUID()}`)).status, 404);
  const recovered = await client.request(`/runs/${client.runId}/scanner/recover`, { pairingId: reader.launch.pairing.id, scanId, armId: reader.state.armId, rawPayload });
  assert.deepEqual(recovered.body, { admission: 'not-received', scanId, fenced: true });
  reader.emulator.send({ type: 'scan', scanId, armId: reader.state.armId, rawPayload });
  assert.equal((await reader.emulator.waitFor(m => m.type === 'error' && m.scanId === scanId)).error.code, 'SCAN_ADMISSION_FENCED');
  assert.equal((await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).body.current.length, 0);
  assert.equal((await client.request(`/runs/${client.runId}/scanner/state?pairingId=${reader.launch.pairing.id}`)).body.armed, false);
});

test('the service displays a PDF417 image for the exact immutable issued payload', async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close());
  const roster = (await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/roster`)).body;
  const selected = roster.passengers.find((p: any) => p.currentIssuedReference);
  const result = await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/passes/${selected.passengerLegId}`);
  assert.equal(result.status, 200); assert.equal(result.body.barcode?.symbology, 'PDF417');
  const bytes = Buffer.from(result.body.barcode.dataUrl.split(',')[1], 'base64');
  assert.equal(Buffer.from(await decodePdf417(bytes)).toString('ascii'), result.body.rawPayload);
});

test('only a paired emulator with a present armed Gate can use its reader', async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const gate = await lab.client(); await gate.createRun(); await gate.register('gate');
  await gate.ready('leg-102-20261004');
  const grant = (await gate.request(`/runs/${gate.runId}/scanner/gates`, { workstationId: gate.workstationId, gateInstanceId: randomUUID() })).body;
  const gateQuery = `role=gate&contextId=${grant.gateContextId}&token=${grant.gateToken}`;
  const presence = await ScannerPeer.connect(gate, gateQuery); t.after(() => presence.close());
  const paired = await gate.request(`/runs/${gate.runId}/scanner/pairings`, { gateContextId: grant.gateContextId, flightLegId: 'leg-102-20261004', replace: false });
  assert.equal(paired.status, 201);
  const pair = paired.body;
  assert.equal((await gate.request(`/runs/${gate.runId}/scanner/pairings`, { gateContextId: grant.gateContextId, flightLegId: 'leg-102-20261004', replace: false })).body.error.code, 'PAIRING_EXISTS');
  await assert.rejects(ScannerPeer.connect(gate, `role=emulator&pairingId=${pair.pairing.id}&token=${grant.gateToken}`), /403/);
  await assert.rejects(ScannerPeer.connect(gate, gateQuery, 'http://elsewhere.invalid'), /403/);
  const emulator = await ScannerPeer.connect(gate, `role=emulator&pairingId=${pair.pairing.id}&token=${pair.emulatorToken}`); t.after(() => emulator.close());
  const armed = await gate.request(`/runs/${gate.runId}/scanner/arm`, { gateContextId: grant.gateContextId, pairingId: pair.pairing.id });
  assert.equal(armed.status, 200); assert.equal(armed.body.canScan, true);
  const armId = armed.body.armId;
  // The Gate role remains distinct from device input.
  presence.send({ type: 'scan', scanId: randomUUID(), armId, rawPayload: 'unreadable' });
  assert.equal((await presence.waitFor(m => m.type === 'error')).error.code, 'SCANNER_ROLE_REQUIRED');
  await presence.close();
  await emulator.waitFor(m => m.type === 'state' && m.state.reason === 'GATE_DISCONNECTED');
  const resumed = await ScannerPeer.connect(gate, gateQuery); t.after(() => resumed.close());
  const after = await gate.request(`/runs/${gate.runId}/scanner/state?pairingId=${pair.pairing.id}`);
  assert.equal(after.body.pairing.id, pair.pairing.id);
  assert.equal(after.body.armed, false, 'Returning after presence loss needs an explicit arm.');
});
