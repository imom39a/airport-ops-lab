import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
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

test('membership revoked during held HTTP recovery denies delivery while retaining the original committed receipt', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'airline-scanner-response-'));
  const marker = join(directory, 'phase.json');
  const service = await startProcess(join(directory, 'operations.sqlite'), undefined, undefined, { NODE_ENV: 'test', OPS_SCANNER_TEST_BARRIERS: '1', OPS_SCANNER_TEST_PHASE: 'before-http-response', OPS_SCANNER_TEST_BARRIER_FILE: marker });
  t.after(async () => { await service.stop('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const owner = await LabClient.create(service.base); await owner.staff(); await owner.createRun('normal', 'staff');
  const invite = (await owner.request(`/runs/${owner.runId}/invitations`, { role: 'airport-agent' })).body;
  const gate = await LabClient.create(service.base); await gate.request('/invitations/redeem', { token: invite.token }); gate.runId = owner.runId;
  const actorId = (await gate.request('/session')).body.actorId;
  const reader = await pairedReader(gate); t.after(() => reader.close());
  await owner.register('gate'); await openBoarding(owner);
  const pass = await availablePass(gate, reader.launch.pairing.id), before = counts(await owner.snapshot()).boarded, scanId = randomUUID();
  reader.emulator.send({ type: 'scan', scanId, armId: reader.state.armId, rawPayload: pass.rawPayload });
  const boarded = (await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === scanId && m.scan.status === 'boarded')).scan;
  const recovery = { pairingId: reader.launch.pairing.id, scanId, armId: reader.state.armId, rawPayload: pass.rawPayload };
  const held = gate.request(`/runs/${gate.runId}/scanner/recover`, recovery);
  await barrier(marker, scanId);
  assert.equal((await owner.request(`/runs/${owner.runId}/memberships/${actorId}`, undefined, { method: 'DELETE' })).status, 200);
  await writeFile(`${marker}.release`, 'release');
  const denied = await held;
  assert.equal(denied.status, 403); assert.equal(denied.body.scan, undefined);
  const replacementInvite = (await owner.request(`/runs/${owner.runId}/invitations`, { role: 'airport-agent' })).body;
  assert.equal((await gate.request('/invitations/redeem', { token: replacementInvite.token })).status, 200);
  const recovered = await gate.request(`/runs/${gate.runId}/scanner/recover`, recovery);
  assert.equal(recovered.body.scan.operationId, boarded.operationId); assert.deepEqual(recovered.body.scan.receipt, boarded.receipt);
  assert.equal(counts(await owner.snapshot()).boarded, before + 1);
});

test('a half-open Gate loses admission permission while another connected Gate remains usable', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'airline-scanner-heartbeat-'));
  const service = await startProcess(join(directory, 'operations.sqlite'), undefined, undefined, { NODE_ENV: 'test', OPS_SCANNER_TEST_HEARTBEAT_MS: '50' });
  t.after(async () => { await service.stop('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const client = await LabClient.create(service.base); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close());
  const active = await pairedReader(client); t.after(() => active.close());
  await reader.presence.close();
  const peer = spawn(process.execPath, ['--import', 'tsx', 'tests/support/scanner-gate-peer.ts'], { env: { ...process.env,
    SCANNER_PEER_URL: client.base.replace(/^http/, 'ws') + `/api/v1/runs/${client.runId}/scanner/socket?role=gate&contextId=${reader.grant.gateContextId}&token=${reader.grant.gateToken}`,
    SCANNER_PEER_COOKIE: client.cookie, SCANNER_PEER_ORIGIN: client.origin,
  }, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = once(peer, 'exit'); t.after(async () => { peer.kill('SIGKILL'); await exited; });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The separate Gate peer must establish public presence.')), 5000);
    peer.stdout!.on('data', value => { if (String(value).includes('READY')) { clearTimeout(timer); resolve(); } });
    peer.stderr!.on('data', value => { clearTimeout(timer); reject(new Error(String(value))); });
  });
  const armed = (await client.request(`/runs/${client.runId}/scanner/arm`, { gateContextId: reader.grant.gateContextId, pairingId: reader.launch.pairing.id })).body;
  assert.equal(armed.canScan, true); reader.emulator.messages.length = 0;
  assert.equal(peer.kill('SIGSTOP'), true);
  const disconnected = (await reader.emulator.waitFor(m => m.type === 'state' && m.state.reason === 'GATE_DISCONNECTED')).state;
  assert.equal(disconnected.armed, false); assert.equal(disconnected.canScan, false);
  const blockedId = randomUUID(); reader.emulator.send({ type: 'scan', scanId: blockedId, armId: armed.armId, rawPayload: 'M1not-admitted' });
  assert.equal((await reader.emulator.waitFor(m => m.type === 'error' && m.scanId === blockedId)).error.code, 'GATE_DISCONNECTED');
  assert.equal((await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).body.current.length, 0);
  assert.equal((await client.request(`/runs/${client.runId}/scanner/state?pairingId=${active.launch.pairing.id}`)).body.canScan, true);
  const activeId = randomUUID(); active.emulator.send({ type: 'scan', scanId: activeId, armId: active.state.armId, rawPayload: '' });
  const rejected = (await active.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === activeId && m.scan.status === 'rejected')).scan;
  assert.equal(rejected.rawPayload, ''); assert.equal(rejected.error.code, 'BCBP_MALFORMED');
});

test('revoking the original actor before deferred dispatch prevents the boarding effect and preserves scan identity', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'airline-scanner-dispatch-revoked-'));
  const marker = join(directory, 'phase.json');
  const service = await startProcess(join(directory, 'operations.sqlite'), undefined, undefined, { NODE_ENV: 'test', OPS_SCANNER_TEST_BARRIERS: '1', OPS_SCANNER_TEST_PHASE: 'before-command-dispatch', OPS_SCANNER_TEST_BARRIER_FILE: marker });
  t.after(async () => { await service.stop('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const owner = await LabClient.create(service.base); await owner.staff(); await owner.createRun('normal', 'staff');
  const invite = (await owner.request(`/runs/${owner.runId}/invitations`, { role: 'airport-agent' })).body;
  const gate = await LabClient.create(service.base); await gate.request('/invitations/redeem', { token: invite.token }); gate.runId = owner.runId;
  const actorId = (await gate.request('/session')).body.actorId;
  const reader = await pairedReader(gate); t.after(() => reader.close());
  await owner.register('gate'); await openBoarding(owner);
  const pass = await availablePass(gate, reader.launch.pairing.id), before = counts(await owner.snapshot()).boarded, scanId = randomUUID();
  reader.emulator.send({ type: 'scan', scanId, armId: reader.state.armId, rawPayload: pass.rawPayload });
  await barrier(marker, scanId);
  const saved = (await gate.request(`/runs/${gate.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).body.current[0];
  assert.ok(saved.operationId); assert.equal(saved.receipt, null);
  assert.equal((await owner.request(`/runs/${owner.runId}/memberships/${actorId}`, undefined, { method: 'DELETE' })).status, 200);
  assert.equal((await gate.request(`/runs/${gate.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).status, 403);
  const replacementInvite = (await owner.request(`/runs/${owner.runId}/invitations`, { role: 'observer' })).body;
  assert.equal((await gate.request('/invitations/redeem', { token: replacementInvite.token })).status, 200);
  await writeFile(`${marker}.release`, 'release');
  const recovered = (await gate.request(`/runs/${gate.runId}/scanner/recover`, { pairingId: reader.launch.pairing.id, scanId, armId: reader.state.armId, rawPayload: pass.rawPayload })).body.scan;
  assert.equal(recovered.operationId, saved.operationId); assert.equal(recovered.status, 'rejected'); assert.equal(recovered.error.code, 'FORBIDDEN'); assert.equal(recovered.receipt, null);
  assert.equal(counts(await owner.snapshot()).boarded, before);
  assert.equal((await gate.request(`/runs/${gate.runId}/operations/${saved.operationId}`)).status, 404);
});

test('concurrent input keeps one durable reader slot while another reader can admit its own presentation', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'airline-scanner-concurrent-'));
  const marker = join(directory, 'phase.json');
  const service = await startProcess(join(directory, 'operations.sqlite'), undefined, undefined, { NODE_ENV: 'test', OPS_SCANNER_TEST_BARRIERS: '1', OPS_SCANNER_TEST_PHASE: 'admission-persisted', OPS_SCANNER_TEST_BARRIER_FILE: marker });
  t.after(async () => { await service.stop('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const client = await LabClient.create(service.base); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close()); await openBoarding(client);
  const secondReader = await pairedReader(client); t.after(() => secondReader.close());
  const pass = await availablePass(client, reader.launch.pairing.id), before = counts(await client.snapshot()).boarded;
  const scanId = randomUUID(), rejectedId = randomUUID(), secondId = randomUUID();
  const frame = { type: 'scan', scanId, armId: reader.state.armId, rawPayload: pass.rawPayload };
  reader.emulator.send(frame); await barrier(marker, scanId);
  reader.emulator.send({ ...frame, scanId: rejectedId });
  assert.equal((await reader.emulator.waitFor(m => m.type === 'error' && m.scanId === rejectedId)).error.code, 'READER_SCAN_UNRESOLVED');
  reader.emulator.send({ ...frame, rawPayload: frame.rawPayload + ' ' });
  assert.equal((await reader.emulator.waitFor(m => m.type === 'error' && m.scanId === scanId)).error.code, 'SCAN_ID_REUSED');
  reader.emulator.send(frame);
  secondReader.emulator.send({ type: 'scan', scanId: secondId, armId: secondReader.state.armId, rawPayload: '' });
  await barrier(marker, secondId);
  const firstHistory = (await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).body;
  assert.equal(firstHistory.current.length, 1); assert.equal(firstHistory.current[0].scanId, scanId); assert.equal(firstHistory.current[0].rawPayload, pass.rawPayload);
  assert.equal((await client.request(`/runs/${client.runId}/scanner/state?pairingId=${reader.launch.pairing.id}`)).body.unresolvedScanId, scanId);
  assert.equal((await client.request(`/runs/${client.runId}/scanner/state?pairingId=${secondReader.launch.pairing.id}`)).body.unresolvedScanId, secondId);
  assert.equal(counts(await client.snapshot()).boarded, before);
  await writeFile(`${marker}.release`, 'release');
  const boarded = (await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === scanId && m.scan.status === 'boarded')).scan;
  await secondReader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === secondId && m.scan.status === 'rejected');
  assert.equal(counts(await client.snapshot()).boarded, before + 1);
  assert.deepEqual(boarded.receipt, (await client.request(`/runs/${client.runId}/operations/${boarded.operationId}`)).body);
  assert.equal((await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).body.current.length, 1);
});
