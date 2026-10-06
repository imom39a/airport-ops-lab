import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { scannerStateSchema, scannerHistorySchema, scannerRecoveryReplySchema } from '@airline/contracts/scanner';
import { startProcess } from './process.ts';
import { LabClient, counts } from '../api/helpers.ts';
import { pairedReader, openBoarding, availablePass, armReader, SCANNER_FLIGHT } from '../support/scanner-lab.ts';
import { ScannerPeer } from '../support/scanner-peer.ts';

async function admissionBarrier(path: string, scanId: string) {
  for (let n = 0; n < 150; n++) {
    try { const value = JSON.parse(await readFile(path, 'utf8')); if (value.scanId === scanId) return; } catch {}
    await delay(20);
  }
  assert.fail('The real service must persist admission before the context transition.');
}
async function history(client: LabClient, pairingId: string) {
  return scannerHistorySchema.parse((await client.request(`/runs/${client.runId}/scanner/pairings/${pairingId}/history`)).body);
}
async function currentState(client: LabClient, pairingId: string) {
  return scannerStateSchema.parse((await client.request(`/runs/${client.runId}/scanner/state?pairingId=${pairingId}`)).body);
}
async function terminalAttempt(client: LabClient, pairingId: string, scanId: string) {
  for (let n = 0; n < 150; n++) {
    const rows = await history(client, pairingId), scan = [...rows.current, ...rows.previousPairings].find(row => row.scanId === scanId);
    if (scan?.status === 'boarded' || scan?.status === 'rejected') return scan;
    await delay(20);
  }
  assert.fail('The original admitted attempt must finish through its original context.');
}
async function recover(client: LabClient, pairingId: string, frame: { scanId: string; armId: string; rawPayload: string }) {
  return client.request(`/runs/${client.runId}/scanner/recover`, { pairingId, scanId: frame.scanId, armId: frame.armId, rawPayload: frame.rawPayload });
}

test('confirmed pause expires an earlier Arm intent at the service and only fresh arming permits a new presentation', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'airline-scanner-arm-intent-'));
  const service = await startProcess(join(directory, 'operations.sqlite'));
  t.after(async () => { await service.stop('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const client = await LabClient.create(service.base); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close()); await openBoarding(client);
  const pass = await availablePass(client, reader.launch.pairing.id), before = counts(await client.snapshot()).boarded;
  const originalIntent = { gateContextId: reader.grant.gateContextId, pairingId: reader.launch.pairing.id, armVersion: reader.state.armVersion };
  const paused = await client.request(`/runs/${client.runId}/scanner/pause`, { gateContextId: reader.grant.gateContextId });
  assert.equal(paused.status, 200);
  const pauseState = scannerStateSchema.parse(paused.body);
  assert.equal(pauseState.armed, false); assert.notEqual(pauseState.armVersion, originalIntent.armVersion);
  const obsolete = await client.request(`/runs/${client.runId}/scanner/arm`, originalIntent);
  assert.equal(obsolete.status, 409); assert.equal(obsolete.body.error.code, 'ARM_INTENT_EXPIRED');
  const oldFrame = { type: 'scan', scanId: randomUUID(), armId: reader.state.armId, rawPayload: pass.rawPayload };
  reader.emulator.send(oldFrame);
  assert.equal((await reader.emulator.waitFor(m => m.type === 'error' && m.scanId === oldFrame.scanId)).error.code, 'ARM_REQUIRED');
  const historyPath = `/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`;
  assert.equal(scannerHistorySchema.parse((await client.request(historyPath)).body).current.length, 0);
  assert.equal(counts(await client.snapshot()).boarded, before);
  const absent = scannerRecoveryReplySchema.parse((await client.request(`/runs/${client.runId}/scanner/recover`, {
    pairingId: reader.launch.pairing.id, scanId: oldFrame.scanId, armId: oldFrame.armId, rawPayload: oldFrame.rawPayload,
  })).body);
  assert.equal(absent.admission, 'not-received');
  const fresh = await armReader(client, reader.grant.gateContextId, reader.launch.pairing.id);
  assert.equal(fresh.status, 200); assert.equal(fresh.body.canScan, true);
  reader.emulator.send(oldFrame);
  await reader.emulator.waitFor(m => m.type === 'error' && m.scanId === oldFrame.scanId && m.error.code === 'SCAN_ADMISSION_FENCED');
  const scanId = randomUUID();
  reader.emulator.send({ type: 'scan', scanId, armId: fresh.body.armId, rawPayload: pass.rawPayload });
  const original = (await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === scanId && m.scan.status === 'boarded')).scan;
  assert.equal(original.rawPayload, pass.rawPayload); assert.equal(original.armId, fresh.body.armId);
  assert.deepEqual(original.receipt, (await client.request(`/runs/${client.runId}/operations/${original.operationId}`)).body);
  assert.equal(counts(await client.snapshot()).boarded, before + 1);
});

test('durable admission wins before Pause: its original result survives while paused input cannot board', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'airline-scanner-admission-pause-')), marker = join(directory, 'phase.json');
  const service = await startProcess(join(directory, 'operations.sqlite'), undefined, undefined, {
    NODE_ENV: 'test', OPS_SCANNER_TEST_BARRIERS: '1', OPS_SCANNER_TEST_PHASE: 'admission-persisted', OPS_SCANNER_TEST_BARRIER_FILE: marker,
  });
  t.after(async () => { await service.stop('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const client = await LabClient.create(service.base); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close()); await openBoarding(client);
  const pass = await availablePass(client, reader.launch.pairing.id), before = counts(await client.snapshot()).boarded;
  const frame = { type: 'scan', scanId: randomUUID(), armId: reader.state.armId!, rawPayload: pass.rawPayload };
  reader.emulator.send(frame); await admissionBarrier(marker, frame.scanId);
  const admitted = (await history(client, reader.launch.pairing.id)).current[0];
  assert.equal(admitted.status, 'received'); assert.equal(admitted.operationId, null); assert.equal(admitted.receipt, null);
  assert.equal(reader.emulator.messages.some(m => m.type === 'scan' && m.scan.scanId === frame.scanId), false);
  assert.equal((await currentState(client, reader.launch.pairing.id)).unresolvedScanId, frame.scanId);
  assert.equal(counts(await client.snapshot()).boarded, before);
  const paused = scannerStateSchema.parse((await client.request(`/runs/${client.runId}/scanner/pause`, { gateContextId: reader.grant.gateContextId })).body);
  assert.equal(paused.armed, false); assert.equal(paused.canScan, false); assert.equal(paused.unresolvedScanId, frame.scanId);
  const blockedId = randomUUID(); reader.emulator.send({ ...frame, scanId: blockedId });
  assert.equal((await reader.emulator.waitFor(m => m.type === 'error' && m.scanId === blockedId)).error.code, 'ARM_REQUIRED');
  assert.deepEqual((await history(client, reader.launch.pairing.id)).current, [admitted]);
  await writeFile(`${marker}.release`, 'release');
  const original = await terminalAttempt(client, reader.launch.pairing.id, frame.scanId);
  assert.equal(original.status, 'boarded'); assert.equal(original.pairingId, admitted.pairingId);
  assert.equal(original.armId, admitted.armId); assert.equal(original.rawPayload, admitted.rawPayload);
  assert.equal(original.readerId, admitted.readerId); assert.equal(original.workstationId, admitted.workstationId);
  assert.equal(original.flightLegId, admitted.flightLegId); assert.equal(original.readerBindingRevision, admitted.readerBindingRevision);
  assert.equal(original.issuedPass?.issuedReference, pass.issuedReference);
  const receipt = (await client.request(`/runs/${client.runId}/operations/${original.operationId}`)).body;
  assert.deepEqual(original.receipt, receipt); assert.equal(receipt.outcome.status, 'committed');
  reader.emulator.messages.length = 0; reader.emulator.send(frame);
  const redelivered = (await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === frame.scanId && m.scan.status === 'boarded')).scan;
  assert.deepEqual(redelivered, original);
  const recovered = scannerRecoveryReplySchema.parse((await recover(client, reader.launch.pairing.id, frame)).body);
  assert.equal(recovered.admission, 'admitted'); if (recovered.admission !== 'admitted') assert.fail('Original admission must remain recoverable.');
  assert.deepEqual(recovered.scan, original);
  assert.deepEqual(scannerRecoveryReplySchema.parse((await recover(client, reader.launch.pairing.id, frame)).body), recovered);
  const after = await currentState(client, reader.launch.pairing.id);
  assert.equal(after.unresolvedScanId, null); assert.equal(after.armed, false); assert.equal(after.canScan, false);
  assert.equal((await history(client, reader.launch.pairing.id)).current.length, 1);
  assert.equal(counts(await client.snapshot()).boarded, before + 1);
});

test('Pause confirmed before old-arm ingress rejects admission and fences absence before fresh explicit Arm', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'airline-scanner-pause-admission-'));
  const service = await startProcess(join(directory, 'operations.sqlite'));
  t.after(async () => { await service.stop('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const client = await LabClient.create(service.base); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close()); await openBoarding(client);
  const pass = await availablePass(client, reader.launch.pairing.id), before = counts(await client.snapshot()).boarded;
  const frame = { type: 'scan', scanId: randomUUID(), armId: reader.state.armId!, rawPayload: pass.rawPayload };
  assert.equal((await client.request(`/runs/${client.runId}/scanner/pause`, { gateContextId: reader.grant.gateContextId })).status, 200);
  reader.emulator.send(frame);
  assert.equal((await reader.emulator.waitFor(m => m.type === 'error' && m.scanId === frame.scanId)).error.code, 'ARM_REQUIRED');
  assert.equal((await history(client, reader.launch.pairing.id)).current.length, 0);
  assert.equal((await currentState(client, reader.launch.pairing.id)).unresolvedScanId, null);
  assert.equal(counts(await client.snapshot()).boarded, before);
  assert.deepEqual(scannerRecoveryReplySchema.parse((await recover(client, reader.launch.pairing.id, frame)).body), { admission: 'not-received', scanId: frame.scanId, fenced: true });
  const fresh = await armReader(client, reader.grant.gateContextId, reader.launch.pairing.id);
  assert.equal(fresh.status, 200); assert.equal(fresh.body.canScan, true);
  reader.emulator.send(frame);
  await reader.emulator.waitFor(m => m.type === 'error' && m.scanId === frame.scanId && m.error.code === 'SCAN_ADMISSION_FENCED');
  assert.equal((await history(client, reader.launch.pairing.id)).current.length, 0);
  const newFrame = { ...frame, scanId: randomUUID(), armId: fresh.body.armId };
  reader.emulator.send(newFrame);
  const original = (await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === newFrame.scanId && m.scan.status === 'boarded')).scan;
  assert.deepEqual(original.receipt, (await client.request(`/runs/${client.runId}/operations/${original.operationId}`)).body);
  assert.equal(counts(await client.snapshot()).boarded, before + 1);
});

test('durable admission wins before Replace: the new pairing retains the old reader slot and original receipt', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'airline-scanner-admission-replace-')), marker = join(directory, 'phase.json');
  const service = await startProcess(join(directory, 'operations.sqlite'), undefined, undefined, {
    NODE_ENV: 'test', OPS_SCANNER_TEST_BARRIERS: '1', OPS_SCANNER_TEST_PHASE: 'admission-persisted', OPS_SCANNER_TEST_BARRIER_FILE: marker,
  });
  t.after(async () => { await service.stop('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const client = await LabClient.create(service.base); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close()); await openBoarding(client);
  const pass = await availablePass(client, reader.launch.pairing.id), before = counts(await client.snapshot()).boarded;
  const frame = { type: 'scan', scanId: randomUUID(), armId: reader.state.armId!, rawPayload: pass.rawPayload };
  reader.emulator.send(frame); await admissionBarrier(marker, frame.scanId);
  const admitted = (await history(client, reader.launch.pairing.id)).current[0];
  assert.equal(admitted.status, 'received'); assert.equal(admitted.operationId, null); assert.equal(admitted.receipt, null);
  assert.equal(reader.emulator.messages.some(m => m.type === 'scan' && m.scan.scanId === frame.scanId), false);
  assert.equal(counts(await client.snapshot()).boarded, before);
  const replacement = await client.request(`/runs/${client.runId}/scanner/pairings`, { gateContextId: reader.grant.gateContextId, flightLegId: SCANNER_FLIGHT, replace: true });
  assert.equal(replacement.status, 201);
  const freshId = replacement.body.pairing.id;
  assert.notEqual(freshId, reader.launch.pairing.id);
  const freshPeer = await ScannerPeer.connect(client, `role=emulator&pairingId=${freshId}&token=${replacement.body.emulatorToken}`); t.after(() => freshPeer.close());
  const freshArm = await armReader(client, reader.grant.gateContextId, freshId);
  assert.equal(freshArm.status, 200); assert.equal(freshArm.body.armed, true); assert.equal(freshArm.body.canScan, false);
  assert.equal(freshArm.body.unresolvedScanId, frame.scanId); assert.equal(freshArm.body.reason, 'READER_SCAN_UNRESOLVED');
  const blockedId = randomUUID(); freshPeer.send({ ...frame, scanId: blockedId, armId: freshArm.body.armId });
  assert.equal((await freshPeer.waitFor(m => m.type === 'error' && m.scanId === blockedId)).error.code, 'READER_SCAN_UNRESOLVED');
  const held = await history(client, freshId);
  assert.equal(held.current.length, 0); assert.deepEqual(held.previousPairings, [admitted]);
  await writeFile(`${marker}.release`, 'release');
  const original = await terminalAttempt(client, freshId, frame.scanId);
  assert.equal(original.status, 'boarded'); assert.equal(original.pairingId, admitted.pairingId);
  assert.equal(original.armId, admitted.armId); assert.equal(original.rawPayload, admitted.rawPayload);
  assert.equal(original.readerId, admitted.readerId); assert.equal(original.workstationId, admitted.workstationId);
  assert.equal(original.flightLegId, admitted.flightLegId); assert.equal(original.readerBindingRevision, admitted.readerBindingRevision);
  assert.equal(original.issuedPass?.issuedReference, pass.issuedReference);
  const receipt = (await client.request(`/runs/${client.runId}/operations/${original.operationId}`)).body;
  assert.deepEqual(original.receipt, receipt); assert.equal(receipt.outcome.status, 'committed');
  const recovered = scannerRecoveryReplySchema.parse((await recover(client, reader.launch.pairing.id, frame)).body);
  assert.equal(recovered.admission, 'admitted'); if (recovered.admission !== 'admitted') assert.fail('Previous pairing must retain its original admission.');
  assert.deepEqual(recovered.scan, original);
  const after = await currentState(client, freshId);
  assert.equal(after.unresolvedScanId, null); assert.equal(after.canScan, true);
  const duplicateId = randomUUID(); freshPeer.send({ ...frame, scanId: duplicateId, armId: freshArm.body.armId });
  const duplicate = (await freshPeer.waitFor(m => m.type === 'scan' && m.scan.scanId === duplicateId && m.scan.status === 'rejected')).scan;
  assert.equal(duplicate.error.code, 'ALREADY_BOARDED'); assert.notEqual(duplicate.operationId, original.operationId);
  assert.deepEqual(scannerRecoveryReplySchema.parse((await recover(client, reader.launch.pairing.id, frame)).body), recovered);
  assert.equal((await history(client, freshId)).previousPairings[0].scanId, frame.scanId);
  assert.equal(counts(await client.snapshot()).boarded, before + 1);
});

test('Replace confirmed before old-grant ingress rejects admission and preserves absence before a fresh pairing scan', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'airline-scanner-replace-admission-'));
  const service = await startProcess(join(directory, 'operations.sqlite'));
  t.after(async () => { await service.stop('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const client = await LabClient.create(service.base); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close()); await openBoarding(client);
  const pass = await availablePass(client, reader.launch.pairing.id), before = counts(await client.snapshot()).boarded;
  const frame = { type: 'scan', scanId: randomUUID(), armId: reader.state.armId!, rawPayload: pass.rawPayload };
  await reader.emulator.close();
  const replacement = await client.request(`/runs/${client.runId}/scanner/pairings`, { gateContextId: reader.grant.gateContextId, flightLegId: SCANNER_FLIGHT, replace: true });
  assert.equal(replacement.status, 201);
  await assert.rejects(ScannerPeer.connect(client, `role=emulator&pairingId=${reader.launch.pairing.id}&token=${reader.launch.emulatorToken}`), /403/);
  assert.equal((await currentState(client, reader.launch.pairing.id)).reason, 'PAIRING_REVOKED');
  assert.equal((await history(client, reader.launch.pairing.id)).current.length, 0);
  assert.equal(counts(await client.snapshot()).boarded, before);
  assert.deepEqual(scannerRecoveryReplySchema.parse((await recover(client, reader.launch.pairing.id, frame)).body), { admission: 'not-received', scanId: frame.scanId, fenced: true });
  const freshId = replacement.body.pairing.id;
  const freshPeer = await ScannerPeer.connect(client, `role=emulator&pairingId=${freshId}&token=${replacement.body.emulatorToken}`); t.after(() => freshPeer.close());
  const beforeArm = await currentState(client, freshId); assert.equal(beforeArm.armed, false); assert.equal(beforeArm.canScan, false);
  const freshArm = await armReader(client, reader.grant.gateContextId, freshId); assert.equal(freshArm.body.canScan, true);
  freshPeer.send({ ...frame, armId: freshArm.body.armId });
  assert.equal((await freshPeer.waitFor(m => m.type === 'error' && m.scanId === frame.scanId)).error.code, 'SCAN_ADMISSION_FENCED');
  const freshFrame = { ...frame, scanId: randomUUID(), armId: freshArm.body.armId };
  freshPeer.send(freshFrame);
  const original = (await freshPeer.waitFor(m => m.type === 'scan' && m.scan.scanId === freshFrame.scanId && m.scan.status === 'boarded')).scan;
  assert.equal(original.pairingId, freshId); assert.equal(original.armId, freshArm.body.armId);
  assert.deepEqual(original.receipt, (await client.request(`/runs/${client.runId}/operations/${original.operationId}`)).body);
  const rows = await history(client, freshId); assert.equal(rows.current.length, 1); assert.equal(rows.previousPairings.length, 0);
  assert.equal(counts(await client.snapshot()).boarded, before + 1);
});

test('exact scan retries and HTTP recovery retain one original presentation while changed payload, arm or pairing are rejected', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'airline-scanner-immutable-')), marker = join(directory, 'phase.json');
  const service = await startProcess(join(directory, 'operations.sqlite'), undefined, undefined, {
    NODE_ENV: 'test', OPS_SCANNER_TEST_BARRIERS: '1', OPS_SCANNER_TEST_PHASE: 'before-command-dispatch', OPS_SCANNER_TEST_BARRIER_FILE: marker,
  });
  t.after(async () => { await service.stop('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const client = await LabClient.create(service.base); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close()); await openBoarding(client);
  const pass = await availablePass(client, reader.launch.pairing.id), before = counts(await client.snapshot()).boarded;
  const frame = { type: 'scan', scanId: randomUUID(), armId: reader.state.armId!, rawPayload: pass.rawPayload };
  reader.emulator.send(frame); await admissionBarrier(marker, frame.scanId);
  const saved = (await history(client, reader.launch.pairing.id)).current[0];
  assert.equal(saved.status, 'validating'); assert.ok(saved.operationId); assert.equal(saved.receipt, null);
  assert.equal((await client.request(`/runs/${client.runId}/operations/${saved.operationId}`)).status, 404);
  reader.emulator.messages.length = 0; reader.emulator.send(frame);
  assert.deepEqual((await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === frame.scanId && m.scan.status === 'validating')).scan, saved);
  for (const altered of [{ ...frame, rawPayload: frame.rawPayload + ' ' }, { ...frame, armId: randomUUID() }]) {
    reader.emulator.messages.length = 0; reader.emulator.send(altered);
    assert.equal((await reader.emulator.waitFor(m => m.type === 'error' && m.scanId === frame.scanId)).error.code, 'SCAN_ID_REUSED');
    const denied = await recover(client, reader.launch.pairing.id, altered);
    assert.equal(denied.status, 409); assert.equal(denied.body.error.code, 'SCAN_ID_REUSED');
  }
  const replacement = await client.request(`/runs/${client.runId}/scanner/pairings`, { gateContextId: reader.grant.gateContextId, flightLegId: SCANNER_FLIGHT, replace: true });
  assert.equal(replacement.status, 201);
  const freshId = replacement.body.pairing.id;
  const freshPeer = await ScannerPeer.connect(client, `role=emulator&pairingId=${freshId}&token=${replacement.body.emulatorToken}`); t.after(() => freshPeer.close());
  freshPeer.send(frame);
  assert.equal((await freshPeer.waitFor(m => m.type === 'error' && m.scanId === frame.scanId)).error.code, 'SCAN_ID_REUSED');
  const denied = await recover(client, freshId, frame); assert.equal(denied.status, 409); assert.equal(denied.body.error.code, 'SCAN_ID_REUSED');
  const held = await history(client, freshId); assert.equal(held.current.length, 0); assert.deepEqual(held.previousPairings, [saved]);
  assert.equal((await currentState(client, freshId)).unresolvedScanId, frame.scanId); assert.equal(counts(await client.snapshot()).boarded, before);
  await writeFile(`${marker}.release`, 'release');
  const original = await terminalAttempt(client, freshId, frame.scanId);
  assert.equal(original.operationId, saved.operationId); assert.equal(original.pairingId, saved.pairingId);
  assert.equal(original.armId, saved.armId); assert.equal(original.rawPayload, saved.rawPayload); assert.equal(original.status, 'boarded');
  const receipt = (await client.request(`/runs/${client.runId}/operations/${saved.operationId}`)).body;
  assert.deepEqual(original.receipt, receipt);
  const first = scannerRecoveryReplySchema.parse((await recover(client, reader.launch.pairing.id, frame)).body);
  assert.equal(first.admission, 'admitted'); if (first.admission !== 'admitted') assert.fail('Exact original recovery must remain available.');
  assert.deepEqual(first.scan, original);
  assert.deepEqual(scannerRecoveryReplySchema.parse((await recover(client, reader.launch.pairing.id, frame)).body), first);
  assert.equal((await currentState(client, freshId)).unresolvedScanId, null);
  assert.equal(counts(await client.snapshot()).boarded, before + 1);
});

test('Gate presence loss expires an older Arm intent across valid presence reconnect', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'airline-scanner-arm-presence-'));
  const service = await startProcess(join(directory, 'operations.sqlite'));
  t.after(async () => { await service.stop('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const client = await LabClient.create(service.base); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close());
  const originalVersion = (await currentState(client, reader.launch.pairing.id)).armVersion;
  reader.emulator.messages.length = 0; await reader.presence.close();
  const disconnected = (await reader.emulator.waitFor(m => m.type === 'state' && m.state.reason === 'GATE_DISCONNECTED')).state;
  assert.equal(disconnected.armed, false); assert.notEqual(disconnected.armVersion, originalVersion);
  const presence = await ScannerPeer.connect(client, `role=gate&contextId=${reader.grant.gateContextId}&token=${reader.grant.gateToken}`); t.after(() => presence.close());
  const stale = await client.request(`/runs/${client.runId}/scanner/arm`, { gateContextId: reader.grant.gateContextId, pairingId: reader.launch.pairing.id, armVersion: originalVersion });
  assert.equal(stale.status, 409); assert.equal(stale.body.error.code, 'ARM_INTENT_EXPIRED');
  assert.equal((await currentState(client, reader.launch.pairing.id)).canScan, false);
  assert.equal((await armReader(client, reader.grant.gateContextId, reader.launch.pairing.id)).body.canScan, true);
});
