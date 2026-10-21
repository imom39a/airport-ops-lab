import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { harness } from './helpers.ts';

test('visitor creation and reset share one-active-run and five-per-hour admission limits', async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const visitor = await lab.client(); await visitor.createRun(); await visitor.register();
  assert.equal((await visitor.request('/runs', { preset: 'normal', kind: 'visitor' })).status, 429);
  assert.equal((await visitor.request('/runs', { preset: 'empty-lab', kind: 'visitor' })).status, 403);
  assert.equal((await visitor.request('/runs', { preset: 'normal', kind: 'staff' })).status, 403);
  const first = visitor.runId;
  for (let n = 0; n < 4; n++) {
    const result = await visitor.command('reset'); assert.equal(result.status, 200);
    const next = result.body.outcome.details.replacementRunId;
    assert.notEqual(next, visitor.runId); visitor.runId = next; await visitor.register();
  }
  const denied = await visitor.command('reset'); assert.equal(denied.status, 429);
  assert.equal(denied.body.error.code, 'RUN_LIMIT_REACHED');
  assert.equal(lab.store.get('SELECT count(*) AS n FROM runs WHERE kind=? AND status=?', 'visitor', 'active')!.n, 1);
  assert.equal((await visitor.request(`/runs/${first}/snapshot`)).status, 200, 'Frozen original runs retain authorized reads.');
});

test('participant activity renews idle time, while the 24-hour visitor lifetime is absolute', async t => {
  let wall = Date.now();
  const lab = await harness({ now: () => wall, schedulerIntervalMs: 100000 }); t.after(() => lab.dispose());
  const idle = await lab.client(); await idle.createRun();
  wall += 59 * 60000; assert.equal((await idle.request(`/runs/${idle.runId}/presence`, {})).status, 200);
  wall += 59 * 60000; assert.equal((await idle.request(`/runs/${idle.runId}/presence`, {})).status, 200);
  wall += 60 * 60000; const expired = await idle.request(`/runs/${idle.runId}/snapshot`);
  assert.equal(expired.status, 403); assert.equal(expired.body.error.code, 'RUN_EXPIRED');
  const active = await lab.client(); await active.createRun();
  for (let n = 0; n < 28; n++) { wall += 50 * 60000; assert.equal((await active.request(`/runs/${active.runId}/presence`, {})).status, 200); }
  wall += 41 * 60000;
  assert.equal((await active.request(`/runs/${active.runId}/snapshot`)).status, 403, 'Activity cannot extend the total lifetime past 24 hours.');
});

test('generated work and an established SSE stream do not prevent the five-minute inactivity pause', async t => {
  let wall = Date.now();
  const lab = await harness({ now: () => wall, schedulerIntervalMs: 10 }); t.after(() => lab.dispose());
  const visitor = await lab.client(); await visitor.createRun(); await visitor.register(); await visitor.command('resume');
  const participantAt = lab.store.get('SELECT activity FROM runs WHERE id=?', visitor.runId)!.activity;
  const controller = new AbortController();
  const response = await fetch(`${lab.base}/api/v1/runs/${visitor.runId}/events?after=${(await visitor.snapshot()).cursor.sequence}`, { headers: { Cookie: visitor.cookie }, signal: controller.signal });
  t.after(() => controller.abort()); assert.equal(response.status, 200);
  for (let n = 0; n < 3; n++) { wall += 2 * 60000; await delay(150); }
  for (let n = 0; n < 150 && JSON.parse(lab.store.get('SELECT clock FROM runs WHERE id=?', visitor.runId)!.clock).state !== 'paused'; n++) await delay(20);
  const row = lab.store.get("SELECT activity,clock,(SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state FROM runs WHERE id=?", visitor.runId)!;
  assert.equal(row.activity, participantAt);
  assert.equal(JSON.parse(row.clock).state, 'paused'); assert.equal(JSON.parse(row.clock).reason, 'Paused for inactivity');
  assert.ok(JSON.parse(row.state).audit.some((a: any) => a.actorKind === 'simulator'), 'Generated activity must actually occur before this pause assertion.');
});

test('invitation expiry and read-only roles use wall time while simulation remains paused', async t => {
  let wall = Date.now();
  const lab = await harness({ now: () => wall, schedulerIntervalMs: 100000 }); t.after(() => lab.dispose());
  const owner = await lab.client(); await owner.staff(); const initial = await owner.createRun('normal', 'staff'); await owner.register();
  const invite = await owner.request(`/runs/${owner.runId}/invitations`, { role: 'observer' });
  assert.equal(invite.status, 201); wall += 15 * 60000;
  const observer = await lab.client();
  assert.equal((await observer.request('/invitations/redeem', { token: invite.body.token })).status, 422);
  const fresh = await owner.request(`/runs/${owner.runId}/invitations`, { role: 'observer' });
  const joined = await observer.request('/invitations/redeem', { token: fresh.body.token }); assert.equal(joined.status, 200); observer.runId = joined.body.runId;
  assert.equal((await observer.request('/invitations/redeem', { token: fresh.body.token })).status, 422, 'Invitations are single-use.');
  assert.equal((await observer.request(`/runs/${owner.runId}/snapshot`)).status, 200);
  assert.equal((await observer.request(`/runs/${owner.runId}/workstations`, { mode: 'gate', station: 'JFK' })).status, 403);
  assert.equal((await observer.request(`/runs/${owner.runId}/export`)).status, 403);
  const snap = await owner.snapshot(); assert.equal(snap.clock.state, 'paused'); assert.equal(snap.clock.simulationTime, initial.clock.simulationTime);
  const actorId = (await observer.request('/session')).body.actorId;
  assert.equal((await owner.request(`/runs/${owner.runId}/memberships/${actorId}`, undefined, { method: 'DELETE' })).status, 200);
  assert.equal((await observer.request(`/runs/${owner.runId}/snapshot`)).status, 403);
});
