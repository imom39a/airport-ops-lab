import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { journalEventSchema, type JournalEvent, type Snapshot } from '@airline/contracts';
import { start, snapshot, openPnr, seat } from './helpers';

test('a repeated transaction and a missing transaction recover from a fresh snapshot without losing the seat draft', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const NativeEventSource = window.EventSource;
    const streams: EventSource[] = [];
    Object.defineProperty(window, '__testEventSources', { value: streams });
    window.EventSource = class extends NativeEventSource {
      constructor(url: string | URL, init?: EventSourceInit) { super(url, init); streams.push(this); }
    };
  });
  await start(page);
  await openPnr(page, 'LAB100');
  await seat(page, 'Maya Rios', '20A');
  await expect(page.getByText('Current', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Seat 20C, free', exact: true }).click();
  const before = await snapshot(page);
  const base = new URL(page.url()).origin;
  const cookie = (await page.context().cookies()).map(c => `${c.name}=${c.value}`).join('; ');
  const session = await (await page.request.get('/api/v1/session')).json();
  const workstationId = session.workstations.find((w: { runId: string; mode: string }) => w.runId === before.runId && w.mode === 'lobby').workstationId;
  await page.context().setOffline(true);
  // Chromium's offline flag leaves existing SSE open. Exercise its transport-error boundary explicitly.
  await page.evaluate(() => {
    const streams = (window as unknown as { __testEventSources: EventSource[] }).__testEventSources;
    for (const stream of streams) if (stream.readyState !== EventSource.CLOSED) stream.dispatchEvent(new Event('error'));
  });
  await expect(page.getByText('Reconnecting', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Assign 20C', exact: true })).toBeDisabled();
  const read = async (): Promise<Snapshot> => (await fetch(`${base}/api/v1/runs/${before.runId}/snapshot`, { headers: { Cookie: cookie } })).json();
  const command = async (name: string, payload: Record<string, unknown>, expected: Record<string, number>) => {
    const response = await fetch(`${base}/api/v1/runs/${before.runId}/commands`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: base, 'Content-Type': 'application/json', 'X-CSRF-Token': session.csrfToken },
      body: JSON.stringify({ operationId: randomUUID(), command: name, workstationId, payload, expected }),
    });
    expect(response.status).toBe(200);
    const receipt = await response.json();
    expect(receipt.outcome.status).toBe('committed');
    return receipt;
  };
  let state = (await read()).state;
  const noah = state.passengerLegs.find(p => p.id === 'pax-002-leg-102')!;
  const target = state.seats.find(s => s.flightLegId === noah.flightLegId && s.label === '20B')!;
  await command('assignSeat', { passengerLegId: noah.id, seat: '20B' }, { passengerLegRevision: noah.revision, targetSeatRevision: target.revision });
  state = (await read()).state;
  await command('checkIn', { passengerLegId: noah.id }, { passengerLegRevision: state.passengerLegs.find(p => p.id === noah.id)!.revision });
  const after = await read();
  expect(after.cursor.sequence).toBe(before.cursor.sequence + 2);

  // Read actual durable transactions. Inject only a repeated frame and a dropped frame.
  const controller = new AbortController();
  const response = await fetch(`${base}/api/v1/runs/${before.runId}/events?after=${before.cursor.sequence - 1}&workstationId=${workstationId}`, { headers: { Cookie: cookie }, signal: controller.signal });
  expect(response.status).toBe(200);
  const reader = response.body!.getReader();
  const transactions: JournalEvent[] = [];
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (!transactions.some(e => e.sequence === after.cursor.sequence)) {
      const chunk = await reader.read();
      expect(chunk.done).toBe(false);
      buffer += decoder.decode(chunk.value, { stream: true });
      let boundary: number;
      while ((boundary = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
        if (!frame.includes('event: transaction')) continue;
        const data = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).join('\n');
        transactions.push(journalEventSchema.parse(JSON.parse(data)));
      }
    }
  } finally { controller.abort(); reader.releaseLock(); }
  const repeated = transactions.find(e => e.sequence === before.cursor.sequence)!;
  const withGap = transactions.find(e => e.sequence === after.cursor.sequence)!;
  expect(repeated).toBeTruthy(); expect(withGap).toBeTruthy();
  let injected = false;
  await page.route('**/events?**', async route => {
    if (injected) { await route.continue(); return; }
    injected = true;
    const body = [repeated, withGap].map(event => `id: ${event.runId}:${event.sequence}\nevent: transaction\ndata: ${JSON.stringify(event)}\n\n`).join('');
    await route.fulfill({ status: 200, contentType: 'text/event-stream', headers: { 'Cache-Control': 'no-cache' }, body });
  });
  const fresh = page.waitForResponse(r => r.url().endsWith('/snapshot') && r.request().method() === 'GET');
  await page.context().setOffline(false);
  expect((await fresh).ok()).toBeTruthy();
  await expect.poll(() => injected).toBe(true);
  await expect(page.getByText('Current', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Choose a seat for Maya Rios', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Assign 20C', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Assign 20C', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).state.passengerLegs.find(p => p.id === 'pax-001-leg-102')!.seat).toBe('20C');
  await expect(page.getByText('Current', { exact: true }).first()).toBeVisible();
  const final = await snapshot(page);
  expect(final.state.passengerLegs.find(p => p.id === noah.id)).toMatchObject({ seat: '20B', accepted: true });
  expect(final.state.audit.filter(a => a.operationId === withGap.operationId)).toHaveLength(1);
  expect(final.state.seats.filter(s => ['20B', '20C'].includes(s.label) && s.flightLegId === noah.flightLegId).map(s => s.passengerLegId).sort()).toEqual(['pax-001-leg-102', 'pax-002-leg-102']);
  expect(errors).toEqual([]);
});
