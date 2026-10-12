import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createSoakTelemetryAdmission } from '../../scripts/lib/ltm-soak-telemetry-admission.ts';

// Synthetic process bytes only; no fixture establishes runtime origin or covered hours.
const line = '{"body":{"clockSpeed":1,"clockState":"running","eventType":"clock.changed","journalCursor":7,"operationRef":{"format":"uuid","value":"ABCDEFAB-1234-4000-8000-123456789ABC"},"runRef":{"format":"uuid","value":"00000000-0000-4000-8000-000000000001"},"simulationTime":"2026-10-12T00:00:00.000Z"},"connections":{"open":0,"state":"tracked"},"emittedAt":"2026-10-12T00:00:00.001Z","kind":"native-save","monotonicNs":"123456789","processInstanceId":"00000000-0000-4000-8000-000000000002","schema":"ltm-runtime-telemetry","sequence":1,"version":1}\n';

async function runChild(stdout: Uint8Array, stderr: Uint8Array, admission: ReturnType<typeof createSoakTelemetryAdmission>, split = false, exitCode = 0, decoded = false) {
  const child = spawn(process.execPath, ['-e', 'process.stdout.write(Buffer.from(process.argv[1],"hex"));process.stderr.write(Buffer.from(process.argv[2],"hex"));process.exitCode=Number(process.argv[3]);',
    Buffer.from(stdout).toString('hex'), Buffer.from(stderr).toString('hex'), String(exitCode)], { stdio: ['ignore', 'pipe', 'pipe'] });
  if (decoded) child.stdout!.setEncoding('utf8');
  let thrown: unknown;
  for (const [channel, stream] of [['stdout', child.stdout!], ['stderr', child.stderr!]] as const) stream.on('data', (chunk: Buffer) => {
    try {
      if (split) for (const byte of chunk) admission.push(channel, Uint8Array.of(byte));
      else admission.push(channel, chunk);
    } catch (error) { thrown = error; }
  });
  const complete = await new Promise<'complete' | 'lost'>((resolve) => {
    child.once('error', () => resolve('lost'));
    child.once('close', (code, signal) => resolve(code === 0 && signal === null ? 'complete' : 'lost'));
  });
  assert.equal(thrown, undefined, 'Framer threw instead of reporting refusal');
  return admission.finish(complete);
}

test('actual concatenated stdout rows split across bytes are admitted before private sink persistence', async (t) => {
  const directory = await mkdtemp(join(realpathSync(tmpdir()), 'ltm-admission-safe-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const paths: string[] = [];
  const admission = createSoakTelemetryAdmission((bytes) => {
    const path = join(directory, String(paths.length + 1) + '.raw');
    writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 }); paths.push(path);
  });
  const second = line.replace('"sequence":1', '"sequence":2');
  const summary = await runChild(Buffer.from(line + second), Buffer.alloc(0), admission, true);
  assert.equal(summary.status, 'complete'); assert.equal(summary.releasedLines, 2);
  assert.deepEqual(await readFile(paths[0]!), Buffer.from(line));
  assert.deepEqual(await readFile(paths[1]!), Buffer.from(second));
});

test('unknown sensitive stdout and actual stderr are withheld before persistence with sticky sanitized refusal', async () => {
  const bad = Buffer.from(line.replace('"body":{', '"body":{"token":"synthetic-secret",'));
  for (const [stdout, stderr, reason] of [[bad, Buffer.alloc(0), 'line-refused'], [Buffer.alloc(0), Buffer.from('synthetic-secret\n'), 'stderr']] as const) {
    const persisted: Buffer[] = [];
    const admission = createSoakTelemetryAdmission((bytes) => { persisted.push(Buffer.from(bytes)); });
    const summary = await runChild(stdout, stderr, admission);
    assert.equal(summary.status, 'refused'); assert.equal(persisted.length, 0);
    assert.equal(summary.refusal?.reason, reason);
    const rejected = stdout.length ? stdout : stderr;
    assert.equal(summary.refusal?.observedBytes, rejected.length);
    assert.equal(summary.refusal?.prefixBytes, rejected.length);
    assert.equal(summary.refusal?.digest, createHash('sha256').update(rejected).digest('hex'));
    assert.equal(JSON.stringify(summary).includes('synthetic-secret'), false);
    admission.push('stdout', Buffer.from(line));
    assert.deepEqual(admission.finish('complete'), summary);
    assert.equal(persisted.length, 0);
  }
});

test('actual partial EOF and nonzero process exit refuse complete-stream admission without persisting the tail', async () => {
  for (const [wire, exitCode, reason, tail] of [
    [Buffer.from(line.slice(0, 31)), 0, 'partial-line', Buffer.from(line.slice(0, 31))],
    [Buffer.from(line), 9, 'transport-loss', Buffer.alloc(0)],
    [Buffer.from(line + 'synthetic-secret-tail'), 9, 'transport-loss', Buffer.from('synthetic-secret-tail')],
  ] as const) {
    const persisted: Buffer[] = [];
    const admission = createSoakTelemetryAdmission((bytes) => { persisted.push(Buffer.from(bytes)); });
    const summary = await runChild(wire, Buffer.alloc(0), admission, false, exitCode);
    assert.equal(summary.status, 'refused'); assert.equal(summary.refusal?.reason, reason);
    assert.equal(summary.refusal?.observedBytes, tail.length);
    assert.equal(summary.refusal?.digest, createHash('sha256').update(tail).digest('hex'));
    assert.equal(summary.refusal?.unobservedLoss, exitCode !== 0);
    assert.equal(persisted.length, wire.length > line.length - 1 ? 1 : 0);
    if (persisted.length) assert.deepEqual(persisted[0], Buffer.from(line));
    assert.equal(JSON.stringify(summary).includes('synthetic-secret'), false);
  }
});

test('an actual oversized unterminated line keeps only its bounded fingerprint and releases no raw prefix', async () => {
  const wire = Buffer.from('x'.repeat(8193));
  for (const split of [false, true]) {
    const persisted: Buffer[] = [];
    const summary = await runChild(wire, Buffer.alloc(0), createSoakTelemetryAdmission((bytes) => { persisted.push(Buffer.from(bytes)); }), split);
    assert.equal(summary.status, 'refused'); assert.equal(summary.refusal?.reason, 'line-limit');
    assert.equal(summary.refusal?.observedBytes, 8193); assert.equal(summary.refusal?.prefixBytes, 8192);
    assert.equal(summary.refusal?.truncated, true);
    assert.equal(summary.refusal?.digest, createHash('sha256').update(wire.subarray(0, 8192)).digest('hex'));
    assert.equal(persisted.length, 0);
  }
});

test('a decoded actual pipe cannot masquerade as original bytes and unknown completion refuses', async () => {
  const persisted: Buffer[] = [];
  const admission = createSoakTelemetryAdmission((bytes) => { persisted.push(Buffer.from(bytes)); });
  const summary = await runChild(Buffer.from(line), Buffer.alloc(0), admission, false, 0, true);
  assert.equal(summary.status, 'refused'); assert.equal(summary.refusal?.reason, 'invalid-input');
  assert.equal(summary.receivedBytes, null); assert.equal(summary.refusal?.observedBytes, null);
  assert.equal(summary.refusal?.digest, null); assert.equal(persisted.length, 0);
  const unknown = createSoakTelemetryAdmission(() => {});
  const ended = Reflect.apply(unknown.finish, undefined, [undefined]);
  assert.equal(ended.status, 'refused'); assert.equal(ended.refusal?.reason, 'invalid-completion');
});

test('sink failure, async return and reentrant admission cannot release a later row or certify completion', async () => {
  for (const sink of [() => { throw new Error('synthetic-secret'); }, () => Promise.resolve(), () => Promise.reject(new Error('synthetic-secret'))]) {
    const summary = await runChild(Buffer.from(line + line), Buffer.alloc(0), createSoakTelemetryAdmission(sink));
    assert.equal(summary.status, 'refused'); assert.equal(summary.refusal?.reason, 'sink-failure');
    assert.equal(summary.releasedLines, 1); assert.equal(JSON.stringify(summary).includes('synthetic-secret'), false);
  }
  assert.throws(() => createSoakTelemetryAdmission(async () => {}), { message: 'Telemetry sink refused' });
  let calls = 0;
  let admission: ReturnType<typeof createSoakTelemetryAdmission>;
  admission = createSoakTelemetryAdmission(() => { calls++; if (calls === 1) admission.push('stdout', Buffer.from(line)); });
  const reentrant = await runChild(Buffer.from(line + line), Buffer.alloc(0), admission);
  assert.equal(reentrant.status, 'refused'); assert.equal(reentrant.refusal?.reason, 'reentrant');
  assert.equal(calls, 1); assert.equal(reentrant.releasedLines, 1);
});

test('successful completion cannot be reused for later bytes or another finish', async () => {
  const persisted: Buffer[] = [];
  const admission = createSoakTelemetryAdmission((bytes) => { persisted.push(Buffer.from(bytes)); });
  assert.equal((await runChild(Buffer.from(line), Buffer.alloc(0), admission)).status, 'complete');
  const later = admission.push('stdout', Buffer.from(line));
  assert.equal(later.status, 'refused'); assert.equal(later.refusal?.reason, 'after-completion');
  assert.equal(persisted.length, 1); assert.equal(admission.finish('complete').status, 'refused');
  const repeated = createSoakTelemetryAdmission(() => {});
  assert.equal(repeated.finish('complete').status, 'complete');
  assert.equal(repeated.finish('complete').refusal?.reason, 'after-completion');
});

test('an actually killed owned child cannot receive complete-stream admission after releasing a valid row', async () => {
  const child = spawn(process.execPath, ['-e', 'process.stdout.write(Buffer.from(process.argv[1],"hex"));setInterval(()=>{},1000);',
    Buffer.from(line).toString('hex')], { stdio: ['ignore', 'pipe', 'pipe'] });
  const persisted: Buffer[] = [];
  const admission = createSoakTelemetryAdmission((bytes) => { persisted.push(Buffer.from(bytes)); child.kill('SIGKILL'); });
  child.stdout!.on('data', (chunk: Buffer) => admission.push('stdout', chunk));
  child.stderr!.on('data', (chunk: Buffer) => admission.push('stderr', chunk));
  const closed = await new Promise<{code: number | null; signal: NodeJS.Signals | null}>((resolve) => child.once('close', (code, signal) => resolve({code, signal})));
  assert.equal(closed.signal, 'SIGKILL');
  const summary = admission.finish(closed.code === 0 && closed.signal === null ? 'complete' : 'lost');
  assert.equal(summary.status, 'refused'); assert.equal(summary.refusal?.reason, 'transport-loss');
  assert.equal(summary.refusal?.unobservedLoss, true); assert.equal(persisted.length, 1);
  assert.deepEqual(persisted[0], Buffer.from(line));
});

test('BOM, invalid UTF-8 and mixed valid/invalid concatenation never persist rejected raw bytes', async () => {
  for (const rejected of [Buffer.concat([Buffer.from([0xef,0xbb,0xbf]), Buffer.from(line)]),
    Buffer.concat([Buffer.from([0xff]), Buffer.from(line)]), Buffer.from('{"pnr":"SYN123","token":"synthetic-secret"}\n')]) {
    const persisted: Buffer[] = [];
    const admission = createSoakTelemetryAdmission((bytes) => { persisted.push(Buffer.from(bytes)); });
    const summary = await runChild(Buffer.concat([Buffer.from(line), rejected, Buffer.from(line)]), Buffer.alloc(0), admission, true);
    assert.equal(summary.status, 'refused'); assert.equal(summary.refusal?.reason, 'line-refused');
    assert.equal(summary.refusal?.digest, createHash('sha256').update(rejected).digest('hex'));
    assert.equal(persisted.length, 1); assert.deepEqual(persisted[0], Buffer.from(line));
    assert.equal(JSON.stringify(summary).includes('synthetic-secret'), false);
  }
});

test('byte framing uses original typed-array storage without invoking overridden source methods', () => {
  const bytes = Buffer.from(line);
  let calls = 0;
  Object.defineProperty(bytes, 'subarray', { value() { calls++; throw new Error('synthetic-secret'); } });
  const persisted: Buffer[] = [];
  const admission = createSoakTelemetryAdmission((admitted) => { persisted.push(Buffer.from(admitted)); });
  assert.equal(admission.push('stdout', bytes).status, 'open');
  assert.equal(admission.finish('complete').status, 'complete');
  assert.equal(calls, 0); assert.deepEqual(persisted, [Buffer.from(line)]);
});

test('unknown channels refuse while reporting actually received byte counts instead of zero', () => {
  const admission = createSoakTelemetryAdmission(() => { assert.fail('Unknown channel reached the sink'); });
  const result = Reflect.apply(admission.push, undefined, ['unidentified', Buffer.from(line)]);
  assert.equal(result.status, 'refused'); assert.equal(result.refusal?.reason, 'invalid-input');
  assert.equal(result.receivedBytes, Buffer.byteLength(line));
  assert.equal(result.refusal?.observedBytes, Buffer.byteLength(line));
});

test('a sink cannot complete admission reentrantly before the actual stream ends', async () => {
  let calls = 0;
  let admission: ReturnType<typeof createSoakTelemetryAdmission>;
  admission = createSoakTelemetryAdmission(() => { calls++; assert.equal(admission.finish('complete').status, 'refused'); });
  const summary = await runChild(Buffer.from(line + line), Buffer.alloc(0), admission);
  assert.equal(summary.status, 'refused'); assert.equal(summary.refusal?.reason, 'reentrant');
  assert.equal(calls, 1); assert.equal(summary.releasedLines, 1);
});
