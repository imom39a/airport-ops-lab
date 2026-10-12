import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { captureSoakTelemetry } from '../../scripts/lib/ltm-soak-telemetry-capture.ts';

// Synthetic child pipes prove this composition only and earn zero production hours.
const line = '{"body":{"clockSpeed":1,"clockState":"running","eventType":"clock.changed","journalCursor":7,"operationRef":{"format":"uuid","value":"ABCDEFAB-1234-4000-8000-123456789ABC"},"runRef":{"format":"uuid","value":"00000000-0000-4000-8000-000000000001"},"simulationTime":"2026-10-12T00:00:00.000Z"},"connections":{"open":0,"state":"tracked"},"emittedAt":"2026-10-12T00:00:00.001Z","kind":"native-save","monotonicNs":"123456789","processInstanceId":"00000000-0000-4000-8000-000000000002","schema":"ltm-runtime-telemetry","sequence":1,"version":1}\n';
const limits = { maxLineBytes: 8192, maxSegmentBytes: 8192, maxTotalBytes: 65536, maxSegments: 16 };
function childBytes(stdout: Buffer, stderr = Buffer.alloc(0), exitCode = 0, split = false, decoded = false) {
  const child = spawn(process.execPath, ['-e', 'process.stdout.write(Buffer.from(process.argv[1],"hex"));process.stderr.write(Buffer.from(process.argv[2],"hex"));process.exitCode=Number(process.argv[3]);', stdout.toString('hex'), stderr.toString('hex'), String(exitCode)], { stdio: ['ignore', 'pipe', 'pipe'] });
  const completion = new Promise<'complete' | 'lost'>((resolve) => {
    child.once('error', () => resolve('lost'));
    child.once('close', (code, signal) => resolve(code === 0 && signal === null ? 'complete' : 'lost'));
  });
  if (decoded) child.stdout!.setEncoding('utf8');
  // These small fixture stderr payloads fit the real pipe buffer. This ordering is
  // not a production merge/drain implementation for arbitrary long-lived processes.
  async function* source() {
    try {
      for (const [channel, stream] of [['stdout', child.stdout!], ['stderr', child.stderr!]] as const) {
        for await (const bytes of stream) {
          if (split) for (const byte of bytes) yield { channel, bytes: Uint8Array.of(byte) };
          else yield { channel, bytes };
        }
      }
    } finally {
      // The fixture caller owns cancellation and separate drain after early refusal.
      child.stdout!.resume(); child.stderr!.resume();
    }
  }
  return { source: source(), completion };
}
async function parent(t: { after: (callback: () => Promise<void>) => void }) {
  const directory = await mkdtemp(join(realpathSync(tmpdir()), 'ltm-telemetry-capture-'));
  t.after(() => rm(directory, { recursive: true, force: true })); return directory;
}

test('actual split child stdout is admitted and persisted as exact private LF artifacts', async (t) => {
  const directory = join(await parent(t), 'capture');
  const expected = Buffer.from(line + line.replace('"sequence":1', '"sequence":2'));
  const transport = childBytes(expected, Buffer.alloc(0), 0, true);
  const result = await captureSoakTelemetry({ directory, ...transport, limits, maxChunkBytes: 65536 });
  assert.equal(result.status, 'captured'); assert.equal(result.capture.status, 'captured');
  assert.equal(result.admission.status, 'complete'); assert.equal(result.admission.releasedLines, 2);
  assert.equal(result.sourceExhausted, true); assert.equal(result.completion, 'complete');
  const artifact = result.capture.artifacts[0]!;
  assert.deepEqual(await readFile(join(directory, artifact.name)), expected);
  assert.equal(artifact.digest, createHash('sha256').update(expected).digest('hex'));
  assert.equal((await stat(directory)).mode & 0o777, 0o700);
  assert.equal((await stat(join(directory, artifact.name))).mode & 0o777, 0o600);
});

test('an actual decoded pipe cannot be normalized into purported original safe bytes', async (t) => {
  const directory = join(await parent(t), 'capture');
  const transport = childBytes(Buffer.from(line), Buffer.alloc(0), 0, false, true);
  const result = await captureSoakTelemetry({ directory, ...transport, limits, maxChunkBytes: 65536 });
  await transport.completion;
  assert.equal(result.status, 'incomplete'); assert.equal(result.admission.refusal?.reason, 'invalid-input');
  assert.equal(result.admission.receivedBytes, null);
  assert.deepEqual(await readdir(directory), []);
});

test('a declared original chunk cap refuses before copying or persisting the oversize child chunk', async (t) => {
  const directory = join(await parent(t), 'capture');
  const transport = childBytes(Buffer.from(line));
  const result = await captureSoakTelemetry({ directory, ...transport, limits, maxChunkBytes: 1 });
  await transport.completion;
  assert.equal(result.status, 'incomplete'); assert.equal(result.reason, 'input-limit');
  assert.equal(result.sourceExhausted, false); assert.equal(result.completion, 'not-observed');
  assert.equal(result.admission.releasedLines, 0);
  assert.deepEqual(await readdir(directory), []);
  for (const maxChunkBytes of [0, 65537, NaN, Infinity, 0.5]) {
    await assert.rejects(captureSoakTelemetry({ directory: join(await parent(t), 'capture'),
      source: (async function* () {})(), completion: Promise.resolve('complete'), limits, maxChunkBytes }),
    { message: 'Telemetry capture limits are invalid' });
  }
});

test('caller mutation cannot relax the admitted input memory bound after capture starts', async (t) => {
  async function* source(): AsyncGenerator<{ channel: 'stdout'; bytes: Buffer }> {
    input.maxChunkBytes = 65536; yield { channel: 'stdout', bytes: Buffer.from(line) };
  }
  const input = { directory: join(await parent(t), 'capture'), limits, maxChunkBytes: 1,
    completion: Promise.resolve<'complete'>('complete'), source: source() };
  const result = await captureSoakTelemetry(input);
  assert.equal(result.status, 'incomplete'); assert.equal(result.reason, 'input-limit');
  assert.deepEqual(await readdir(input.directory), []);
});

test('line and total capture budgets withhold whole admitted rows instead of persisting truncated row prefixes', async (t) => {
  for (const [budget, expected] of [
    [{ ...limits, maxLineBytes: Buffer.byteLength(line) - 1 }, Buffer.alloc(0)],
    [{ maxLineBytes: Buffer.byteLength(line), maxSegmentBytes: Buffer.byteLength(line),
      maxTotalBytes: Buffer.byteLength(line) * 2 - 1, maxSegments: 4 }, Buffer.from(line)],
  ] as const) {
    const directory = join(await parent(t), 'capture');
    const transport = childBytes(Buffer.from(line + line));
    const result = await captureSoakTelemetry({ directory, ...transport, limits: budget, maxChunkBytes: 65536 });
    await transport.completion;
    assert.equal(result.status, 'incomplete'); assert.equal(result.reason, 'capture-limit');
    const files = await readdir(directory);
    assert.equal(files.some((name) => name.endsWith('.unfinished')), false);
    assert.deepEqual(Buffer.concat(await Promise.all(files.sort().map((name) => readFile(join(directory, name))))), expected);
  }
});

test('tagged original-byte events refuse accessors and unknown empty-channel provenance without executing caller serialization', async (t) => {
  let accessorCalls = 0;
  const accessor = { channel: 'stdout', get bytes() { accessorCalls++; return Buffer.from(line); } };
  for (const entry of [accessor, { channel: 'mixed', bytes: Buffer.alloc(0) },
    { channel: 'stdout', bytes: Buffer.from(line), token: 'synthetic-secret' }]) {
    const directory = join(await parent(t), 'capture');
    const source = (async function* () { yield entry; })();
    const result = await Reflect.apply(captureSoakTelemetry, undefined, [{ directory, source,
      completion: Promise.resolve('complete'), limits, maxChunkBytes: 65536 }]);
    assert.equal(result.status, 'incomplete'); assert.equal(result.admission.refusal?.reason, 'invalid-input');
    assert.equal(accessorCalls, 0); assert.deepEqual(await readdir(directory), []);
    assert.equal(JSON.stringify(result).includes('synthetic-secret'), false);
  }
});

test('actual malformed stdout, stderr, partial EOF and lost exit retain only the valid prefix with incomplete status', async (t) => {
  const bad = line.replace('"body":{', '"body":{"token":"synthetic-secret",');
  const duplicate = line.replace('"body":{', '"body":{"clockSpeed":4,');
  for (const [suffix, stderr, exitCode, reason] of [
    [Buffer.from(bad + line), Buffer.alloc(0), 0, 'line-refused'],
    [Buffer.from(duplicate), Buffer.alloc(0), 0, 'line-refused'],
    [Buffer.from([239, 187, 191, ...Buffer.from(line)]), Buffer.alloc(0), 0, 'line-refused'],
    [Buffer.from([0xc0, 0xaf, 10]), Buffer.alloc(0), 0, 'line-refused'],
    [Buffer.alloc(0), Buffer.from('synthetic-secret-stderr\n'), 0, 'stderr'],
    [Buffer.from('synthetic-secret-tail'), Buffer.alloc(0), 0, 'partial-line'],
    [Buffer.from('synthetic-secret-tail'), Buffer.alloc(0), 9, 'transport-loss'],
  ] as const) {
    const directory = join(await parent(t), 'capture');
    const transport = childBytes(Buffer.concat([Buffer.from(line), suffix]), stderr, exitCode);
    const result = await captureSoakTelemetry({ directory, ...transport, limits, maxChunkBytes: 65536 });
    await transport.completion;
    assert.equal(result.status, 'incomplete'); assert.equal(result.capture.status, 'incomplete');
    assert.equal(result.admission.status, 'refused'); assert.equal(result.admission.refusal?.reason, reason);
    assert.equal(result.admission.releasedLines, 1);
    const files = await readdir(directory);
    assert.equal(files.length, 1); assert.match(files[0]!, /\.raw$/);
    assert.deepEqual(await readFile(join(directory, files[0]!)), Buffer.from(line));
    assert.equal(JSON.stringify(result).includes('synthetic-secret'), false);
  }
});

test('source exhaustion waits for separately observed completion and cannot certify a lost exit', async (t) => {
  const directory = join(await parent(t), 'capture');
  const sourceEnded = Promise.withResolvers<void>();
  const transportEnded = Promise.withResolvers<'complete' | 'lost'>();
  let finished = false;
  const source = (async function* () {
    yield { channel: 'stdout' as const, bytes: Buffer.from(line) }; sourceEnded.resolve();
  })();
  const capture = captureSoakTelemetry({ directory, source, completion: transportEnded.promise, limits, maxChunkBytes: 65536 }).then((value) => { finished = true; return value; });
  await sourceEnded.promise; assert.equal(finished, false);
  transportEnded.resolve('lost');
  const result = await capture;
  assert.equal(result.sourceExhausted, true); assert.equal(result.completion, 'lost');
  assert.equal(result.status, 'incomplete'); assert.equal(result.admission.refusal?.reason, 'transport-loss');
  assert.deepEqual(await readFile(join(directory, result.capture.artifacts[0]!.name)), Buffer.from(line));
});

test('actual caller-owned short-child SIGKILL leaves an admitted artifact but never complete transport', async (t) => {
  const directory = join(await parent(t), 'capture');
  const child = spawn(process.execPath, ['-e', 'process.stdout.write(Buffer.from(process.argv[1],"hex"));setInterval(()=>{},1000);', Buffer.from(line).toString('hex')], { stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { child.kill('SIGKILL'); });
  const completion = new Promise<'complete' | 'lost'>((resolve) => {
    child.once('error', () => resolve('lost'));
    child.once('close', (code, signal) => resolve(code === 0 && signal === null ? 'complete' : 'lost'));
  });
  async function* source() {
    for await (const bytes of child.stdout!) { yield { channel: 'stdout' as const, bytes }; child.kill('SIGKILL'); }
    for await (const bytes of child.stderr!) yield { channel: 'stderr' as const, bytes };
  }
  const result = await captureSoakTelemetry({ directory, source: source(), completion, limits, maxChunkBytes: 65536 });
  assert.equal(result.status, 'incomplete'); assert.equal(result.completion, 'lost');
  assert.equal(result.admission.refusal?.reason, 'transport-loss');
  assert.deepEqual(await readFile(join(directory, result.capture.artifacts[0]!.name)), Buffer.from(line));
});

test('a real short-child backpressured pipe preserves a bounded pull of concatenated rows without a queued-line sink', async (t) => {
  const directory = join(await parent(t), 'capture');
  const count = 1024;
  const child = spawn(process.execPath, ['-e', 'const fs=require("node:fs"),{once}=require("node:events");(async()=>{const wire=Buffer.from(process.argv[1],"hex").toString().repeat(Number(process.argv[2]));const accepted=process.stdout.write(wire);if(!accepted)await once(process.stdout,"drain");fs.writeSync(3,JSON.stringify({backpressured:!accepted}));})();', Buffer.from(line).toString('hex'), String(count)], { stdio: ['ignore', 'pipe', 'pipe', 'pipe'] });
  t.after(() => { child.kill('SIGKILL'); });
  const report = child.stdio[3]; assert(report instanceof Readable);
  const reportBytes: Buffer[] = [];
  report.on('data', (bytes: Buffer) => { reportBytes.push(bytes); });
  const completion = new Promise<'complete' | 'lost'>((resolve) => {
    child.once('error', () => resolve('lost'));
    child.once('close', (code, signal) => resolve(code === 0 && signal === null ? 'complete' : 'lost'));
  });
  async function* source() {
    for await (const bytes of child.stdout!) yield { channel: 'stdout' as const, bytes };
    for await (const bytes of child.stderr!) yield { channel: 'stderr' as const, bytes };
  }
  const result = await captureSoakTelemetry({ directory, source: source(), completion,
    limits: { ...limits, maxSegmentBytes: 65536, maxTotalBytes: 1048576, maxSegments: 32 }, maxChunkBytes: 65536 });
  assert.equal(result.status, 'captured'); assert.equal(result.admission.releasedLines, count);
  assert.deepEqual(JSON.parse(Buffer.concat(reportBytes).toString()), { backpressured: true });
  const bytes = Buffer.concat(await Promise.all(result.capture.artifacts.map((artifact) => readFile(join(directory, artifact.name)))));
  assert.deepEqual(bytes, Buffer.from(line.repeat(count)));
  // Repeated sequence1 is structurally admitted; this proves no sequence ancestry or coverage.
});

test('a thrown source loses completeness with a fixed diagnostic and its existing valid artifact only', async (t) => {
  const directory = join(await parent(t), 'capture');
  const source = (async function* () {
    yield { channel: 'stdout' as const, bytes: Buffer.from(line) }; throw new Error('synthetic-secret-source');
  })();
  const result = await captureSoakTelemetry({ directory, source, completion: Promise.resolve('complete'), limits, maxChunkBytes: 65536 });
  assert.equal(result.status, 'incomplete'); assert.equal(result.reason, 'source-loss');
  assert.equal(result.sourceExhausted, false); assert.equal(result.completion, 'not-observed');
  assert.equal(JSON.stringify(result).includes('synthetic-secret'), false);
  assert.deepEqual(await readFile(join(directory, result.capture.artifacts[0]!.name)), Buffer.from(line));
});

test('raw segment exhaustion is reported separately while its exact valid prefix remains incomplete', async (t) => {
  const directory = join(await parent(t), 'capture');
  const transport = childBytes(Buffer.from(line.repeat(3)));
  const result = await captureSoakTelemetry({ directory, ...transport, maxChunkBytes: 65536,
    limits: { maxLineBytes: Buffer.byteLength(line), maxSegmentBytes: Buffer.byteLength(line), maxTotalBytes: 65536, maxSegments: 1 } });
  await transport.completion;
  assert.equal(result.status, 'incomplete'); assert.equal(result.reason, 'capture-incomplete');
  assert.equal(result.capture.reason, 'segment-limit');
  assert.equal(result.capture.artifacts.length, 1);
  assert.deepEqual(await readFile(join(directory, result.capture.artifacts[0]!.name)), Buffer.from(line));
});

test('unrecognized completion cannot masquerade as an observed lost or successful transport', async (t) => {
  const directory = join(await parent(t), 'capture');
  const result = await Reflect.apply(captureSoakTelemetry, undefined, [{ directory,
    source: (async function* () { yield { channel: 'stdout', bytes: Buffer.from(line) }; })(),
    completion: Promise.resolve(undefined), limits, maxChunkBytes: 65536 }]);
  assert.equal(result.status, 'incomplete'); assert.equal(result.sourceExhausted, true);
  assert.equal(result.completion, 'not-observed'); assert.equal(result.admission.refusal?.reason, 'invalid-completion');
  assert.deepEqual(await readFile(join(directory, result.capture.artifacts[0]!.name)), Buffer.from(line));
});
