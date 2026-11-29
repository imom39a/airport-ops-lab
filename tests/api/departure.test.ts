import test from 'node:test';
import assert from 'node:assert/strict';
import { counts, harness, storedState } from './helpers.ts';

const MAIN = 'leg-102-20261004';
const MAYA = 'pax-001-leg-102';
const NOAH = 'pax-002-leg-102';
const LINA = 'pax-003-leg-102';
const OWEN = 'pax-004-leg-102';
function committed(result: any) { assert.equal(result.body?.outcome?.status ?? result.outcome?.status, 'committed', JSON.stringify(result.body ?? result)); }

test('private Home projection, typed search, reload, and cross-run rejection use the durable operation', async () => {
  const service = await harness();
  try {
    const a = await service.client();
    const snapshot = await a.createRun();
    assert.equal(snapshot.clock.state, 'paused');
    assert.deepEqual(counts(snapshot), { booked: 96, seats: 80, accepted: 56, boarded: 0, bags: 48, loaded: 0 });
    assert.equal(snapshot.state.passengers.length, 132);
    assert.equal(snapshot.state.reservations.length, 66);
    assert.equal(snapshot.state.coupons.length, 132);
    assert.equal(snapshot.state.boardingDocuments.length, 68);
    assert.equal(snapshot.state.seats.length, 360);
    await a.register();
    for (const query of ['LAB102', '102', 'D8RS5C', 'Rios']) {
      const result = await a.request(`/runs/${a.runId}/search?q=${query}&station=JFK&date=2026-10-04`);
      assert.equal(result.status, 200);
      assert.ok(JSON.stringify(result.body).includes(query === '102' ? 'LAB102' : query), JSON.stringify(result.body));
    }
    assert.deepEqual(counts(await a.snapshot()), counts(snapshot));
    assert.equal(storedState(service.databasePath, a.runId).passengers.length, 132);
    const b = await service.client();
    for (const path of ['snapshot', 'search?q=D8RS5C']) assert.equal((await b.request(`/runs/${a.runId}/${path}`)).status, 403);
    const bRun = await b.createRun();
    assert.notEqual(bRun.runId, a.runId);
    assert.notEqual(bRun.state.boardingDocuments[0]!.token, snapshot.state.boardingDocuments[0]!.token);
  } finally { await service.dispose(); }
});

test('two real workstations complete the domestic departure with exact reconciled records', { timeout: 45000 }, async () => {
  const service = await harness();
  try {
    const lobby = await service.client();
    await lobby.staff();
    await lobby.createRun('normal', 'staff');
    await lobby.register('lobby');
    const invite = await lobby.request(`/runs/${lobby.runId}/invitations`, { role: 'airport-agent' });
    assert.ok(invite.status === 200 || invite.status === 201, JSON.stringify(invite.body));
    const gate = await service.client();
    const joined = await gate.request('/invitations/redeem', { token: invite.body.token });
    assert.ok(joined.status === 200 || joined.status === 201, JSON.stringify(joined.body));
    gate.runId = lobby.runId;
    await gate.register('gate');

    committed(await lobby.seat(MAYA, '20A'));
    committed(await lobby.seat(NOAH, '20B'));
    committed(await lobby.accept(MAYA));
    committed(await lobby.accept(NOAH));
    assert.equal((await lobby.accept(LINA)).body.outcome.code, 'ELIGIBILITY_HOLD');
    committed(await lobby.accept(OWEN));
    let snapshot = await lobby.snapshot();
    const lina = snapshot.state.passengerLegs.find(p => p.id === LINA)!;
    committed(await lobby.command('resolveHold', { passengerLegId: LINA, reason: 'Synthetic eligibility review completed for this demo.' }, { passengerLegRevision: lina.revision }));
    committed(await lobby.accept(LINA));

    for (const passengerLegId of [MAYA, NOAH]) {
      snapshot = await lobby.snapshot();
      const passenger = snapshot.state.passengerLegs.find(p => p.id === passengerLegId)!;
      committed(await lobby.command('acceptBag', { passengerLegId, weightKg: 18, deviceId: 'lobby-tag-1' }, { passengerLegRevision: passenger.revision }));
    }
    for (const passengerLegId of [MAYA, NOAH, LINA]) {
      snapshot = await lobby.snapshot();
      const document = snapshot.state.boardingDocuments.find(d => d.passengerLegId === passengerLegId)!;
      committed(await lobby.command('printDocument', { documentId: document.id, documentKind: 'pass', deviceId: 'lobby-pass-1' }, { documentRevision: document.revision }));
    }
    committed(await lobby.advance(MAIN, 'boarding-open'));
    assert.equal(counts(await gate.snapshot()).accepted, 96);
    await gate.ready(MAIN);
    snapshot = await gate.snapshot();
    committed(await gate.command('startBoarding', { flightLegId: MAIN, readerId: gate.readerId }, { flightRevision: snapshot.state.flights.find(f => f.id === MAIN)!.revision }));
    for (const passengerLegId of [MAYA, NOAH, LINA]) {
      snapshot = await gate.snapshot();
      committed(await gate.scan(MAIN, snapshot.state.boardingDocuments.find(d => d.passengerLegId === passengerLegId)!.token));
    }
    snapshot = await gate.snapshot();
    const mayaToken = snapshot.state.boardingDocuments.find(d => d.passengerLegId === MAYA)!.token;
    assert.equal((await gate.scan(MAIN, mayaToken)).body.outcome.code, 'ALREADY_BOARDED');
    const otherToken = snapshot.state.boardingDocuments.find(d => snapshot.state.passengerLegs.find(p => p.id === d.passengerLegId)?.flightLegId === 'leg-204-20261004')!.token;
    assert.equal((await gate.scan(MAIN, otherToken)).body.outcome.code, 'WRONG_FLIGHT');

    committed(await lobby.advance(MAIN, 'boarding-close'));
    snapshot = await gate.snapshot();
    assert.deepEqual(counts(snapshot), { booked: 96, seats: 96, accepted: 96, boarded: 96, bags: 50, loaded: 50 });
    committed(await gate.command('pauseBoarding', { flightLegId: MAIN }, { flightRevision: snapshot.state.flights.find(f => f.id === MAIN)!.revision }));
    snapshot = await gate.snapshot();
    committed(await gate.command('closeoutFlight', { flightLegId: MAIN, readerId: gate.readerId }, { flightRevision: snapshot.state.flights.find(f => f.id === MAIN)!.revision }));
    snapshot = await lobby.snapshot();
    assert.equal(snapshot.state.flights.find(f => f.id === MAIN)!.mode, 'closed');
    assert.equal(snapshot.state.reservations.length, 66);
    assert.ok(snapshot.state.coupons.every(c => c.status === 'usable'));
    const stored = storedState(service.databasePath, lobby.runId);
    assert.equal(stored.passengerLegs.filter(p => p.flightLegId === MAIN && p.boarded).length, 96);
    assert.equal(new Set(stored.passengerLegs.filter(p => p.flightLegId === MAIN).map(p => p.seat)).size, 96);
    assert.equal(stored.bags.filter(b => b.loaded && stored.passengerLegs.find(p => p.id === b.passengerLegId)?.flightLegId === MAIN).length, 50);
  } finally { await service.dispose(); }
});
