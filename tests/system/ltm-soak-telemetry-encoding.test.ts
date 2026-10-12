import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { encodeSoakTelemetryLine } from '../../scripts/lib/ltm-soak-telemetry-encoding.ts';
import { decodeSoakTelemetryLine } from '../../scripts/lib/ltm-soak-telemetry.ts';

// Proposed wire fixture only. These literal times earn zero production coverage.
const expected = '{"body":{"clockSpeed":1,"clockState":"running","eventType":"clock.changed","journalCursor":7,"operationRef":{"format":"uuid","value":"ABCDEFAB-1234-4000-8000-123456789ABC"},"runRef":{"format":"uuid","value":"00000000-0000-4000-8000-000000000001"},"simulationTime":"2026-10-12T00:00:00.000Z"},"connections":{"open":0,"state":"tracked"},"emittedAt":"2026-10-12T00:00:00.001Z","kind":"native-save","monotonicNs":"123456789","processInstanceId":"00000000-0000-4000-8000-000000000002","schema":"ltm-runtime-telemetry","sequence":1,"version":1}\n';
function fixture() { return JSON.parse(expected); }

async function childOutput(input: unknown) {
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e',
    'import{encodeSoakTelemetryLine}from"./scripts/lib/ltm-soak-telemetry-encoding.ts";try{process.stdout.write(encodeSoakTelemetryLine(JSON.parse(process.argv[1])));}catch(error){process.stdout.write(error.message+"\\n");process.exitCode=2;}',
    JSON.stringify(input)], { stdio: ['ignore', 'pipe', 'pipe'] });
  const exit = new Promise<number | null>((resolve, reject) => {
    child.once('error', () => reject(new Error('Synthetic encoder child failed')));
    child.once('close', (code) => resolve(code));
  });
  async function collect(stream: AsyncIterable<Uint8Array>) { const chunks: Buffer[] = []; for await (const chunk of stream) chunks.push(Buffer.from(chunk)); return Buffer.concat(chunks); }
  const [stdout, stderr, code] = await Promise.all([collect(child.stdout!), collect(child.stderr!), exit]);
  return { stdout, stderr, code };
}

test('the producer receives exact canonical LF bytes with original UUID case and no caller mutation', () => {
  const original = fixture();
  const input = Object.fromEntries(Object.entries(original).reverse());
  input.body = Object.fromEntries(Object.entries(original.body).reverse());
  Object.freeze(original.body.operationRef); Object.freeze(original.body.runRef); Object.freeze(original.connections);
  Object.freeze(input.body); Object.freeze(input);
  const before = structuredClone(input);
  const bytes = encodeSoakTelemetryLine(input);
  assert.deepEqual(bytes, Buffer.from(expected));
  assert.deepEqual(input, before);
  assert.deepEqual(decodeSoakTelemetryLine(bytes, 'stdout').bytes, Buffer.from(expected));
});

test('unknown sensitive fields refuse the entire row instead of being silently dropped', () => {
  for (const edit of [
    (row: any) => { row.pnr = 'SYN123'; }, (row: any) => { row.body.customerName = 'Synthetic Example'; },
    (row: any) => { row.body.token = 'synthetic-secret'; }, (row: any) => { row.connections.error = new Error('synthetic-secret'); },
    (row: any) => { row.body.runRef.payload = { token: 'synthetic-secret' }; },
  ]) {
    const input = fixture(); edit(input);
    assert.throws(() => encodeSoakTelemetryLine(input), { message: 'Telemetry row refused' });
  }
});

test('snapshotting refuses accessors, proxies and hidden fields without executing caller code', () => {
  for (const [part, key] of [['envelope', 'sequence'], ['body', 'journalCursor'], ['reference', 'value'], ['connections', 'open']] as const) {
    const input = fixture();
    const target = part === 'envelope' ? input : part === 'body' ? input.body : part === 'reference' ? input.body.runRef : input.connections;
    const original = target[key];
    let calls = 0;
    Object.defineProperty(target, key, { enumerable: true, get() { calls++; return original; } });
    assert.throws(() => encodeSoakTelemetryLine(input), { message: 'Telemetry row refused' });
    assert.equal(calls, 0);
  }
  let traps = 0;
  const proxy = new Proxy(fixture(), { ownKeys(target) { traps++; return Reflect.ownKeys(target); } });
  assert.throws(() => encodeSoakTelemetryLine(proxy), { message: 'Telemetry row refused' });
  assert.equal(traps, 0);
  for (const key of ['hidden', Symbol('synthetic-secret')]) {
    const input = fixture();
    Object.defineProperty(input, key, { value: 'synthetic-secret' });
    assert.throws(() => encodeSoakTelemetryLine(input), { message: 'Telemetry row refused' });
  }
});

test('supplied noncanonical or unbounded scalar values refuse rather than disappear or run serialization hooks', () => {
  for (const edit of [
    (row: any) => { row.body.outcomeCodeDigest = undefined; }, (row: any) => { row.connections.open = -0; },
    (row: any) => { row.monotonicNs = '0123'; }, (row: any) => { row.emittedAt = new Date('2026-10-12T00:00:00.001Z'); },
    (row: any) => { row.sequence = Number.MAX_SAFE_INTEGER + 1; }, (row: any) => { row.sequence = Infinity; },
    (row: any) => { row.kind = 'x'.repeat(100_000); }, (row: any) => { row.body.runRef.value = Symbol('synthetic-secret'); },
    (row: any) => { row.sequence = 1n; },
  ]) {
    const input = fixture(); edit(input);
    assert.throws(() => encodeSoakTelemetryLine(input), { message: 'Telemetry row refused' });
  }
  let calls = 0;
  const input = fixture();
  input.body.runRef.value = { toJSON() { calls++; return '00000000-0000-4000-8000-000000000001'; } };
  assert.throws(() => encodeSoakTelemetryLine(input), { message: 'Telemetry row refused' });
  assert.equal(calls, 0);
});

test('a real child emits the canonical row and only a fixed diagnostic for refused sensitive input', async () => {
  const accepted = await childOutput(fixture());
  assert.equal(accepted.code, 0); assert.equal(accepted.stderr.length, 0);
  assert.deepEqual(accepted.stdout, Buffer.from(expected));
  const sensitive = fixture(); sensitive.body.token = 'synthetic-secret';
  const refused = await childOutput(sensitive);
  assert.equal(refused.code, 2); assert.equal(refused.stderr.length, 0);
  assert.deepEqual(refused.stdout, Buffer.from('Telemetry row refused\n'));
});

test('the existing decoder remains the semantic authority for representative fixed categories and optional fields', () => {
  const input = fixture();
  const runRef = { format: 'uuid', value: '00000000-0000-4000-8000-000000000001' };
  for (const [kind, body, connections] of [
    ['native-save', { clockSpeed: 1, clockState: 'running', eventType: 'clock.changed', journalCursor: 7, operationRef: input.body.operationRef,
      outcomeCodeDigest: 'a'.repeat(64), runRef, simulationTime: '2026-10-12T00:00:00.000Z' }, { open: 0, state: 'tracked' }],
    ['native-operation', { actorKind: 'simulator', attempt: 0, command: 'checkIn', journalCursor: 7, operationRef: input.body.operationRef,
      outcomeCodeDigest: 'b'.repeat(64), runRef, simulationTime: '2026-10-12T00:00:00.000Z', workRef: runRef }, { open: 0, state: 'tracked' }],
    ['work-beat', { attempt: 0, beatResult: 'executed', journalCursor: 0, runRef, simulationTime: '2026-10-12T00:00:00.000Z', workRef: runRef }, { open: 0, state: 'tracked' }],
    ['generation-admission', { flightRef: { format: 'sha256', value: 'c'.repeat(64) }, generationCursor: 2, namespace: 3, runRef, scheduleDigest: 'd'.repeat(64) }, { open: 0, state: 'tracked' }],
    ['http-request', { connectionSequence: 3, methodClass: 'GET' }, { open: 1, state: 'tracked' }],
    ['connection-close', { connectionSequence: 3, hadError: false }, { open: 0, state: 'tracked' }],
    ['process-start', {}, { state: 'unattached' }], ['telemetry-fault', { code: 'STDERR_OBSERVED' }, { state: 'unavailable' }],
  ] as const) {
    const row = { ...input, body, connections, kind };
    const before = structuredClone(row);
    const normative = Buffer.from(JSON.stringify({ body, connections, emittedAt: input.emittedAt, kind, monotonicNs: input.monotonicNs,
      processInstanceId: input.processInstanceId, schema: input.schema, sequence: input.sequence, version: input.version }) + '\n');
    assert.deepEqual(encodeSoakTelemetryLine(row), normative);
    assert.deepEqual(row, before);
  }
  for (const invalid of [
    { ...input, kind: 'unreviewed-category' }, { ...input, sequence: undefined },
    { ...input, body: { ...input.body, clockSpeed: 2 } },
    { ...input, connections: { state: 'tracked' } },
  ]) assert.throws(() => encodeSoakTelemetryLine(invalid), { message: 'Telemetry row refused' });
});
