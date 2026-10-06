import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { startProcess } from './process.ts';
import { LabClient, counts } from '../api/helpers.ts';
import { pairedReader, openBoarding, availablePass } from '../support/scanner-lab.ts';
import { ScannerPeer } from '../support/scanner-peer.ts';

async function barrier(path: string, scanId: string) {
  for (let n = 0; n < 150; n++) {
    try { const value = JSON.parse(await readFile(path, 'utf8')); if (value.scanId === scanId) return value; } catch {}
    await delay(20);
  }
  assert.fail('The service must reach the configured scanner phase before interruption.');
}
test('a crash after durable admission but before Received recovers the original pass without another scan', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'airline-scanner-admission-'));
  const database = join(directory, 'operations.sqlite'), marker = join(directory, 'phase.json');
  let service = await startProcess(database, undefined, undefined, { NODE_ENV: 'test', OPS_SCANNER_TEST_BARRIERS: '1', OPS_SCANNER_TEST_PHASE: 'admission-persisted', OPS_SCANNER_TEST_BARRIER_FILE: marker });
  t.after(async () => { await service.stop('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const client = await LabClient.create(service.base); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close()); await openBoarding(client);
  const pass = await availablePass(client, reader.launch.pairing.id), before = counts(await client.snapshot()).boarded;
  const scanId = randomUUID();
  reader.emulator.send({ type: 'scan', scanId, armId: reader.state.armId, rawPayload: pass.rawPayload });
  await barrier(marker, scanId);
  assert.equal(reader.emulator.messages.some(m => m.type === 'scan' && m.scan.scanId === scanId && m.scan.status === 'received'), false);
  const original = (await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).body.current[0];
  assert.equal(original.scanId, scanId); assert.equal(original.status, 'received'); assert.equal(original.rawPayload, pass.rawPayload);
  await service.stop('SIGKILL'); service = await startProcess(database, service.port);
  await assert.rejects(ScannerPeer.connect(client, `role=emulator&pairingId=${reader.launch.pairing.id}&token=${reader.launch.emulatorToken}`), /403/);
  const recovered = await client.request(`/runs/${client.runId}/scanner/recover`, { pairingId: reader.launch.pairing.id, scanId, armId: reader.state.armId, rawPayload: pass.rawPayload });
  assert.equal(recovered.body.admission, 'admitted'); assert.equal(recovered.body.scan.status, 'boarded');
  assert.equal(recovered.body.scan.issuedPass.issuedReference, pass.issuedReference);
  const receipt = (await client.request(`/runs/${client.runId}/operations/${recovered.body.scan.operationId}`)).body;
  assert.deepEqual(recovered.body.scan.receipt, receipt); assert.equal(counts(await client.snapshot()).boarded, before + 1);
  assert.deepEqual((await client.request(`/runs/${client.runId}/scanner/recover`, { pairingId: reader.launch.pairing.id, scanId, armId: reader.state.armId, rawPayload: pass.rawPayload })).body.scan.receipt, receipt);
});

test('a crash before command dispatch resumes the exact saved boarding operation', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'airline-scanner-dispatch-'));
  const database = join(directory, 'operations.sqlite'), marker = join(directory, 'phase.json');
  let service = await startProcess(database, undefined, undefined, { NODE_ENV: 'test', OPS_SCANNER_TEST_BARRIERS: '1', OPS_SCANNER_TEST_PHASE: 'before-command-dispatch', OPS_SCANNER_TEST_BARRIER_FILE: marker });
  t.after(async () => { await service.stop('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const client = await LabClient.create(service.base); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close()); await openBoarding(client);
  const pass = await availablePass(client, reader.launch.pairing.id), before = counts(await client.snapshot()).boarded, scanId = randomUUID();
  reader.emulator.send({ type: 'scan', scanId, armId: reader.state.armId, rawPayload: pass.rawPayload });
  await barrier(marker, scanId);
  const saved = (await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).body.current[0];
  assert.ok(saved.operationId); assert.equal(saved.receipt, null); assert.equal(saved.status, 'validating');
  assert.equal((await client.request(`/runs/${client.runId}/operations/${saved.operationId}`)).status, 404);
  assert.equal(counts(await client.snapshot()).boarded, before);
  await service.stop('SIGKILL'); service = await startProcess(database, service.port);
  const recovered = await client.request(`/runs/${client.runId}/scanner/recover`, { pairingId: reader.launch.pairing.id, scanId, armId: reader.state.armId, rawPayload: pass.rawPayload });
  assert.equal(recovered.body.scan.operationId, saved.operationId); assert.equal(recovered.body.scan.status, 'boarded');
  assert.equal(counts(await client.snapshot()).boarded, before + 1);
  const original = (await client.request(`/runs/${client.runId}/operations/${saved.operationId}`)).body;
  assert.deepEqual(recovered.body.scan.receipt, original);
});

test('a crash after boarding commit recovers its receipt before scanner feedback was saved', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'airline-scanner-commit-'));
  const database = join(directory, 'operations.sqlite'), marker = join(directory, 'phase.json');
  let service = await startProcess(database, undefined, undefined, { NODE_ENV: 'test', OPS_SCANNER_TEST_BARRIERS: '1', OPS_SCANNER_TEST_PHASE: 'after-command-commit', OPS_SCANNER_TEST_BARRIER_FILE: marker });
  t.after(async () => { await service.stop('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const client = await LabClient.create(service.base); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close()); await openBoarding(client);
  const pass = await availablePass(client, reader.launch.pairing.id), before = counts(await client.snapshot()).boarded, scanId = randomUUID();
  reader.emulator.send({ type: 'scan', scanId, armId: reader.state.armId, rawPayload: pass.rawPayload });
  await barrier(marker, scanId);
  const saved = (await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).body.current[0];
  assert.equal(saved.status, 'validating'); assert.equal(saved.receipt, null); assert.ok(saved.operationId);
  const receipt = (await client.request(`/runs/${client.runId}/operations/${saved.operationId}`)).body;
  assert.equal(receipt.outcome.status, 'committed'); assert.equal(counts(await client.snapshot()).boarded, before + 1);
  assert.equal(reader.emulator.messages.some(m => m.type === 'scan' && m.scan.scanId === scanId && m.scan.status === 'boarded'), false);
  await service.stop('SIGKILL'); service = await startProcess(database, service.port);
  const recovered = await client.request(`/runs/${client.runId}/scanner/recover`, { pairingId: reader.launch.pairing.id, scanId, armId: reader.state.armId, rawPayload: pass.rawPayload });
  assert.equal(recovered.body.scan.operationId, saved.operationId); assert.deepEqual(recovered.body.scan.receipt, receipt);
  assert.equal(recovered.body.scan.status, 'boarded'); assert.equal(counts(await client.snapshot()).boarded, before + 1);
});

test('the controlled same-seat setup retains an old issuance that cannot revive despite matching printed fields', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'airline-scanner-same-seat-'));
  const database = join(directory, 'operations.sqlite');
  const service = await startProcess(database, undefined, undefined, { NODE_ENV: 'test', OPS_SCANNER_TEST_FIXTURE: 'same-seat-supersession' });
  t.after(async () => { await service.stop('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const client = await LabClient.create(service.base); await client.staff(); await client.createRun('normal', 'staff');
  const reader = await pairedReader(client); t.after(() => reader.close());
  const current = await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/passes/pax-005-leg-102`);
  assert.equal(current.status, 200); assert.equal(current.body.documentRevision, 2);
  const old = await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/faults`, { fault: 'outdated-pass', passengerLegId: 'pax-005-leg-102' });
  assert.equal(old.status, 200); assert.equal(old.body.issuedPass.documentRevision, 1);
  assert.equal(old.body.issuedPass.seat, current.body.seat); assert.equal(old.body.issuedPass.documentId, current.body.documentId);
  assert.notEqual(old.body.issuedPass.issuedReference, current.body.issuedReference); assert.notEqual(old.body.rawPayload, current.body.rawPayload);
  await openBoarding(client); const before = counts(await client.snapshot()).boarded;
  const scanId = randomUUID(); reader.emulator.send({ type: 'scan', scanId, armId: reader.state.armId, rawPayload: old.body.rawPayload });
  const stale = (await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === scanId && m.scan.status === 'rejected')).scan;
  assert.equal(stale.error.code, 'DOCUMENT_OUTDATED'); assert.equal(stale.issuedPass.documentRevision, 1);
  assert.equal(counts(await client.snapshot()).boarded, before);
  const newId = randomUUID(); reader.emulator.send({ type: 'scan', scanId: newId, armId: reader.state.armId, rawPayload: current.body.rawPayload });
  const boarded = (await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === newId && m.scan.status === 'boarded')).scan;
  assert.equal(boarded.issuedPass.documentRevision, 2); assert.equal(counts(await client.snapshot()).boarded, before + 1);
});
