import { test, expect, type Page } from '@playwright/test';
import { MAIN, start, openPnr, openGate, ready, control, scan, snapshot, password, workspaceTask } from './helpers';

async function noClipping(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const counters = await page.locator('.compact-metrics > div').evaluateAll(cells => cells.map(cell => {
    const box = cell.getBoundingClientRect();
    return { visible: box.width > 0, fits: cell.scrollWidth <= cell.clientWidth, within: box.left >= 0 && box.right <= innerWidth };
  }));
  expect(counters).toHaveLength(4);
  expect(counters.every(counter => counter.visible && counter.fits && counter.within)).toBe(true);
}

test('Gate controls and scanner remain reachable above collapsed scan history at each target size', async ({ page }, info) => {
  await start(page);
  await control(page, 'boarding-open');
  await openGate(page);
  await ready(page);
  const token = (await snapshot(page)).state.boardingDocuments.find(document => document.passengerLegId === 'pax-005-leg-102')!.token;
  for (let attempt = 0; attempt < 9; attempt++) await scan(page, token);
  await expect(page.locator('.recent-scans')).not.toHaveAttribute('open');
  await expect(page.locator('.recent-scans summary')).toHaveText('Recent scan attempts · 8');
  for (const [width, height] of [[1280, 800], [1024, 800], [390, 844], [320, 700]]) {
    await page.setViewportSize({ width: width!, height: height! });
    await page.evaluate(() => window.scrollTo(0, 0));
    await noClipping(page);
    const scanner = page.getByRole('textbox', { name: 'Scan virtual boarding token' });
    const stop = page.getByRole('button', { name: 'Stop boarding', exact: true });
    // The mobile navigation reserves its last 60px. Neither control may sit behind it.
    const boxes = await page.evaluate(() => {
      const input = document.querySelector('#boarding-scanner')!.getBoundingClientRect();
      const stop = [...document.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Stop boarding')!.getBoundingClientRect();
      const result = document.querySelector('.scan-result')!.getBoundingClientRect();
      return { inputBottom: input.bottom, stopBottom: stop.bottom, resultBottom: result.bottom, limit: innerHeight - (innerWidth <= 780 ? 60 : 0) };
    });
    expect(boxes.inputBottom).toBeLessThanOrEqual(boxes.limit);
    expect(boxes.stopBottom).toBeLessThanOrEqual(boxes.limit);
    expect(boxes.resultBottom).toBeLessThanOrEqual(boxes.limit);
    await expect(stop).toBeEnabled();
    await scanner.focus();
    await expect(scanner).toBeFocused();
    await page.screenshot({ path: info.outputPath(`gate-after-scans-${width}.png`), fullPage: true });
  }
  await page.getByRole('tab', { name: 'Closeout', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Close out flight', exact: true })).toBeDisabled();
  await expect(page.locator('.prerequisite')).toContainText('Stop boarding');
  await expect(page.getByRole('tabpanel', { name: 'Closeout', exact: true })).toBeVisible();
});

test('Home search and the active traveller, task, and manifest filters survive desk navigation', async ({ page }, info) => {
  await start(page);
  await openPnr(page, 'LAB100');
  await page.getByRole('checkbox', { name: 'Select Maya Rios', exact: true }).uncheck();
  await page.getByRole('button', { name: 'Noah Rios', exact: true }).click();
  const overview = page.getByRole('tab', { name: 'Overview', exact: true });
  await overview.focus();
  await overview.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Seats', exact: true })).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Choose a seat for Noah Rios', exact: true })).toBeVisible();
  const panels = await page.getByRole('tablist', { name: 'Reservation sections' }).getByRole('tab').evaluateAll(tabs => tabs.map(tab => document.getElementById(tab.getAttribute('aria-controls')!)?.getAttribute('role')));
  expect(panels).toEqual(['tabpanel', 'tabpanel', 'tabpanel', 'tabpanel']);
  for (const [width, height] of [[390, 844], [320, 700], [320, 560]]) {
    await page.setViewportSize({ width: width!, height: height! });
    const map = page.locator('.seatmap');
    await map.evaluate(element => { element.scrollTop = 0; });
    const first = await map.locator('button').first().boundingBox();
    const bounds = await map.boundingBox();
    expect(first!.y).toBeGreaterThanOrEqual(bounds!.y);
    const seat = page.getByRole('button', { name: 'Seat 20B, free', exact: true });
    await page.getByRole('tab', { name: 'Seats', exact: true }).focus();
    await seat.focus();
    const focusPosition = await seat.evaluate(element => {
      const box = element.getBoundingClientRect();
      const covering = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return { visible: element.contains(covering), top: box.top, bottom: box.bottom, covering: covering?.className, viewport: { width: innerWidth, height: innerHeight }, scrollY };
    });
    expect(focusPosition, 'Keyboard focus must stay clear of sticky context and navigation').toMatchObject({ visible: true });
    await seat.press('Enter');
    const assign = page.getByRole('button', { name: 'Assign 20B', exact: true });
    await expect(assign).toBeInViewport();
    expect((await assign.boundingBox())!.y + (await assign.boundingBox())!.height).toBeLessThanOrEqual(height! - 60);
    await page.screenshot({ path: info.outputPath(`seats-action-${width}x${height}.png`) });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Workspaces', exact: true }).click();
  await page.getByRole('button', { name: 'Return to current desk', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Seats', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Choose a seat for Noah Rios', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Gate', exact: true }).first().click();
  await page.getByRole('tab', { name: 'Manifest', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const manifest = page.locator('.manifest-scroll');
  await manifest.evaluate(element => { element.scrollTop = 650; element.scrollLeft = 100; });
  await expect.poll(() => manifest.evaluate(element => element.scrollTop)).toBe(650);
  await expect.poll(() => manifest.evaluate(element => element.scrollLeft)).toBe(100);
  await page.getByRole('button', { name: 'Workspaces', exact: true }).click();
  await page.getByRole('button', { name: 'Return to current desk', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Manifest', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => manifest.evaluate(element => element.scrollTop)).toBe(650);
  await expect.poll(() => manifest.evaluate(element => element.scrollLeft)).toBe(100);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByLabel('Filter passenger, PNR, or seat').fill('Rios');
  await page.getByLabel('Passenger category').selectOption('not-accepted');
  await page.getByRole('button', { name: 'Lobby', exact: true }).first().click();
  await expect(page.getByRole('tab', { name: 'Seats', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Choose a seat for Noah Rios', exact: true })).toBeVisible();
  await expect(page.getByText('1 selected for check-in', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Find a flight, PNR, or passenger' })).toHaveValue('LAB100');
  await page.getByRole('button', { name: 'Open PNR', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Choose a seat for Noah Rios', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Gate', exact: true }).first().click();
  await expect(page.getByRole('tab', { name: 'Manifest', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Filter passenger, PNR, or seat')).toHaveValue('Rios');
  await expect(page.getByLabel('Passenger category')).toHaveValue('not-accepted');
  await expect(page.locator('.roster tbody tr')).toHaveCount(2);
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  const previousRun = (await snapshot(page)).runId;
  await page.getByRole('button', { name: 'Run controls', exact: true }).click();
  await page.getByRole('button', { name: 'Reset this demo', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm reset', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Find a flight, PNR, or passenger' })).toHaveValue('');
  expect((await snapshot(page)).runId).not.toBe(previousRun);
});

test('workspace tasks keep invitation and source drafts independent and put failed actions beside their controls', async ({ page }, info) => {
  await page.goto('/');
  await page.getByRole('tab', { name: 'Staff lab', exact: true }).click();
  await page.getByLabel('Staff password').fill(password);
  await page.getByRole('button', { name: 'Sign in to staff lab', exact: true }).click();
  const tenantId = await page.evaluate(async () => {
    const session = await (await fetch('/api/v1/session')).json();
    const post = async (path: string, body: unknown) => {
      const response = await fetch('/api/v1' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': session.csrfToken }, body: JSON.stringify(body) });
      if (!response.ok) throw Error(await response.text());
      return response.json();
    };
    const tenant = await post('/platform/tenants', { name: 'UX synthetic airline' });
    const workspace = await post(`/platform/tenants/${tenant.id}/workspaces`, { name: 'UX connected desk', mode: 'connected', airlines: ['LAB'], stations: ['JFK'] });
    await post(`/platform/workspaces/${workspace.id}/grants`, { actorId: session.actorId, role: 'facilitator', airlines: ['LAB'], stations: ['JFK'] });
    for (let source = 0; source < 2; source++) await post(`/platform/workspaces/${workspace.id}/connections`, { profileId: 'browser-source' });
    return tenant.id;
  });
  await page.getByRole('button', { name: 'Workspaces', exact: true }).click();
  await page.getByRole('combobox', { name: 'Tenant', exact: true }).selectOption(tenantId);
  await expect(page.locator('.context-detail')).toContainText('UX connected desk');
  const workspaceOverview = page.getByRole('tab', { name: 'Overview', exact: true });
  await workspaceOverview.focus();
  await workspaceOverview.press('End');
  await expect(page.getByRole('tab', { name: 'Setup', exact: true })).toBeFocused();
  await page.keyboard.press('Home');
  await expect(workspaceOverview).toBeFocused();
  await workspaceOverview.press('ArrowRight');
  await expect(page.getByRole('tabpanel', { name: 'Sources', exact: true })).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(workspaceOverview).toBeFocused();
  await expect(page.getByRole('tablist', { name: 'Workspace tasks' }).locator('[tabindex="0"]')).toHaveCount(1);
  await workspaceTask(page, 'Access');
  await page.getByLabel('Workspace grant role').selectOption('airport-agent');
  await page.getByLabel('Grant stations').fill('BOS');
  await expect(page.getByLabel('Invitation workspace role')).toHaveValue('observer');
  await expect(page.getByLabel('Invitation stations')).toHaveValue('JFK');
  await page.getByLabel('Invitation workspace role').selectOption('facilitator');
  await expect(page.getByLabel('Workspace grant role')).toHaveValue('airport-agent');
  await expect(page.getByLabel('Grant stations')).toHaveValue('BOS');
  await workspaceTask(page, 'Sources');
  const first = page.locator('.connection-card').first();
  const second = page.locator('.connection-card').nth(1);
  await first.getByLabel(/Credential reference for/).fill('missing-test-secret');
  await expect(second.getByLabel(/Credential reference for/)).toHaveValue('');
  await first.getByRole('button', { name: 'Rotate credential', exact: true }).click();
  await expect(first.getByRole('alert')).toBeVisible();
  await expect(first.locator('.credential-form').getByRole('alert')).toBeInViewport();
  await expect(second.getByLabel(/Credential reference for/)).toHaveValue('');
  await second.getByRole('button', { name: 'Test source', exact: true }).click();
  await expect(second.getByRole('status')).toContainText('test completed');
  await expect(first.getByLabel(/Credential reference for/)).toHaveValue('missing-test-secret');
  await page.setViewportSize({ width: 390, height: 844 });
  await first.getByRole('button', { name: 'Preview source', exact: true }).click();
  await first.locator('.source-preview details summary').first().click();
  await first.getByText('Edit prepared source', { exact: true }).click();
  const prepared = first.locator('.source-comparison form');
  await prepared.getByLabel('Source stations', { exact: true }).fill('BOS');
  await prepared.getByRole('button', { name: 'Save prepared source', exact: true }).click();
  await expect(prepared.getByRole('alert')).toBeInViewport();
  await prepared.getByLabel('Source stations', { exact: true }).fill('JFK');
  await first.getByRole('button', { name: 'Synchronize source', exact: true }).click();
  await first.getByRole('button', { name: 'Activate source', exact: true }).click();
  await workspaceTask(page, 'Overview');
  const records = page.getByRole('table', { name: 'Authorized source observations', exact: true });
  await expect(records).toContainText('LAB 102');
  await expect(records.locator('details')).not.toHaveAttribute('open');
  await expect(records.locator('.source-record-summary')).toContainText('Source controlled-lab');
  await records.getByText(/Source facts and provenance/).click();
  await expect(records.getByText('Source namespace', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('workspace-overview-mobile.png'), fullPage: true });
});

test('lost hold and virtual output replies recover inside the active task without creating another operation', async ({ page }) => {
  await start(page, true, 'core-recovery');
  await openPnr(page, 'LAB101');
  await page.getByRole('button', { name: 'Lina Patel', exact: true }).click();
  const loseNext = async () => {
    await page.getByRole('button', { name: 'Run controls', exact: true }).click();
    await page.getByRole('button', { name: 'Lose next successful reply', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Lose next successful reply', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Close run controls' }).click();
  };
  await loseNext();
  await page.getByRole('button', { name: 'Resolve review hold', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Resolve review hold', exact: true });
  await page.getByLabel('Resolution reason').fill('Reviewed synthetic eligibility with the facilitator.');
  await page.getByRole('button', { name: 'Resolve hold', exact: true }).click();
  await expect(modal.getByRole('button', { name: 'Resolve original request', exact: true })).toBeVisible();
  await modal.getByRole('button', { name: 'Resolve original request', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Resolve review hold', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Check in 2 selected travellers', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Output pass', exact: true })).toBeEnabled();
  await loseNext();
  await page.getByRole('button', { name: 'Output pass', exact: true }).click();
  const output = page.locator('.document-panel');
  await expect(output.getByRole('button', { name: 'Resolve original request', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Resolve original request', exact: true })).toHaveCount(1);
  await output.getByRole('button', { name: 'Resolve original request', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Resolve original request', exact: true })).toHaveCount(0);
  const state = (await snapshot(page)).state;
  const leg = state.passengerLegs.find(passenger => passenger.passengerId === 'pax-003')!;
  expect(leg.hold).toBeFalsy();
  expect(leg.accepted).toBe(true);
  expect(state.printJobs.filter(job => job.documentId === leg.boardingDocumentId)).toHaveLength(1);
});

test('keyboard tabs, scoped retrieval, and deliberate flight changes keep each operation target explicit', async ({ page }, info) => {
  await page.goto('/');
  const visitor = page.getByRole('tab', { name: 'Visitor demo', exact: true });
  await visitor.focus();
  await visitor.press('End');
  await expect(page.getByRole('tab', { name: 'Join invitation', exact: true })).toBeFocused();
  await page.keyboard.press('Home');
  await expect(visitor).toBeFocused();
  await expect(page.getByRole('tablist', { name: 'Access options' }).locator('[tabindex="0"]')).toHaveCount(1);
  await start(page);
  const query = page.getByRole('textbox', { name: 'Find a flight, PNR, or passenger' });
  await page.getByRole('combobox', { name: 'Result type', exact: true }).selectOption('pnr');
  await query.fill('LAB100');
  const search = page.waitForResponse(response => response.url().includes('/search?'));
  await query.press('Enter');
  expect((await search).ok()).toBe(true);
  await expect(page.getByRole('heading', { name: 'Reservation results', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Flight results|Upcoming departures/ })).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Station', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Departure date', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/No flight matches/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Open PNR', exact: true }).click();
  const overview = page.getByRole('tab', { name: 'Overview', exact: true });
  await overview.focus();
  await overview.press('End');
  await expect(page.getByRole('tab', { name: 'History', exact: true })).toBeFocused();
  await page.keyboard.press('Home');
  await expect(overview).toBeFocused();
  await expect(page.getByRole('tablist', { name: 'Reservation sections' }).locator('[tabindex="0"]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await expect(query).toHaveValue('LAB100');
  await expect(page.getByRole('combobox', { name: 'Result type', exact: true })).toHaveValue('pnr');
  await expect(page.getByRole('button', { name: 'Open PNR', exact: true })).toHaveCount(1);
  await page.getByRole('button', { name: 'Clear search', exact: true }).click();
  await expect(query).toHaveValue('');
  await page.getByRole('combobox', { name: 'Result type', exact: true }).selectOption('flight');
  await page.getByRole('row').filter({ has: page.getByText('LAB102', { exact: true }) }).getByRole('button', { name: 'Lobby', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Choose a reservation · LAB102', exact: true })).toBeVisible();
  await expect(page.locator('.pnr-context')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Active traveller', exact: true })).toHaveCount(0);
  await page.getByRole('row').filter({ has: page.getByText('LAB100', { exact: true }) }).getByRole('button', { name: 'Open PNR', exact: true }).click();
  await page.getByRole('tab', { name: 'Seats', exact: true }).click();
  for (const [name, legId, seat] of [['Maya Rios', 'pax-001-leg-102', '20A'], ['Noah Rios', 'pax-002-leg-102', '20B']]) {
    await page.locator('.traveller-selector').getByRole('button', { name: new RegExp(name!) }).click();
    await page.getByRole('button', { name: `Seat ${seat}, free`, exact: true }).click();
    await page.getByRole('button', { name: `Assign ${seat}`, exact: true }).click();
    await expect.poll(async () => (await snapshot(page)).state.passengerLegs.find(leg => leg.id === legId)!.seat).toBe(seat);
  }
  await page.getByRole('tab', { name: 'Overview', exact: true }).click();
  await page.getByRole('button', { name: 'Check in 2 selected travellers', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).state.passengerLegs.filter(leg => ['pax-001-leg-102', 'pax-002-leg-102'].includes(leg.id) && leg.accepted)).toHaveLength(2);
  await page.getByRole('tab', { name: 'Bags', exact: true }).click();
  for (const [name, legId] of [['Maya Rios', 'pax-001-leg-102'], ['Noah Rios', 'pax-002-leg-102']]) {
    await page.locator('.traveller-selector').getByRole('button', { name: new RegExp(name!) }).click();
    await page.getByLabel('Bag weight (kg)', { exact: true }).fill('18');
    await page.getByRole('button', { name: 'Accept one bag', exact: true }).click();
    await expect.poll(async () => (await snapshot(page)).state.bags.filter(bag => bag.passengerLegId === legId && bag.accepted)).toHaveLength(1);
    await expect(page.getByRole('tab', { name: 'Bags', exact: true })).toHaveAttribute('aria-selected', 'true');
  }
  await openGate(page);
  await expect(page.getByRole('button', { name: 'Start boarding', exact: true })).toBeDisabled();
  await expect(page.locator('.gate-readiness .prerequisite')).toContainText('Boarding opens at 13:30 EDT');
  await expect(page.locator('.gate-readiness summary')).toContainText('0 of 3 acknowledged');
  const boarding = page.getByRole('tab', { name: 'Boarding', exact: true });
  await boarding.focus();
  await boarding.press('End');
  await expect(page.getByRole('tab', { name: 'Closeout', exact: true })).toBeFocused();
  await page.keyboard.press('Home');
  await expect(boarding).toBeFocused();
  await expect(page.getByRole('tablist', { name: 'Gate tasks' }).locator('[tabindex="0"]')).toHaveCount(1);
  const other = (await snapshot(page)).state.flights.find(flight => flight.id !== MAIN)!;
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await page.getByRole('combobox', { name: 'Station', exact: true }).selectOption(other.departureStation);
  await page.getByLabel('Departure date', { exact: true }).fill(other.departureLocalDate ?? other.originDate);
  await query.fill(other.displayFlight);
  const flightSearch = page.waitForResponse(response => response.url().includes('/search?'));
  await query.press('Enter');
  expect((await flightSearch).ok()).toBe(true);
  await page.getByRole('row').filter({ has: page.getByText(other.displayFlight, { exact: true }) }).getByRole('button', { name: 'Gate', exact: true }).click();
  await expect(page.locator('.flight-identity')).toContainText(other.displayFlight);
  await expect(page.locator('.pnr-context')).toHaveCount(0);
  await expect(page.locator('.roster tbody tr.selected')).toHaveCount(0);
  await expect(page.locator('.gate-selected')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('changed-flight-target.png'), fullPage: true });
});

test('Run controls keep real rejection and original-request recovery visible without covering the close action', async ({ page }, info) => {
  await start(page, true);
  const runId = (await snapshot(page)).runId;
  const session = await (await page.request.get('/api/v1/session')).json();
  await page.setViewportSize({ width: 320, height: 700 });
  await page.getByRole('button', { name: 'Run controls', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Run controls', exact: true });
  const feedback = drawer.getByRole('region', { name: 'Run control feedback', exact: true });
  const form = drawer.getByRole('form', { name: 'Change flight gate and delay', exact: true });
  await expect(form).toContainText('LAB102 · 2026-10-04 · Gate B12');
  let raced = false;
  const submitted: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/commands') && request.postDataJSON()?.command === 'changeGateAndDelay') submitted.push(request.postDataJSON().operationId);
  });
  await page.route('**/commands', async route => {
    const original = route.request().postDataJSON();
    if (original.command === 'changeGateAndDelay' && !raced) {
      raced = true;
      const concurrent = await page.request.post(`/api/v1/runs/${runId}/commands`, {
        headers: { 'X-CSRF-Token': session.csrfToken, Origin: new URL(page.url()).origin },
        data: { ...original, operationId: await page.evaluate(() => crypto.randomUUID()), payload: { ...original.payload, gate: 'B17', delayMinutes: 1 } },
      });
      expect((await concurrent.json()).outcome.status).toBe('committed');
    }
    await route.continue();
  });
  const rejection = page.waitForResponse(response => response.url().endsWith('/commands') && response.request().postDataJSON()?.command === 'changeGateAndDelay');
  await form.getByRole('button', { name: 'Change gate and delay', exact: true }).click();
  const rejected = await (await rejection).json();
  expect(rejected.outcome.status).toBe('rejected');
  await page.unroute('**/commands');
  await expect(feedback).toContainText(rejected.outcome.message);
  await drawer.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect(feedback).toBeInViewport();
  await expect(drawer.getByRole('button', { name: 'Close run controls', exact: true })).toBeInViewport();
  const header = await drawer.locator('.sheet-heading').boundingBox();
  expect((await feedback.boundingBox())!.y).toBeGreaterThanOrEqual(header!.y + header!.height);
  await drawer.getByRole('button', { name: 'Lose next successful reply', exact: true }).click();
  await expect(drawer.getByRole('button', { name: 'Lose next successful reply', exact: true })).toBeEnabled();
  await form.getByLabel('New gate', { exact: true }).fill('B19');
  await form.getByRole('button', { name: 'Change gate and delay', exact: true }).click();
  await expect(feedback.getByText('Result not confirmed', { exact: true })).toBeVisible();
  await drawer.evaluate(element => { element.scrollTop = element.scrollHeight; });
  const resolve = feedback.getByRole('button', { name: 'Resolve original request', exact: true });
  await expect(resolve).toBeInViewport();
  await expect(drawer.getByRole('button', { name: 'Close run controls', exact: true })).toBeInViewport();
  const original = await page.evaluate(() => JSON.parse(Object.entries(sessionStorage).find(([key]) => key.startsWith('airline-pending-v1:'))![1]));
  expect(original.operationId).toBe(submitted.at(-1));
  expect(original.payload.gate).toBe('B19');
  await resolve.click();
  await expect(feedback.getByText('Completed', { exact: true })).toBeVisible();
  expect(submitted).toHaveLength(2);
  expect((await snapshot(page)).state.flights.find(flight => flight.id === MAIN)!.gate).toBe('B19');
  await page.screenshot({ path: info.outputPath('run-controls-recovered-at-bottom.png') });
});
