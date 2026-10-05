import { test, expect, type Page } from '@playwright/test';
import { MAIN, start, snapshot, openPnr, seat, control, openGate, ready, scan, invite } from './helpers';

async function prepareSeat(page: Page, passenger: string) {
  await openPnr(page, 'LAB100');
  await page.getByRole('button', { name: passenger, exact: true }).click();
  await page.getByRole('tab', { name: 'Seats', exact: true }).click();
  await page.getByRole('button', { name: 'Seat 20A, free', exact: true }).click();
}
async function waitCommand(page: Page, name: string, button: string) {
  const response = page.waitForResponse(r => r.url().endsWith('/commands') && r.request().postDataJSON()?.command === name);
  await page.getByRole('button', { name: button, exact: true }).click();
  const result = await response;
  expect(result.ok()).toBeTruthy();
  await expect(page.getByRole('button', { name: button, exact: true })).toBeEnabled();
  return result.json();
}

test('two Lobby desks race for one seat and the losing desk can choose another', async ({ page: lobby, browser }) => {
  await start(lobby, true); const second = await invite(lobby, browser);
  try {
    await prepareSeat(lobby, 'Maya Rios'); await prepareSeat(second.page, 'Noah Rios');
    let waiting = 0;
    let release!: () => void;
    const simultaneous = new Promise<void>(resolve => { release = resolve; });
    for (const desk of [lobby, second.page]) await desk.route('**/commands', async route => {
      if (route.request().postDataJSON()?.command === 'assignSeat') {
        if (++waiting === 2) release();
        await simultaneous;
      }
      await route.continue();
    });
    const replies = [lobby, second.page].map(p => p.waitForResponse(r => r.url().endsWith('/commands') && r.request().postDataJSON()?.command === 'assignSeat'));
    await Promise.all([lobby, second.page].map(p => p.getByRole('button', { name: 'Assign 20A', exact: true }).click()));
    const outcomes = await Promise.all(replies.map(async r => (await (await r).json()).outcome));
    expect(outcomes.map(o => o.status).sort()).toEqual(['committed', 'rejected']);
    expect(outcomes.find(o => o.status === 'rejected')!.code).toBe('STALE_CONTEXT');
    for (const desk of [lobby, second.page]) await desk.unroute('**/commands');
    const loser = outcomes[0]!.status === 'rejected' ? lobby : second.page;
    await expect(loser.getByRole('button', { name: 'Seat 20A, occupied', exact: true })).toBeDisabled();
    await expect(loser.locator('.assignment-result')).toContainText(/changed|current|refresh/i);
    await expect(loser.locator('.assignment-result')).toBeVisible();
    await loser.getByRole('button', { name: 'Seat 20B, free', exact: true }).click();
    await loser.getByRole('button', { name: 'Assign 20B', exact: true }).click();
    await expect.poll(async () => (await snapshot(lobby)).state.passengerLegs.filter(p => ['pax-001-leg-102', 'pax-002-leg-102'].includes(p.id)).map(p => p.seat).sort()).toEqual(['20A', '20B']);
    const result = await snapshot(lobby);
    expect(result.state.passengerLegs.filter(p => p.flightLegId === MAIN && p.seat === '20A')).toHaveLength(1);
  } finally { await second.context.close(); }
});

test('Core recovery keeps acceptance through failed output and recovers a live gate and delay change', async ({ page: lobby, browser }, info) => {
  await start(lobby, true, 'core-recovery'); const second = await invite(lobby, browser); const gate = second.page;
  try {
    await openGate(gate); await openPnr(lobby, 'LAB100'); await seat(lobby, 'Maya Rios', '20A');
    await lobby.getByRole('tab', { name: 'Overview', exact: true }).click();
    await lobby.getByRole('button', { name: 'Check in 2 selected travellers', exact: true }).click();
    await expect.poll(async () => (await snapshot(lobby)).state.passengerLegs.find(p => p.id === 'pax-001-leg-102')!.accepted).toBe(true);
    await lobby.getByRole('button', { name: 'Maya Rios', exact: true }).click();
    const issued = (await snapshot(lobby)).state.boardingDocuments.find(d => d.passengerLegId === 'pax-001-leg-102')!;
    await lobby.getByRole('button', { name: 'Output pass', exact: true }).click();
    await expect(lobby.getByText('Output failed', { exact: true }).first()).toBeVisible();
    await lobby.getByRole('button', { name: 'Reprint pass', exact: true }).click();
    await expect.poll(async () => (await snapshot(lobby)).state.printJobs.filter(j => j.documentId === issued.id).map(j => j.state)).toEqual(['failed', 'succeeded']);
    expect((await snapshot(lobby)).state.boardingDocuments.find(d => d.id === issued.id)!.token).toBe(issued.token);
    await control(lobby, 'boarding-open'); await ready(gate);
    await lobby.getByRole('button', { name: 'Run controls', exact: true }).click();
    for (let beat = 0; beat < 40; beat++) {
      if ((await snapshot(lobby)).state.flights.find(f => f.id === MAIN)!.gate === 'B18') break;
      await waitCommand(lobby, 'step', 'Step next activity');
    }
    await lobby.getByRole('button', { name: 'Close run controls' }).click();
    await expect(gate.getByRole('button', { name: 'Bind reader to B18', exact: true })).toBeVisible();
    const moved = await snapshot(gate); const flight = moved.state.flights.find(f => f.id === MAIN)!;
    expect(flight.gate).toBe('B18'); expect(flight.estimatedDeparture).toBe('2026-10-04T18:15:00.000Z'); expect(flight.mode).toBe('paused');
    await scan(gate, issued.token); await expect(gate.getByText('Review required', { exact: true }).first()).toBeVisible();
    expect((await snapshot(gate)).state.passengerLegs.find(p => p.id === 'pax-001-leg-102')!.boarded).toBe(false);
    await gate.getByRole('button', { name: 'Bind reader to B18', exact: true }).click();
    await control(lobby, 'boarding-open'); await ready(gate, 'B18'); await scan(gate, issued.token);
    await expect.poll(async () => (await snapshot(lobby)).state.passengerLegs.find(p => p.id === 'pax-001-leg-102')!.boarded).toBe(true);
    await gate.screenshot({ path: info.outputPath('core-recovered-gate.png'), fullPage: true });
  } finally { await second.context.close(); }
});

test('an uncertain reply survives reload, delayed delivery catches up, and reset requires explicit rejoin', async ({ page: lobby, browser }) => {
  await start(lobby, true); const second = await invite(lobby, browser); const gate = second.page;
  try {
    await openGate(gate); const scanner = gate.getByRole('textbox', { name: 'Scan virtual boarding token' }); await scanner.fill('draft retained during recovery');
    await prepareSeat(lobby, 'Maya Rios');
    await lobby.getByRole('button', { name: 'Run controls', exact: true }).click();
    await waitCommand(lobby, 'loseNextReply', 'Lose next successful reply');
    await lobby.getByRole('button', { name: 'Close run controls' }).click();
    await lobby.getByRole('button', { name: 'Assign 20A', exact: true }).click();
    await expect(lobby.getByRole('button', { name: 'Resolve original request', exact: true })).toBeVisible();
    const pending = await lobby.evaluate(() => { const value = Object.entries(sessionStorage).find(([key]) => key.startsWith('airline-pending-v1:'))?.[1]; return value ? JSON.parse(value) : null; });
    expect(pending?.command).toBe('assignSeat');
    await lobby.reload();
    await expect(lobby.getByRole('button', { name: 'Resolve original request', exact: true })).toBeVisible();
    await lobby.getByRole('button', { name: 'Resolve original request', exact: true }).click();
    await expect(lobby.getByRole('button', { name: 'Resolve original request', exact: true })).toHaveCount(0);
    const recovered = await snapshot(lobby);
    expect(recovered.state.passengerLegs.find(p => p.id === 'pax-001-leg-102')!.seat).toBe('20A');
    expect(recovered.state.audit.filter(a => a.operationId === pending.operationId)).toHaveLength(1);
    const gateSession = await (await gate.request.get('/api/v1/session')).json();
    const gateWorkstation = gateSession.workstations.find((w: any) => w.runId === recovered.runId && w.mode === 'gate').workstationId;
    await lobby.getByRole('button', { name: 'Run controls', exact: true }).click();
    await lobby.getByRole('combobox', { name: 'Delivery test workstation', exact: true }).selectOption(gateWorkstation);
    await waitCommand(lobby, 'delayLiveDelivery', 'Delay live delivery 5 seconds');
    await expect(gate.getByText('Catching up', { exact: true }).first()).toBeVisible();
    await lobby.getByRole('button', { name: 'Close run controls' }).click();
    await openPnr(lobby, 'LAB100'); await seat(lobby, 'Maya Rios', '20B');
    await expect(scanner).toHaveValue('draft retained during recovery');
    await expect.poll(async () => gate.getByRole('row').filter({ has: gate.getByText('Maya Rios', { exact: true }) }).getByRole('cell', { name: '20B', exact: true }).count()).toBe(1);
    await expect(gate.getByText('Current', { exact: true }).first()).toBeVisible();
    await lobby.getByRole('button', { name: 'Run controls', exact: true }).click();
    await lobby.getByRole('combobox', { name: 'Delivery test workstation', exact: true }).selectOption(gateWorkstation);
    await waitCommand(lobby, 'delayLiveDelivery', 'Restore normal delivery');
    await waitCommand(lobby, 'delayLiveDelivery', 'Delay live delivery 5 seconds');
    await lobby.getByRole('button', { name: 'Close run controls' }).click();
    await seat(lobby, 'Maya Rios', '20A');
    await lobby.getByRole('button', { name: 'Run controls', exact: true }).click();
    await lobby.getByRole('combobox', { name: 'Delivery test workstation', exact: true }).selectOption(gateWorkstation);
    const freshSnapshot = gate.waitForResponse(r => r.url().endsWith('/snapshot') && r.request().method() === 'GET');
    await waitCommand(lobby, 'expireHistory', 'Exercise history recovery');
    expect((await freshSnapshot).ok()).toBeTruthy();
    await expect(gate.getByText('Current', { exact: true }).first()).toBeVisible();
    await expect(scanner).toHaveValue('draft retained during recovery');
    await waitCommand(lobby, 'delayLiveDelivery', 'Restore normal delivery');
    const oldRun = recovered.runId;
    await lobby.getByRole('button', { name: 'Reset this demo', exact: true }).click();
    await lobby.getByRole('button', { name: 'Confirm reset', exact: true }).click();
    await expect.poll(async () => (await snapshot(lobby)).runId).not.toBe(oldRun);
    await expect(gate.getByRole('button', { name: 'Join replacement run', exact: true })).toBeVisible();
    expect((await snapshot(gate)).runId).toBe(oldRun);
    await gate.getByRole('button', { name: 'Join replacement run', exact: true }).click();
    await expect.poll(async () => (await snapshot(gate)).runId).toBe((await snapshot(lobby)).runId);
    expect((await snapshot(gate)).state.passengerLegs.find(p => p.id === 'pax-001-leg-102')!.seat).toBeNull();
  } finally { await second.context.close(); }
});

test('Empty lab previews, operates and exports a new flight at its own departure station', async ({ page }, info) => {
  await start(page, true, 'empty-lab');
  await expect(page.getByText('This run has no flights. A staff facilitator can add a synthetic flight from Run controls.')).toBeVisible();
  await page.getByRole('button', { name: 'Run controls', exact: true }).click();
  await page.getByText('Add a synthetic flight', { exact: true }).click();
  await page.getByLabel('Lab flight number', { exact: true }).fill('410');
  await page.getByLabel('Origin station', { exact: true }).fill('ORD');
  await page.getByLabel('Destination station', { exact: true }).fill('JFK');
  await page.getByLabel('Local departure time', { exact: true }).fill('14:00');
  await page.getByLabel('Gate', { exact: true }).fill('A8');
  await page.getByRole('combobox', { name: 'Manifest profile', exact: true }).selectOption('standard');
  const previewResponse = page.waitForResponse(r => r.url().endsWith('/flights/preview'));
  await page.getByRole('button', { name: 'Preview exact records', exact: true }).click();
  const preview = await (await previewResponse).json();
  await expect(page.getByRole('heading', { name: 'Immutable flight preview', exact: true })).toBeVisible();
  await expect(page.getByText(/America\/Chicago/).first()).toBeVisible();
  await expect(page.getByText(/America\/New_York/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Add previewed flight', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).state.flights.length).toBe(1);
  const added = await snapshot(page); const flight = added.state.flights[0]!;
  expect(flight.scheduledDeparture).toBe(preview.records.flights[0].scheduledDeparture);
  expect(added.state.passengers).toEqual(preview.records.passengers);
  expect(added.state.seed).toBe(246104);
  await page.getByRole('button', { name: 'Close run controls' }).click();
  await expect(page.getByRole('combobox', { name: 'Station', exact: true })).toHaveValue('ORD');
  await expect(page.getByLabel('Departure date', { exact: true })).toHaveValue(flight.departureLocalDate ?? flight.originDate);
  await page.getByRole('row').filter({ has: page.getByText('LAB410', { exact: true }) }).getByRole('button', { name: 'Gate', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Gate', exact: true })).toBeVisible();
  await control(page, 'boarding-open'); await ready(page, 'A8', flight.id);
  await control(page, 'boarding-close');
  await page.getByRole('button', { name: 'Stop boarding', exact: true }).click();
  await page.getByRole('tab', { name: 'Closeout', exact: true }).click();
  await page.getByRole('button', { name: 'Close out flight', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).state.flights[0]!.mode).toBe('closed');
  const final = await snapshot(page);
  expect(final.state.passengerLegs.filter(p => p.accepted && p.boarded)).toHaveLength(96);
  expect(final.state.bags.filter(b => b.accepted && b.loaded)).toHaveLength(48);
  await page.getByRole('button', { name: 'Run controls', exact: true }).click();
  const download = page.waitForEvent('download'); await page.getByRole('button', { name: 'Export experiment', exact: true }).click();
  const exported = await download; await exported.saveAs(info.outputPath('new-flight-export.json'));
  await page.getByRole('button', { name: 'Close run controls' }).click();
  await page.screenshot({ path: info.outputPath('new-ord-flight-closed.png'), fullPage: true });
});
