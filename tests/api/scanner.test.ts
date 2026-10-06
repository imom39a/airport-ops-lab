import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { harness, counts } from './helpers.ts';
import { ScannerPeer } from '../support/scanner-peer.ts';
import { pairedReader, openBoarding, availablePass } from '../support/scanner-lab.ts';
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

test('a lost committed reply retains its reader slot through replacement and recovers the original receipt', async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.staff(); await client.createRun('normal', 'staff');
  const reader = await pairedReader(client); t.after(() => reader.close()); await openBoarding(client);
  const pass = await availablePass(client, reader.launch.pairing.id), before = counts(await client.snapshot()).boarded;
  const fault = await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/faults`, { fault: 'lost-reply' });
  assert.equal(fault.status, 200); assert.equal(fault.body.armed, true);
  const scanId = randomUUID(), close = once(reader.emulator.socket, 'close');
  reader.emulator.send({ type: 'scan', scanId, armId: reader.state.armId, rawPayload: pass.rawPayload });
  await close;
  assert.equal(reader.emulator.messages.some(m => m.type === 'scan' && m.scan.scanId === scanId && m.scan.status === 'boarded'), false);
  const unknown = (await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).body.current[0];
  assert.equal(unknown.status, 'outcome-unknown'); assert.equal(unknown.receipt, null); assert.ok(unknown.operationId);
  assert.equal(counts(await client.snapshot()).boarded, before + 1);
  const replacement = (await client.request(`/runs/${client.runId}/scanner/pairings`, { gateContextId: reader.grant.gateContextId, flightLegId: 'leg-102-20261004', replace: true })).body;
  const newer = await ScannerPeer.connect(client, `role=emulator&pairingId=${replacement.pairing.id}&token=${replacement.emulatorToken}`); t.after(() => newer.close());
  const armed = await client.request(`/runs/${client.runId}/scanner/arm`, { gateContextId: reader.grant.gateContextId, pairingId: replacement.pairing.id });
  assert.equal(armed.body.unresolvedScanId, scanId); assert.equal(armed.body.canScan, false);
  const otherScanId = randomUUID(); newer.send({ type: 'scan', scanId: otherScanId, armId: armed.body.armId, rawPayload: pass.rawPayload });
  assert.equal((await newer.waitFor(m => m.type === 'error' && m.scanId === otherScanId)).error.code, 'READER_SCAN_UNRESOLVED');
  const recovered = await client.request(`/runs/${client.runId}/scanner/recover`, { pairingId: reader.launch.pairing.id, scanId, armId: reader.state.armId, rawPayload: pass.rawPayload });
  assert.equal(recovered.body.scan.status, 'boarded'); assert.equal(recovered.body.scan.operationId, unknown.operationId);
  assert.deepEqual(recovered.body.scan.receipt, (await client.request(`/runs/${client.runId}/operations/${unknown.operationId}`)).body);
  assert.equal(counts(await client.snapshot()).boarded, before + 1);
  assert.equal((await client.request(`/runs/${client.runId}/scanner/state?pairingId=${replacement.pairing.id}`)).body.unresolvedScanId, null);
});

test('facilitator pass faults preserve real wrong-flight and superseded issuances plus malformed history', async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.staff(); await client.createRun('normal', 'staff');
  const reader = await pairedReader(client); t.after(() => reader.close());
  const snapshot = await client.snapshot();
  const selected = snapshot.state.passengerLegs.find(p => p.flightLegId === 'leg-102-20261004' && p.accepted && !p.hold && snapshot.state.seats.some(s => s.flightLegId === p.flightLegId && s.label === p.seat && s.cabin === 'Main'))!;
  const original = (await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/passes/${selected.id}`)).body;
  const oldSeat = snapshot.state.seats.find(s => s.flightLegId === 'leg-102-20261004' && s.label === original.seat)!;
  const free = snapshot.state.seats.find(s => s.flightLegId === 'leg-102-20261004' && !s.passengerLegId && s.cabin === oldSeat.cabin)!;
  assert.equal((await client.seat(original.passengerLegId, free.label)).body.outcome.status, 'committed');
  await openBoarding(client);
  const expected = { 'wrong-flight': 'WRONG_FLIGHT', 'outdated-pass': 'DOCUMENT_OUTDATED', 'malformed-payload': 'BCBP_MALFORMED' };
  const before = counts(await client.snapshot()).boarded;
  for (const fault of ['wrong-flight', 'outdated-pass', 'malformed-payload'] as const) {
    const response = await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/faults`, { fault, ...(fault === 'outdated-pass' ? { passengerLegId: original.passengerLegId } : {}) });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    if (fault === 'outdated-pass') {
      assert.equal(response.body.issuedPass.issuedReference, original.issuedReference);
      assert.equal(response.body.rawPayload, original.rawPayload);
    }
    const scanId = randomUUID(); reader.emulator.send({ type: 'scan', scanId, armId: reader.state.armId, rawPayload: response.body.rawPayload });
    const scan = (await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === scanId && m.scan.status === 'rejected')).scan;
    assert.equal(scan.error.code, expected[fault]);
    if (fault === 'malformed-payload') { assert.equal(scan.operationId, null); assert.equal(scan.receipt, null); }
    else { assert.equal(scan.receipt.outcome.status, 'rejected'); assert.ok(scan.operationId); }
  }
  const history = (await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).body;
  assert.equal(history.current.length, 3); assert.equal(counts(await client.snapshot()).boarded, before);
  const visitor = await lab.client(); await visitor.createRun();
  const visitorReader = await pairedReader(visitor); t.after(() => visitorReader.close());
  assert.equal((await visitor.request(`/runs/${visitor.runId}/scanner/pairings/${visitorReader.launch.pairing.id}/faults`, { fault: 'lost-reply' })).status, 403);
});

test('shared roster notifications use current reader authorization and close a revoked participant socket', async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const owner = await lab.client(); await owner.staff(); await owner.createRun('normal', 'staff'); await owner.register('lobby');
  const invite = (await owner.request(`/runs/${owner.runId}/invitations`, { role: 'airport-agent' })).body;
  const gate = await lab.client(); await gate.request('/invitations/redeem', { token: invite.token }); gate.runId = owner.runId;
  const actorId = (await gate.request('/session')).body.actorId;
  const reader = await pairedReader(gate); t.after(() => reader.close());
  reader.emulator.messages.length = 0;
  assert.equal((await owner.seat('pax-001-leg-102', '20A')).body.outcome.status, 'committed');
  assert.equal((await owner.accept('pax-001-leg-102')).body.outcome.status, 'committed');
  await reader.emulator.waitFor(m => m.type === 'roster-changed');
  const roster = (await gate.request(`/runs/${gate.runId}/scanner/pairings/${reader.launch.pairing.id}/roster`)).body;
  assert.ok(roster.passengers.find((p: any) => p.passengerLegId === 'pax-001-leg-102').currentIssuedReference);
  const disconnected = once(reader.emulator.socket, 'close');
  assert.equal((await owner.request(`/runs/${owner.runId}/memberships/${actorId}`, undefined, { method: 'DELETE' })).status, 200);
  await disconnected;
  const head = reader.emulator.messages.length;
  assert.equal((await owner.seat('pax-002-leg-102', '20B')).body.outcome.status, 'committed');
  assert.equal(reader.emulator.messages.length, head, 'Revoked sockets receive no later operational data.');
  assert.equal((await gate.request(`/runs/${gate.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).status, 403);
});

test('signout revokes both reader grants before another socket can deliver input', async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close());
  const closed = once(reader.emulator.socket, 'close');
  const response = await client.request('/session/signout', {});
  assert.equal(response.status, 200); assert.equal(response.body.status, 'signed-out');
  await closed;
  await assert.rejects(ScannerPeer.connect(client, `role=emulator&pairingId=${reader.launch.pairing.id}&token=${reader.launch.emulatorToken}`), /401/);
  assert.equal((await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).status, 401);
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

test('reset preserves original recovery and rejects old presentations in the replacement run', async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.staff(); await client.createRun('normal', 'staff');
  const originalRun = client.runId, reader = await pairedReader(client); t.after(() => reader.close()); await openBoarding(client);
  const pass = await availablePass(client, reader.launch.pairing.id), before = counts(await client.snapshot()).boarded;
  assert.equal((await client.request(`/runs/${originalRun}/scanner/pairings/${reader.launch.pairing.id}/faults`, { fault: 'lost-reply' })).status, 200);
  const scanId = randomUUID(), closed = once(reader.emulator.socket, 'close');
  reader.emulator.send({ type: 'scan', scanId, armId: reader.state.armId, rawPayload: pass.rawPayload }); await closed;
  const unknown = (await client.request(`/runs/${originalRun}/scanner/pairings/${reader.launch.pairing.id}/history`)).body.current[0];
  assert.equal(unknown.status, 'outcome-unknown'); assert.equal(counts(await client.snapshot()).boarded, before + 1);
  const reset = await client.command('reset', { preset: 'normal' }); assert.equal(reset.status, 200);
  const nextRun = reset.body.outcome.details.replacementRunId;
  const recovery = { pairingId: reader.launch.pairing.id, scanId, armId: reader.state.armId, rawPayload: pass.rawPayload };
  const resolved = await client.request(`/runs/${originalRun}/scanner/recover`, recovery);
  assert.equal(resolved.body.scan.operationId, unknown.operationId); assert.equal(resolved.body.scan.runId, originalRun);
  assert.equal(resolved.body.scan.status, 'boarded'); assert.deepEqual(resolved.body.scan.receipt, (await client.request(`/runs/${originalRun}/operations/${unknown.operationId}`)).body);
  assert.equal((await client.request(`/runs/${originalRun}/scanner/state?pairingId=${reader.launch.pairing.id}`)).body.pairing.status, 'revoked');
  assert.equal((await client.request(`/runs/${nextRun}/scanner/recover`, recovery)).body.error.code, 'PAIRING_NOT_FOUND');
  await assert.rejects(ScannerPeer.connect(client, `role=emulator&pairingId=${reader.launch.pairing.id}&token=${reader.launch.emulatorToken}`), /409/);
  client.runId = nextRun;
  const fresh = await pairedReader(client); t.after(() => fresh.close()); await openBoarding(client);
  const nextBefore = counts(await client.snapshot()).boarded, nextScanId = randomUUID();
  fresh.emulator.send({ type: 'scan', scanId: nextScanId, armId: fresh.state.armId, rawPayload: pass.rawPayload });
  const rejected = (await fresh.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === nextScanId && m.scan.status === 'rejected')).scan;
  assert.equal(rejected.error.code, 'UNKNOWN_ISSUED_PASS'); assert.equal(rejected.operationId, null); assert.equal(rejected.receipt, null);
  assert.equal(counts(await client.snapshot()).boarded, nextBefore);
  const oldSnapshot = (await client.request(`/runs/${originalRun}/snapshot`)).body;
  assert.equal(counts(oldSnapshot).boarded, before + 1);
});

test('previous pairing history survives a fresh workstation and remains scoped to its original actor and run', async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.staff(); await client.createRun('normal', 'staff');
  const reader = await pairedReader(client); t.after(() => reader.close());
  const scanId = randomUUID(); reader.emulator.send({ type: 'scan', scanId, armId: reader.state.armId, rawPayload: '' });
  const original = (await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === scanId && m.scan.status === 'rejected')).scan;
  assert.equal((await client.request(`/runs/${client.runId}/scanner/close`, { gateContextId: reader.grant.gateContextId })).status, 200);
  const fresh = await pairedReader(client); t.after(() => fresh.close());
  assert.notEqual(fresh.launch.pairing.workstationId, reader.launch.pairing.workstationId); assert.notEqual(fresh.launch.pairing.readerId, reader.launch.pairing.readerId);
  const current = (await client.request(`/runs/${client.runId}/scanner/pairings/${fresh.launch.pairing.id}/history`)).body;
  assert.equal(current.current.length, 0); assert.deepEqual(current.previousPairings, [original]);
  const old = (await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).body;
  assert.deepEqual(old.current, [original]);
  const invite = (await client.request(`/runs/${client.runId}/invitations`, { role: 'airport-agent' })).body;
  const coworker = await lab.client(); await coworker.request('/invitations/redeem', { token: invite.token }); coworker.runId = client.runId;
  const coworkerReader = await pairedReader(coworker); t.after(() => coworkerReader.close());
  const coworkerHistory = (await coworker.request(`/runs/${coworker.runId}/scanner/pairings/${coworkerReader.launch.pairing.id}/history`)).body;
  assert.equal(coworkerHistory.current.length, 0); assert.equal(coworkerHistory.previousPairings.length, 0);
  assert.equal((await coworker.request(`/runs/${coworker.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).status, 404);
});
