import { test, expect } from '@playwright/test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { start, openGate, holdNextRequest, snapshot, invite, control, ready, password, MAIN } from './helpers';
import { hashStaffPassword } from '../../apps/service/src/auth';
import { startProcess } from '../system/process';
import { scannerHistorySchema, scannerRecoveryReplySchema } from '@airline/contracts/scanner';
import { decodePdf417 } from '../support/pdf417-decoder';

test('reset discards a held pass load and the old emulator cannot redirect into the replacement run', async ({ page: gate, browser }) => {
  await start(gate, true); await openGate(gate);
  const popup = gate.waitForEvent('popup');
  await gate.getByRole('button', { name: 'Open emulator', exact: true }).click();
  const emulator = await popup;
  await expect(emulator.getByText('Connected', { exact: true })).toBeVisible();
  const originalRunId = (await snapshot(gate)).runId;
  const second = await invite(gate, browser); await openGate(second.page);
  try {
    const held = await holdNextRequest(emulator, '**/scanner/pairings/*/passes/*');
    const load = emulator.getByRole('button', { name: /^Load pass for / }).first().click();
    await held.started;
    await gate.getByRole('button', { name: 'Run controls', exact: true }).click();
    await gate.getByRole('button', { name: 'Reset this demo', exact: true }).click();
    await gate.getByRole('button', { name: 'Confirm reset', exact: true }).click();
    await expect.poll(async () => (await snapshot(gate)).runId).not.toBe(originalRunId);
    await expect(emulator.getByRole('status').filter({ hasText: /replacement run/ })).toBeVisible();
    held.release(); await load;
    await expect(emulator.getByRole('img', { name: 'PDF417 for loaded boarding pass', exact: true })).toHaveCount(0);
    await expect(emulator.getByLabel('Loaded issuance', { exact: true })).toHaveCount(0);
    await expect(emulator.getByRole('button', { name: 'Scan loaded pass', exact: true })).toBeDisabled();
    expect(new URL(emulator.url()).searchParams.get('runId')).toBe(originalRunId);
    const replacement = await snapshot(gate);
    expect(replacement.state.passengerLegs.filter(p => p.boarded)).toHaveLength(0);
    await expect(second.page.getByRole('button', { name: 'Join replacement run', exact: true })).toBeVisible();
    expect((await snapshot(second.page)).runId).toBe(originalRunId);
    await second.page.getByRole('button', { name: 'Join replacement run', exact: true }).click();
    await expect.poll(async () => (await snapshot(second.page)).runId).toBe(replacement.runId);
    await control(gate, 'boarding-open'); await openGate(second.page); await ready(second.page);
    const newPopup = second.page.waitForEvent('popup');
    await second.page.getByRole('button', { name: 'Open emulator', exact: true }).click();
    const fresh = await newPopup;
    await expect(fresh.getByText('Connected', { exact: true })).toBeVisible();
    expect(new URL(fresh.url()).searchParams.get('runId')).toBe(replacement.runId);
    expect(new URL(fresh.url()).searchParams.get('pairingId')).not.toBe(new URL(emulator.url()).searchParams.get('pairingId'));
    await expect(fresh.getByRole('region', { name: 'Paired reader context' })).toContainText('Paused');
    await expect(fresh.getByLabel('Loaded issuance', { exact: true })).toHaveCount(0);
    await second.page.getByRole('button', { name: 'Arm reader', exact: true }).click();
    await expect(fresh.getByRole('region', { name: 'Paired reader context' })).toContainText('Armed');
    await expect(emulator.getByRole('button', { name: 'Scan loaded pass', exact: true })).toBeDisabled();
    expect(new URL(emulator.url()).searchParams.get('runId')).toBe(originalRunId);
  } finally { await second.context.close(); }
});

test('flight selection keeps the old pass in its original context until explicit binding, readiness and replacement', async ({ page: gate }) => {
  await start(gate); await control(gate, 'boarding-open'); await openGate(gate); await ready(gate);
  const popup = gate.waitForEvent('popup');
  await gate.getByRole('button', { name: 'Open emulator', exact: true }).click();
  const emulator = await popup;
  await expect(emulator.getByText('Connected', { exact: true })).toBeVisible();
  await gate.getByRole('button', { name: 'Arm reader', exact: true }).click();
  await emulator.getByRole('button', { name: /^Load pass for / }).first().click();
  const originalReference = await emulator.getByLabel('Loaded issuance', { exact: true }).textContent();
  const originalPayload = await emulator.getByLabel('Loaded decoded payload', { exact: true }).textContent();
  const s = await snapshot(gate), other = s.state.flights.find(f => f.id === 'leg-204-20261004')!;
  await gate.getByRole('button', { name: 'Home', exact: true }).click();
  await gate.getByRole('combobox', { name: 'Result type', exact: true }).selectOption('flight');
  await gate.getByRole('combobox', { name: 'Station', exact: true }).selectOption(other.departureStation);
  await gate.getByLabel('Departure date', { exact: true }).fill(other.departureLocalDate ?? other.originDate);
  await gate.getByRole('textbox', { name: 'Find a flight, PNR, or passenger' }).fill(other.displayFlight);
  const searched = gate.waitForResponse(response => response.url().includes('/search?'));
  await gate.getByRole('textbox', { name: 'Find a flight, PNR, or passenger' }).press('Enter');
  expect((await searched).ok()).toBe(true);
  await gate.getByRole('row').filter({ has: gate.getByText(other.displayFlight, { exact: true }) }).getByRole('button', { name: 'Gate', exact: true }).click();
  await expect(gate.getByRole('button', { name: `Bind reader to ${other.gate}`, exact: true })).toBeVisible();
  await expect(gate.getByRole('button', { name: 'Arm reader', exact: true })).toBeDisabled();
  await expect(emulator.getByRole('button', { name: 'Scan loaded pass', exact: true })).toBeDisabled();
  await expect(emulator.getByRole('region', { name: 'Paired reader context' })).toContainText('LAB102');
  await expect(emulator.getByLabel('Loaded issuance', { exact: true })).toHaveText(originalReference!);
  expect(await emulator.getByLabel('Loaded decoded payload', { exact: true }).textContent()).toBe(originalPayload);
  await gate.getByRole('button', { name: `Bind reader to ${other.gate}`, exact: true }).click();
  await control(gate, 'boarding-open'); await ready(gate, other.gate, other.id);
  await expect(gate.getByRole('button', { name: 'Arm reader', exact: true })).toBeDisabled();
  const replacement = gate.waitForEvent('popup');
  await gate.getByRole('button', { name: 'Replace emulator', exact: true }).click();
  const fresh = await replacement;
  await expect(fresh.getByText('Connected', { exact: true })).toBeVisible();
  await expect(fresh.getByRole('region', { name: 'Paired reader context' })).toContainText(other.displayFlight);
  await expect(fresh.getByRole('region', { name: 'Paired reader context' })).toContainText('Paused');
  await expect(fresh.getByLabel('Loaded issuance', { exact: true })).toHaveCount(0);
  await gate.getByRole('button', { name: 'Arm reader', exact: true }).click();
  await expect(fresh.getByRole('region', { name: 'Paired reader context' })).toContainText('Armed');
  await expect(emulator.getByLabel('Loaded issuance', { exact: true })).toHaveCount(0);
  const originalId = new URL(emulator.url()).searchParams.get('pairingId');
  const history = scannerHistorySchema.parse(await (await gate.request.get(`/api/v1/runs/${s.runId}/scanner/pairings/${originalId}/history`)).json());
  expect(history.current).toHaveLength(0);
});

test('closing Gate pauses device input and signout clears both reader tabs after fresh enrollment', async ({ page: gate }) => {
  await start(gate); await control(gate, 'boarding-open'); await openGate(gate); await ready(gate);
  const popup = gate.waitForEvent('popup');
  await gate.getByRole('button', { name: 'Open emulator', exact: true }).click();
  const emulator = await popup;
  await expect(emulator.getByText('Connected', { exact: true })).toBeVisible();
  await gate.getByRole('button', { name: 'Arm reader', exact: true }).click();
  await emulator.getByRole('button', { name: /^Load pass for / }).first().click();
  await expect(emulator.getByRole('button', { name: 'Scan loaded pass', exact: true })).toBeEnabled();
  const runId = (await snapshot(gate)).runId, oldPairing = new URL(emulator.url()).searchParams.get('pairingId');
  await gate.close();
  await expect(emulator.getByRole('region', { name: 'Paired reader context' })).toContainText('Gate offline');
  await expect(emulator.getByRole('button', { name: 'Scan loaded pass', exact: true })).toBeDisabled();
  const returned = await emulator.context().newPage(); await returned.goto('/'); await openGate(returned);
  const flight = (await snapshot(returned)).state.flights.find(f => f.id === MAIN)!;
  for (const name of ['Gate prepared', `Aircraft ${flight.aircraftId} acknowledged`, `Reader at ${flight.gate} acknowledged`]) {
    const box = returned.getByRole('checkbox', { name, exact: true, includeHidden: true });
    if (!(await box.isChecked())) await box.click();
    await expect(box).toBeChecked();
  }
  const newPopup = returned.waitForEvent('popup');
  await returned.getByRole('button', { name: 'Open emulator', exact: true }).click();
  const fresh = await newPopup;
  await expect(fresh.getByText('Connected', { exact: true })).toBeVisible();
  expect(new URL(fresh.url()).searchParams.get('pairingId')).not.toBe(oldPairing);
  await expect(fresh.getByRole('region', { name: 'Paired reader context' })).toContainText('Paused');
  await returned.getByRole('button', { name: 'Arm reader', exact: true }).click();
  await fresh.getByRole('button', { name: /^Load pass for / }).first().click();
  await expect(fresh.getByLabel('Loaded issuance', { exact: true })).toBeVisible();
  await returned.getByRole('button', { name: 'Sign out', exact: true }).click();
  for (const reader of [fresh, emulator]) {
    await expect(reader.getByLabel('Loaded issuance', { exact: true })).toHaveCount(0);
    await expect(reader.getByRole('table', { name: 'Paired flight roster' }).getByRole('row')).toHaveCount(1);
    await expect(reader.getByRole('button', { name: 'Scan loaded pass', exact: true })).toBeDisabled();
  }
  const denied = await fresh.request.get(`/api/v1/runs/${runId}/scanner/pairings/${oldPairing}/history`);
  expect([401, 403]).toContain(denied.status());
  expect(await denied.json()).not.toHaveProperty('current');
});

test.describe('controlled same-seat issuance fixture', () => {
  const origin = 'http://127.0.0.1:4393';
  test.use({ baseURL: origin });
  let service: Awaited<ReturnType<typeof startProcess>>;
  let directory: string;
  test.beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'airline-scanner-same-seat-browser-'));
    service = await startProcess(join(directory, 'operations.sqlite'), 4393, origin, {
      NODE_ENV: 'test', OPS_SCANNER_TEST_FIXTURE: 'same-seat-supersession',
      OPS_STAFF_PASSWORD_HASH: hashStaffPassword(password),
    });
  });
  test.afterAll(async () => { await service?.stop(); if (directory) await rm(directory, { recursive: true, force: true }); });

  test('a same-seat superseded pass remains frozen and rejects until the employee loads the current issuance', async ({ page: gate }, info) => {
    await start(gate, true); await control(gate, 'boarding-open'); await openGate(gate); await ready(gate);
    const popup = gate.waitForEvent('popup');
    await gate.getByRole('button', { name: 'Open emulator', exact: true }).click();
    const emulator = await popup;
    await expect(emulator.getByText('Connected', { exact: true })).toBeVisible();
    await gate.getByRole('button', { name: 'Arm reader', exact: true }).click();
    await emulator.getByRole('button', { name: 'Load pass for Avery Chen, seat 1C', exact: true }).click();
    const currentReference = await emulator.getByLabel('Loaded issuance', { exact: true }).textContent();
    const currentPayload = await emulator.getByLabel('Loaded decoded payload', { exact: true }).textContent();
    await emulator.getByText('Faults · facilitator controls', { exact: true }).click();
    await emulator.getByRole('button', { name: 'Load outdated pass', exact: true }).click();
    await expect(emulator.getByText('Newer pass available', { exact: true })).toBeVisible();
    await expect(emulator.getByLabel('Loaded seat', { exact: true })).toHaveText('1C');
    const originalReference = await emulator.getByLabel('Loaded issuance', { exact: true }).textContent();
    const originalPayload = await emulator.getByLabel('Loaded decoded payload', { exact: true }).textContent();
    expect(originalReference).not.toBe(currentReference);
    expect(originalPayload!.slice(0, 119)).toBe(currentPayload!.slice(0, 119));
    const image = await emulator.getByRole('img', { name: 'PDF417 for loaded boarding pass', exact: true }).getAttribute('src');
    expect(Buffer.from(await decodePdf417(Buffer.from(image!.split(',')[1]!, 'base64'))).toString('ascii')).toBe(originalPayload);
    const before = (await snapshot(gate)).state.passengerLegs.filter(p => p.flightLegId === MAIN && p.boarded).length;
    await emulator.getByRole('button', { name: 'Scan loaded pass', exact: true }).click();
    await expect(emulator.getByRole('status', { name: 'Scanner result' })).toContainText('DOCUMENT_OUTDATED');
    await expect(gate.getByRole('status', { name: 'Scanner result' })).toContainText('DOCUMENT_OUTDATED');
    expect((await snapshot(gate)).state.passengerLegs.filter(p => p.flightLegId === MAIN && p.boarded)).toHaveLength(before);
    const runId = (await snapshot(gate)).runId, pairingId = new URL(emulator.url()).searchParams.get('pairingId');
    const historyPath = `/api/v1/runs/${runId}/scanner/pairings/${pairingId}/history`;
    const old = scannerHistorySchema.parse(await (await gate.request.get(historyPath)).json()).current[0]!;
    expect(old.issuedPass?.documentRevision).toBe(1); expect(old.issuedPass?.passengerLegId).toBe('pax-005-leg-102');
    expect(old.issuedPass?.issuedReference).toBe(originalReference); expect(old.rawPayload).toBe(originalPayload);
    expect(old.receipt).toEqual(await (await gate.request.get(`/api/v1/runs/${runId}/operations/${old.operationId}`)).json());
    await emulator.getByRole('button', { name: 'Load latest', exact: true }).click();
    await expect(emulator.getByLabel('Loaded issuance', { exact: true })).toHaveText(currentReference!);
    await expect(emulator.getByLabel('Loaded seat', { exact: true })).toHaveText('1C');
    await emulator.getByRole('button', { name: 'Scan loaded pass', exact: true }).click();
    await expect(emulator.getByRole('status', { name: 'Scanner result' })).toContainText('Boarded');
    await expect(gate.getByRole('status', { name: 'Scanner result' })).toContainText('Boarded');
    expect((await snapshot(gate)).state.passengerLegs.filter(p => p.flightLegId === MAIN && p.boarded)).toHaveLength(before + 1);
    const accepted = scannerHistorySchema.parse(await (await gate.request.get(historyPath)).json()).current[0]!;
    expect(accepted.issuedPass?.documentRevision).toBe(2); expect(accepted.issuedPass?.issuedReference).toBe(currentReference);
    await info.attach('original-and-current-same-seat', { contentType: 'application/json', body: JSON.stringify({ rejected: old, boarded: accepted }) });
  });
});

test('grant loss clears reader data and discards a successful pass response held before revocation', async ({ page: owner, browser }) => {
  await start(owner, true);
  const second = await invite(owner, browser);
  try {
    const gate = second.page;
    await openGate(gate);
    const popup = gate.waitForEvent('popup');
    await gate.getByRole('button', { name: 'Open emulator', exact: true }).click();
    const emulator = await popup;
    await expect(emulator.getByText('Connected', { exact: true })).toBeVisible();
    const actorId = await gate.evaluate(async () => (await (await fetch('/api/v1/session')).json()).actorId);
    const runId = (await snapshot(owner)).runId;
    let release!: () => void, reached!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const started = new Promise<void>(resolve => { reached = resolve; });
    const delivered = emulator.waitForResponse(response => response.url().includes('/passes/') && response.status() === 200);
    await emulator.route('**/scanner/pairings/*/passes/*', async route => {
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      reached(); await held;
      await route.fulfill({ response });
    }, { times: 1 });
    await emulator.getByRole('button', { name: /^Load pass for / }).first().click();
    await started;
    const revoked = await owner.evaluate(async ({ runId, actorId }) => {
      const session = await (await fetch('/api/v1/session')).json();
      return (await fetch(`/api/v1/runs/${runId}/memberships/${actorId}`, { method: 'DELETE', headers: { 'X-CSRF-Token': session.csrfToken } })).status;
    }, { runId, actorId });
    expect(revoked).toBe(200);
    await expect(emulator.getByText('Connected', { exact: true })).toHaveCount(0);
    release();
    await (await delivered).finished();
    await emulator.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(emulator.getByRole('img', { name: 'PDF417 for loaded boarding pass', exact: true })).toHaveCount(0);
    await expect(emulator.getByLabel('Loaded issuance', { exact: true })).toHaveCount(0);
    await expect(emulator.getByRole('table', { name: 'Paired flight roster' }).getByRole('row')).toHaveCount(1);
    await expect(emulator.getByRole('button', { name: 'Scan loaded pass', exact: true })).toBeDisabled();
    const history = await emulator.request.get(`/api/v1/runs/${runId}/scanner/pairings/${new URL(emulator.url()).searchParams.get('pairingId')}/history`);
    expect(history.status()).toBe(403);
  } finally { await second.context.close(); }
});

test('pausing one desk preserves another paired reader and shared boarding does not invent a local scan result', async ({ page: owner, browser }) => {
  await start(owner, true); await control(owner, 'boarding-open'); await openGate(owner); await ready(owner);
  const popup = owner.waitForEvent('popup');
  await owner.getByRole('button', { name: 'Open emulator', exact: true }).click();
  const first = await popup;
  await expect(first.getByText('Connected', { exact: true })).toBeVisible();
  await owner.getByRole('button', { name: 'Arm reader', exact: true }).click();
  const second = await invite(owner, browser);
  try {
    const gate = second.page; await openGate(gate);
    const flight = (await snapshot(gate)).state.flights.find(f => f.id === MAIN)!;
    for (const name of ['Gate prepared', `Aircraft ${flight.aircraftId} acknowledged`, `Reader at ${flight.gate} acknowledged`]) {
      const box = gate.getByRole('checkbox', { name, exact: true, includeHidden: true });
      if (!(await box.isChecked())) await box.click();
      await expect(box).toBeChecked();
    }
    const nextPopup = gate.waitForEvent('popup');
    await gate.getByRole('button', { name: 'Open emulator', exact: true }).click();
    const emulator = await nextPopup;
    await expect(emulator.getByText('Connected', { exact: true })).toBeVisible();
    await gate.getByRole('button', { name: 'Arm reader', exact: true }).click();
    const row = emulator.getByRole('row').filter({ has: emulator.getByRole('cell', { name: 'Not boarded', exact: true }) })
      .filter({ has: emulator.getByRole('button', { name: /^Load pass for / }) }).first();
    const loadName = await row.getByRole('button').getAttribute('aria-label');
    await row.getByRole('button').click();
    await first.getByRole('button', { name: loadName!, exact: true }).click();
    const frozen = await first.getByLabel('Loaded decoded payload', { exact: true }).textContent();
    await owner.getByRole('button', { name: 'Pause reader', exact: true }).click();
    await expect(first.getByRole('button', { name: 'Scan loaded pass', exact: true })).toBeDisabled();
    await expect(emulator.getByRole('button', { name: 'Scan loaded pass', exact: true })).toBeEnabled();
    const before = (await snapshot(owner)).state.passengerLegs.filter(p => p.flightLegId === MAIN && p.boarded).length;
    await emulator.getByRole('button', { name: 'Scan loaded pass', exact: true }).click();
    await expect(emulator.getByRole('status', { name: 'Scanner result' })).toContainText('Boarded');
    await expect(gate.getByRole('status', { name: 'Scanner result' })).toContainText('Boarded');
    await expect.poll(async () => (await snapshot(owner)).state.passengerLegs.filter(p => p.flightLegId === MAIN && p.boarded).length).toBe(before + 1);
    await expect(first.getByText(/Live status · Accepted · Boarded/)).toBeVisible();
    expect(await first.getByLabel('Loaded decoded payload', { exact: true }).textContent()).toBe(frozen);
    await expect(first.getByRole('status', { name: 'Scanner result' })).toHaveCount(0);
    await expect(owner.getByRole('status', { name: 'Scanner result' })).toHaveCount(0);
    const firstId = new URL(first.url()).searchParams.get('pairingId'), secondId = new URL(emulator.url()).searchParams.get('pairingId');
    expect(firstId).not.toBe(secondId);
    const history = scannerHistorySchema.parse(await (await owner.request.get(`/api/v1/runs/${(await snapshot(owner)).runId}/scanner/pairings/${firstId}/history`)).json());
    expect(history.current).toHaveLength(0);
  } finally { await second.context.close(); }
});

test('a delayed older history recovery cannot replace a newer unknown presentation or its original envelope', async ({ page: gate }, info) => {
  await start(gate, true); await control(gate, 'boarding-open'); await openGate(gate); await ready(gate);
  const popup = gate.waitForEvent('popup');
  await gate.getByRole('button', { name: 'Open emulator', exact: true }).click();
  const emulator = await popup;
  await expect(emulator.getByText('Connected', { exact: true })).toBeVisible();
  await gate.getByRole('button', { name: 'Arm reader', exact: true }).click();
  const before = await snapshot(gate), pairingId = new URL(emulator.url()).searchParams.get('pairingId')!;
  const historyPath = `/api/v1/runs/${before.runId}/scanner/pairings/${pairingId}/history`;
  const boardedBefore = before.state.passengerLegs.filter(p => p.flightLegId === MAIN && p.boarded).length;
  await emulator.getByText('Faults · facilitator controls', { exact: true }).click();
  await emulator.getByRole('button', { name: 'Load wrong-flight pass', exact: true }).click();
  await emulator.getByRole('button', { name: 'Scan loaded pass', exact: true }).click();
  for (const reader of [gate, emulator]) await expect(reader.getByRole('status', { name: 'Scanner result' })).toContainText('WRONG_FLIGHT');
  const older = scannerHistorySchema.parse(await (await gate.request.get(historyPath)).json()).current[0]!;
  expect(older.status).toBe('rejected');
  expect((await snapshot(gate)).state.passengerLegs.filter(p => p.flightLegId === MAIN && p.boarded)).toHaveLength(boardedBefore);

  let release!: () => void, reached!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { reached = resolve; });
  let olderReply: unknown;
  const delivered = gate.waitForResponse(response => response.url().endsWith('/scanner/recover') && response.request().postDataJSON()?.scanId === older.scanId);
  await gate.route('**/scanner/recover', async route => {
    expect(route.request().postDataJSON()).toEqual({ pairingId, scanId: older.scanId, armId: older.armId, rawPayload: older.rawPayload });
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    olderReply = await response.json();
    const parsed = scannerRecoveryReplySchema.parse(olderReply);
    expect(parsed.admission).toBe('admitted');
    if (parsed.admission === 'admitted') expect(parsed.scan.scanId).toBe(older.scanId);
    reached(); await held;
    await route.fulfill({ response });
  }, { times: 1 });
  try {
    await gate.getByText('Current reader history · 1', { exact: true }).click();
    const olderRow = gate.locator(`details[data-scan-id="${older.scanId}"]`);
    await olderRow.locator('summary').first().click();
    await olderRow.getByRole('button', { name: `Recover original scan ${older.scanId.slice(0, 8)}`, exact: true }).click();
    await started;

    await emulator.getByRole('button', { name: 'Load pass for Avery Chen, seat 1C', exact: true }).click();
    await expect(emulator.getByRole('region', { name: 'Loaded boarding pass' })).toContainText('Avery Chen');
    await expect(emulator.getByLabel('Loaded issuance', { exact: true })).not.toHaveText(older.issuedPass!.issuedReference);
    const rawPayload = await emulator.getByLabel('Loaded decoded payload', { exact: true }).textContent();
    const issuedReference = await emulator.getByLabel('Loaded issuance', { exact: true }).textContent();
    await emulator.getByRole('button', { name: 'Hide next boarding reply', exact: true }).click();
    await emulator.getByRole('button', { name: 'Scan loaded pass', exact: true }).click();
    for (const reader of [gate, emulator]) await expect(reader.getByRole('status', { name: 'Scanner result' })).toContainText('Outcome unknown');
    const unknown = scannerHistorySchema.parse(await (await gate.request.get(historyPath)).json()).current.find(row => row.status === 'outcome-unknown')!;
    expect(unknown.scanId).not.toBe(older.scanId);
    expect(unknown.rawPayload).toBe(rawPayload);
    expect(unknown.issuedPass?.issuedReference).toBe(issuedReference);
    expect(unknown.receipt).toBeNull();
    const originalReceipt = await (await gate.request.get(`/api/v1/runs/${before.runId}/operations/${unknown.operationId}`)).json();
    expect(originalReceipt.outcome.status).toBe('committed');
    expect((await snapshot(gate)).state.passengerLegs.filter(p => p.flightLegId === MAIN && p.boarded)).toHaveLength(boardedBefore + 1);
    const heldProof = info.outputPath('held-older-and-newer-unknown.json');
    await writeFile(heldProof, JSON.stringify({ older, olderReply, unknown, originalReceipt }, null, 2));
    await info.attach('held-older-and-newer-unknown', { contentType: 'application/json', path: heldProof });

    release(); await (await delivered).finished();
    await gate.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    for (const reader of [gate, emulator]) {
      const result = reader.getByRole('status', { name: 'Scanner result' });
      await expect(result).toContainText('Outcome unknown');
      await expect(result).toHaveAttribute('data-scan-id', unknown.scanId);
      await expect(result.getByRole('button', { name: 'Recover original scan', exact: true })).toBeEnabled();
    }
    await expect(emulator.getByLabel('Loaded issuance', { exact: true })).toHaveText(issuedReference!);
    await expect(emulator.getByLabel('Loaded decoded payload', { exact: true })).toHaveText(rawPayload!);
    await expect(emulator.getByRole('button', { name: 'Scan loaded pass', exact: true })).toBeDisabled();
    const recoveredResponse = gate.waitForResponse(response => response.url().endsWith('/scanner/recover') && response.request().postDataJSON()?.scanId === unknown.scanId);
    await gate.getByRole('status', { name: 'Scanner result' }).getByRole('button', { name: 'Recover original scan', exact: true }).click();
    const response = await recoveredResponse;
    expect(response.request().postDataJSON()).toEqual({ pairingId, scanId: unknown.scanId, armId: unknown.armId, rawPayload });
    const recovered = scannerRecoveryReplySchema.parse(await response.json());
    expect(recovered.admission).toBe('admitted');
    if (recovered.admission === 'admitted') {
      expect(recovered.scan.status).toBe('boarded');
      expect(recovered.scan.operationId).toBe(unknown.operationId);
      expect(recovered.scan.receipt).toEqual(originalReceipt);
    }
    for (const reader of [gate, emulator]) {
      const result = reader.getByRole('status', { name: 'Scanner result' });
      await expect(result).toContainText('Boarded');
      await expect(result).toHaveAttribute('data-scan-id', unknown.scanId);
      await expect(result).toHaveAttribute('data-operation-id', unknown.operationId!);
    }
    const replay = await gate.evaluate(async ({ runId, envelope }) => {
      const session = await (await fetch('/api/v1/session')).json();
      return (await fetch(`/api/v1/runs/${runId}/scanner/recover`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': session.csrfToken }, body: JSON.stringify(envelope) })).json();
    }, { runId: before.runId, envelope: { pairingId, scanId: unknown.scanId, armId: unknown.armId, rawPayload } });
    const replayed = scannerRecoveryReplySchema.parse(replay);
    expect(replayed).toEqual(recovered);
    expect((await snapshot(gate)).state.passengerLegs.filter(p => p.flightLegId === MAIN && p.boarded)).toHaveLength(boardedBefore + 1);
    const recoveryProof = info.outputPath('original-recovery-and-replay.json');
    await writeFile(recoveryProof, JSON.stringify({ recovered, replayed }, null, 2));
    await info.attach('original-recovery-and-replay', { contentType: 'application/json', path: recoveryProof });
  } finally { release(); }
});
