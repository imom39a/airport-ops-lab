export {};

const backend = process.env.OPS_SERVICE_URL ?? `http://127.0.0.1:${process.env.OPS_PORT ?? '4318'}`;
const preset = process.argv[2] ?? 'normal';
if (!['normal', 'core-recovery'].includes(preset)) throw new Error('Usage: pnpm seed [normal|core-recovery]');
const session = await fetch(backend + '/api/v1/session');
const cookie = session.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
if (!session.ok) throw new Error('The configured service did not create a session.');
const credentials = await session.json() as { csrfToken: string; expectedOrigin?: string };
const origin = process.env.OPS_ORIGIN ?? credentials.expectedOrigin ?? backend;
const result = await fetch(backend + '/api/v1/runs', { method: 'POST', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', 'X-CSRF-Token': credentials.csrfToken }, body: JSON.stringify({ preset, kind: 'visitor' }) });
const snapshot = await result.json() as { runId?: string; state?: { flights: unknown[]; passengers: unknown[] }; error?: { message: string } };
if (!result.ok) throw new Error(snapshot.error?.message ?? 'Seed failed.');
console.log(`Created isolated ${preset} run ${snapshot.runId}: ${snapshot.state?.flights.length} flights and ${snapshot.state?.passengers.length} synthetic passengers.`);
console.log('Use the workstation Start private demo action for a browser-owned run. This CLI seed has its own session scope.');
