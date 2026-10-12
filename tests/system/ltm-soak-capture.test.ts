import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { captureSoakBytes } from '../../scripts/lib/ltm-soak-capture.ts';

const limits = { maxLineBytes: 32, maxSegmentBytes: 64, maxTotalBytes: 256, maxSegments: 8 };
const temporaryRoot = realpathSync(tmpdir());
async function* chunks(...bytes: Uint8Array[]) { for (const chunk of bytes) yield chunk; }

test('an actual child pipe retains exact UTF-8 and CRLF bytes as private immutable artifacts', async (t) => {
  const parent = await mkdtemp(join(temporaryRoot, 'ltm-capture-pipe-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'capture');
  // Synthetic child text proves capture integrity only. It earns zero production hours.
  const child = spawn(process.execPath, ['-e', 'process.stdout.write(Buffer.from([239,187,191,195,169,13,10,122,10]))'], { stdio: ['ignore', 'pipe', 'ignore'] });
  const completion = new Promise<'complete' | 'lost'>((resolve) => {
    child.once('error', () => resolve('lost'));
    child.once('close', (code, signal) => resolve(code === 0 && signal === null ? 'complete' : 'lost'));
  });
  const result = await captureSoakBytes({ directory, source: child.stdout!, completion, limits });
  assert.equal(result.status, 'captured');
  assert.equal(result.artifacts.length, 1);
  const expected = Buffer.from([239, 187, 191, 195, 169, 13, 10, 122, 10]);
  const artifact = result.artifacts[0]!;
  assert.deepEqual(await readFile(join(directory, artifact.name)), expected);
  assert.equal(artifact.bytes, 9);
  assert.equal(artifact.digest, createHash('sha256').update(expected).digest('hex'));
  assert.equal((await stat(directory)).mode & 0o777, 0o700);
  assert.equal((await stat(join(directory, artifact.name))).mode & 0o777, 0o600);
  assert.equal((await stat(join(directory, artifact.name))).nlink, 1);
});

test('arbitrary byte chunking preserves split UTF-8, BOM and CRLF with whole-line segments', async (t) => {
  const parent = await mkdtemp(join(temporaryRoot, 'ltm-capture-chunks-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'capture');
  const expected = [Buffer.from([239, 187, 191, 195, 169, 13, 10]), Buffer.from([240, 159, 152, 128, 10]), Buffer.from('z\n')];
  const wire = Buffer.concat(expected);
  const result = await captureSoakBytes({ directory, source: chunks(...Array.from(wire, (byte) => Uint8Array.of(byte))), completion: Promise.resolve('complete'),
    limits: { ...limits, maxLineBytes: 7, maxSegmentBytes: 7 } });
  assert.equal(result.status, 'captured');
  assert.equal(result.artifacts.length, 2);
  assert.deepEqual(await readFile(join(directory, result.artifacts[0]!.name)), expected[0]);
  assert.deepEqual(await readFile(join(directory, result.artifacts[1]!.name)), Buffer.concat(expected.slice(1)));
});

test('a partial final line is retained privately and refuses successful capture', async (t) => {
  const parent = await mkdtemp(join(temporaryRoot, 'ltm-capture-tail-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'capture');
  const result = await captureSoakBytes({ directory, source: chunks(Buffer.from('ok\npartial')), completion: Promise.resolve('complete'), limits });
  assert.equal(result.status, 'incomplete');
  assert.equal(result.reason, 'partial-line');
  assert.equal(result.artifacts.length, 2);
  assert.match(result.artifacts[1]!.name, /\.unfinished$/);
  assert.deepEqual(await readFile(join(directory, result.artifacts[1]!.name)), Buffer.from('partial'));
});

test('invalid UTF-8 refuses capture without echoing raw diagnostic material', async (t) => {
  const parent = await mkdtemp(join(temporaryRoot, 'ltm-capture-encoding-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'capture');
  const malformed = Buffer.concat([Buffer.from('synthetic-secret='), Buffer.from([0xc0, 0xaf, 10])]);
  const result = await captureSoakBytes({ directory, source: chunks(Buffer.from('ok\n'), malformed), completion: Promise.resolve('complete'), limits });
  assert.equal(result.status, 'incomplete');
  assert.equal(result.reason, 'invalid-utf8');
  assert.equal(JSON.stringify(result).includes('synthetic-secret'), false);
  assert.deepEqual(await readFile(join(directory, result.artifacts[1]!.name)), malformed);
  assert.match(result.artifacts[1]!.name, /\.unfinished$/);
});

test('a declared line cap retains only a bounded unfinished prefix and stops consuming', async (t) => {
  const parent = await mkdtemp(join(temporaryRoot, 'ltm-capture-line-limit-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'capture');
  let laterConsumed = false;
  async function* source() { yield Buffer.from('ok\n0123456789\n'); laterConsumed = true; yield Buffer.from('later\n'); }
  const result = await captureSoakBytes({ directory, source: source(), completion: Promise.resolve('complete'), limits: { ...limits, maxLineBytes: 8 } });
  assert.equal(result.status, 'incomplete');
  assert.equal(result.reason, 'line-limit');
  assert.equal(result.truncated, true);
  assert.equal(laterConsumed, false);
  assert.equal(result.artifacts.length, 2);
  assert.deepEqual(await readFile(join(directory, result.artifacts[0]!.name)), Buffer.from('ok\n'));
  assert.deepEqual(await readFile(join(directory, result.artifacts[1]!.name)), Buffer.from('01234567'));
});

test('the cumulative byte cap refuses a later chunk even when each line and segment fits', async (t) => {
  const parent = await mkdtemp(join(temporaryRoot, 'ltm-capture-total-limit-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'capture');
  const result = await captureSoakBytes({ directory, source: chunks(Buffer.from('abc\n'), Buffer.from('def\nghi\n')),
    completion: Promise.resolve('complete'), limits: { maxLineBytes: 4, maxSegmentBytes: 4, maxTotalBytes: 8, maxSegments: 8 } });
  assert.equal(result.status, 'incomplete');
  assert.equal(result.reason, 'total-limit');
  assert.equal(result.truncated, true);
  assert.equal(result.artifacts.reduce((sum, artifact) => sum + artifact.bytes, 0), 8);
  assert.deepEqual(Buffer.concat(await Promise.all(result.artifacts.map((artifact) => readFile(join(directory, artifact.name))))), Buffer.from('abc\ndef\n'));
});

test('the segment-count cap cannot publish an extra segment or unfinished artifact', async (t) => {
  const parent = await mkdtemp(join(temporaryRoot, 'ltm-capture-segment-limit-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'capture');
  const result = await captureSoakBytes({ directory, source: chunks(Buffer.from('abc\ndef\n')), completion: Promise.resolve('complete'),
    limits: { maxLineBytes: 4, maxSegmentBytes: 4, maxTotalBytes: 64, maxSegments: 1 } });
  assert.equal(result.status, 'incomplete');
  assert.equal(result.reason, 'segment-limit');
  assert.equal(result.truncated, true);
  assert.equal(result.artifacts.length, 1);
  assert.deepEqual(await readFile(join(directory, result.artifacts[0]!.name)), Buffer.from('abc\n'));
});

test('a throwing stream retains its bounded prefix and emits only a fixed loss diagnostic', async (t) => {
  const parent = await mkdtemp(join(temporaryRoot, 'ltm-capture-stream-loss-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'capture');
  async function* source() { yield Buffer.from('ok\npartial'); throw new Error('synthetic-secret-do-not-echo'); }
  const result = await captureSoakBytes({ directory, source: source(), completion: Promise.resolve('lost'), limits });
  assert.equal(result.status, 'incomplete');
  assert.equal(result.reason, 'source-loss');
  assert.equal(result.truncated, true);
  assert.equal(JSON.stringify(result).includes('synthetic-secret'), false);
  assert.deepEqual(Buffer.concat(await Promise.all(result.artifacts.map((artifact) => readFile(join(directory, artifact.name))))), Buffer.from('ok\npartial'));
});

test('an actual child nonzero exit refuses success even after complete lines were delivered', async (t) => {
  const parent = await mkdtemp(join(temporaryRoot, 'ltm-capture-child-loss-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const child = spawn(process.execPath, ['-e', 'process.stdout.write("ok\\n");process.exitCode=9'], { stdio: ['ignore', 'pipe', 'ignore'] });
  const completion = new Promise<'complete' | 'lost'>((resolve) => {
    child.once('error', () => resolve('lost'));
    child.once('close', (code, signal) => resolve(code === 0 && signal === null ? 'complete' : 'lost'));
  });
  const directory = join(parent, 'capture');
  const result = await captureSoakBytes({ directory, source: child.stdout!, completion, limits });
  assert.equal(result.status, 'incomplete');
  assert.equal(result.reason, 'source-loss');
  assert.deepEqual(await readFile(join(directory, result.artifacts[0]!.name)), Buffer.from('ok\n'));
});

test('unsafe or inconsistent evidence limits refuse before creating a capture directory', async (t) => {
  const parent = await mkdtemp(join(temporaryRoot, 'ltm-capture-invalid-limits-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const badLimits = [
    { ...limits, maxLineBytes: 0 }, { ...limits, maxLineBytes: 65 },
    { ...limits, maxSegmentBytes: 257 }, { ...limits, maxTotalBytes: Number.MAX_SAFE_INTEGER + 1 },
    { ...limits, maxSegments: -1 }, { ...limits, maxSegments: 1.5 },
  ];
  for (const [index, invalid] of badLimits.entries()) {
    const directory = join(parent, `capture-${index}`);
    await assert.rejects(captureSoakBytes({ directory, source: chunks(Buffer.from('ok\n')), completion: Promise.resolve('complete'), limits: invalid }), /Capture limits are invalid/);
    await assert.rejects(access(directory));
  }
});

test('an existing directory or symlink target refuses capture without replacing its files', async (t) => {
  const parent = await mkdtemp(join(temporaryRoot, 'ltm-capture-existing-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const target = join(parent, 'existing');
  await mkdir(target, { mode: 0o700 });
  await writeFile(join(target, '000000000001.raw'), 'preserve-me', { mode: 0o600 });
  const alias = join(parent, 'alias');
  await symlink(target, alias);
  for (const directory of [target, alias]) {
    await assert.rejects(captureSoakBytes({ directory, source: chunks(Buffer.from('replace\n')), completion: Promise.resolve('complete'), limits }), /Capture storage is unavailable or changed/);
  }
  assert.equal(await readFile(join(target, '000000000001.raw'), 'utf8'), 'preserve-me');
  assert.deepEqual(await readdir(target), ['000000000001.raw']);
});

test('a directory replaced during stream delivery cannot publish into the replacement', async (t) => {
  const parent = await mkdtemp(join(temporaryRoot, 'ltm-capture-replaced-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'capture');
  const target = join(parent, 'replacement');
  await mkdir(target, { mode: 0o700 });
  async function* source() {
    await rename(directory, join(parent, 'original'));
    await symlink(target, directory);
    yield Buffer.from('never-publish\n');
  }
  await assert.rejects(captureSoakBytes({ directory, source: source(), completion: Promise.resolve('complete'), limits }), /Capture storage is unavailable or changed/);
  assert.deepEqual(await readdir(target), []);
  assert.deepEqual(await readdir(join(parent, 'original')), []);
});

test('a decoded child stream refuses success because original wire bytes are unavailable', async (t) => {
  const parent = await mkdtemp(join(temporaryRoot, 'ltm-capture-decoded-pipe-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const child = spawn(process.execPath, ['-e', 'process.stdout.write("ok\\n")'], { stdio: ['ignore', 'pipe', 'ignore'] });
  const completion = new Promise<'complete' | 'lost'>((resolve) => {
    child.once('error', () => resolve('lost'));
    child.once('close', (code, signal) => resolve(code === 0 && signal === null ? 'complete' : 'lost'));
  });
  child.stdout!.setEncoding('utf8');
  const result = await captureSoakBytes({ directory: join(parent, 'capture'), source: child.stdout!, completion, limits });
  assert.equal(result.status, 'incomplete');
  assert.equal(result.reason, 'source-loss');
  assert.equal(result.truncated, true);
  assert.deepEqual(result.artifacts, []);
});

test('a stream-close error cannot duplicate retained bytes or exceed the cumulative limit', async (t) => {
  const parent = await mkdtemp(join(temporaryRoot, 'ltm-capture-close-loss-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'capture');
  async function* source() {
    try { yield Buffer.from('ok\nabc\n'); }
    finally { throw new Error('synthetic-secret-close-error'); }
  }
  const result = await captureSoakBytes({ directory, source: source(), completion: Promise.resolve('lost'),
    limits: { maxLineBytes: 4, maxSegmentBytes: 4, maxTotalBytes: 6, maxSegments: 8 } });
  assert.equal(result.status, 'incomplete');
  assert.equal(result.reason, 'source-loss');
  assert.equal(result.artifacts.reduce((sum, artifact) => sum + artifact.bytes, 0), 6);
  assert.deepEqual(Buffer.concat(await Promise.all(result.artifacts.map((artifact) => readFile(join(directory, artifact.name))))), Buffer.from('ok\nabc'));
  assert.equal(JSON.stringify(result).includes('synthetic-secret'), false);
});

test('an invalid final-looking chunk records truncation because later source bytes are unknown', async (t) => {
  const parent = await mkdtemp(join(temporaryRoot, 'ltm-capture-invalid-tail-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  let consumedLater = false;
  async function* source() { yield Uint8Array.of(0xff, 10); consumedLater = true; yield Buffer.from('later\n'); }
  const result = await captureSoakBytes({ directory: join(parent, 'capture'), source: source(), completion: Promise.resolve('complete'), limits });
  assert.equal(result.status, 'incomplete');
  assert.equal(result.reason, 'invalid-utf8');
  assert.equal(result.truncated, true);
  assert.equal(consumedLater, false);
});

test('publication refuses an existing numbered artifact and preserves the attempted private file', async (t) => {
  const parent = await mkdtemp(join(temporaryRoot, 'ltm-capture-collision-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'capture');
  async function* source() {
    await writeFile(join(directory, '000000000001.raw'), 'preserve-me', { mode: 0o600 });
    yield Buffer.from('attempted\n');
  }
  await assert.rejects(captureSoakBytes({ directory, source: source(), completion: Promise.resolve('complete'), limits }), /Capture storage is unavailable or changed/);
  assert.equal(await readFile(join(directory, '000000000001.raw'), 'utf8'), 'preserve-me');
  const pending = (await readdir(directory)).filter((name) => name.startsWith('.pending-'));
  assert.equal(pending.length, 1);
  assert.deepEqual(await readFile(join(directory, pending[0]!)), Buffer.from('attempted\n'));
  assert.equal((await stat(join(directory, pending[0]!))).mode & 0o777, 0o600);
});

test('a changed process umask cannot silently publish an artifact with a different mode', async (t) => {
  const parent = await mkdtemp(join(temporaryRoot, 'ltm-capture-umask-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const original = process.umask();
  async function* source() {
    // The second line forces publication while the generator still holds the changed mask.
    try { process.umask(0o777); yield Buffer.from('ok\nxy\n'); }
    finally { process.umask(original); }
  }
  try {
    await assert.rejects(captureSoakBytes({ directory: join(parent, 'capture'), source: source(), completion: Promise.resolve('complete'),
      limits: { ...limits, maxLineBytes: 3, maxSegmentBytes: 3 } }), /Capture storage is unavailable or changed/);
  } finally { process.umask(original); }
});
