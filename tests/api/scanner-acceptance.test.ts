import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { scannerAttemptSchema, scannerHistorySchema } from '@airline/contracts/scanner';
import { harness, counts, LabClient } from './helpers.ts';
import { pairedReader, openBoarding, availablePass } from '../support/scanner-lab.ts';
import { startProcess } from '../system/process.ts';

test('external and altered issued bytes retain their own rejected presentations without an operational effect', async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close());
  await openBoarding(client);
  const fixture = JSON.parse(await readFile(new URL('../fixtures/scanner/bcbp-golden.json', import.meta.url), 'utf8'));
  const issued = await availablePass(client, reader.launch.pairing.id);
  const altered = 'M1ALTERED/NAME        ' + issued.rawPayload.slice(22);
  const before = counts(await client.snapshot()).boarded;
  const presentations = [
    { rawPayload: fixture.external.rawPayload, code: 'UNKNOWN_ISSUED_PASS' },
    { rawPayload: altered, code: 'ISSUED_PAYLOAD_MISMATCH' },
    { rawPayload: '', code: 'BCBP_MALFORMED' },
  ];
  const ids: string[] = [];
  for (const presentation of presentations) {
    const scanId = randomUUID(); ids.push(scanId);
    reader.emulator.send({ type: 'scan', scanId, armId: reader.state.armId, rawPayload: presentation.rawPayload });
    const result = scannerAttemptSchema.parse((await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === scanId && m.scan.status === 'rejected')).scan);
    assert.equal(result.rawPayload, presentation.rawPayload);
    assert.equal(result.error?.code, presentation.code);
    assert.equal(result.operationId, null); assert.equal(result.receipt, null);
    assert.equal(result.runId, client.runId); assert.equal(result.workstationId, client.workstationId);
    assert.equal(result.readerId, client.readerId); assert.equal(result.flightLegId, 'leg-102-20261004');
  }
  const history = scannerHistorySchema.parse((await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).body);
  assert.deepEqual(new Set(history.current.map(scan => scan.scanId)), new Set(ids));
  assert.ok(history.current.some(scan => scan.rawPayload.endsWith('UNREGISTERED   ')));
  assert.equal(counts(await client.snapshot()).boarded, before);
});

test('a readable issued pass retains the authority boarding window and mode checks while held travellers cannot load a manufactured pass', async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.createRun('core-recovery');
  const reader = await pairedReader(client); t.after(() => reader.close());
  const rosterPath = `/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}`;
  const held = (await client.snapshot()).state.passengerLegs.find(p => p.flightLegId === 'leg-102-20261004' && p.hold)!;
  assert.ok(held); assert.equal(held.accepted, false);
  const missing = await client.request(`${rosterPath}/passes/${held.id}`);
  assert.equal(missing.status, 422); assert.equal(missing.body.error.code, 'PASS_NOT_ISSUED');
  const pass = await availablePass(client, reader.launch.pairing.id);
  const before = counts(await client.snapshot()).boarded;
  for (const code of ['BOARDING_WINDOW_CLOSED', 'BOARDING_NOT_ACTIVE']) {
    const scanId = randomUUID();
    reader.emulator.send({ type: 'scan', scanId, armId: reader.state.armId, rawPayload: pass.rawPayload });
    const scan = scannerAttemptSchema.parse((await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === scanId && m.scan.status === 'rejected')).scan);
    assert.equal(scan.error?.code, code); assert.equal(scan.issuedPass?.issuedReference, pass.issuedReference);
    assert.ok(scan.operationId); assert.equal(scan.receipt?.outcome.status, 'rejected');
    assert.deepEqual(scan.receipt, (await client.request(`/runs/${client.runId}/operations/${scan.operationId}`)).body);
    assert.equal(counts(await client.snapshot()).boarded, before);
    if (code === 'BOARDING_WINDOW_CLOSED') await client.advance('leg-102-20261004', 'boarding-open');
  }
});

test('a Gate change before deferred dispatch rejects the saved operation in its original reader context', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'airline-scanner-context-'));
  const marker = join(directory, 'before-dispatch.json');
  const service = await startProcess(join(directory, 'operations.sqlite'), undefined, undefined, {
    NODE_ENV: 'test', OPS_SCANNER_TEST_BARRIERS: '1', OPS_SCANNER_TEST_PHASE: 'before-command-dispatch', OPS_SCANNER_TEST_BARRIER_FILE: marker,
  });
  t.after(async () => { await service.stop('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const client = await LabClient.create(service.base); await client.staff(); await client.createRun('normal', 'staff');
  const reader = await pairedReader(client); t.after(() => reader.close()); await openBoarding(client);
  const pass = await availablePass(client, reader.launch.pairing.id), scanId = randomUUID();
  const before = counts(await client.snapshot()).boarded;
  reader.emulator.send({ type: 'scan', scanId, armId: reader.state.armId, rawPayload: pass.rawPayload });
  let reached = false;
  for (let n = 0; n < 150; n++) {
    try { if (JSON.parse(await readFile(marker, 'utf8')).scanId === scanId) { reached = true; break; } } catch {}
    await delay(20);
  }
  assert.ok(reached, 'The original operation must be saved before changing the Gate.');
  const saved = scannerHistorySchema.parse((await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).body).current[0]!;
  assert.equal(saved.scanId, scanId); assert.equal(saved.status, 'validating'); assert.ok(saved.operationId);
  assert.equal((await client.request(`/runs/${client.runId}/operations/${saved.operationId}`)).status, 404);
  const flight = (await client.snapshot()).state.flights.find(f => f.id === 'leg-102-20261004')!;
  assert.equal((await client.command('changeGate', { flightLegId: flight.id, gate: 'C4' }, { flightRevision: flight.revision })).body.outcome.status, 'committed');
  assert.equal((await client.request(`/runs/${client.runId}/scanner/state?pairingId=${reader.launch.pairing.id}`)).body.armed, false);
  await writeFile(marker + '.release', 'release original dispatch');
  const rejected = scannerAttemptSchema.parse((await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === scanId && m.scan.status === 'rejected')).scan);
  assert.equal(rejected.operationId, saved.operationId); assert.equal(rejected.error?.code, 'BOARDING_NOT_ACTIVE');
  assert.equal(rejected.readerId, saved.readerId); assert.equal(rejected.readerBindingRevision, saved.readerBindingRevision);
  assert.equal(rejected.flightLegId, saved.flightLegId); assert.equal(rejected.workstationId, saved.workstationId);
  assert.equal(rejected.issuedPass?.flight.gate, pass.flight.gate); assert.equal(rejected.rawPayload, pass.rawPayload);
  assert.deepEqual(rejected.receipt, (await client.request(`/runs/${client.runId}/operations/${saved.operationId}`)).body);
  assert.equal(counts(await client.snapshot()).boarded, before);
});

test('a failed print cannot block an issued scan and reprint preserves exact issuance and barcode bytes', async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.createRun('core-recovery'); await client.register();
  const lobbyWorkstationId = client.workstationId;
  assert.equal((await client.seat('pax-001-leg-102', '20A')).body.outcome.status, 'committed');
  assert.equal((await client.accept('pax-001-leg-102')).body.outcome.status, 'committed');
  const document = (await client.snapshot()).state.boardingDocuments.find(d => d.passengerLegId === 'pax-001-leg-102')!;
  assert.equal((await client.command('printDocument', { documentId: document.id, documentKind: 'pass', deviceId: 'lobby-pass-1' }, { documentRevision: document.revision })).body.outcome.status, 'committed');
  for (let n = 0; n < 100 && !(await client.snapshot()).state.printJobs.some(j => j.documentId === document.id && j.state === 'failed'); n++) await delay(20);
  assert.ok((await client.snapshot()).state.printJobs.some(j => j.documentId === document.id && j.state === 'failed'));
  const reader = await pairedReader(client); t.after(() => reader.close());
  const path = `/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/passes/pax-001-leg-102`;
  const original = (await client.request(path)).body;
  assert.equal(original.documentRevision, document.revision);
  await openBoarding(client);
  const before = counts(await client.snapshot()).boarded, scanId = randomUUID();
  reader.emulator.send({ type: 'scan', scanId, armId: reader.state.armId, rawPayload: original.rawPayload });
  const boarded = scannerAttemptSchema.parse((await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === scanId && m.scan.status === 'boarded')).scan);
  assert.equal(boarded.issuedPass?.issuedReference, original.issuedReference);
  assert.equal(counts(await client.snapshot()).boarded, before + 1);
  const reprint = await client.request(`/runs/${client.runId}/commands`, { operationId: randomUUID(), workstationId: lobbyWorkstationId,
    command: 'reprintDocument', payload: { documentId: document.id, documentKind: 'pass', deviceId: 'lobby-pass-1' }, expected: { documentRevision: document.revision } });
  assert.equal(reprint.body.outcome.status, 'committed', JSON.stringify(reprint.body));
  for (let n = 0; n < 100 && !(await client.snapshot()).state.printJobs.some(j => j.documentId === document.id && j.state === 'succeeded'); n++) await delay(20);
  assert.ok((await client.snapshot()).state.printJobs.some(j => j.documentId === document.id && j.state === 'succeeded'));
  assert.deepEqual((await client.request(path)).body, original);
  assert.deepEqual((await client.request(`/runs/${client.runId}/operations/${boarded.operationId}`)).body, boarded.receipt);
});

test('returning from seat A to B to A cannot revive the original printed credential', async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.createRun(); await client.register();
  assert.equal((await client.seat('pax-001-leg-102', '20A')).body.outcome.status, 'committed');
  assert.equal((await client.accept('pax-001-leg-102')).body.outcome.status, 'committed');
  const reader = await pairedReader(client); t.after(() => reader.close());
  const path = `/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/passes/pax-001-leg-102`;
  const original = (await client.request(path)).body;
  assert.equal((await client.seat('pax-001-leg-102', '20B')).body.outcome.status, 'committed');
  assert.equal((await client.seat('pax-001-leg-102', '20A')).body.outcome.status, 'committed');
  const current = (await client.request(path)).body;
  assert.equal(current.seat, original.seat);
  assert.equal(current.rawPayload.slice(0, 119), original.rawPayload.slice(0, 119));
  assert.notEqual(current.issuedReference, original.issuedReference);
  assert.equal(current.documentRevision, original.documentRevision + 2);
  await openBoarding(client);
  const before = counts(await client.snapshot()).boarded, oldScanId = randomUUID();
  reader.emulator.send({ type: 'scan', scanId: oldScanId, armId: reader.state.armId, rawPayload: original.rawPayload });
  const rejected = scannerAttemptSchema.parse((await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === oldScanId && m.scan.status === 'rejected')).scan);
  assert.equal(rejected.error?.code, 'DOCUMENT_OUTDATED');
  assert.equal(rejected.issuedPass?.issuedReference, original.issuedReference);
  assert.equal(rejected.issuedPass?.documentRevision, original.documentRevision);
  assert.equal(counts(await client.snapshot()).boarded, before);
  assert.deepEqual(rejected.receipt, (await client.request(`/runs/${client.runId}/operations/${rejected.operationId}`)).body);
  const scanId = randomUUID();
  reader.emulator.send({ type: 'scan', scanId, armId: reader.state.armId, rawPayload: current.rawPayload });
  const boarded = scannerAttemptSchema.parse((await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === scanId && m.scan.status === 'boarded')).scan);
  assert.equal(boarded.issuedPass?.issuedReference, current.issuedReference);
  assert.equal(counts(await client.snapshot()).boarded, before + 1);
});
