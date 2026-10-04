import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { counts, harness, storedState, type LabClient } from './helpers.ts';

const MAIN = 'leg-102-20261004';
const MAYA = 'pax-001-leg-102';
const NOAH = 'pax-002-leg-102';
const ok = (result: any) => assert.equal(result.body?.outcome?.status ?? result.outcome?.status, 'committed', JSON.stringify(result.body ?? result));
async function share(owner: LabClient, client: LabClient, role = 'airport-agent') {
  const invite = await owner.request(`/runs/${owner.runId}/invitations`, { role });
  const joined = await client.request('/invitations/redeem', { token: invite.body.token });
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  client.runId = owner.runId;
  return invite.body.token;
}
async function gateReady(client: LabClient) {
  await client.register('gate');
  await client.ready(MAIN);
  const snapshot = await client.snapshot();
  ok(await client.command('startBoarding', { flightLegId: MAIN, readerId: client.readerId }, { flightRevision: snapshot.state.flights.find(f => f.id === MAIN)!.revision }));
}
async function awaitOutput(client: LabClient, state: string) {
  for (let n = 0; n < 80; n++) {
    const snapshot = await client.snapshot();
    if (snapshot.state.printJobs.some(j => j.state === state)) return snapshot;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('Virtual output did not settle in wall time: ' + state);
}

test('concurrent desks assign one seat, retain the durable original receipt, and reject altered identity reuse', async () => {
  const service = await harness();
  try {
    const a = await service.client(); await a.staff(); await a.createRun('normal', 'staff'); await a.register();
    const b = await service.client(); await share(a, b); await b.register();
    const original = await a.snapshot();
    const seat = original.state.seats.find(s => s.flightLegId === MAIN && s.label === '20A')!;
    const envelopes = [a, b].map((client, index) => ({ operationId: randomUUID(), command: 'assignSeat', workstationId: client.workstationId, expected: { passengerLegRevision: 1, targetSeatRevision: seat.revision }, payload: { passengerLegId: index === 0 ? MAYA : NOAH, seat: '20A' } }));
    const results = await Promise.all([a.request(`/runs/${a.runId}/commands`, envelopes[0]), b.request(`/runs/${b.runId}/commands`, envelopes[1])]);
    assert.equal(results.filter(r => r.body.outcome.status === 'committed').length, 1);
    assert.equal(results.filter(r => r.body.outcome.code === 'STALE_CONTEXT').length, 1);
    const winner = results[0]!.body.outcome.status === 'committed' ? 0 : 1;
    const client = winner === 0 ? a : b;
    const stored = storedState(service.databasePath, a.runId);
    assert.equal(stored.passengerLegs.filter(p => p.flightLegId === MAIN && p.seat === '20A').length, 1);
    const retried = await client.request(`/runs/${client.runId}/commands`, envelopes[winner]);
    assert.deepEqual(retried.body, results[winner]!.body);
    const altered = structuredClone(envelopes[winner]!); altered.payload.seat = '20B';
    const identityReuse = await client.request(`/runs/${client.runId}/commands`, altered);
    assert.equal(identityReuse.status, 409);
    assert.equal(identityReuse.body.error?.code ?? identityReuse.body.code, 'OPERATION_ID_REUSED');
    const snapshot = await a.snapshot();
    const other = snapshot.state.passengerLegs.find(p => p.id === (winner === 0 ? NOAH : MAYA))!;
    assert.equal(other.seat, null);
  } finally { await service.dispose(); }
});

test('failed virtual output and reprint keep acceptance and credential identity while paused', async () => {
  const service = await harness();
  try {
    const lobby = await service.client(); await lobby.createRun('core-recovery'); await lobby.register();
    ok(await lobby.seat(MAYA, '20A')); ok(await lobby.accept(MAYA));
    let snapshot = await lobby.snapshot();
    const document = snapshot.state.boardingDocuments.find(d => d.passengerLegId === MAYA)!;
    ok(await lobby.command('printDocument', { documentId: document.id, documentKind: 'pass', deviceId: 'lobby-pass-1' }, { documentRevision: document.revision }));
    snapshot = await awaitOutput(lobby, 'failed');
    assert.equal(snapshot.clock.state, 'paused');
    assert.equal(Date.parse(snapshot.clock.simulationTime), Date.parse('2026-10-04T17:15:00Z'));
    assert.equal(snapshot.state.passengerLegs.find(p => p.id === MAYA)!.accepted, true);
    assert.equal(snapshot.state.boardingDocuments.find(d => d.id === document.id)!.revision, document.revision);
    ok(await lobby.command('reprintDocument', { documentId: document.id, documentKind: 'pass', deviceId: 'lobby-pass-1' }, { documentRevision: document.revision }));
    snapshot = await awaitOutput(lobby, 'succeeded');
    assert.equal(snapshot.state.passengerLegs.find(p => p.id === MAYA)!.accepted, true);
    assert.equal(snapshot.state.boardingDocuments.find(d => d.id === document.id)!.token, document.token);
    assert.equal(snapshot.state.printJobs.filter(j => j.documentId === document.id).length, 2);
    assert.equal(snapshot.state.audit.filter(a => a.command === 'checkIn' && a.outcome.status === 'committed').length, 1);
    assert.equal((await lobby.command('completePrintJob', { printJobId: snapshot.state.printJobs[0]!.id, success: true }, { printJobRevision: 1 })).status, 403);
  } finally { await service.dispose(); }
});

test('current-seat pass, duplicate scan, wrong-flight scan, and retained occupied seats use current records', async () => {
  const service = await harness();
  try {
    const client = await service.client(); await client.createRun(); await client.register();
    ok(await client.seat(MAYA, '20A')); ok(await client.accept(MAYA));
    const old = (await client.snapshot()).state.boardingDocuments.find(d => d.passengerLegId === MAYA)!;
    ok(await client.seat(MAYA, '20B'));
    ok(await client.advance(MAIN, 'boarding-open'));
    await gateReady(client);
    assert.equal((await client.scan(MAIN, old.token)).body.outcome.code, 'DOCUMENT_OUTDATED');
    const snapshot = await client.snapshot();
    const current = snapshot.state.boardingDocuments.find(d => d.passengerLegId === MAYA)!;
    const requestId = randomUUID();
    const first = await client.scan(MAIN, current.token, requestId); ok(first);
    const receipt = await client.request(`/runs/${client.runId}/operations/${requestId}`);
    assert.deepEqual(receipt.body, first.body);
    assert.equal((await client.scan(MAIN, current.token)).body.outcome.code, 'ALREADY_BOARDED');
    const other = snapshot.state.boardingDocuments.find(d => snapshot.state.passengerLegs.find(p => p.id === d.passengerLegId)?.flightLegId === 'leg-204-20261004')!;
    assert.equal((await client.scan(MAIN, other.token)).body.outcome.code, 'WRONG_FLIGHT');
    const final = storedState(service.databasePath, client.runId);
    assert.equal(final.passengerLegs.find(p => p.id === MAYA)!.seat, '20B');
    assert.equal(final.seats.find(s => s.flightLegId === MAIN && s.label === '20A')!.passengerLegId, null);
    assert.equal(final.seats.find(s => s.flightLegId === MAIN && s.label === '20B')!.passengerLegId, MAYA);
    assert.equal(final.passengerLegs.filter(p => p.id === MAYA && p.boarded).length, 1);
  } finally { await service.dispose(); }
});

test('core gate delay invalidates readiness and requires explicit reader rebind before resumed boarding', async () => {
  const service = await harness();
  try {
    const client = await service.client(); await client.createRun('core-recovery'); await client.register();
    ok(await client.seat(MAYA, '20A')); ok(await client.accept(MAYA));
    ok(await client.advance(MAIN, 'boarding-open')); await gateReady(client);
    // Step through operational beats rather than bypassing the due scenario program.
    for (let n = 0; n < 100; n++) {
      if ((await client.snapshot()).state.flights.find(f => f.id === MAIN)!.gate === 'B18') break;
      let receipt = (await client.command('step')).body;
      while (receipt.outcome.status === 'pending') receipt = (await client.request(`/runs/${client.runId}/operations/${receipt.operationId}`)).body;
      ok(receipt);
    }
    let snapshot = await client.snapshot();
    const flight = snapshot.state.flights.find(f => f.id === MAIN)!;
    assert.equal(flight.gate, 'B18');
    assert.equal(flight.estimatedDeparture, '2026-10-04T18:15:00.000Z');
    assert.equal(flight.originDate, '2026-10-04');
    assert.equal(flight.mode, 'paused');
    assert.equal(snapshot.state.devices.find(d => d.id === client.readerId)!.gate, 'B12');
    assert.ok(snapshot.state.readiness.filter(r => r.flightLegId === MAIN).every(r => !r.readerAcknowledged && !r.gatePrepared));
    const token = snapshot.state.boardingDocuments.find(d => d.passengerLegId === MAYA)!.token;
    assert.equal((await client.scan(MAIN, token)).body.outcome.status, 'rejected');
    await client.ready(MAIN);
    ok(await client.advance(MAIN, 'boarding-open'));
    snapshot = await client.snapshot();
    ok(await client.command('startBoarding', { flightLegId: MAIN, readerId: client.readerId }, { flightRevision: snapshot.state.flights.find(f => f.id === MAIN)!.revision }));
    ok(await client.scan(MAIN, token));
    assert.equal((await client.snapshot()).state.devices.find(d => d.id === client.readerId)!.gate, 'B18');
  } finally { await service.dispose(); }
});
