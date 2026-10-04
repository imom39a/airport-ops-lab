import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { JournalEvent } from '@airline/contracts';
import { harness, testOrigin, testPassword } from './helpers.ts';

test('staff access is disabled without configuration, validates origin, and bounds sign-in attempts', async t => {
  const disabled = await harness({ staffPasswordHash: '' }); t.after(() => disabled.dispose());
  const publicClient = await disabled.client();
  assert.equal((await publicClient.request('/session')).body.expectedOrigin, testOrigin);
  const denied = await publicClient.request('/session/staff', { password: testPassword });
  assert.equal(denied.status, 403); assert.equal(denied.body.error.code, 'STAFF_DISABLED');
  let wall = Date.now();
  const lab = await harness({ now: () => wall, schedulerIntervalMs: 100000 }); t.after(() => lab.dispose());
  const client = await lab.client();
  const wrongOrigin = await client.request('/runs', { preset: 'normal' }, { headers: { Origin: 'https://foreign.invalid' } });
  assert.equal(wrongOrigin.status, 403); assert.equal(wrongOrigin.body.error.code, 'ORIGIN_REJECTED');
  for (let n = 0; n < 5; n++) assert.equal((await client.request('/session/staff', { password: 'wrong synthetic password' })).status, 401);
  const rate = await client.request('/session/staff', { password: testPassword });
  assert.equal(rate.status, 429); assert.equal(rate.body.error.code, 'LOGIN_RATE_LIMIT');
  wall += 15 * 60000 + 1;
  assert.equal((await client.request('/session/staff', { password: testPassword })).status, 200);
});

test('the server admits twenty distinct visitors, keeps staff separate, and releases expired capacity', async t => {
  let wall = Date.now();
  const lab = await harness({ now: () => wall, schedulerIntervalMs: 100000 }); t.after(() => lab.dispose());
  for (let n = 0; n < 20; n++) await (await lab.client()).createRun();
  const extra = await lab.client();
  const denied = await extra.request('/runs', { preset: 'normal', kind: 'visitor' });
  assert.equal(denied.status, 429); assert.equal(denied.body.error.code, 'RUN_LIMIT_REACHED');
  assert.ok(denied.body.error.context.retryAfterSeconds > 0);
  const staff = await lab.client(); await staff.staff(); await staff.createRun('normal', 'staff');
  wall += 60 * 60000;
  await extra.createRun();
  assert.equal(lab.store.get('SELECT count(*) AS n FROM runs WHERE kind=? AND status=?', 'visitor', 'active')!.n, 1);
  assert.equal((await staff.request(`/runs/${staff.runId}/snapshot`)).status, 200);
});

test('staff receipts remain available through seven-day retention and a later session cannot extend the run', async t => {
  const started = Date.now(); let wall = started;
  const lab = await harness({ now: () => wall, schedulerIntervalMs: 100000 }); t.after(() => lab.dispose());
  const owner = await lab.client(); await owner.staff(); await owner.createRun('normal', 'staff'); await owner.register();
  const original = await owner.seat('pax-001-leg-102', '20A'); assert.equal(original.status, 200);
  wall += 6 * 86400000;
  assert.deepEqual((await owner.request(`/runs/${owner.runId}/operations/${original.body.operationId}`)).body, original.body);
  const invitation = await owner.request(`/runs/${owner.runId}/invitations`, { role: 'airport-agent' });
  const late = await lab.client(); const joined = await late.request('/invitations/redeem', { token: invitation.body.token });
  assert.equal(joined.status, 200); late.runId = owner.runId; await late.register();
  const lateReceipt = await late.seat('pax-002-leg-102', '20B'); assert.equal(lateReceipt.status, 200);
  wall = started + 7 * 86400000 - 1;
  assert.equal((await late.request(`/runs/${late.runId}/snapshot`)).status, 200);
  assert.deepEqual((await late.request(`/runs/${late.runId}/operations/${lateReceipt.body.operationId}`)).body, lateReceipt.body);
  wall++;
  for (const path of [`/runs/${late.runId}/snapshot`, `/runs/${late.runId}/operations/${lateReceipt.body.operationId}`]) {
    const expired = await late.request(path); assert.equal(expired.status, 403); assert.equal(expired.body.error.code, 'RUN_EXPIRED');
  }
  assert.equal((await late.request('/session')).status, 200, 'The later authenticated session is still valid; run retention caused the denial.');
});

test('a paused flight preview expires in wall time, stores its rejection, and a fresh preview can commit', async t => {
  let wall = Date.now();
  const lab = await harness({ now: () => wall, schedulerIntervalMs: 100000 }); t.after(() => lab.dispose());
  const client = await lab.client(); await client.staff(); const initial = await client.createRun('empty-lab', 'staff'); await client.register();
  const input = { flightNumber: '410', departureStation: 'JFK', arrivalStation: 'BOS', departureLocalDate: '2026-10-04', departureLocalTime: '15:00', durationMinutes: 75, gate: 'C10', layoutId: 'demo-narrowbody-120', profile: 'small' };
  const preview = await client.request(`/runs/${client.runId}/flights/preview`, input); assert.equal(preview.status, 201);
  wall += 15 * 60000;
  const operationId = randomUUID();
  const expired = await client.command('addFlight', { previewId: preview.body.previewId }, {}, operationId);
  assert.equal(expired.status, 422); assert.equal(expired.body.outcome.code, 'PREVIEW_EXPIRED');
  assert.deepEqual((await client.command('addFlight', { previewId: preview.body.previewId }, {}, operationId)).body, expired.body);
  const before = await client.snapshot(); assert.equal(before.state.flights.length, 0); assert.equal(before.clock.simulationTime, initial.clock.simulationTime);
  const fresh = await client.request(`/runs/${client.runId}/flights/preview`, input);
  assert.equal((await client.command('addFlight', { previewId: fresh.body.previewId })).status, 200);
  assert.deepEqual((await client.snapshot()).state.passengers, fresh.body.records.passengers);
});

test('the twenty-four-hour delivery window expires while the committed operation receipt remains readable', async t => {
  let wall = Date.now();
  const lab = await harness({ now: () => wall, schedulerIntervalMs: 100000 }); t.after(() => lab.dispose());
  const client = await lab.client(); await client.staff(); await client.createRun('normal', 'staff'); await client.register();
  const original = await client.seat('pax-001-leg-102', '20A'); assert.equal(original.status, 200);
  wall += 86400000 + 1;
  const response = await fetch(`${lab.base}/api/v1/runs/${client.runId}/events?after=0&workstationId=${client.workstationId}`, { headers: { Cookie: client.cookie } });
  assert.equal(response.status, 200); assert.match(await response.text(), /event: resync.required/);
  assert.deepEqual((await client.request(`/runs/${client.runId}/operations/${original.body.operationId}`)).body, original.body);
  assert.equal((await client.snapshot()).state.passengerLegs.find(p => p.id === 'pax-001-leg-102')!.seat, '20A');
  assert.equal((await client.seat('pax-002-leg-102', '20B')).status, 200);
  assert.equal(lab.store.get('SELECT count(*) AS n FROM journal WHERE run_id=?', client.runId)!.n, 1);
});

test('a full delivery journal retains at most ten thousand transactions without discarding receipts or current state', async t => {
  const lab = await harness({ schedulerIntervalMs: 100000 }); t.after(() => lab.dispose());
  const client = await lab.client(); await client.staff(); await client.createRun('normal', 'staff'); await client.register();
  const original = await client.seat('pax-001-leg-102', '20A'); const snapshot = await client.snapshot();
  // Set up a full durable clock history without claiming to benchmark ten thousand commands.
  lab.store.transaction(() => {
    for (let sequence = snapshot.cursor.sequence + 1; sequence <= 10002; sequence++) {
      const event: JournalEvent = { schemaVersion: 1, runId: client.runId, sequence, operationId: randomUUID(), type: 'clock.changed', simulationTime: snapshot.clock.simulationTime, wallTime: new Date().toISOString(), changes: { updates: [], tombstones: [] }, clock: snapshot.clock };
      lab.store.run('INSERT INTO journal(run_id,sequence,created,event) VALUES(?,?,?,?)', client.runId, sequence, Date.now(), JSON.stringify(event));
    }
    lab.store.run('UPDATE runs SET sequence=? WHERE id=?', 10002, client.runId);
  });
  assert.equal((await client.command('pause')).status, 200);
  assert.equal(lab.store.get('SELECT count(*) AS n FROM journal WHERE run_id=?', client.runId)!.n, 10000);
  const response = await fetch(`${lab.base}/api/v1/runs/${client.runId}/events?after=0&workstationId=${client.workstationId}`, { headers: { Cookie: client.cookie } });
  assert.match(await response.text(), /event: resync.required/);
  assert.deepEqual((await client.request(`/runs/${client.runId}/operations/${original.body.operationId}`)).body, original.body);
  const final = await client.snapshot(); assert.equal(final.cursor.sequence, 10003);
  assert.equal(final.state.passengerLegs.find(p => p.id === 'pax-001-leg-102')!.seat, '20A');
});
