import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { harness, type LabClient, storedState } from './helpers.ts';

interface Frame { event: string; id?: string; data: any }
async function stream(client: LabClient, after: number, workstationId = client.workstationId) {
  const controller = new AbortController();
  const response = await fetch(`${client.base}/api/v1/runs/${client.runId}/events?after=${after}&workstationId=${workstationId}`, { headers: { Cookie: client.cookie }, signal: controller.signal });
  assert.equal(response.status, 200);
  const frames: Frame[] = [];
  let ended = false;
  const read = (async () => {
    const reader = response.body!.getReader();
    let buffer = '';
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += new TextDecoder().decode(chunk.value, { stream: true });
        let end: number;
        while ((end = buffer.indexOf('\n\n')) !== -1) {
          const text = buffer.slice(0, end); buffer = buffer.slice(end + 2);
          const rows = text.split('\n');
          const event = rows.find(row => row.startsWith('event:'))?.slice(6).trim();
          if (event) frames.push({ event, id: rows.find(row => row.startsWith('id:'))?.slice(3).trim(), data: JSON.parse(rows.filter(row => row.startsWith('data:')).map(row => row.slice(5).trim()).join('\n')) });
        }
      }
    } catch (error) { if (!controller.signal.aborted) throw error; }
    finally { ended = true; reader.releaseLock(); }
  })();
  return { frames, ended: () => ended, close: async () => { controller.abort(); await read; } };
}
async function until(check: () => boolean, message: string) {
  for (let n = 0; n < 100; n++) { if (check()) return; await delay(20); }
  assert.ok(check(), message);
}
async function shared() {
  const lab = await harness();
  const lobby = await lab.client(); await lobby.staff(); await lobby.createRun('normal', 'staff'); await lobby.register();
  const gate = await lab.client();
  const invitation = await lobby.request(`/runs/${lobby.runId}/invitations`, { role: 'airport-agent' });
  const joined = await gate.request('/invitations/redeem', { token: invitation.body.token });
  assert.equal(joined.status, 200); gate.runId = joined.body.runId; await gate.register('gate');
  return { lab, lobby, gate };
}

test('lost successful HTTP reply recovers the original receipt without another assignment', async t => {
  const { lab, lobby } = await shared(); t.after(() => lab.dispose());
  const state = (await lobby.snapshot()).state;
  const envelope = { operationId: randomUUID(), command: 'assignSeat', workstationId: lobby.workstationId, expected: { passengerLegRevision: state.passengerLegs.find(p => p.id === 'pax-001-leg-102')!.revision, targetSeatRevision: state.seats.find(s => s.flightLegId === 'leg-102-20261004' && s.label === '20A')!.revision }, payload: { passengerLegId: 'pax-001-leg-102', seat: '20A' } };
  assert.equal((await lobby.command('loseNextReply', { workstationId: lobby.workstationId })).status, 200);
  await assert.rejects(lobby.request(`/runs/${lobby.runId}/commands`, envelope), /fetch failed|terminated|socket/i);
  const lookup = await lobby.request(`/runs/${lobby.runId}/operations/${envelope.operationId}`);
  assert.equal(lookup.status, 200); assert.equal(lookup.body.outcome.status, 'committed');
  const retried = await lobby.request(`/runs/${lobby.runId}/commands`, envelope);
  assert.deepEqual(retried.body, lookup.body);
  const altered = await lobby.request(`/runs/${lobby.runId}/commands`, { ...envelope, payload: { ...envelope.payload, seat: '20B' } });
  assert.equal(altered.status, 409); assert.equal(altered.body.error.code, 'OPERATION_ID_REUSED');
  const stored = storedState(lab.databasePath, lobby.runId);
  assert.equal(stored.passengerLegs.find(p => p.id === 'pax-001-leg-102')!.seat, '20A');
  assert.equal(stored.audit.filter(a => a.operationId === envelope.operationId).length, 1);
});

test('durable replay closes the snapshot registration race and tails full transactions in order', async t => {
  const { lab, lobby, gate } = await shared(); t.after(() => lab.dispose());
  const before = await gate.snapshot();
  const assignment = await lobby.seat('pax-001-leg-102', '20A'); assert.equal(assignment.status, 200);
  const live = await stream(gate, before.cursor.sequence); t.after(() => live.close());
  await until(() => live.frames.some(f => f.data.operationId === assignment.body.operationId), 'Commit between snapshot and stream must replay.');
  const acceptance = await lobby.accept('pax-001-leg-102'); assert.equal(acceptance.status, 200);
  await until(() => live.frames.some(f => f.data.operationId === acceptance.body.operationId), 'New commit must tail after replay.');
  const transactions = live.frames.filter(f => f.event === 'transaction');
  assert.deepEqual(transactions.map(f => f.data.sequence), transactions.map((_, n) => before.cursor.sequence + n + 1));
  assert.equal(transactions.filter(f => f.data.operationId === assignment.body.operationId).length, 1);
  assert.equal(transactions.filter(f => f.data.operationId === acceptance.body.operationId).length, 1);
  const event = transactions.find(f => f.data.operationId === acceptance.body.operationId)!;
  assert.ok(event.data.changes.updates.some((u: any) => u.collection === 'passengerLegs' && u.entity.accepted));
  assert.ok(event.data.changes.updates.some((u: any) => u.collection === 'boardingDocuments' && u.entity.token.startsWith('SIM:')));
});

test('five-second workstation lag affects delivery while committed receipts and other desks stay current', async t => {
  let wall = Date.now();
  const lab = await harness({ now: () => wall }); t.after(() => lab.dispose());
  const lobby = await lab.client(); await lobby.staff(); await lobby.createRun('normal', 'staff'); await lobby.register();
  const gate = await lab.client();
  const invite = await lobby.request(`/runs/${lobby.runId}/invitations`, { role: 'airport-agent' });
  const joined = await gate.request('/invitations/redeem', { token: invite.body.token }); gate.runId = joined.body.runId; await gate.register('gate');
  const before = await gate.snapshot();
  const lagged = await stream(gate, before.cursor.sequence); t.after(() => lagged.close());
  const current = await stream(lobby, before.cursor.sequence); t.after(() => current.close());
  assert.equal((await lobby.command('delayLiveDelivery', { workstationId: gate.workstationId, delayMs: 5000 })).status, 200);
  const assigned = await lobby.seat('pax-001-leg-102', '20A'); assert.equal(assigned.body.outcome.status, 'committed');
  await until(() => current.frames.some(f => f.data.operationId === assigned.body.operationId), 'Undelayed workstation must receive commit.');
  assert.equal(lagged.frames.filter(f => f.event === 'transaction').length, 0);
  assert.ok(lagged.frames.some(f => f.event === 'delivery.status' && f.data.delayMs === 5000 && f.data.headSequence >= assigned.body.committedCursor.sequence), 'The lagged desk must know it is behind without advancing its applied cursor.');
  assert.equal((await gate.snapshot()).state.passengerLegs.find(p => p.id === 'pax-001-leg-102')!.seat, '20A');
  wall += 5001;
  await until(() => lagged.frames.some(f => f.data.operationId === assigned.body.operationId), 'Elapsed wall delay must replay retained facts.');
  assert.deepEqual(lagged.frames.filter(f => f.event === 'transaction').map(f => f.data.sequence), current.frames.filter(f => f.event === 'transaction').map(f => f.data.sequence));
  assert.equal((await lobby.command('delayLiveDelivery', { workstationId: gate.workstationId, delayMs: 0 })).status, 200);
});

test('expired delivery history requires a fresh snapshot while receipts remain available', async t => {
  const { lab, lobby, gate } = await shared(); t.after(() => lab.dispose());
  const old = await gate.snapshot();
  const assigned = await lobby.seat('pax-001-leg-102', '20A');
  assert.equal((await lobby.command('expireHistory')).status, 200);
  const stale = await stream(gate, old.cursor.sequence); t.after(() => stale.close());
  await until(() => stale.frames.some(f => f.event === 'resync.required') && stale.ended(), 'Expired cursor must receive resync.required then close.');
  const refreshed = await gate.snapshot();
  assert.equal(refreshed.state.passengerLegs.find(p => p.id === 'pax-001-leg-102')!.seat, '20A');
  assert.equal((await lobby.request(`/runs/${lobby.runId}/operations/${assigned.body.operationId}`)).body.outcome.status, 'committed');
  const resumed = await stream(gate, refreshed.cursor.sequence); t.after(() => resumed.close());
  const accepted = await lobby.accept('pax-001-leg-102');
  await until(() => resumed.frames.some(f => f.data.operationId === accepted.body.operationId), 'Fresh snapshot must admit ordered future transactions.');
  assert.equal(resumed.frames.find(f => f.event === 'transaction')!.data.sequence, refreshed.cursor.sequence + 1);
});
