import { test, expect, type Page } from '@playwright/test';
import { start, openPnr, openGate, ready, control, scan, snapshot, password, workspaceTask } from './helpers';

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
      return { inputBottom: input.bottom, stopBottom: stop.bottom, limit: innerHeight - (innerWidth <= 780 ? 60 : 0) };
    });
    expect(boxes.inputBottom).toBeLessThanOrEqual(boxes.limit);
    expect(boxes.stopBottom).toBeLessThanOrEqual(boxes.limit);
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
  await page.getByRole('button', { name: 'Noah Rios', exact: true }).click();
  const overview = page.getByRole('tab', { name: 'Overview', exact: true });
  await overview.focus();
  await overview.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Seats', exact: true })).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Choose a seat for Noah Rios', exact: true })).toBeVisible();
  const panels = await page.getByRole('tablist', { name: 'Reservation sections' }).getByRole('tab').evaluateAll(tabs => tabs.map(tab => document.getElementById(tab.getAttribute('aria-controls')!)?.getAttribute('role')));
  expect(panels).toEqual(['tabpanel', 'tabpanel', 'tabpanel', 'tabpanel']);
  for (const [width, height] of [[390, 844], [320, 700]]) {
    await page.setViewportSize({ width: width!, height: height! });
    const map = page.locator('.seatmap');
    await map.evaluate(element => { element.scrollTop = 0; });
    const first = await map.locator('button').first().boundingBox();
    const bounds = await map.boundingBox();
    expect(first!.y).toBeGreaterThanOrEqual(bounds!.y);
    await page.getByRole('button', { name: 'Seat 20B, free', exact: true }).click();
    const assign = page.getByRole('button', { name: 'Assign 20B', exact: true });
    await expect(assign).toBeInViewport();
    expect((await assign.boundingBox())!.y + (await assign.boundingBox())!.height).toBeLessThanOrEqual(height! - 60);
    await page.screenshot({ path: info.outputPath(`seats-action-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Workspaces', exact: true }).click();
  await page.getByRole('button', { name: 'Return to current desk', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Seats', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Choose a seat for Noah Rios', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Gate', exact: true }).first().click();
  await page.getByRole('tab', { name: 'Manifest', exact: true }).click();
  await page.getByLabel('Filter passenger, PNR, or seat').fill('Rios');
  await page.getByLabel('Passenger category').selectOption('not-accepted');
  await page.getByRole('button', { name: 'Lobby', exact: true }).first().click();
  await expect(page.getByRole('tab', { name: 'Seats', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Choose a seat for Noah Rios', exact: true })).toBeVisible();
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
  await expect(second.getByLabel(/Credential reference for/)).toHaveValue('');
  await second.getByRole('button', { name: 'Test source', exact: true }).click();
  await expect(second.getByRole('status')).toContainText('test completed');
  await expect(first.getByLabel(/Credential reference for/)).toHaveValue('missing-test-secret');
  await first.getByRole('button', { name: 'Synchronize source', exact: true }).click();
  await first.getByRole('button', { name: 'Activate source', exact: true }).click();
  await workspaceTask(page, 'Overview');
  const records = page.getByRole('table', { name: 'Authorized source observations', exact: true });
  await expect(records).toContainText('LAB 102');
  await expect(records.locator('details')).not.toHaveAttribute('open');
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
