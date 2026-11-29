import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { snapshotSchema } from '@airline/contracts';
import { harness } from './helpers.ts';

test('two outstanding HTTP previews retain exact distinct passenger, reservation, ticket and bag identities', async t => {
  const lab = await harness({ schedulerIntervalMs: 100000 });
  t.after(() => lab.dispose());
  const owner = await lab.client();
  await owner.staff(); await owner.createRun('empty-lab', 'staff'); await owner.register();
  const input = {
    flightNumber: '410', departureStation: 'JFK', arrivalStation: 'BOS',
    departureLocalDate: '2026-10-04', departureLocalTime: '15:00',
    durationMinutes: 75, gate: 'B20', layoutId: 'demo-narrowbody-120', profile: 'small',
  };
  const previews = await Promise.all([
    owner.request(`/runs/${owner.runId}/flights/preview`, input),
    owner.request(`/runs/${owner.runId}/flights/preview`, { ...input, flightNumber: '411', gate: 'B21' }),
  ]);
  assert.ok(previews.every(result => result.status === 201));
  assert.equal((await owner.snapshot()).state.flights.length, 0, 'Neither preview mutates the operation.');
  const envelopes = previews.map(result => ({
    operationId: randomUUID(), command: 'addFlight', workstationId: owner.workstationId,
    expected: {}, payload: { previewId: result.body.previewId },
  }));
  const receipts = [];
  for (const envelope of envelopes) {
    const result = await owner.request(`/runs/${owner.runId}/commands`, envelope);
    assert.equal(result.status, 200); assert.equal(result.body.outcome.status, 'committed');
    receipts.push(result.body);
  }
  const result = snapshotSchema.parse(await owner.snapshot());
  for (const collection of ['flights', 'reservations', 'passengers', 'segments', 'coupons', 'passengerLegs', 'boardingDocuments', 'bags', 'seats'] as const)
    assert.deepEqual(result.state[collection], previews.flatMap(preview => preview.body.records[collection]), `Commit preserves reviewed ${collection}.`);
  assert.equal(result.state.bags.length, 12);
  assert.equal(new Set(result.state.bags.map(bag => bag.licensePlate)).size, 12);
  assert.equal(new Set(result.state.reservations.map(pnr => pnr.locator)).size, 18);
  assert.equal(new Set(result.state.coupons.map(coupon => coupon.displayTicketNumber)).size, 36);
  assert.ok(previews.every(preview => preview.body.versions.generatorVersion === 'curated-lab-add-flight-v3'));
  assert.equal(result.state.versions.generatorVersion, 'curated-lab-seed-v2', 'The initial fixture version remains historical provenance.');
  assert.deepEqual((await owner.request(`/runs/${owner.runId}/commands`, envelopes[0])).body, receipts[0]);
  assert.equal((await owner.snapshot()).state.flights.length, 2, 'Identical retry does not create a third operation.');

  // A later employee bag must use its own display namespace while preserving the previews.
  const passenger = result.state.passengerLegs[6]!;
  assert.equal((await owner.accept(passenger.id)).status, 200);
  const current = await owner.snapshot();
  const accepted = current.state.passengerLegs.find(p => p.id === passenger.id)!;
  const bag = await owner.command('acceptBag', { passengerLegId: accepted.id, weightKg: 18, deviceId: 'lobby-tag-1' }, { passengerLegRevision: accepted.revision });
  assert.equal(bag.status, 200, JSON.stringify(bag.body.outcome));
  const final = await owner.snapshot();
  assert.equal(final.state.bags.length, 13);
  assert.equal(new Set(final.state.bags.map(record => record.licensePlate)).size, 13);
});
