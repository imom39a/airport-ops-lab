import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { copyFile } from 'node:fs/promises';
import { once } from 'node:events';
import { join } from 'node:path';
import { createService } from '../../apps/service/src/server.ts';
import { harness, counts, LabClient, testOrigin } from './helpers.ts';

const main = 'leg-102-20261004';
const checkInOpening = '2026-10-04T20:00:00.000Z';

for (const path of ['direct advance', 'advance', 'step', 'pulse', 'moved opening'] as const) {
  test(`delayed background check-in resumes at its future opening through ${path}`, async (t) => {
    let wall = Date.now();
    const lab = await harness({ now: () => wall, schedulerIntervalMs: 10 });
    t.after(() => lab.dispose());
    const owner = await lab.client();
    await owner.staff();
    await owner.createRun('normal', 'staff');
    await owner.register();

    for (let n = 0; n < 2; n++) {
      const flight = (await owner.snapshot()).state.flights.find(f => f.id === main)!;
      const result = await owner.command('delayFlight', { flightLegId: main, delayMinutes: 180 }, { flightRevision: flight.revision });
      assert.equal(result.body.outcome.status, 'committed');
    }
    if (path !== 'direct advance') {
      assert.equal((await owner.advance('leg-204-20261004', 'boarding-open')).outcome.status, 'committed');
      assert.equal((await owner.advance('leg-308-20261004', 'boarding-open')).outcome.status, 'committed');
    }
    const before = await owner.snapshot();
    assert.equal(Date.parse(before.clock.simulationTime), Date.parse(path === 'direct advance' ? '2026-10-04T17:15:00Z' : '2026-10-04T19:30:00Z'));
    assert.equal(counts(before).accepted, 56);
    const blocked = lab.authority.pending(owner.runId).filter(work => work.kind === 'check-in' && String(work.payload.passengerLegId).endsWith('-leg-102'));
    assert.equal(blocked.length, 37);
    assert.ok(blocked.every(work => work.status === (path === 'direct advance' ? 'pending' : 'blocked')));
    const logicalWorkIds = blocked.map(work => work.id).sort();
    const opening = path === 'moved opening' ? '2026-10-04T23:00:00.000Z' : checkInOpening;

    if (path === 'moved opening') {
      const flight = before.state.flights.find(f => f.id === main)!;
      assert.equal((await owner.command('delayFlight', { flightLegId: main, delayMinutes: 180 }, { flightRevision: flight.revision })).body.outcome.status, 'committed');
    }

    if (path === 'advance' || path === 'direct advance') {
      assert.equal((await owner.advance(main, 'boarding-open')).outcome.status, 'committed');
    } else if (path === 'step' || path === 'moved opening') {
      const result = await owner.command('step');
      let receipt = result.body;
      for (let n = 0; receipt.outcome.status === 'pending' && n < 200; n++) {
        await delay(10);
        receipt = (await owner.request(`/runs/${owner.runId}/operations/${receipt.operationId}`)).body;
      }
      assert.equal(receipt.outcome.status, 'committed');
    } else {
      assert.equal((await owner.command('setSpeed', { speed: 16 })).body.outcome.status, 'committed');
      assert.equal((await owner.command('resume')).body.outcome.status, 'committed');
      wall += 112500; // Thirty simulation minutes, within the inactivity limit.
      for (let n = 0; n < 200 && counts(await owner.snapshot()).accepted < 93; n++) await delay(10);
    }

    const after = await owner.snapshot();
    assert.equal(after.clock.simulationTime, path.includes('advance') ? '2026-10-04T23:30:00.000Z' : opening);
    assert.equal(counts(after).accepted, 93, 'Eligible background passengers must resume without an unrelated employee write.');
    const work = lab.authority.pending(owner.runId).filter(work => logicalWorkIds.includes(work.id));
    assert.deepEqual(work.map(item => item.id).sort(), logicalWorkIds);
    assert.ok(work.every(item => item.status === 'done'));
    const checkIns = lab.store.all('SELECT receipt,envelope FROM receipts WHERE run_id=? ORDER BY rowid', owner.runId)
      .filter(row => {
        const envelope = JSON.parse(row.envelope);
        return envelope.command === 'checkIn' && String(envelope.payload.passengerLegId).endsWith('-leg-102');
      })
      .map(row => JSON.parse(row.receipt));
    assert.equal(checkIns.length, 37);
    assert.ok(checkIns.every(receipt => receipt.outcome.status === 'committed'));
    assert.ok(checkIns.every(receipt => receipt.simulationTime === opening), 'Resumed work uses its actual eligible time, without rewinding to the old due time.');
  });
}

for (const checkpoint of ['future', 'eligible'] as const) {
  test(`restart repairs saved check-in work without retry metadata at the ${checkpoint} opening`, async (t) => {
    let wall = Date.now();
    const lab = await harness({ now: () => wall, schedulerIntervalMs: 10 });
    let restored: Awaited<ReturnType<typeof createService>> | undefined;
    t.after(async () => { await restored?.close(); await lab.dispose(); });
    const owner = await lab.client();
    await owner.staff(); await owner.createRun('normal', 'staff'); await owner.register();
    for (let n = 0; n < 2; n++) {
      const flight = (await owner.snapshot()).state.flights.find(f => f.id === main)!;
      assert.equal((await owner.command('delayFlight', { flightLegId: main, delayMinutes: 180 }, { flightRevision: flight.revision })).body.outcome.status, 'committed');
    }
    await owner.advance('leg-204-20261004', 'boarding-open');
    await owner.advance('leg-308-20261004', 'boarding-open');
    const pending = lab.authority.pending(owner.runId);
    const legacy = pending.filter(work => work.kind === 'check-in' && String(work.payload.passengerLegId).endsWith('-leg-102'));
    assert.equal(legacy.length, 37);
    assert.ok(legacy.every(work => work.status === 'blocked'));
    // The previous built image persisted these blocked jobs without retryAt.
    // Remove only that optional metadata; preserve real state, IDs and receipts.
    for (const work of legacy) delete work.retryAt;
    lab.store.transaction(() => {for(const [ordinal,work] of pending.entries())lab.store.run('UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=?',JSON.stringify(work),owner.runId,ordinal);});
    if (checkpoint === 'eligible') {
      await owner.command('setSpeed', { speed: 16 }); await owner.command('resume');
      wall += 225000;
      for (let n = 0; n < 200 && Date.parse(lab.authority.clock(owner.runId).simulationTime) < Date.parse('2026-10-04T20:30:00Z'); n++) await delay(10);
    }
    const before = await owner.snapshot();
    assert.equal(counts(before).accepted, 56);
    const receipts = lab.store.all('SELECT actor_id,operation_id,envelope,receipt FROM receipts WHERE run_id=?', owner.runId);
    const backup = join(lab.directory, 'legacy-backup.sqlite');
    await lab.backup(backup);
    const databasePath = join(lab.directory, 'restored.sqlite');
    await copyFile(backup, databasePath);
    restored = await createService({ databasePath, origin: testOrigin, now: () => wall, schedulerIntervalMs: 100000 });
    restored.server.listen(0, '127.0.0.1'); await once(restored.server, 'listening');
    const address = restored.server.address();
    assert.ok(address && typeof address !== 'string');
    const client = await LabClient.create(`http://127.0.0.1:${address.port}`);
    Object.assign(client, { cookie: owner.cookie, csrf: owner.csrf, runId: owner.runId, workstationId: owner.workstationId });
    const recovered = await client.snapshot();
    assert.equal(recovered.clock.state, 'paused');
    assert.equal(recovered.clock.simulationTime, before.clock.simulationTime, 'Recovery must not catch up wall time or rewind operational time.');
    assert.equal(counts(recovered).accepted, checkpoint === 'eligible' ? 93 : 56);
    if (checkpoint === 'future') assert.equal((await client.advance(main, 'boarding-open')).outcome.status, 'committed');
    assert.equal(counts(await client.snapshot()).accepted, 93);
    const work = restored.authority.pending(owner.runId).filter(item => legacy.some(old => old.id === item.id));
    assert.equal(work.length, 37);
    assert.ok(work.every(item => item.status === 'done'));
    for (const row of receipts) {
      const retained: { envelope: string; receipt: string } = restored.store.get('SELECT envelope,receipt FROM receipts WHERE run_id=? AND actor_id=? AND operation_id=?', owner.runId, row.actor_id, row.operation_id)!;
      assert.equal(retained.envelope, row.envelope);
      assert.equal(retained.receipt, row.receipt);
    }
    const checkIns = restored.store.all('SELECT envelope,receipt FROM receipts WHERE run_id=?', owner.runId)
      .filter(row => { const envelope = JSON.parse(row.envelope); return envelope.command === 'checkIn' && String(envelope.payload.passengerLegId).endsWith('-leg-102'); })
      .map(row => JSON.parse(row.receipt));
    assert.equal(checkIns.length, 37);
    assert.ok(checkIns.every(receipt => receipt.outcome.status === 'committed' && receipt.simulationTime === (checkpoint === 'future' ? checkInOpening : before.clock.simulationTime)));
  });
}
