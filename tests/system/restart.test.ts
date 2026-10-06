import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { createService } from '../../apps/service/src/server.ts';
import { harness, LabClient, testOrigin, storedState } from '../api/helpers.ts';
import { startProcess } from './process.ts';

function read<T>(path: string, sql: string, ...args: any[]): T {
  const database = new DatabaseSync(path, { readOnly: true });
  try { return database.prepare(sql).get(...args) as T; } finally { database.close(); }
}
async function poll(check: () => Promise<boolean>) {
  for (let n = 0; n < 100; n++) { if (await check()) return; await delay(20); }
  assert.ok(await check(), 'Durable recovery must finish.');
}

test('SIGKILL preserves a committed uncertain command and a pending virtual output job', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'airline-forced-restart-'));
  const path = join(directory, 'operations.sqlite');
  let server = await startProcess(path);
  t.after(async () => { await server.stop('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const client = await LabClient.create(server.base); await client.staff(); await client.createRun('normal', 'staff'); await client.register();
  const state = (await client.snapshot()).state;
  const envelope = { operationId: randomUUID(), command: 'assignSeat', workstationId: client.workstationId, expected: { passengerLegRevision: state.passengerLegs.find(p => p.id === 'pax-001-leg-102')!.revision, targetSeatRevision: state.seats.find(s => s.flightLegId === 'leg-102-20261004' && s.label === '20A')!.revision }, payload: { passengerLegId: 'pax-001-leg-102', seat: '20A' } };
  await client.command('loseNextReply', { workstationId: client.workstationId });
  await assert.rejects(client.request(`/runs/${client.runId}/commands`, envelope), /fetch failed|terminated|socket/i);
  await server.stop('SIGKILL'); server = await startProcess(path, server.port);
  const recovered = await client.request(`/runs/${client.runId}/operations/${envelope.operationId}`);
  assert.equal(recovered.body.outcome.status, 'committed');
  assert.deepEqual((await client.request(`/runs/${client.runId}/commands`, envelope)).body, recovered.body);
  assert.equal(storedState(path, client.runId).audit.filter(a => a.operationId === envelope.operationId).length, 1);
  assert.equal((await client.accept('pax-001-leg-102')).status, 200);
  const document = (await client.snapshot()).state.boardingDocuments.find(d => d.passengerLegId === 'pax-001-leg-102')!;
  const output = await client.command('printDocument', { documentId: document.id, documentKind: 'pass', deviceId: 'lobby-pass-1' }, { documentRevision: document.revision });
  assert.equal(output.status, 200);
  server.child.kill('SIGSTOP'); await delay(10);
  const frozen = storedState(path, client.runId);
  const job = frozen.printJobs.find(j => j.documentId === document.id)!;
  assert.equal(job.state, 'pending', 'The interruption must occur before the virtual completion.');
  await server.stop('SIGKILL'); server = await startProcess(path, server.port);
  await poll(async () => (await client.snapshot()).state.printJobs.find(j => j.id === job.id)!.state === 'succeeded');
  const after = await client.snapshot();
  assert.equal(after.state.passengerLegs.find(p => p.id === 'pax-001-leg-102')!.accepted, true);
  assert.equal(after.state.boardingDocuments.find(d => d.id === document.id)!.id, document.id);
  assert.equal(after.clock.state, 'paused');
  assert.equal(Date.parse(after.clock.simulationTime), Date.parse(frozen.audit.at(-1)!.simulationTime));
  assert.equal(after.state.printJobs.filter(j => j.documentId === document.id).length, 1);
});

test('a forced multi-beat interruption completes the original fixed target and retains every beat outcome', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'airline-clock-restart-'));
  const path = join(directory, 'operations.sqlite');
  let server = await startProcess(path);
  t.after(async () => { await server.stop('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const client = await LabClient.create(server.base); await client.staff(); await client.createRun('normal', 'staff'); await client.register();
  const envelope = { operationId: randomUUID(), command: 'advance', workstationId: client.workstationId, expected: {}, payload: { flightLegId: 'leg-102-20261004', milestone: 'boarding-open' } };
  const result = await client.request(`/runs/${client.runId}/commands`, envelope);
  assert.equal(result.status, 202);
  server.child.kill('SIGSTOP'); await delay(10);
  let intent = read<{ target: string; result: string } | undefined>(path, 'SELECT target,result FROM intents WHERE operation_id=?', envelope.operationId);
  for (let attempt = 0; intent && JSON.parse(intent.result).length === 0 && attempt < 20; attempt++) {
    server.child.kill('SIGCONT');
    // A service response proves the resumed process received CPU time. A short
    // timer only measures the test runner's schedule under parallel checks.
    const checkpoint = await client.request(`/runs/${client.runId}/snapshot`, undefined, { signal: AbortSignal.timeout(10000) });
    assert.equal(checkpoint.status, 200);
    server.child.kill('SIGSTOP'); await delay(10);
    intent = read<{ target: string; result: string } | undefined>(path, 'SELECT target,result FROM intents WHERE operation_id=?', envelope.operationId);
  }
  assert.ok(intent, 'This test must interrupt an accepted unfinished intent.');
  const previousBeats = JSON.parse(intent.result) as { workId: string; outcome: string }[];
  assert.ok(previousBeats.length > 0, 'At least one atomic beat must precede interruption.');
  assert.equal(intent.target, '2026-10-04T17:30:00.000Z');
  await server.stop('SIGKILL'); await delay(200); server = await startProcess(path, server.port);
  const final = (await client.request(`/runs/${client.runId}/operations/${envelope.operationId}`)).body;
  assert.equal(final.outcome.status, 'committed'); assert.equal(final.outcome.details.target, intent.target);
  const beats = final.outcome.details.beats as { workId: string }[];
  assert.equal(beats.length, 38); assert.equal(new Set(beats.map(b => b.workId)).size, 38);
  assert.deepEqual(beats.slice(0, previousBeats.length), previousBeats);
  assert.deepEqual((await client.request(`/runs/${client.runId}/commands`, envelope)).body, final);
  const snapshot = await client.snapshot(); assert.equal(snapshot.clock.simulationTime, intent.target); assert.equal(snapshot.clock.state, 'paused');
  assert.equal(snapshot.state.passengerLegs.filter(p => p.flightLegId === 'leg-102-20261004' && p.accepted).length, 93);
  assert.equal(read<{ n: number }>(path, 'SELECT COUNT(*) AS n FROM intents').n, 0);
  assert.equal((await client.command('pause')).status, 200, 'A blocked boarding beat must not block employee recovery commands.');
});

test('restart pauses running time at the durable checkpoint without downtime catch-up', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'airline-clock-checkpoint-'));
  const path = join(directory, 'operations.sqlite'); let server = await startProcess(path);
  t.after(async () => { await server.stop('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const client = await LabClient.create(server.base); await client.createRun(); await client.register();
  assert.equal((await client.command('resume')).status, 200); await delay(1150);
  server.child.kill('SIGSTOP'); await delay(10);
  const clock = JSON.parse(read<{ clock: string }>(path, 'SELECT clock FROM runs WHERE id=?', client.runId).clock);
  assert.equal(clock.state, 'running');
  await server.stop('SIGKILL'); await delay(1200); server = await startProcess(path, server.port);
  const after = await client.snapshot();
  assert.equal(after.clock.state, 'paused'); assert.equal(after.clock.reason, 'Paused after restart');
  assert.equal(after.clock.simulationTime, clock.simulationTime);
  await delay(300); assert.equal((await client.snapshot()).clock.simulationTime, clock.simulationTime);
});

test('online backup restores a fresh instance with state, receipts, work and retained journal floor', async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.staff(); await client.createRun('normal', 'staff'); await client.register();
  const assigned = await client.seat('pax-001-leg-102', '20A'); await client.accept('pax-001-leg-102');
  await client.command('expireHistory'); await client.command('resume');
  const before = await client.snapshot();
  const floor = lab.store.get('SELECT min(sequence) AS floor FROM journal WHERE run_id=?', client.runId)!.floor;
  const backupPath = join(lab.directory, 'supported-backup.sqlite');
  await lab.backup(backupPath);
  const freshPath = join(lab.directory, 'fresh-restored.sqlite'); await copyFile(backupPath, freshPath);
  const restored = await createService({ databasePath: freshPath, origin: testOrigin, schedulerIntervalMs: 100000 }); t.after(() => restored.close());
  const after = restored.authority.snapshot(client.runId);
  assert.deepEqual(after.state, before.state); assert.equal(after.clock.state, 'paused');
  assert.equal(after.clock.simulationTime, before.clock.simulationTime);
  assert.deepEqual(restored.authority.lookup(client.runId, (await client.request('/session')).body.actorId, assigned.body.operationId), assigned.body);
  assert.equal(restored.store.get('SELECT min(sequence) AS floor FROM journal WHERE run_id=?', client.runId)!.floor, floor);
  assert.equal(restored.store.get('SELECT pending FROM runs WHERE id=?', client.runId)!.pending, lab.store.get('SELECT pending FROM runs WHERE id=?', client.runId)!.pending);
  assert.equal(restored.store.get('PRAGMA integrity_check')!.integrity_check, 'ok');
});
