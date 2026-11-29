import { test, expect } from '@playwright/test';
import { start, openPnr, snapshot } from './helpers';

test('keyboard servicing, modal focus and responsive workstation layouts remain usable', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await start(page);
  const query = page.getByRole('textbox', { name: 'Find a flight, PNR, or passenger' });
  await query.fill('D8RS5C');
  const search = page.waitForResponse(r => r.url().includes('/search?') && r.request().method() === 'GET');
  await query.press('Enter');
  expect((await search).ok()).toBeTruthy();
  const open = page.getByRole('row').filter({ has: page.getByText('D8RS5C', { exact: true }) }).getByRole('button', { name: 'Open PNR' });
  await open.focus(); await open.press('Enter');
  const seats = page.getByRole('tab', { name: 'Seats', exact: true });
  await seats.focus(); await seats.press('Enter');
  const twentyA = page.getByRole('button', { name: 'Seat 20A, free', exact: true });
  await twentyA.focus(); await twentyA.press('Enter');
  const assign = page.getByRole('button', { name: 'Assign 20A', exact: true });
  await assign.focus(); await assign.press('Enter');
  await expect.poll(async () => (await snapshot(page)).state.passengerLegs.find(p => p.id === 'pax-001-leg-102')!.seat).toBe('20A');
  await openPnr(page, 'F8SS6W');
  await page.getByRole('button', { name: 'Lina Patel', exact: true }).click();
  const hold = page.getByRole('button', { name: 'Resolve review hold', exact: true });
  await hold.focus(); await hold.press('Enter');
  const reason = page.getByRole('textbox', { name: 'Resolution reason' });
  await expect(reason).toBeFocused();
  await expect(page.getByRole('button', { name: 'Resolve hold', exact: true })).toBeDisabled();
  await reason.fill('Reviewed synthetic eligibility in the lab.');
  const dialog = page.getByRole('dialog');
  for (let n = 0; n < 8; n++) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0); await expect(hold).toBeFocused();
  const controls = page.getByRole('button', { name: 'Run controls', exact: true });
  await controls.press('Enter');
  const drawer = page.getByRole('dialog');
  for (let n = 0; n < 12; n++) {
    await page.keyboard.press('Tab');
    expect(await drawer.evaluate(element => element.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0); await expect(controls).toBeFocused();
  const measurements: Record<string, unknown>[] = [];
  for (const screen of ['Home', 'Lobby', 'Gate']) {
    await page.getByRole('button', { name: screen, exact: true }).first().click();
    for (const [width, height] of [[1440, 900], [1280, 800], [1024, 800], [390, 844]]) {
      await page.setViewportSize({ width: width!, height: height! });
      const measured = await page.evaluate(() => {
        const overflow = document.documentElement.scrollWidth > window.innerWidth;
        const table = document.querySelector('.manifest-scroll');
        const box = table?.getBoundingClientRect();
        const rows = table ? Array.from(table.querySelectorAll('tbody tr')) : [];
        return { overflow, visibleManifestRows: box ? rows.filter(row => { const r = row.getBoundingClientRect(); return r.top >= box.top && r.bottom <= Math.min(box.bottom, window.innerHeight); }).length : null };
      });
      expect(measured.overflow).toBe(false);
      if (screen === 'Gate' && width! >= 1280) expect(measured.visibleManifestRows).toBeGreaterThanOrEqual(12);
      measurements.push({ screen, width, height, ...measured });
      await page.screenshot({ path: info.outputPath(`${screen.toLowerCase()}-${width}.png`), fullPage: true });
    }
  }
  await page.getByRole('button', { name: 'Focus scanner', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Scan virtual boarding token' })).toBeFocused();
  expect(errors).toEqual([]);
  await info.attach('responsive-and-keyboard', { body: JSON.stringify({ measurements, errors }, null, 2), contentType: 'application/json' });
});
