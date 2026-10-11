import { expect, type Page, type Browser } from '@playwright/test';
import type { Snapshot } from '@airline/contracts';

export const MAIN = 'leg-102-20261004';
export const password = 'Synthetic-browser-testing-only-2026';
export async function start(page: Page, staff = false, preset = 'normal') {
  await page.goto('/');
  if (staff) {
    await page.getByRole('tab', { name: 'Staff lab', exact: true }).click();
    await page.getByLabel('Staff password').fill(password);
    await page.getByRole('button', { name: 'Sign in to staff lab' }).click();
    await page.getByLabel('Staff preset').selectOption(preset);
    await page.getByRole('button', { name: 'Create staff run' }).click();
  } else {
    await page.getByLabel('Demo scenario').selectOption(preset);
    await page.getByRole('button', { name: 'Start private demo' }).click();
  }
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await expect(page.getByText('Current', { exact: true }).first()).toBeVisible();
}
export async function snapshot(page: Page): Promise<Snapshot> {
  const runId = await page.evaluate(() => localStorage.getItem('airline-run'));
  const response = await page.request.get(`/api/v1/runs/${runId}/snapshot`);
  expect(response.ok()).toBeTruthy();
  return response.json();
}
export async function search(page: Page, query: string) {
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await page.getByRole('textbox', { name: 'Find a flight, PNR, or passenger' }).fill(query);
  const response = page.waitForResponse(r => r.url().includes('/search?') && r.request().method() === 'GET');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  expect((await response).ok()).toBeTruthy();
  await expect(page.getByRole('button', { name: 'Search', exact: true })).toBeEnabled();
}
export async function openPnr(page: Page, locator: string) {
  await search(page, locator);
  await page.getByRole('row').filter({ has: page.getByText(locator, { exact: true }) }).getByRole('button', { name: 'Open PNR' }).click();
  await expect(page.getByRole('heading', { name: 'Lobby', exact: true })).toBeVisible();
}
export async function seat(page: Page, passenger: string, label: string) {
  await page.getByRole('tab', { name: 'Overview', exact: true }).click();
  await page.getByRole('button', { name: passenger, exact: true }).click();
  await page.getByRole('tab', { name: 'Seats', exact: true }).click();
  await page.getByRole('button', { name: `Seat ${label}, free`, exact: true }).click();
  await page.getByRole('button', { name: `Assign ${label}`, exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).state.passengerLegs.find(p => (p.passengerId === (passenger === 'Maya Rios' ? 'pax-001' : 'pax-002')))?.seat).toBe(label);
}
export async function control(page: Page, milestone: string) {
  await page.getByRole('button', { name: 'Run controls', exact: true }).click();
  await page.getByRole('combobox', { name: 'Advance to milestone', exact: true }).selectOption(milestone);
  await page.getByRole('button', { name: 'Advance and pause', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Advance and pause', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Close run controls' }).click();
}
export async function openGate(page: Page) {
  await page.getByRole('button', { name: 'Gate', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Gate', exact: true })).toBeVisible();
  const bind = page.getByRole('button', { name: /Bind reader to/ });
  if (await bind.count()) await bind.click();
}
export async function ready(page: Page, gate = 'B12', flightId = MAIN) {
  const flight = (await snapshot(page)).state.flights.find(f => f.id === flightId)!;
  const binding = page.getByRole('button', { name: `Bind reader to ${gate}`, exact: true });
  if (await binding.count()) { await binding.click(); await expect(binding).toHaveCount(0); }
  for (const label of ['Gate prepared', `Aircraft ${flight.aircraftId} acknowledged`, `Reader at ${gate} acknowledged`]) {
    const box = page.getByRole('checkbox', { name: label, exact: true, includeHidden: true });
    if (!(await box.isChecked())) await box.click();
    await expect(box).toBeChecked();
  }
  await page.getByRole('button', { name: 'Start boarding', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).state.flights.find(f => f.id === flightId)!.mode).toBe('boarding');
  await expect(page.getByRole('button', { name: 'Start boarding', exact: true })).toBeDisabled();
}

export async function invite(lobby: Page, browser: Browser, role = 'airport-agent') {
  await lobby.getByRole('button', { name: 'Run controls', exact: true }).click();
  await lobby.getByRole('combobox', { name: 'Invitation role', exact: true }).selectOption(role);
  await lobby.getByRole('button', { name: 'Create single-use invitation', exact: true }).click();
  const token = await lobby.getByLabel(/Invitation token/).inputValue();
  await lobby.getByRole('button', { name: 'Close run controls' }).click();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage(); await page.goto('/');
  await page.getByRole('tab', { name: 'Join invitation', exact: true }).click();
  await page.getByLabel('Invitation token', { exact: true }).fill(token);
  await page.getByRole('button', { name: 'Join shared run' }).click();
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  return { page, context };
}
export async function scan(page: Page, token: string) {
  const input = page.getByRole('textbox', { name: 'Scan virtual boarding token' });
  await input.fill(token);
  await expect(page.getByRole('button', { name: 'Board', exact: true })).toBeEnabled();
  const response = page.waitForResponse(r => r.url().endsWith('/commands') && r.request().postDataJSON()?.command === 'boardPassenger');
  await input.press('Enter');
  expect([200, 409, 422]).toContain((await response).status());
  await expect(page.getByRole('button', { name: 'Recording', exact: true })).toHaveCount(0);
  await expect(input).toBeFocused();
}

export async function workspaceTask(page: Page, name: string) {
  const tab = page.getByRole('tab', { name, exact: true });
  if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

export async function holdNextRequest(page: Page, url: string, options: { response?: boolean; allUntilReleased?: boolean } = {}) {
  let released = false;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let reached!: () => void;
  const started = new Promise<void>(resolve => { reached = resolve; });
  await page.route(url, async route => {
    if (released) { await route.continue(); return; }
    const response = options.response ? await route.fetch() : undefined;
    reached();
    await held;
    if (response) await route.fulfill({ response });
    else await route.continue();
  }, options.allUntilReleased ? undefined : { times: 1 });
  return { started, release: () => { released = true; release(); } };
}
