import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { test, expect, type Page } from '@playwright/test';
import type { CommandName, FlightPreview } from '@airline/contracts';
import { createService } from '../../apps/service/src/server.ts';
import { hashStaffPassword } from '../../apps/service/src/auth.ts';
import { MAIN, password, start, snapshot, openPnr, seat, control, openGate, ready, invite } from './helpers';

// A fresh authority keeps these extra staff stories inside the real sign-in limit.
// It uses the same built UI, credentials, admission rules, and HTTP implementation.
const port = Number(process.env.OPS_E2E_FIDELITY_PORT ?? 4373);
const origin = `http://127.0.0.1:${port}`;
test.use({ baseURL: origin });
let service: Awaited<ReturnType<typeof createService>>;
let directory: string;
test.beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'airline-fidelity-browser-'));
  service = await createService({ databasePath: join(directory, 'operations.sqlite'), origin, staffPasswordHash: hashStaffPassword(password), staticDir: 'legacy/workstation/dist' });
  service.server.listen(port, '127.0.0.1');
  await once(service.server, 'listening');
});
test.afterAll(async () => { await service?.close(); if (directory) await rm(directory, { recursive: true, force: true }); });

async function operator(page: Page, mode = 'lobby') {
  const session = await (await page.request.get('/api/v1/session')).json();
  const runId = (await snapshot(page)).runId;
  const workstationId = session.workstations.find((w: { runId: string; mode: string }) => w.runId === runId && w.mode === mode)?.workstationId;
  expect(workstationId).toBeTruthy();
  const cookie = (await page.context().cookies()).map(c => `${c.name}=${c.value}`).join('; ');
  return {
    session, runId, workstationId,
    async command(command: CommandName, payload: Record<string, unknown> = {}, expected: Record<string, number> = {}) {
      const response = await fetch(`${origin}/api/v1/runs/${runId}/commands`, {
        method: 'POST', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', 'X-CSRF-Token': session.csrfToken },
        body: JSON.stringify({ operationId: randomUUID(), command, workstationId, payload, expected }),
      });
      expect(response.status).toBe(200);
      const receipt = await response.json();
      expect(receipt.outcome.status).toBe('committed');
      return receipt;
    },
  };
}
async function pending(page: Page) {
  return page.evaluate(() => {
    const raw = Object.entries(sessionStorage).find(([key]) => key.startsWith('airline-pending-v1:'))?.[1];
    return raw ? JSON.parse(raw) : null;
  });
}

test('lost party and boarding replies retain every outcome, observer readiness and scoped history', async ({ page: lobby, browser }, info) => {
  const errors: string[] = [];
  lobby.on('pageerror', error => errors.push(error.message));
  const checkInRequests: { operationId: string; payload: { passengerLegId: string } }[] = [];
  lobby.on('request', request => {
    if (request.url().endsWith('/commands') && request.postDataJSON()?.command === 'checkIn') checkInRequests.push(request.postDataJSON());
  });
  await start(lobby, true);
  await openPnr(lobby, 'LAB100'); await seat(lobby, 'Maya Rios', '20A'); await seat(lobby, 'Noah Rios', '20B');
  await lobby.getByRole('tab', { name: 'Overview', exact: true }).click();
  const owner = await operator(lobby);
  await owner.command('loseNextReply', { workstationId: owner.workstationId });
  await lobby.getByRole('button', { name: 'Check in 2 selected travellers', exact: true }).click();
  const results = lobby.locator('.party-results');
  const maya = results.locator('[data-passenger-leg-id="pax-001-leg-102"]');
  const noah = results.locator('[data-passenger-leg-id="pax-002-leg-102"]');
  await expect(maya).toContainText('Unconfirmed'); await expect(noah).toContainText('Not attempted');
  const originalCheckIn = await pending(lobby);
  expect(originalCheckIn.command).toBe('checkIn');
  expect((await snapshot(lobby)).state.passengerLegs.find(p => p.id === 'pax-001-leg-102')!.accepted).toBe(true);
  expect((await snapshot(lobby)).state.passengerLegs.find(p => p.id === 'pax-002-leg-102')!.accepted).toBe(false);
  await lobby.getByRole('button', { name: 'Resolve original request', exact: true }).click();
  await expect(maya).toContainText('Completed'); await expect(noah).toContainText('Not attempted');
  await expect(lobby.getByRole('button', { name: 'Check in 1 selected traveller', exact: true })).toBeEnabled();
  expect(checkInRequests).toHaveLength(1);
  expect(checkInRequests[0]!.operationId).toBe(originalCheckIn.operationId);

  await openPnr(lobby, 'LAB101');
  await lobby.getByRole('button', { name: 'Lina Patel', exact: true }).click();
  await lobby.getByRole('button', { name: 'Resolve review hold', exact: true }).click();
  const reason = 'Synthetic shared-desk review completed for Lina.';
  await lobby.getByLabel('Resolution reason', { exact: true }).fill(reason);
  const holdReply = lobby.waitForResponse(r => r.url().endsWith('/commands') && r.request().postDataJSON()?.command === 'resolveHold');
  await lobby.getByRole('button', { name: 'Resolve hold', exact: true }).click();
  const holdReceipt = await (await holdReply).json();
  await lobby.getByRole('button', { name: 'Check in 2 selected travellers', exact: true }).click();
  await expect.poll(async () => (await snapshot(lobby)).state.passengerLegs.find(p => p.id === 'pax-003-leg-102')!.accepted).toBe(true);
  const linaDocument = (await snapshot(lobby)).state.boardingDocuments.find(d => d.passengerLegId === 'pax-003-leg-102')!;
  await lobby.getByRole('button', { name: 'Output pass', exact: true }).click();
  await expect.poll(async () => (await snapshot(lobby)).state.printJobs.some(j => j.documentId === linaDocument.id && j.state === 'succeeded')).toBe(true);

  const invitedGate = await invite(lobby, browser);
  let observer: Awaited<ReturnType<typeof invite>> | undefined;
  try {
    const gate = invitedGate.page; gate.on('pageerror', error => errors.push(error.message));
    await openGate(gate); await control(lobby, 'boarding-open'); await ready(gate);
    const gateOperator = await operator(gate, 'gate');
    observer = await invite(lobby, browser, 'observer');
    await openGate(observer.page);
    await expect(observer.page.getByText('Observed Gate reader · read only', { exact: true })).toBeVisible();
    await expect(observer.page.getByRole('combobox', { name: 'Operating Gate desk', exact: true })).toHaveValue(gateOperator.workstationId);
    for (const label of ['Gate prepared', 'Aircraft DEMO-102 acknowledged', 'Reader at B12 acknowledged']) {
      const box = observer.page.getByRole('checkbox', { name: label, exact: true, includeHidden: true });
      await expect(box).toBeChecked(); await expect(box).toBeDisabled();
    }
    expect((await (await observer.page.request.get('/api/v1/session')).json()).workstations).toHaveLength(0);
    await gate.getByRole('button', { name: 'Stop boarding', exact: true }).click();
    await expect(observer.page.getByRole('button', { name: 'Start boarding', exact: true })).toBeDisabled();
    await gate.getByRole('button', { name: 'Start boarding', exact: true }).click();

    await owner.command('loseNextReply', { workstationId: gateOperator.workstationId });
    const boardingToken = (await snapshot(gate)).state.boardingDocuments.find(d => d.passengerLegId === 'pax-001-leg-102')!.token;
    const scanner = gate.getByRole('textbox', { name: 'Scan virtual boarding token' });
    await scanner.fill(boardingToken);
    await expect(gate.getByRole('button', { name: 'Board', exact: true })).toBeEnabled();
    await scanner.press('Enter');
    await expect(gate.getByRole('heading', { name: 'Boarding result not confirmed', exact: true })).toBeVisible();
    const originalScan = await pending(gate);
    await gate.getByRole('button', { name: 'Resolve original request', exact: true }).click();
    await expect(gate.getByRole('heading', { name: 'Boarding completed', exact: true })).toBeVisible();
    await expect(gate.locator(`.scan-result[data-operation-id="${originalScan.operationId}"]`)).toContainText('Maya Rios · seat 20A');
    await expect(gate.locator(`.recent-scans [data-operation-id="${originalScan.operationId}"]`)).toHaveCount(1);
    expect((await snapshot(gate)).state.audit.filter(a => a.operationId === originalScan.operationId)).toHaveLength(1);
    await gate.reload(); await openGate(gate);
    await expect(gate.locator(`.scan-result[data-operation-id="${originalScan.operationId}"]`)).toContainText('Boarding completed');

    await control(lobby, 'boarding-close');
    const afterBackground = await snapshot(lobby);
    expect(afterBackground.state.audit).toHaveLength(200);
    expect(afterBackground.state.audit.some(a => a.operationId === holdReceipt.operationId)).toBe(false);
    await openPnr(lobby, 'LAB101'); await lobby.getByRole('tab', { name: 'History', exact: true }).click();
    const history = lobby.locator('.reservation-history');
    const resolvedHold = history.getByRole('row').filter({ hasText: reason });
    await expect(resolvedHold).toContainText('Lina Patel');
    await expect(resolvedHold).toContainText(owner.session.actorId);
    await expect(resolvedHold).toContainText(owner.workstationId);
    await expect(history.getByText('Maya Rios', { exact: true })).toHaveCount(0);
    await expect(history).toContainText('Output job');
    await lobby.reload(); await openPnr(lobby, 'LAB101'); await lobby.getByRole('tab', { name: 'History', exact: true }).click();
    await expect(lobby.locator('.reservation-history')).toContainText(reason);
    await lobby.screenshot({ path: info.outputPath('retained-pnr-history.png'), fullPage: true });
  } finally { await observer?.context.close(); await invitedGate.context.close(); }
  expect(errors).toEqual([]);
});

test('reconnect headers cannot enable stale Gate actions before the new head and replay', async ({ page: gate }, info) => {
  await gate.addInitScript(() => {
    const NativeEventSource = window.EventSource;
    const state = { held: false, opens: 0, sources: [] as EventSource[], frames: [] as (() => void)[] };
    Object.defineProperty(window, '__fidelityTransport', { value: state });
    window.EventSource = class extends NativeEventSource {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init); state.sources.push(this);
        super.addEventListener('open', () => { state.opens++; });
        const nativeAdd = this.addEventListener.bind(this);
        this.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) => {
          if (!listener) return;
          if (!['delivery.status', 'transaction'].includes(type)) { nativeAdd(type, listener, options); return; }
          nativeAdd(type, event => {
            const deliver = () => typeof listener === 'function' ? listener.call(this, event) : listener.handleEvent(event);
            if (state.held) state.frames.push(deliver); else deliver();
          }, options);
        }) as EventSource['addEventListener'];
      }
    };
  });
  await start(gate, true); await openGate(gate); await control(gate, 'boarding-open'); await ready(gate);
  const desk = await operator(gate, 'gate');
  const before = await snapshot(gate);
  const scanner = gate.getByRole('textbox', { name: 'Scan virtual boarding token' });
  const token = before.state.boardingDocuments.find(d => d.passengerLegId === 'pax-005-leg-102')!.token;
  await scanner.fill(token); await scanner.focus();
  await expect(gate.getByRole('button', { name: 'Board', exact: true })).toBeEnabled();
  const opens = await gate.evaluate(() => (window as any).__fidelityTransport.opens as number);
  await gate.context().setOffline(true);
  await gate.evaluate(() => {
    const state = (window as any).__fidelityTransport;
    state.held = true;
    for (const stream of state.sources) if (stream.readyState !== EventSource.CLOSED) stream.dispatchEvent(new Event('error'));
  });
  await expect(gate.getByText('Reconnecting', { exact: true }).first()).toBeVisible();
  await expect(gate.locator('.gate-readiness .task-feedback')).toContainText('Wait for the current operation state before continuing');
  const flight = before.state.flights.find(f => f.id === MAIN)!;
  await desk.command('changeGateAndDelay', { flightLegId: MAIN, gate: 'B18', delayMinutes: 15 }, { flightRevision: flight.revision });
  await gate.context().setOffline(false);
  await expect.poll(() => gate.evaluate(() => (window as any).__fidelityTransport.opens as number)).toBeGreaterThan(opens);
  await expect.poll(() => gate.evaluate(() => (window as any).__fidelityTransport.frames.length as number)).toBeGreaterThan(0);
  await expect(gate.getByText('Reconnecting', { exact: true }).first()).toBeVisible();
  await expect(gate.getByRole('button', { name: 'Board', exact: true })).toBeDisabled();
  await expect(scanner).toHaveValue(token); await expect(scanner).toBeFocused();
  await gate.evaluate(() => {
    const state = (window as any).__fidelityTransport;
    state.held = false;
    for (const deliver of state.frames.splice(0)) deliver();
  });
  await expect(gate.getByText('Current', { exact: true }).first()).toBeVisible();
  await expect(gate.locator('.gate-readiness .task-feedback')).toHaveCount(0);
  await expect(gate.getByRole('button', { name: 'Bind reader to B18', exact: true })).toBeVisible();
  await expect(scanner).toHaveValue(token);
  await gate.screenshot({ path: info.outputPath('confirmed-reconnect-gate.png'), fullPage: true });
});

test('Add Flight review shows exact records and a lost commit reply keeps the original envelope', async ({ page }, info) => {
  await start(page, true, 'empty-lab');
  await page.getByRole('button', { name: 'Run controls', exact: true }).click();
  await page.getByText('Add a synthetic flight', { exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Aircraft seat layout', exact: true })).toHaveValue('demo-narrowbody-120');
  const reply = page.waitForResponse(r => r.url().endsWith('/flights/preview'));
  await page.getByRole('button', { name: 'Preview exact records', exact: true }).click();
  const reviewed: FlightPreview = await (await reply).json();
  const preview = page.locator('.flight-preview');
  for (const version of Object.values(reviewed.versions)) await expect(preview).toContainText(version);
  await expect(preview).toContainText(String(reviewed.seed));
  await expect(preview).toContainText(reviewed.departureUtc);
  await expect(preview).toContainText(reviewed.arrivalUtc);
  await page.getByText('Exact synthetic records', { exact: true }).click();
  for (const collection of Object.keys(reviewed.records) as (keyof FlightPreview['records'])[]) {
    const details = preview.locator('details').filter({ has: page.locator(`summary`, { hasText: `${collection} · ${reviewed.records[collection].length} records` }) }).last();
    await details.locator(':scope > summary').click();
    expect(JSON.parse(await details.locator(':scope > pre').innerText())).toEqual(reviewed.records[collection]);
    await details.locator(':scope > summary').click();
  }
  await page.getByText('Background schedule', { exact: true }).click();
  const schedule = preview.locator('details').filter({ has: page.getByText('Background schedule', { exact: true }) }).last();
  expect(JSON.parse(await schedule.locator('pre').innerText())).toEqual(reviewed.schedule);
  await page.screenshot({ path: info.outputPath('exact-flight-preview.png'), fullPage: true });

  // Editing invalidates reviewed records before another preview is accepted.
  await page.getByLabel('Gate', { exact: true }).fill('B21');
  await expect(page.getByRole('heading', { name: 'Immutable flight preview', exact: true })).toHaveCount(0);
  const revisedReply = page.waitForResponse(r => r.url().endsWith('/flights/preview'));
  await page.getByRole('button', { name: 'Preview exact records', exact: true }).click();
  const committedPreview: FlightPreview = await (await revisedReply).json();
  const owner = await operator(page);
  await owner.command('loseNextReply', { workstationId: owner.workstationId });
  await page.getByRole('button', { name: 'Add previewed flight', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Resolve original request', exact: true })).toBeVisible();
  const original = await pending(page);
  expect(original.command).toBe('addFlight');
  await expect(page.getByRole('button', { name: 'Add previewed flight', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Preview exact records', exact: true })).toBeDisabled();
  await page.reload();
  expect(await pending(page)).toEqual(original);
  await page.getByRole('button', { name: 'Resolve original request', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Resolve original request', exact: true })).toHaveCount(0);
  const final = await snapshot(page);
  expect(final.state.flights).toHaveLength(1);
  for (const collection of Object.keys(committedPreview.records) as (keyof FlightPreview['records'])[])
    expect(final.state[collection]).toEqual(committedPreview.records[collection]);
  const receipt = await (await page.request.get(`/api/v1/runs/${final.runId}/operations/${original.operationId}`)).json();
  expect(receipt.outcome.status).toBe('committed');
  expect(receipt.operationId).toBe(original.operationId);
});
