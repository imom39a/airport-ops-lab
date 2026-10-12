import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { decodeSoakTelemetryLine } from '../../scripts/lib/ltm-soak-telemetry.ts';

// Synthetic protocol fixture. No child output proves production clocks or covered hours.
const nativeLine = '{"body":{"clockSpeed":1,"clockState":"running","eventType":"clock.changed","journalCursor":7,"operationRef":{"format":"uuid","value":"ABCDEFAB-1234-4000-8000-123456789ABC"},"runRef":{"format":"uuid","value":"00000000-0000-4000-8000-000000000001"},"simulationTime":"2026-10-12T00:00:00.000Z"},"connections":{"open":0,"state":"tracked"},"emittedAt":"2026-10-12T00:00:00.001Z","kind":"native-save","monotonicNs":"123456789","processInstanceId":"00000000-0000-4000-8000-000000000002","schema":"ltm-runtime-telemetry","sequence":1,"version":1}\n';

async function childBytes(bytes: Uint8Array, channel: 'stdout' | 'stderr' = 'stdout') {
  const child = spawn(process.execPath, ['-e', `process.${channel}.write(Buffer.from(process.argv[1], "hex"))`, Buffer.from(bytes).toString('hex')], { stdio: ['ignore', 'pipe', 'pipe'] });
  const completion = new Promise<void>((resolve, reject) => {
    child.once('error', () => reject(new Error('Synthetic child failed')));
    child.once('close', (code, signal) => code === 0 && signal === null ? resolve() : reject(new Error('Synthetic child failed')));
  });
  const stream = channel === 'stdout' ? child.stdout! : child.stderr!;
  const pieces: Buffer[] = [];
  for await (const piece of stream) pieces.push(Buffer.from(piece));
  await completion;
  return Buffer.concat(pieces);
}
function changed(edit: (row: any) => void) {
  const row = JSON.parse(nativeLine);
  edit(row);
  return Buffer.from(JSON.stringify(row) + '\n');
}
const runRef = { format: 'uuid', value: '00000000-0000-4000-8000-000000000001' };
const operationRef = { format: 'uuid', value: 'ABCDEFAB-1234-4000-8000-123456789ABC' };
function line(kind: string, body: Record<string, unknown>, connections: Record<string, unknown> = { open: 0, state: 'tracked' }) {
  return Buffer.from(JSON.stringify({ body, connections, emittedAt: '2026-10-12T00:00:00.001Z', kind,
    monotonicNs: '123456789', processInstanceId: '00000000-0000-4000-8000-000000000002', schema: 'ltm-runtime-telemetry', sequence: 1, version: 1 }) + '\n');
}

test('an actual stdout line preserves exact safe UUID identity and admitted wire bytes', async () => {
  const wire = await childBytes(Buffer.from(nativeLine));
  const decoded = decodeSoakTelemetryLine(wire, 'stdout');
  assert.deepEqual(decoded.bytes, Buffer.from(nativeLine));
  assert.deepEqual(decoded.row, JSON.parse(nativeLine));
  assert.equal(decoded.bytes.includes(Buffer.from('ABCDEFAB-1234-4000-8000-123456789ABC')), true);
  wire.fill(0);
  assert.deepEqual(decoded.bytes, Buffer.from(nativeLine));
});

test('a schema-looking line on actual stderr refuses semantic admission', async () => {
  const wire = await childBytes(Buffer.from(nativeLine), 'stderr');
  assert.throws(() => decodeSoakTelemetryLine(wire, 'stderr'), { message: 'Telemetry line refused' });
});

test('missing counters and malformed envelope scalars from a real stdout pipe refuse instead of becoming zero', async () => {
  for (const edit of [
    (row: any) => { delete row.sequence; }, (row: any) => { delete row.connections.open; },
    (row: any) => { row.sequence = Number.MAX_SAFE_INTEGER + 1; }, (row: any) => { row.sequence = 0; },
    (row: any) => { row.connections.open = -1; }, (row: any) => { row.connections.extra = 'synthetic-token'; },
    (row: any) => { row.schema = 'unreviewed'; }, (row: any) => { row.version = 2; },
    (row: any) => { row.processInstanceId = 'synthetic-name'; }, (row: any) => { row.emittedAt = '2026-02-30T00:00:00.000Z'; },
    (row: any) => { row.monotonicNs = '1e8'; }, (row: any) => { row.body = []; },
    (row: any) => { row.customerName = 'Synthetic Example'; },
  ]) {
    const wire = await childBytes(changed(edit));
    assert.throws(() => decodeSoakTelemetryLine(wire, 'stdout'), { message: 'Telemetry line refused' });
  }
});

test('native-save requires safe scoped references and actual declared clock/cursor fields without raw passenger or errors', async () => {
  for (const edit of [
    (row: any) => { delete row.body.journalCursor; }, (row: any) => { delete row.body.clockState; },
    (row: any) => { delete row.body.clockSpeed; }, (row: any) => { row.body.clockSpeed = 2; },
    (row: any) => { row.body.clockState = 'healthy'; }, (row: any) => { row.body.eventType = 'unknown'; },
    (row: any) => { row.body.journalCursor = 0; }, (row: any) => { row.body.runRef.value = 'PNR123'; },
    (row: any) => { row.body.operationRef.format = 'name'; }, (row: any) => { row.body.runRef.extra = 'synthetic-token'; },
    (row: any) => { row.body.outcomeCodeDigest = 'OK'; }, (row: any) => { row.body.simulationTime = '2026-13-01T00:00:00.000Z'; },
    (row: any) => { row.body.pnr = 'SYN123'; }, (row: any) => { row.body.customerName = 'Synthetic Example'; },
    (row: any) => { row.body.token = 'synthetic-secret'; }, (row: any) => { row.body.error = { message: 'synthetic-secret' }; },
  ]) {
    const wire = await childBytes(changed(edit));
    assert.throws(() => decodeSoakTelemetryLine(wire, 'stdout'), { message: 'Telemetry line refused' });
  }
});

test('canonical byte admission rejects duplicate keys, ambiguity, malformed bytes, truncation and oversized lines', async () => {
  const bytes = Buffer.from(nativeLine);
  for (const candidate of [
    Buffer.from(nativeLine.replace('{"body":', '{"body":{"token":"synthetic-secret"},"body":')),
    Buffer.from(nativeLine.replace('"sequence":1', '"sequence":999,"sequence":1')),
    Buffer.from(nativeLine.replace('"sequence":1', '"sequence":1.0')),
    Buffer.from(nativeLine.replace('"sequence":1', '"\\u0073equence":1')),
    Buffer.from(nativeLine.replace('{"body":', '{ "body":')),
    Buffer.from(nativeLine.replace('"open":0,"state":"tracked"', '"state":"tracked","open":0')),
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes]),
    Buffer.concat([Buffer.from([0xff]), bytes]),
    Buffer.from(nativeLine.replace('\n', '\r\n')),
    bytes.subarray(0, bytes.length - 1), Buffer.concat([bytes, bytes]),
    Buffer.from(nativeLine.trimEnd() + ' '.repeat(8192) + '\n'),
  ]) {
    const wire = await childBytes(candidate);
    assert.throws(() => decodeSoakTelemetryLine(wire, 'stdout'), { message: 'Telemetry line refused' });
  }
});

test('native-operation accepts its distinct safe attribution and requires the work/attempt pair', async () => {
  const body = { actorKind: 'simulator', attempt: 0, command: 'checkIn', journalCursor: 8, operationRef,
    outcomeCodeDigest: 'a'.repeat(64), runRef, simulationTime: '2026-10-12T00:00:00.000Z', workRef: runRef };
  const wire = await childBytes(line('native-operation', body));
  assert.deepEqual(decodeSoakTelemetryLine(wire, 'stdout').bytes, wire);
  for (const field of ['attempt', 'workRef', 'outcomeCodeDigest']) {
    const changed: Record<string, unknown> = { ...body };
    delete changed[field];
    const invalid = await childBytes(line('native-operation', changed));
    assert.throws(() => decodeSoakTelemetryLine(invalid, 'stdout'), { message: 'Telemetry line refused' });
  }
  const employee = { actorKind: 'employee', command: 'checkIn', journalCursor: 8, operationRef,
    outcomeCodeDigest: 'b'.repeat(64), runRef, simulationTime: '2026-10-12T00:00:00.000Z' };
  const employeeWire = await childBytes(line('native-operation', employee));
  assert.deepEqual(decodeSoakTelemetryLine(employeeWire, 'stdout').bytes, employeeWire);
});

test('work-beat preserves qualified hash references and distinguishes results from persisted work status', async () => {
  for (const beatResult of ['blocked', 'executed', 'skipped']) {
    const body = { attempt: 0, beatResult, journalCursor: 0, runRef, simulationTime: '2026-10-12T00:00:00.000Z',
      workRef: { format: 'sha256', value: 'c'.repeat(64) } };
    const wire = await childBytes(line('work-beat', body));
    assert.deepEqual(decodeSoakTelemetryLine(wire, 'stdout').bytes, wire);
  }
  const invalid = await childBytes(line('work-beat', { attempt: 0, beatResult: 'done', journalCursor: 0, runRef,
    simulationTime: '2026-10-12T00:00:00.000Z', workRef: runRef }));
  assert.throws(() => decodeSoakTelemetryLine(invalid, 'stdout'), { message: 'Telemetry line refused' });
});

test('generation admission keeps its counters distinct and requires hash-only flight and schedule references', async () => {
  const body = { flightRef: { format: 'sha256', value: 'd'.repeat(64) }, generationCursor: 9, namespace: 10, runRef, scheduleDigest: 'e'.repeat(64) };
  const wire = await childBytes(line('generation-admission', body));
  assert.deepEqual(decodeSoakTelemetryLine(wire, 'stdout').bytes, wire);
  for (const invalid of [
    { ...body, flightRef: runRef }, { ...body, generationCursor: 0 }, { ...body, namespace: 0 },
    { ...body, scheduleDigest: 'LTM|123|2026-10-12|JFK' },
  ]) {
    const bytes = await childBytes(line('generation-admission', invalid));
    assert.throws(() => decodeSoakTelemetryLine(bytes, 'stdout'), { message: 'Telemetry line refused' });
  }
});

test('lifecycle rows admit exact fixed fields while unavailable tracking stays explicit', async () => {
  for (const [kind, body, connections] of [
    ['process-start', {}, { state: 'unattached' }], ['connections-initialized', {}, { open: 0, state: 'tracked' }],
    ['listening', {}, { open: 0, state: 'tracked' }], ['listener-closed', {}, { open: 1, state: 'tracked' }],
    ['shutdown-complete', {}, { open: 0, state: 'tracked' }],
    ['shutdown-begin', { reason: 'SIGTERM' }, { state: 'unavailable' }],
    ['process-failure', { origin: 'shutdown' }, { state: 'unavailable' }],
  ] as const) {
    const wire = await childBytes(line(kind, body, connections));
    assert.deepEqual(decodeSoakTelemetryLine(wire, 'stdout').bytes, wire);
  }
  const absent = await childBytes(line('shutdown-complete', {}, { state: 'unavailable' }));
  assert.throws(() => decodeSoakTelemetryLine(absent, 'stdout'), { message: 'Telemetry line refused' });
  const unknown = await childBytes(line('not-a-reviewed-category', {}));
  assert.throws(() => decodeSoakTelemetryLine(unknown, 'stdout'), { message: 'Telemetry line refused' });
});

test('traffic rows require initialized explicit counters and never carry URL or peer data', async () => {
  for (const [kind, body, connections] of [
    ['connection-open', { connectionSequence: 3 }, { open: 1, state: 'tracked' }],
    ['connection-close', { connectionSequence: 3, hadError: false }, { open: 0, state: 'tracked' }],
    ['http-request', { connectionSequence: 3, methodClass: 'GET' }, { open: 1, state: 'tracked' }],
    ['http-upgrade', { connectionSequence: 3 }, { open: 1, state: 'tracked' }],
  ] as const) {
    const wire = await childBytes(line(kind, body, connections));
    assert.deepEqual(decodeSoakTelemetryLine(wire, 'stdout').bytes, wire);
  }
  for (const [kind, body, connections] of [
    ['http-request', { connectionSequence: 3, methodClass: 'GET' }, { state: 'unavailable' }],
    ['http-request', { connectionSequence: 3, methodClass: 'GET' }, { open: 0, state: 'tracked' }],
    ['connection-close', { connectionSequence: 3 }, { open: 0, state: 'tracked' }],
    ['http-upgrade', { connectionSequence: 3, url: '/?token=synthetic-secret' }, { open: 1, state: 'tracked' }],
  ] as const) {
    const wire = await childBytes(line(kind, body, connections));
    assert.throws(() => decodeSoakTelemetryLine(wire, 'stdout'), { message: 'Telemetry line refused' });
  }
});

test('fixed diagnostic categories admit unavailable tracking without inventing a zero counter or accepting raw errors', async () => {
  const generationCodes = ['RESIDENT_LEG_LIMIT', 'PENDING_WORK_LIMIT', 'SNAPSHOT_BYTE_LIMIT', 'GENERATION_SCOPE_INVALID',
    'GENERATION_DATE_INVALID', 'GENERATION_LOCATOR_COLLISION', 'GENERATION_ADMISSION_INVALID'];
  for (const kind of ['generation-rejection-diagnostic', 'generation-error-persisted']) {
    for (const code of generationCodes) {
      const wire = await childBytes(line(kind, { code, runRef }));
      assert.deepEqual(decodeSoakTelemetryLine(wire, 'stdout').bytes, wire);
    }
  }
  for (const [kind, body] of [
    ['scheduler-cycle-failed', { runRef }], ['scheduler-failure-cleared', { runRef }],
    ['commit-notification-failed', { source: 'afterCommit' }], ['request-handler-failed', {}],
    ['telemetry-fault', { code: 'STDERR_OBSERVED' }],
  ] as const) {
    const wire = await childBytes(line(kind, body, { state: 'unavailable' }));
    const decoded = decodeSoakTelemetryLine(wire, 'stdout');
    assert.deepEqual(decoded.bytes, wire);
    assert.deepEqual(decoded.row.connections, { state: 'unavailable' });
    const connections = decoded.row.connections;
    assert.ok(connections !== null && typeof connections === 'object');
    assert.equal(Object.hasOwn(connections, 'open'), false);
  }
  for (const [kind, body] of [
    ['telemetry-fault', { code: 'raw-error-token' }],
    ['telemetry-fault', { code: 'WRITE_FAILED', message: 'synthetic-secret' }],
    ['generation-error-persisted', { code: 'GENERATION_FAILED', runRef }],
  ] as const) {
    const wire = await childBytes(line(kind, body));
    assert.throws(() => decodeSoakTelemetryLine(wire, 'stdout'), { message: 'Telemetry line refused' });
  }
});

test('UUID-shaped strings with invalid version or variant bits refuse exact identity admission', async () => {
  for (const invalid of [
    '00000000-0000-f000-8000-000000000001', '00000000-0000-4000-0000-000000000001',
  ]) {
    const wire = await childBytes(changed((row) => { row.body.runRef.value = invalid; }));
    assert.throws(() => decodeSoakTelemetryLine(wire, 'stdout'), { message: 'Telemetry line refused' });
  }
});

test('unknown console output and raw stderr diagnostics produce only the fixed refusal without a cause', async () => {
  for (const [channel, source] of [
    ['stdout', 'Airline operations service ready on 4318\n'],
    ['stdout', 'PNR SYN123 Synthetic Example token=synthetic-secret\n'],
    ['stdout', '{"error":{"message":"synthetic-secret"}}\n'],
    ['stderr', 'Error: synthetic-secret\n'],
  ] as const) {
    const wire = await childBytes(Buffer.from(source), channel);
    assert.throws(() => decodeSoakTelemetryLine(wire, channel), (error) => error instanceof Error
      && error.message === 'Telemetry line refused' && !Object.hasOwn(error, 'cause')
      && !error.stack?.includes('synthetic-secret'));
  }
});
