import { test, expect, type Request, type Page } from '@playwright/test';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { start, openGate, holdNextRequest, snapshot, invite, control, ready, password, MAIN, openPnr, seat, scan } from './helpers';
import { hashStaffPassword } from '../../apps/service/src/auth';
import { startProcess } from '../system/process';
import { scannerHistorySchema, scannerRecoveryReplySchema, scannerStateSchema, scannerRosterSchema, issuedPassSchema, scannerScanFrameSchema, type ScannerScanFrame } from '@airline/contracts/scanner';
import { decodePdf417 } from '../support/pdf417-decoder';

async function launchReader(gate: Page) {
  const popup = gate.waitForEvent('popup');
  await gate.getByRole('button', { name: 'Open emulator', exact: true }).click();
  const emulator = await popup;
  const frames: ScannerScanFrame[] = [];
  emulator.on('websocket', socket => socket.on('framesent', event => {
    const frame = JSON.parse(event.payload.toString());
    if (frame.type === 'scan') frames.push(scannerScanFrameSchema.parse(frame));
  }));
  await expect(emulator.getByText('Connected', { exact: true })).toBeVisible();
  await gate.getByRole('button', { name: 'Arm reader', exact: true }).click();
  return { emulator, frames };
}

async function scanPaired(gate: Page, reader: Awaited<ReturnType<typeof launchReader>>, expected: { rawPayload: string; reference: string | null; resultText: string }) {
  const { emulator, frames } = reader;
  const runId = new URL(emulator.url()).searchParams.get('runId')!, pairingId = new URL(emulator.url()).searchParams.get('pairingId')!;
  const pairing = scannerRosterSchema.parse(await (await gate.request.get(`/api/v1/runs/${runId}/scanner/pairings/${pairingId}/roster`)).json()).pairing;
  await emulator.getByRole('button', { name: 'Scan loaded pass', exact: true }).click();
  for (const tab of [gate, emulator]) await expect(tab.getByRole('status', { name: 'Scanner result' })).toContainText(expected.resultText);
  const original = scannerHistorySchema.parse(await (await gate.request.get(`/api/v1/runs/${runId}/scanner/pairings/${pairingId}/history`)).json()).current[0]!;
  expect(original).toMatchObject({ runId, pairingId, readerId: pairing.readerId, workstationId: pairing.workstationId, flightLegId: MAIN });
  expect(original.rawPayload).toBe(expected.rawPayload);
  expect(original.issuedPass?.issuedReference ?? null).toBe(expected.reference);
  expect(frames.at(-1)).toEqual({ type: 'scan', scanId: original.scanId, armId: original.armId, rawPayload: expected.rawPayload });
  for (const tab of [gate, emulator]) {
    const result = tab.getByRole('status', { name: 'Scanner result' });
    await expect(result).toHaveAttribute('data-scan-id', original.scanId);
    expect(await result.getAttribute('data-operation-id')).toBe(original.operationId);
    await expect(result).toContainText(`Receiving flight · ${MAIN}`);
  }
  if (original.operationId) {
    const receipt = await gate.request.get(`/api/v1/runs/${runId}/operations/${original.operationId}`);
    expect(receipt.status()).toBe(200); expect(original.receipt).toEqual(await receipt.json());
  } else expect(original.receipt).toBeNull();
  return original;
}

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


test('wrong-flight feedback and Previous pairing distinguish receiving context from the presented issuance', async ({ page: gate }, info) => {
  await start(gate, true); await control(gate, 'boarding-open'); await openGate(gate); await ready(gate);
  const popup = gate.waitForEvent('popup');
  await gate.getByRole('button', { name: 'Open emulator', exact: true }).click();
  const emulator = await popup;
  await expect(emulator.getByText('Connected', { exact: true })).toBeVisible();
  await gate.getByRole('button', { name: 'Arm reader', exact: true }).click();
  await emulator.getByText('Faults · facilitator controls', { exact: true }).click();
  await emulator.getByRole('button', { name: 'Load wrong-flight pass', exact: true }).click();
  const payload = await emulator.getByLabel('Loaded decoded payload', { exact: true }).textContent();
  const reference = await emulator.getByLabel('Loaded issuance', { exact: true }).textContent();
  const before = await snapshot(gate), pairingId = new URL(emulator.url()).searchParams.get('pairingId')!;
  await emulator.getByRole('button', { name: 'Scan loaded pass', exact: true }).click();
  for (const tab of [gate, emulator]) await expect(tab.getByRole('status', { name: 'Scanner result' })).toContainText('WRONG_FLIGHT');
  const original = scannerHistorySchema.parse(await (await gate.request.get(`/api/v1/runs/${before.runId}/scanner/pairings/${pairingId}/history`)).json()).current[0]!;
  expect(original.rawPayload).toBe(payload); expect(original.issuedPass?.issuedReference).toBe(reference);
  expect(original.flightLegId).toBe(MAIN); expect(original.issuedPass?.flight.id).toBe('leg-204-20261004');
  const receipt = await (await gate.request.get(`/api/v1/runs/${before.runId}/operations/${original.operationId}`)).json();
  expect(original.receipt).toEqual(receipt); expect(receipt.outcome.code).toBe('WRONG_FLIGHT');
  const envelope = { pairingId, scanId: original.scanId, armId: original.armId, rawPayload: original.rawPayload };
  for (const tab of [gate, emulator]) {
    const result = tab.getByRole('status', { name: 'Scanner result' });
    await expect(result).toHaveAttribute('data-scan-id', original.scanId);
    await expect(result).toHaveAttribute('data-operation-id', original.operationId!);
    await expect(result).toContainText(`Receiving flight · ${MAIN}`);
    await expect(result).toContainText('Presented flight · LAB204 · 2026-10-04');
    await tab.getByText('Current reader history · 1', { exact: true }).click();
    const attempt = tab.locator(`.reader-attempt[data-scan-id="${original.scanId}"]`);
    await attempt.locator('summary').first().click();
    await expect(attempt).toContainText(`Receiving flight${MAIN}`);
    await expect(attempt).toContainText('Presented flightLAB204 · 2026-10-04 · leg-204-20261004');
    await attempt.getByText('Original decoded payload', { exact: true }).click();
    expect(await attempt.locator('pre').textContent()).toBe(payload);
  }
  const replacementPopup = gate.waitForEvent('popup');
  await gate.getByRole('button', { name: 'Replace emulator', exact: true }).click();
  const replacement = await replacementPopup;
  await expect(replacement.getByText('Connected', { exact: true })).toBeVisible();
  for (const tab of [gate, replacement]) {
    await tab.getByText('Previous pairing · 1', { exact: true }).click();
    const attempt = tab.locator(`.reader-attempt[data-scan-id="${original.scanId}"]`);
    await attempt.locator('summary').first().click();
    await expect(attempt).toContainText(`Receiving flight${MAIN}`);
    await expect(attempt).toContainText('Presented flightLAB204 · 2026-10-04 · leg-204-20261004');
    const recoveredResponse = tab.waitForResponse(response => response.url().endsWith('/scanner/recover') && response.request().method() === 'POST');
    await attempt.getByRole('button', { name: `Recover original scan ${original.scanId.slice(0, 8)}`, exact: true }).click();
    const recovered = await recoveredResponse;
    expect(recovered.request().postDataJSON()).toEqual(envelope);
    const reply = scannerRecoveryReplySchema.parse(await recovered.json());
    expect(reply.admission).toBe('admitted');
    if (reply.admission !== 'admitted') throw new Error('Original wrong-flight presentation must remain admitted.');
    expect(reply.scan).toEqual(original); expect(reply.scan.receipt).toEqual(receipt);
    await expect(tab.getByRole('status', { name: 'Scanner result' })).toContainText(`Receiving flight · ${MAIN}`);
    await expect(tab.getByRole('status', { name: 'Scanner result' })).toContainText('Presented flight · LAB204 · 2026-10-04');
  }
  expect((await snapshot(gate)).state.passengerLegs.filter(p => p.boarded)).toHaveLength(before.state.passengerLegs.filter(p => p.boarded).length);
  await info.attach('wrong-flight-original-context', { contentType: 'application/json', body: JSON.stringify({ original, receipt, envelope }) });
});


test('an older held roster cannot erase a newer issuance or boarding status while the loaded barcode stays frozen', async ({ page: gate }, info) => {
  await start(gate, true); await openPnr(gate, 'LAB100');
  await seat(gate, 'Maya Rios', '20A'); await seat(gate, 'Noah Rios', '20B');
  await gate.getByRole('tab', { name: 'Overview', exact: true }).click();
  await gate.getByRole('button', { name: 'Check in 2 selected travellers', exact: true }).click();
  await control(gate, 'boarding-open'); await openGate(gate); await ready(gate);
  const popup = gate.waitForEvent('popup');
  await gate.getByRole('button', { name: 'Open emulator', exact: true }).click();
  const emulator = await popup;
  await expect(emulator.getByText('Connected', { exact: true })).toBeVisible();
  await emulator.getByRole('button', { name: 'Load pass for Maya Rios, seat 20A', exact: true }).click();
  const payload = await emulator.getByLabel('Loaded decoded payload', { exact: true }).textContent();
  const reference = await emulator.getByLabel('Loaded issuance', { exact: true }).textContent();
  const image = await emulator.getByRole('img', { name: 'PDF417 for loaded boarding pass', exact: true }).getAttribute('src');
  let release!: () => void, reached!: () => void, heldRequest!: Request;
  let oldRoster!: ReturnType<typeof scannerRosterSchema.parse>;
  const held = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { reached = resolve; });
  await emulator.route('**/scanner/pairings/*/roster', async route => {
    heldRequest = route.request();
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    oldRoster = scannerRosterSchema.parse(await response.json());
    reached(); await held; await route.fulfill({ response });
  }, { times: 1 });
  await gate.getByRole('button', { name: 'Arm reader', exact: true }).click();
  await started;
  const oldRow = oldRoster.passengers.find(person => person.passengerLegId === 'pax-001-leg-102')!;
  expect(oldRow).toMatchObject({ seat: '20A', accepted: true, boarded: false, currentIssuedReference: reference });
  await openPnr(gate, 'LAB100'); await seat(gate, 'Maya Rios', '20C');
  await expect(emulator.getByText('Newer pass available', { exact: true })).toBeVisible();
  await expect(emulator.getByRole('button', { name: 'Load pass for Maya Rios, seat 20C', exact: true })).toBeVisible();
  await openGate(gate); await gate.getByRole('button', { name: 'Arm reader', exact: true }).click();
  const before = await snapshot(gate);
  await scan(gate, before.state.boardingDocuments.find(document => document.passengerLegId === 'pax-001-leg-102')!.token);
  await expect(emulator.getByText('Live status · Accepted · Boarded · seat 20C', { exact: true })).toBeVisible();
  const current = issuedPassSchema.parse(await (await gate.request.get(`/api/v1/runs/${before.runId}/scanner/pairings/${oldRoster.pairing.id}/passes/pax-001-leg-102`)).json());
  expect(current.issuedReference).not.toBe(reference); expect(current.seat).toBe('20C');
  const delivered = emulator.waitForResponse(response => response.request() === heldRequest);
  release(); await (await delivered).finished();
  await emulator.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(emulator.getByText('Newer pass available', { exact: true })).toBeVisible();
  await expect(emulator.getByText('Live status · Accepted · Boarded · seat 20C', { exact: true })).toBeVisible();
  await expect(emulator.getByLabel('Loaded seat', { exact: true })).toHaveText('20A');
  await expect(emulator.getByLabel('Loaded issuance', { exact: true })).toHaveText(reference!);
  expect(await emulator.getByLabel('Loaded decoded payload', { exact: true }).textContent()).toBe(payload);
  expect(await emulator.getByRole('img', { name: 'PDF417 for loaded boarding pass', exact: true }).getAttribute('src')).toBe(image);
  const maya = emulator.getByRole('row').filter({ has: emulator.getByText('Maya Rios', { exact: true }) });
  await expect(maya.getByRole('cell', { name: '20C', exact: true })).toBeVisible();
  await expect(maya.getByRole('cell', { name: 'Boarded', exact: true })).toBeVisible();
  await emulator.getByRole('button', { name: 'Load latest', exact: true }).click();
  await expect(emulator.getByLabel('Loaded issuance', { exact: true })).toHaveText(current.issuedReference);
  expect(await emulator.getByLabel('Loaded decoded payload', { exact: true }).textContent()).toBe(current.rawPayload);
  expect(await emulator.getByRole('img', { name: 'PDF417 for loaded boarding pass', exact: true }).getAttribute('src')).toBe(current.barcode!.dataUrl);
  const after = await snapshot(gate);
  expect(after.state.passengerLegs.filter(person => person.flightLegId === MAIN && person.boarded)).toHaveLength(before.state.passengerLegs.filter(person => person.flightLegId === MAIN && person.boarded).length + 1);
  await info.attach('held-roster-and-current-issuance', { contentType: 'application/json', body: JSON.stringify({ oldRoster, current, original: { reference, payload, image } }) });
});


test('older held history responses cannot remove a newer original presentation from either paired tab', async ({ page: gate }, info) => {
  await start(gate, true); await control(gate, 'boarding-open'); await openGate(gate); await ready(gate);
  const popup = gate.waitForEvent('popup');
  await gate.getByRole('button', { name: 'Open emulator', exact: true }).click();
  const emulator = await popup;
  await expect(emulator.getByText('Connected', { exact: true })).toBeVisible();
  for (const tab of [gate, emulator]) await expect(tab.getByText('Current reader history · 0', { exact: true })).toBeVisible();
  const heldResponses = [];
  for (const tab of [gate, emulator]) {
    let release!: () => void, reached!: () => void, heldRequest!: Request;
    const held = new Promise<void>(resolve => { release = resolve; });
    const started = new Promise<void>(resolve => { reached = resolve; });
    await tab.route('**/scanner/pairings/*/history', async route => {
      heldRequest = route.request();
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      expect(scannerHistorySchema.parse(await response.json()).current).toHaveLength(0);
      reached(); await held; await route.fulfill({ response });
    }, { times: 1 });
    heldResponses.push({ tab, name: tab === gate ? 'Gate' : 'emulator', release, started, delivered: () => tab.waitForResponse(response => response.request() === heldRequest) });
  }
  await gate.getByRole('button', { name: 'Arm reader', exact: true }).click();
  await Promise.all(heldResponses.map(response => response.started));
  await emulator.getByRole('button', { name: 'Load pass for Avery Chen, seat 1C', exact: true }).click();
  const payload = await emulator.getByLabel('Loaded decoded payload', { exact: true }).textContent();
  const before = await snapshot(gate), pairingId = new URL(emulator.url()).searchParams.get('pairingId')!;
  await emulator.getByRole('button', { name: 'Scan loaded pass', exact: true }).click();
  for (const tab of [gate, emulator]) {
    await expect(tab.getByRole('status', { name: 'Scanner result' })).toContainText('Boarded');
    await expect(tab.getByText('Current reader history · 1', { exact: true })).toBeVisible();
  }
  const original = scannerHistorySchema.parse(await (await gate.request.get(`/api/v1/runs/${before.runId}/scanner/pairings/${pairingId}/history`)).json()).current[0]!;
  expect(original.rawPayload).toBe(payload); expect(original.status).toBe('boarded');
  expect(original.receipt).toEqual(await (await gate.request.get(`/api/v1/runs/${before.runId}/operations/${original.operationId}`)).json());
  for (const response of heldResponses) {
    const delivered = response.delivered(); response.release(); await (await delivered).finished();
    await response.tab.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(response.tab.getByText('Current reader history · 1', { exact: true }), `${response.name} history retains the newer presentation`).toBeVisible();
    await expect(response.tab.getByRole('status', { name: 'Scanner result' })).toHaveAttribute('data-scan-id', original.scanId);
    await response.tab.getByText('Current reader history · 1', { exact: true }).click();
    const attempt = response.tab.locator(`.reader-attempt[data-scan-id="${original.scanId}"]`);
    await attempt.locator('summary').first().click();
    await expect(attempt).toContainText(original.operationId!);
    await expect(attempt).toContainText(`Receiving flight${MAIN}`);
  }
  expect((await snapshot(gate)).state.passengerLegs.filter(person => person.flightLegId === MAIN && person.boarded)).toHaveLength(before.state.passengerLegs.filter(person => person.flightLegId === MAIN && person.boarded).length + 1);
  await info.attach('saved-presentation-after-held-history', { contentType: 'application/json', body: JSON.stringify(original) });
});


test('paired scanning rejects the original seat A to B to A pass and boards only the explicitly loaded latest issuance', async ({ page: gate }, info) => {
  await start(gate, true); await openPnr(gate, 'LAB100');
  await seat(gate, 'Maya Rios', '20A'); await seat(gate, 'Noah Rios', '20B');
  await gate.getByRole('tab', { name: 'Overview', exact: true }).click();
  await gate.getByRole('button', { name: 'Check in 2 selected travellers', exact: true }).click();
  await control(gate, 'boarding-open'); await openGate(gate); await ready(gate);
  const reader = await launchReader(gate), { emulator } = reader;
  await emulator.getByRole('button', { name: 'Load pass for Maya Rios, seat 20A', exact: true }).click();
  const before = await snapshot(gate), pairingId = new URL(emulator.url()).searchParams.get('pairingId')!;
  const path = `/api/v1/runs/${before.runId}/scanner/pairings/${pairingId}/passes/pax-001-leg-102`;
  const originalPass = issuedPassSchema.parse(await (await gate.request.get(path)).json());
  await openPnr(gate, 'LAB100'); await seat(gate, 'Maya Rios', '20C'); await seat(gate, 'Maya Rios', '20A');
  const currentPass = issuedPassSchema.parse(await (await gate.request.get(path)).json());
  expect(currentPass.seat).toBe('20A'); expect(currentPass.documentRevision).toBe(originalPass.documentRevision + 2);
  expect(currentPass.issuedReference).not.toBe(originalPass.issuedReference);
  expect(currentPass.rawPayload.slice(0, 119)).toBe(originalPass.rawPayload.slice(0, 119));
  await expect(emulator.getByText('Newer pass available', { exact: true })).toBeVisible();
  await expect(emulator.getByLabel('Loaded issuance', { exact: true })).toHaveText(originalPass.issuedReference);
  expect(await emulator.getByLabel('Loaded decoded payload', { exact: true }).textContent()).toBe(originalPass.rawPayload);
  expect(await emulator.getByRole('img', { name: 'PDF417 for loaded boarding pass', exact: true }).getAttribute('src')).toBe(originalPass.barcode!.dataUrl);
  await openGate(gate); await gate.getByRole('button', { name: 'Arm reader', exact: true }).click();
  const rejected = await scanPaired(gate, reader, { rawPayload: originalPass.rawPayload, reference: originalPass.issuedReference, resultText: 'DOCUMENT_OUTDATED' });
  expect(rejected.issuedPass?.documentRevision).toBe(originalPass.documentRevision);
  expect(rejected.issuedPass?.passengerLegId).toBe('pax-001-leg-102');
  expect((await snapshot(gate)).state.passengerLegs.filter(person => person.flightLegId === MAIN && person.boarded)).toHaveLength(before.state.passengerLegs.filter(person => person.flightLegId === MAIN && person.boarded).length);
  await emulator.getByRole('button', { name: 'Load latest', exact: true }).click();
  await expect(emulator.getByLabel('Loaded issuance', { exact: true })).toHaveText(currentPass.issuedReference);
  const image = await emulator.getByRole('img', { name: 'PDF417 for loaded boarding pass', exact: true }).getAttribute('src');
  expect(Buffer.from(await decodePdf417(Buffer.from(image!.split(',')[1]!, 'base64'))).toString('ascii')).toBe(currentPass.rawPayload);
  const boarded = await scanPaired(gate, reader, { rawPayload: currentPass.rawPayload, reference: currentPass.issuedReference, resultText: 'Boarded' });
  expect(boarded.status).toBe('boarded'); expect(boarded.issuedPass?.passengerLegId).toBe('pax-001-leg-102');
  const after = await snapshot(gate);
  expect(after.state.passengerLegs.find(person => person.id === 'pax-001-leg-102')!.boarded).toBe(true);
  expect(after.state.passengerLegs.filter(person => person.flightLegId === MAIN && person.boarded)).toHaveLength(before.state.passengerLegs.filter(person => person.flightLegId === MAIN && person.boarded).length + 1);
  await info.attach('seat-return-original-and-current', { contentType: 'application/json', body: JSON.stringify({ originalPass, currentPass, rejected, boarded, frames: reader.frames }) });
});


test('paired scanning boards an issuance after failed output and reprint keeps its exact pass and original receipt', async ({ page: lobby, browser }, info) => {
  await start(lobby, true, 'core-recovery');
  const second = await invite(lobby, browser), gate = second.page;
  try {
    await openPnr(lobby, 'LAB100'); await seat(lobby, 'Maya Rios', '20A');
    await lobby.getByRole('tab', { name: 'Overview', exact: true }).click();
    await lobby.getByRole('button', { name: 'Check in 2 selected travellers', exact: true }).click();
    await expect.poll(async () => (await snapshot(lobby)).state.passengerLegs.find(person => person.id === 'pax-001-leg-102')!.accepted).toBe(true);
    await lobby.getByRole('button', { name: 'Maya Rios', exact: true }).click();
    const document = (await snapshot(lobby)).state.boardingDocuments.find(pass => pass.passengerLegId === 'pax-001-leg-102')!;
    await lobby.getByRole('button', { name: 'Output pass', exact: true }).click();
    await expect(lobby.getByText('Output failed', { exact: true }).first()).toBeVisible();
    await expect.poll(async () => (await snapshot(lobby)).state.printJobs.filter(job => job.documentId === document.id).map(job => job.state)).toEqual(['failed']);
    await control(lobby, 'boarding-open'); await openGate(gate); await ready(gate);
    const reader = await launchReader(gate), { emulator } = reader;
    await emulator.getByRole('button', { name: 'Load pass for Maya Rios, seat 20A', exact: true }).click();
    const before = await snapshot(gate), pairingId = new URL(emulator.url()).searchParams.get('pairingId')!;
    const path = `/api/v1/runs/${before.runId}/scanner/pairings/${pairingId}/passes/pax-001-leg-102`;
    const originalPass = issuedPassSchema.parse(await (await gate.request.get(path)).json());
    expect(originalPass.documentId).toBe(document.id); expect(originalPass.documentRevision).toBe(document.revision);
    expect(await emulator.getByLabel('Loaded decoded payload', { exact: true }).textContent()).toBe(originalPass.rawPayload);
    expect(await emulator.getByRole('img', { name: 'PDF417 for loaded boarding pass', exact: true }).getAttribute('src')).toBe(originalPass.barcode!.dataUrl);
    const boarded = await scanPaired(gate, reader, { rawPayload: originalPass.rawPayload, reference: originalPass.issuedReference, resultText: 'Boarded' });
    expect(boarded.status).toBe('boarded'); expect(boarded.issuedPass?.passengerLegId).toBe('pax-001-leg-102');
    expect((await snapshot(gate)).state.passengerLegs.filter(person => person.flightLegId === MAIN && person.boarded)).toHaveLength(before.state.passengerLegs.filter(person => person.flightLegId === MAIN && person.boarded).length + 1);
    await lobby.getByRole('button', { name: 'Reprint pass', exact: true }).click();
    await expect.poll(async () => (await snapshot(lobby)).state.printJobs.filter(job => job.documentId === document.id).map(job => job.state)).toEqual(['failed', 'succeeded']);
    expect(issuedPassSchema.parse(await (await gate.request.get(path)).json())).toEqual(originalPass);
    await expect(emulator.getByText('Newer pass available', { exact: true })).toHaveCount(0);
    await emulator.getByRole('button', { name: 'Load pass for Maya Rios, seat 20A', exact: true }).click();
    await expect(emulator.getByLabel('Loaded issuance', { exact: true })).toHaveText(originalPass.issuedReference);
    const image = await emulator.getByRole('img', { name: 'PDF417 for loaded boarding pass', exact: true }).getAttribute('src');
    expect(image).toBe(originalPass.barcode!.dataUrl);
    expect(Buffer.from(await decodePdf417(Buffer.from(image!.split(',')[1]!, 'base64'))).toString('ascii')).toBe(originalPass.rawPayload);
    const duplicate = await scanPaired(gate, reader, { rawPayload: originalPass.rawPayload, reference: originalPass.issuedReference, resultText: 'ALREADY_BOARDED' });
    expect(duplicate.scanId).not.toBe(boarded.scanId); expect(duplicate.operationId).not.toBe(boarded.operationId);
    expect(await (await gate.request.get(`/api/v1/runs/${before.runId}/operations/${boarded.operationId}`)).json()).toEqual(boarded.receipt);
    const history = scannerHistorySchema.parse(await (await gate.request.get(`/api/v1/runs/${before.runId}/scanner/pairings/${pairingId}/history`)).json());
    expect(history.current.find(attempt => attempt.scanId === boarded.scanId)).toEqual(boarded);
    for (const tab of [gate, emulator]) await expect(tab.getByText('Current reader history · 2', { exact: true })).toBeVisible();
    const after = await snapshot(gate);
    expect(after.state.passengerLegs.find(person => person.id === 'pax-001-leg-102')!.boarded).toBe(true);
    expect(after.state.passengerLegs.filter(person => person.flightLegId === MAIN && person.boarded)).toHaveLength(before.state.passengerLegs.filter(person => person.flightLegId === MAIN && person.boarded).length + 1);
    await info.attach('failed-output-reprint-original', { contentType: 'application/json', body: JSON.stringify({ originalPass, boarded, duplicate, jobs: after.state.printJobs.filter(job => job.documentId === document.id), frames: reader.frames }) });
  } finally { await second.context.close(); }
});


test('an external decoded-input fixture retains unknown-pass history in both tabs without a boarding request', async ({ page: gate }, info) => {
  await start(gate, true); await control(gate, 'boarding-open'); await openGate(gate); await ready(gate);
  const reader = await launchReader(gate), { emulator } = reader;
  const fixture = JSON.parse(await readFile(new URL('../fixtures/scanner/bcbp-golden.json', import.meta.url), 'utf8'));
  const externalPayload: string = fixture.external.rawPayload;
  // The existing decoded-input boundary supplies an external fixture. All scan
  // admission, validation, receipts, history and effects use the real service.
  await emulator.route('**/scanner/pairings/*/faults', async route => {
    expect(route.request().postDataJSON()).toEqual({ fault: 'malformed-payload' });
    const response = await route.fetch(); expect(response.status()).toBe(200);
    const sample = await response.json();
    expect(sample.issuedPass).toBeNull();
    await route.fulfill({ response, json: { ...sample, rawPayload: externalPayload } });
  }, { times: 1 });
  await emulator.getByText('Faults · facilitator controls', { exact: true }).click();
  await emulator.getByRole('button', { name: 'Load malformed payload', exact: true }).click();
  expect(await emulator.getByLabel('Loaded decoded payload', { exact: true }).textContent()).toBe(externalPayload);
  await expect(emulator.getByLabel('Loaded issuance', { exact: true })).toHaveCount(0);
  const before = await snapshot(gate);
  const original = await scanPaired(gate, reader, { rawPayload: externalPayload, reference: null, resultText: 'UNKNOWN_ISSUED_PASS' });
  expect(original.status).toBe('rejected'); expect(original.issuedPass).toBeNull();
  expect(original.operationId).toBeNull(); expect(original.receipt).toBeNull();
  const envelope = { pairingId: original.pairingId, scanId: original.scanId, armId: original.armId, rawPayload: externalPayload };
  for (const tab of [gate, emulator]) {
    await tab.getByText('Current reader history · 1', { exact: true }).click();
    const attempt = tab.locator(`.reader-attempt[data-scan-id="${original.scanId}"]`);
    await attempt.locator('summary').first().click();
    await expect(attempt).toContainText('Unmatched presentation');
    await expect(attempt).toContainText('UNKNOWN_ISSUED_PASS');
    await expect(attempt).toContainText('No issued pass resolved');
    await expect(attempt).toContainText('No boarding request');
    await expect(attempt).toContainText(`Receiving flight${MAIN}`);
    await attempt.getByText('Original decoded payload', { exact: true }).click();
    expect(await attempt.locator('pre').textContent()).toBe(externalPayload);
    const recoveredResponse = tab.waitForResponse(response => response.url().endsWith('/scanner/recover') && response.request().method() === 'POST');
    await attempt.getByRole('button', { name: `Recover original scan ${original.scanId.slice(0, 8)}`, exact: true }).click();
    const recovered = await recoveredResponse;
    expect(recovered.request().postDataJSON()).toEqual(envelope);
    const reply = scannerRecoveryReplySchema.parse(await recovered.json());
    expect(reply.admission).toBe('admitted');
    if (reply.admission !== 'admitted') throw new Error('Unknown pass history must preserve original admission.');
    expect(reply.scan).toEqual(original);
    await expect(tab.getByRole('status', { name: 'Scanner result' })).toHaveAttribute('data-scan-id', original.scanId);
  }
  expect((await snapshot(gate)).state.passengerLegs.filter(person => person.boarded)).toHaveLength(before.state.passengerLegs.filter(person => person.boarded).length);
  await info.attach('external-unknown-pass-original', { contentType: 'application/json', body: JSON.stringify({ original, envelope, frames: reader.frames }) });
});


test('paired reader management keeps keyboard access while SIM feedback and Stop boarding fit every accepted viewport', async ({ page: gate }, info) => {
  await start(gate); await control(gate, 'boarding-open'); await openGate(gate); await ready(gate);
  const reader = await launchReader(gate), { emulator } = reader;
  await emulator.getByRole('button', { name: 'Load pass for Avery Chen, seat 1C', exact: true }).click();
  await emulator.getByRole('button', { name: 'Scan loaded pass', exact: true }).click();
  for (const tab of [gate, emulator]) await expect(tab.getByRole('status', { name: 'Scanner result' })).toContainText('Boarded');
  const token = (await snapshot(gate)).state.boardingDocuments.find(document => document.passengerLegId === 'pax-005-leg-102')!.token;
  await scan(gate, token);
  await expect(gate.locator('.scan-result').first()).toContainText('Already boarded');
  for (const [width, height] of [[1280, 800], [1024, 800], [390, 844], [320, 700]]) {
    await gate.setViewportSize({ width: width!, height: height! });
    await gate.evaluate(() => window.scrollTo(0, 0));
    const boxes = await gate.evaluate(() => {
      const input = document.querySelector('#boarding-scanner')!.getBoundingClientRect();
      const stop = [...document.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Stop boarding')!.getBoundingClientRect();
      const result = document.querySelector('.scan-result')!.getBoundingClientRect();
      return { inputBottom: input.bottom, stopBottom: stop.bottom, resultBottom: result.bottom, limit: innerHeight - (innerWidth <= 780 ? 60 : 0) };
    });
    expect(boxes.inputBottom).toBeLessThanOrEqual(boxes.limit);
    expect(boxes.stopBottom).toBeLessThanOrEqual(boxes.limit);
    expect(boxes.resultBottom).toBeLessThanOrEqual(boxes.limit);
    for (const name of ['Pause reader', 'Arm reader']) {
      const button = gate.getByRole('button', { name, exact: true });
      await button.focus(); await expect(button).toBeFocused();
      const focus = await button.evaluate(element => {
        const box = element.getBoundingClientRect();
        return { visible: element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)), bottom: box.bottom,
          limit: innerHeight - (innerWidth <= 780 ? 60 : 0) };
      });
      expect(focus.visible).toBe(true); expect(focus.bottom).toBeLessThanOrEqual(focus.limit);
      await button.press('Enter');
      await expect(emulator.getByRole('region', { name: 'Paired reader context' })).toContainText(name === 'Pause reader' ? 'Paused' : 'Armed');
    }
    const input = gate.getByRole('textbox', { name: 'Scan virtual boarding token' });
    await input.focus(); await expect(input).toBeFocused();
    await gate.screenshot({ path: info.outputPath(`paired-and-sim-${width}.png`), fullPage: true });
  }
});

test('an arm request delayed before navigation cannot silently arm after return to Boarding', async ({ page: gate }, info) => {
  await start(gate, true); await control(gate, 'boarding-open'); await openGate(gate); await ready(gate);
  const popup = gate.waitForEvent('popup');
  await gate.getByRole('button', { name: 'Open emulator', exact: true }).click();
  const emulator = await popup;
  await expect(emulator.getByText('Connected', { exact: true })).toBeVisible();
  await emulator.getByRole('button', { name: 'Load pass for Avery Chen, seat 1C', exact: true }).click();
  await expect(emulator.getByLabel('Loaded issuance', { exact: true })).toBeVisible();
  const payload = await emulator.getByLabel('Loaded decoded payload', { exact: true }).textContent();
  const before = await snapshot(gate);
  const pairingId = new URL(emulator.url()).searchParams.get('pairingId')!;
  const statePath = `/api/v1/runs/${before.runId}/scanner/state?pairingId=${pairingId}`;
  const held = await holdNextRequest(gate, '**/scanner/arm');
  const armResponse = gate.waitForResponse(response => response.url().endsWith('/scanner/arm'));
  const armClick = gate.getByRole('button', { name: 'Arm reader', exact: true }).click();
  try {
    await held.started;
    const pausedResponse = gate.waitForResponse(response => response.url().endsWith('/scanner/pause'));
    await gate.getByRole('button', { name: 'Home', exact: true }).click();
    const paused = await pausedResponse;
    expect(paused.status()).toBe(200);
    const pauseState = scannerStateSchema.parse(await paused.json());
    expect(pauseState.armed).toBe(false);
    await openGate(gate);
    await expect(gate.getByRole('heading', { name: 'Gate', exact: true })).toBeVisible();
    await expect(emulator.getByRole('region', { name: 'Paired reader context' })).toContainText('Paused');
    held.release(); await armClick;
    const delayed = await armResponse; await delayed.finished();
    const after = scannerStateSchema.parse(await (await gate.request.get(statePath)).json());
    await info.attach('late-arm-after-later-pause-and-return', { contentType: 'application/json', body: JSON.stringify({ originalArmRequest: delayed.request().postDataJSON(), pauseState, after, delayedStatus: delayed.status() }) });
    expect(after.armed).toBe(false);
    expect(after.canScan).toBe(false);
    await expect(emulator.getByRole('region', { name: 'Paired reader context' })).toContainText('Paused');
    await expect(emulator.getByRole('button', { name: 'Scan loaded pass', exact: true })).toBeDisabled();
    expect((await snapshot(gate)).state.passengerLegs.filter(p => p.boarded)).toHaveLength(before.state.passengerLegs.filter(p => p.boarded).length);
    await gate.getByRole('button', { name: 'Arm reader', exact: true }).click();
    await expect(emulator.getByRole('region', { name: 'Paired reader context' })).toContainText('Armed');
    expect(scannerStateSchema.parse(await (await gate.request.get(statePath)).json()).canScan).toBe(true);
    await emulator.getByRole('button', { name: 'Scan loaded pass', exact: true }).click();
    for (const tab of [gate, emulator]) await expect(tab.getByRole('status', { name: 'Scanner result' })).toContainText('Boarded');
    const original = scannerHistorySchema.parse(await (await gate.request.get(`/api/v1/runs/${before.runId}/scanner/pairings/${pairingId}/history`)).json()).current[0]!;
    expect(original.rawPayload).toBe(payload);
    expect(original.receipt).toEqual(await (await gate.request.get(`/api/v1/runs/${before.runId}/operations/${original.operationId}`)).json());
    expect((await snapshot(gate)).state.passengerLegs.filter(p => p.boarded)).toHaveLength(before.state.passengerLegs.filter(p => p.boarded).length + 1);
    await info.attach('fresh-explicit-arm-original-effect', { contentType: 'application/json', body: JSON.stringify(original) });
  } finally { held.release(); }
});

test.describe('paired browser tabs across a real scanner service restart', () => {
  const origin = 'http://127.0.0.1:4493';
  test.use({ baseURL: origin });
  let service: Awaited<ReturnType<typeof startProcess>>;
  let directory: string;
  let database: string;
  let marker: string;
  test.beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'airline-scanner-kept-tabs-'));
    database = join(directory, 'operations.sqlite'); marker = join(directory, 'phase.json');
    service = await startProcess(database, 4493, origin, {
      NODE_ENV: 'test', OPS_SCANNER_TEST_BARRIERS: '1', OPS_SCANNER_TEST_PHASE: 'after-command-commit', OPS_SCANNER_TEST_BARRIER_FILE: marker,
    });
  });
  test.afterAll(async () => { await service?.stop('SIGKILL'); if (directory) await rm(directory, { recursive: true, force: true }); });

  test('kept-open Gate and emulator tabs protect old input after process crash and recover the exact Previous pairing receipt once', async ({ page: gate }, info) => {
    await start(gate); await control(gate, 'boarding-open'); await openGate(gate); await ready(gate);
    const reader = await launchReader(gate), { emulator, frames } = reader;
    await emulator.getByRole('button', { name: 'Load pass for Avery Chen, seat 1C', exact: true }).click();
    const loaded = {
      reference: await emulator.getByLabel('Loaded issuance', { exact: true }).textContent(),
      rawPayload: await emulator.getByLabel('Loaded decoded payload', { exact: true }).textContent(),
    };
    const image = await emulator.getByRole('img', { name: 'PDF417 for loaded boarding pass', exact: true }).getAttribute('src');
    expect(Buffer.from(await decodePdf417(Buffer.from(image!.split(',')[1]!, 'base64'))).toString('ascii')).toBe(loaded.rawPayload);
    const before = await snapshot(gate), runId = before.runId;
    const pairingId = new URL(emulator.url()).searchParams.get('pairingId')!;
    const oldState = scannerStateSchema.parse(await (await gate.request.get(`/api/v1/runs/${runId}/scanner/state?pairingId=${pairingId}`)).json());
    const gateUrl = gate.url(), emulatorUrl = emulator.url();
    let gateNavigations = 0, emulatorNavigations = 0;
    gate.on('framenavigated', frame => { if (frame === gate.mainFrame()) gateNavigations++; });
    emulator.on('framenavigated', frame => { if (frame === emulator.mainFrame()) emulatorNavigations++; });
    await emulator.getByRole('button', { name: 'Scan loaded pass', exact: true }).click();
    await expect.poll(() => frames.length).toBe(1);
    const frame = frames[0]!;
    let boundary: { phase: string; scanId: string } | undefined;
    for (let n = 0; n < 150; n++) {
      try { const value = JSON.parse(await readFile(marker, 'utf8')); if (value.scanId === frame.scanId) { boundary = value; break; } } catch {}
      await delay(20);
    }
    expect(boundary).toEqual({ phase: 'after-command-commit', scanId: frame.scanId });
    const saved = scannerHistorySchema.parse(await (await gate.request.get(`/api/v1/runs/${runId}/scanner/pairings/${pairingId}/history`)).json()).current[0]!;
    expect(saved).toMatchObject({ scanId: frame.scanId, pairingId, armId: frame.armId, rawPayload: loaded.rawPayload, status: 'validating', receipt: null });
    expect(saved.issuedPass?.issuedReference).toBe(loaded.reference);
    expect(saved.operationId).toBeTruthy();
    const receipt = await (await gate.request.get(`/api/v1/runs/${runId}/operations/${saved.operationId}`)).json();
    expect(receipt.outcome.status).toBe('committed');
    const boardedBefore = before.state.passengerLegs.filter(person => person.boarded).length;
    expect((await snapshot(gate)).state.passengerLegs.filter(person => person.boarded)).toHaveLength(boardedBefore + 1);
    for (const tab of [gate, emulator]) await expect(tab.getByRole('status', { name: 'Scanner result' })).toContainText('Validating');
    const originalPid = service.child.pid;
    await service.stop('SIGKILL');
    await expect(emulator.getByRole('button', { name: 'Scan loaded pass', exact: true })).toBeDisabled();
    expect(gate.isClosed()).toBe(false); expect(emulator.isClosed()).toBe(false);
    service = await startProcess(database, 4493, origin);
    expect(service.child.pid).not.toBe(originalPid);
    await expect(emulator.getByRole('region', { name: 'Paired reader context' })).toContainText('Paused');
    await expect(emulator.getByLabel('Loaded issuance', { exact: true })).toHaveCount(0);
    await expect(emulator.getByRole('button', { name: 'Scan loaded pass', exact: true })).toBeDisabled();
    const revoked = scannerStateSchema.parse(await (await gate.request.get(`/api/v1/runs/${runId}/scanner/state?pairingId=${pairingId}`)).json());
    expect(revoked.pairing?.status).toBe('revoked'); expect(revoked.armed).toBe(false); expect(revoked.canScan).toBe(false);
    expect(revoked.unresolvedScanId).toBe(saved.scanId);
    expect(gate.url()).toBe(gateUrl); expect(emulator.url()).toBe(emulatorUrl);
    expect(gateNavigations).toBe(0); expect(emulatorNavigations).toBe(0); expect(frames).toEqual([frame]);
    await gate.getByRole('button', { name: 'Connect reader again', exact: true }).click();
    await expect(gate.getByRole('button', { name: 'Open emulator', exact: true })).toBeEnabled();
    const popup = gate.waitForEvent('popup');
    await gate.getByRole('button', { name: 'Open emulator', exact: true }).click();
    const fresh = await popup;
    await expect(fresh.getByText('Connected', { exact: true })).toBeVisible();
    const freshPairingId = new URL(fresh.url()).searchParams.get('pairingId')!;
    expect(freshPairingId).not.toBe(pairingId);
    expect(new URL(fresh.url()).searchParams.get('runId')).toBe(runId);
    const freshState = scannerStateSchema.parse(await (await gate.request.get(`/api/v1/runs/${runId}/scanner/state?pairingId=${freshPairingId}`)).json());
    expect(freshState.gateContextId).not.toBe(oldState.gateContextId);
    expect(freshState.pairing?.readerId).toBe(oldState.pairing?.readerId);
    expect(freshState.pairing?.workstationId).toBe(oldState.pairing?.workstationId);
    expect(freshState.armed).toBe(false); expect(freshState.canScan).toBe(false); expect(freshState.unresolvedScanId).toBe(saved.scanId);
    await expect(fresh.getByLabel('Loaded issuance', { exact: true })).toHaveCount(0);
    const previous = scannerHistorySchema.parse(await (await gate.request.get(`/api/v1/runs/${runId}/scanner/pairings/${freshPairingId}/history`)).json());
    expect(previous.current).toHaveLength(0); expect(previous.previousPairings).toEqual([saved]);
    const envelope = { pairingId, scanId: saved.scanId, armId: saved.armId, rawPayload: saved.rawPayload };
    for (const tab of [gate, fresh]) {
      await tab.getByText('Previous pairing · 1', { exact: true }).click();
      const attempt = tab.locator(`.reader-attempt[data-scan-id="${saved.scanId}"]`);
      await attempt.locator('summary').first().click();
      await expect(attempt).toContainText(saved.pairingId);
      await expect(attempt).toContainText(saved.operationId!);
      await attempt.getByText('Original decoded payload', { exact: true }).click();
      expect(await attempt.locator('pre').textContent()).toBe(loaded.rawPayload);
      const recovered = tab.waitForResponse(response => response.url().endsWith('/scanner/recover') && response.request().method() === 'POST');
      await attempt.getByRole('button', { name: `Recover original scan ${saved.scanId.slice(0, 8)}`, exact: true }).click();
      const response = await recovered; expect(response.status()).toBe(200); expect(response.request().postDataJSON()).toEqual(envelope);
      const reply = scannerRecoveryReplySchema.parse(await response.json());
      expect(reply.admission).toBe('admitted'); if (reply.admission !== 'admitted') throw new Error('Original Previous pairing admission must survive restart.');
      expect(reply.scan).toMatchObject({ scanId: saved.scanId, operationId: saved.operationId, pairingId, armId: saved.armId, rawPayload: saved.rawPayload, status: 'boarded', receipt });
      const result = tab.getByRole('status', { name: 'Scanner result' });
      await expect(result).toContainText('Boarded'); await expect(result).toHaveAttribute('data-scan-id', saved.scanId);
      await expect(result).toHaveAttribute('data-operation-id', saved.operationId!);
    }
    await fresh.getByRole('button', { name: 'Load pass for Avery Chen, seat 1C', exact: true }).click();
    await expect(fresh.getByLabel('Loaded issuance', { exact: true })).toHaveText(loaded.reference!);
    expect(await fresh.getByLabel('Loaded decoded payload', { exact: true }).textContent()).toBe(loaded.rawPayload);
    await expect(fresh.getByRole('button', { name: 'Scan loaded pass', exact: true })).toBeDisabled();
    await gate.getByRole('button', { name: 'Arm reader', exact: true }).click();
    await expect(fresh.getByRole('region', { name: 'Paired reader context' })).toContainText('Armed');
    await expect(fresh.getByRole('button', { name: 'Scan loaded pass', exact: true })).toBeEnabled();
    await fresh.getByRole('button', { name: 'Scan loaded pass', exact: true }).click();
    for (const tab of [gate, fresh]) await expect(tab.getByRole('status', { name: 'Scanner result' })).toContainText('ALREADY_BOARDED');
    const finalHistory = scannerHistorySchema.parse(await (await gate.request.get(`/api/v1/runs/${runId}/scanner/pairings/${freshPairingId}/history`)).json());
    expect(finalHistory.current).toHaveLength(1); expect(finalHistory.current[0]?.scanId).not.toBe(saved.scanId);
    expect(finalHistory.previousPairings[0]).toMatchObject({ scanId: saved.scanId, operationId: saved.operationId, rawPayload: loaded.rawPayload, receipt });
    expect((await snapshot(gate)).state.passengerLegs.filter(person => person.boarded)).toHaveLength(boardedBefore + 1);
    expect(await (await gate.request.get(`/api/v1/runs/${runId}/operations/${saved.operationId}`)).json()).toEqual(receipt);
    expect(frames).toEqual([frame]); expect(gateNavigations).toBe(0); expect(emulatorNavigations).toBe(0);
    await expect(emulator.getByRole('button', { name: 'Scan loaded pass', exact: true })).toBeDisabled();
    await info.attach('kept-tabs-process-restart-original-receipt', { contentType: 'application/json', body: JSON.stringify({ originalPid, restartedPid: service.child.pid, boundary, loaded, oldState, revoked, freshState, saved, envelope, receipt, finalHistory, frames, gateNavigations, emulatorNavigations }) });
  });
});
