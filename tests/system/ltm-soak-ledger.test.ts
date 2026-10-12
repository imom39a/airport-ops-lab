import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmod, mkdtemp, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createSoakLedger, inspectSoakLedger, openSoakLedger, summarizeSoakCoverage } from '../../scripts/lib/ltm-soak-ledger.ts';

const header = {
  version: 1 as const,
  measurementId: '00000000-0000-4000-8000-000000000001',
  sourceFingerprint: '1'.repeat(64), requirementFingerprint: '2'.repeat(64),
  planDigest: '3'.repeat(64), imageId: `sha256:${'4'.repeat(64)}`,
  configDigest: '5'.repeat(64), datasetDigest: '6'.repeat(64),
  scopeDigest: '7'.repeat(64), actorsDigest: '8'.repeat(64),
  resourcesDigest: '9'.repeat(64), coveragePolicyDigest: 'a'.repeat(64),
  maxRecordBytes: 4096, maxRecords: 100,
};
const observation = {
  kind: 'observation' as const, emittedAtMs: 1000, receivedAtMs: 1001,
  artifactDigest: 'b'.repeat(64),
};

test('a separate harness process cannot acquire an existing writer, then can acquire after release', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'ltm-ledger-owner-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'ledger');
  const writer = createSoakLedger(directory, header);
  const child = () => spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e',
    `import { openSoakLedger } from './scripts/lib/ltm-soak-ledger.ts';
     const writer = openSoakLedger(process.argv[1], JSON.parse(process.argv[2])); writer.close();`,
    directory, JSON.stringify(header)], { encoding: 'utf8', timeout: 5000 });
  const blocked = child();
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /Ledger writer already owned/);
  assert.equal(inspectSoakLedger(directory, header).records.length, 0);
  assert.equal((await stat(join(directory, 'writer.lock'))).mode & 0o777, 0o600);
  writer.close();
  assert.equal(child().status, 0);
});

test('a private ledger resumes the exact durable prefix without rewriting original records', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'ltm-ledger-protocol-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'ledger');
  const first = createSoakLedger(directory, header);
  first.append(observation);
  first.append({ ...observation, kind: 'interrupted', emittedAtMs: 2000, receivedAtMs: 2001 });
  first.close();
  const original = await readFile(join(directory, '000000000001.json'));
  const inspected = inspectSoakLedger(directory, header);
  assert.equal(inspected.records.length, 2);
  assert.equal(inspected.state, 'interrupted');
  const resumed = openSoakLedger(directory, header);
  resumed.append({ ...observation, emittedAtMs: 3000, receivedAtMs: 3001 });
  resumed.close();
  assert.equal(inspectSoakLedger(directory, header).records.length, 3);
  assert.deepEqual(await readFile(join(directory, '000000000001.json')), original);
  assert.equal((await stat(directory)).mode & 0o777, 0o700);
  for (const name of ['header.json', '000000000001.json', '000000000002.json', '000000000003.json']) {
    assert.equal((await stat(join(directory, name))).mode & 0o777, 0o600);
  }
});

test('inspection refuses corrupted, missing, unsafe or public evidence before a resumed writer can append', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'ltm-ledger-integrity-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  for (const fault of ['changed-header', 'digest', 'gap', 'public-file', 'public-directory', 'symlink', 'unsafe-number', 'unknown-file', 'oversized', 'invalid-json']) {
    const directory = join(parent, fault);
    const writer = createSoakLedger(directory, header);
    writer.append(observation);
    writer.close();
    const first = join(directory, '000000000001.json');
    if (fault === 'changed-header') await writeFile(join(directory, 'header.json'), '{}\n');
    if (fault === 'digest') await writeFile(first, (await readFile(first, 'utf8')).replace('1001', '1002'));
    if (fault === 'gap') await rename(first, join(directory, '000000000002.json'));
    if (fault === 'public-file') await chmod(first, 0o644);
    if (fault === 'public-directory') await chmod(directory, 0o755);
    if (fault === 'symlink') { await rename(first, join(parent, 'external-record')); await symlink(join(parent, 'external-record'), first); }
    if (fault === 'unsafe-number') await writeFile(first, (await readFile(first, 'utf8')).replace('1001', '9007199254740992'));
    if (fault === 'unknown-file') await writeFile(join(directory, 'unrecognized.json'), '{}', { mode: 0o600 });
    if (fault === 'oversized') await writeFile(first, 'x'.repeat(header.maxRecordBytes + 1));
    if (fault === 'invalid-json') {
      await writeFile(first, '{"private": "fictional-do-not-print",');
      assert.throws(() => inspectSoakLedger(directory, header), /^Error: Ledger record JSON is invalid$/);
    }
    assert.throws(() => inspectSoakLedger(directory, header), Error, fault);
    assert.throws(() => openSoakLedger(directory, header), Error, fault);
  }
});

test('failed and structurally sealed prefixes remain immutable after close and reopen', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'ltm-ledger-terminal-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  for (const kind of ['failure', 'seal'] as const) {
    const directory = join(parent, kind);
    const writer = createSoakLedger(directory, header);
    writer.append({ ...observation, kind });
    const original = await readFile(join(directory, '000000000001.json'));
    assert.throws(() => writer.append(observation), /Ledger is terminal/);
    writer.close();
    const reopened = openSoakLedger(directory, header);
    assert.throws(() => reopened.append({ ...observation, kind: 'seal' }), /Ledger is terminal/);
    reopened.close();
    assert.equal(inspectSoakLedger(directory, header).state, kind === 'failure' ? 'failed' : 'sealed');
    assert.deepEqual(await readFile(join(directory, '000000000001.json')), original);
  }
});

test('a torn unpublished tail is retained and forces an explicit uncovered boundary before further observations', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'ltm-ledger-torn-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'ledger');
  const writer = createSoakLedger(directory, header);
  writer.append(observation);
  writer.close();
  const tailName = '.pending-00000000-0000-4000-8000-000000000002';
  await writeFile(join(directory, tailName), '{"torn":', { mode: 0o600 });
  const prefix = inspectSoakLedger(directory, header);
  assert.equal(prefix.records.length, 1);
  assert.deepEqual(prefix.unpublished.map((entry) => entry.name), [tailName]);
  const resumed = openSoakLedger(directory, header);
  assert.throws(() => resumed.append(observation), /Unpublished tail requires an interrupted boundary/);
  resumed.append({ ...observation, kind: 'interrupted', artifactDigest: prefix.unpublishedDigest });
  resumed.append(observation);
  resumed.close();
  assert.equal(inspectSoakLedger(directory, header).records.length, 3);
  assert.equal(await readFile(join(directory, tailName), 'utf8'), '{"torn":');
});

test('protocol intervals never double count replay and exclude gaps from both service and unattended totals', () => {
  // Millisecond literals are worked protocol examples, not real elapsed production evidence.
  const service = [{ startMs: 1000, endMs: 5000 }, { startMs: 3000, endMs: 8000 }, { startMs: 1000, endMs: 5000 }];
  const unattended = [{ startMs: 2000, endMs: 7000 }, { startMs: 2000, endMs: 7000 }];
  const gaps = [{ startMs: 4000, endMs: 6000 }, { startMs: 5000, endMs: 6500 }];
  assert.deepEqual(summarizeSoakCoverage(service, unattended, gaps), {
    coveredMs: 4500, unattendedMs: 2500, excludedMs: 2500,
    coveredIntervals: [{ startMs: 1000, endMs: 4000 }, { startMs: 6500, endMs: 8000 }],
    unattendedIntervals: [{ startMs: 2000, endMs: 4000 }, { startMs: 6500, endMs: 7000 }],
  });
  assert.throws(() => summarizeSoakCoverage(service, [{ startMs: 0, endMs: 2000 }], gaps), /Unattended interval is outside service coverage/);
  assert.throws(() => summarizeSoakCoverage([{ startMs: 0, endMs: Number.MAX_SAFE_INTEGER + 1 }], [], []), /unsafe/);
  assert.throws(() => summarizeSoakCoverage([{ startMs: 2, endMs: 1 }], [], []), /positive/);
  assert.throws(() => summarizeSoakCoverage(service, unattended, undefined!), /required/);
});

test('an actual killed harness retains its durable records and stale ownership refuses automatic takeover', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'ltm-ledger-crash-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'ledger');
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e',
    `import { createSoakLedger } from './scripts/lib/ltm-soak-ledger.ts';
     const writer = createSoakLedger(process.argv[1], JSON.parse(process.argv[2]));
     writer.append(JSON.parse(process.argv[3])); process.stdout.write('ready'); setInterval(() => {}, 1000);`,
    directory, JSON.stringify(header), JSON.stringify(observation)], { stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); });
  const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
  try {
    const [ready] = await once(child.stdout, 'data');
    assert.equal(String(ready), 'ready');
    const terminal = once(child, 'exit');
    child.kill('SIGKILL');
    assert.deepEqual(await terminal, [null, 'SIGKILL']);
    assert.equal(inspectSoakLedger(directory, header).records.length, 1);
    assert.throws(() => openSoakLedger(directory, header), /Ledger writer already owned/);
    assert.equal((await stat(join(directory, 'writer.lock'))).mode & 0o777, 0o600);
  } finally { clearTimeout(timer); }
});

test('unsafe or unallowlisted inputs cannot publish a record and declared record count bounds stop append', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'ltm-ledger-bounds-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  assert.throws(() => createSoakLedger(join(parent, 'unsafe'), { ...header, maxRecords: Number.MAX_SAFE_INTEGER + 1 }), /unsafe/);
  const directory = join(parent, 'ledger');
  const boundedHeader = { ...header, maxRecords: 1 };
  const writer = createSoakLedger(directory, boundedHeader);
  assert.throws(() => writer.append({ ...observation, receivedAtMs: Number.MAX_SAFE_INTEGER + 1 }), /unsafe/);
  assert.throws(() => writer.append(Object.assign({}, observation, { password: 'fictional-private-material' })), /unexpected/);
  assert.equal(inspectSoakLedger(directory, boundedHeader).records.length, 0);
  writer.append(observation);
  assert.throws(() => writer.append(observation), /record count exceeds bound/);
  writer.close();
  assert.equal(inspectSoakLedger(directory, boundedHeader).records.length, 1);
});

test('an externally retained prefix anchor refuses deletion of an otherwise valid final record', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'ltm-ledger-anchor-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'ledger');
  const writer = createSoakLedger(directory, header);
  writer.append(observation);
  const second = writer.append({ ...observation, kind: 'failure' });
  writer.close();
  const anchor = { sequence: second.sequence, digest: second.digest };
  assert.equal(inspectSoakLedger(directory, header, anchor).state, 'failed');
  await rm(join(directory, '000000000002.json'));
  assert.throws(() => inspectSoakLedger(directory, header, anchor), /retained prefix anchor differs/);
  assert.throws(() => openSoakLedger(directory, header, anchor), /retained prefix anchor differs/);
});

for (const fault of ['removed', 'mutated'] as const) {
  test(`an open writer refuses a previously observed unpublished tail that is ${fault}`, async (t) => {
    const parent = await mkdtemp(join(tmpdir(), `ltm-ledger-known-tail-${fault}-`));
    let writer: ReturnType<typeof openSoakLedger> | undefined;
    t.after(async () => {
      try { writer?.close(); } finally { await rm(parent, { recursive: true, force: true }); }
    });
    const directory = join(parent, 'ledger');
    const first = createSoakLedger(directory, header);
    first.append(observation);
    first.close();
    const tail = join(directory, '.pending-00000000-0000-4000-8000-000000000004');
    await writeFile(tail, '{"torn":', { mode: 0o600 });
    writer = openSoakLedger(directory, header);
    const admitted = inspectSoakLedger(directory, header);
    assert.equal(admitted.records.length, 1);
    assert.equal(admitted.unpublished.length, 1);
    if (fault === 'removed') await rm(tail);
    else await writeFile(tail, '{"different-torn":');
    const changed = inspectSoakLedger(directory, header);
    // A newly supplied interrupted boundary cannot replace already observed tail bytes.
    const next = fault === 'removed' ? observation : { ...observation, kind: 'interrupted' as const, artifactDigest: changed.unpublishedDigest };
    assert.throws(() => writer.append(next), /Known unpublished tail disappeared or changed/);
    assert.equal(inspectSoakLedger(directory, header).records.length, 1);
  });
}

test('a resumed writer refuses a saved unfinished-file inventory whose file disappeared before reopening', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'ltm-ledger-resume-tail-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'ledger');
  const first = createSoakLedger(directory, header);
  first.append(observation);
  first.close();
  const tail = join(directory, '.pending-00000000-0000-4000-8000-000000000005');
  await writeFile(tail, '{"torn":', { mode: 0o600 });
  const saved = inspectSoakLedger(directory, header);
  const anchor = { sequence: saved.records.length, digest: saved.terminalDigest };
  await rm(tail);
  assert.throws(() => inspectSoakLedger(directory, header, anchor, saved.unpublished), /retained unfinished-file inventory differs/);
  assert.throws(() => {
    const resumed = openSoakLedger(directory, header, anchor, saved.unpublished);
    resumed.close();
  }, /retained unfinished-file inventory differs/);
  assert.equal(inspectSoakLedger(directory, header).records.length, 1);
});

test('matching saved prefix and unfinished files admit a boundary while changed or new files refuse admission', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'ltm-ledger-resume-inventory-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'ledger');
  const first = createSoakLedger(directory, header);
  first.append(observation);
  first.close();
  const tail = join(directory, '.pending-00000000-0000-4000-8000-000000000006');
  const newer = join(directory, '.pending-00000000-0000-4000-8000-000000000007');
  await writeFile(tail, '{"torn":', { mode: 0o600 });
  const saved = inspectSoakLedger(directory, header);
  const anchor = { sequence: saved.records.length, digest: saved.terminalDigest };
  const originalRecord = await readFile(join(directory, '000000000001.json'));
  await writeFile(tail, '{"changed":');
  assert.throws(() => inspectSoakLedger(directory, header, anchor, saved.unpublished), /retained unfinished-file inventory differs/);
  assert.throws(() => openSoakLedger(directory, header, anchor, saved.unpublished), /retained unfinished-file inventory differs/);
  await writeFile(tail, '{"torn":');
  await writeFile(newer, '{"new-tail":', { mode: 0o600 });
  assert.throws(() => inspectSoakLedger(directory, header, anchor, saved.unpublished), /retained unfinished-file inventory differs/);
  assert.throws(() => openSoakLedger(directory, header, anchor, saved.unpublished), /retained unfinished-file inventory differs/);
  // Recovery must separately retain and assess new crash files; strict admission never rebases the saved inventory.
  await rm(newer);
  const resumed = openSoakLedger(directory, header, anchor, saved.unpublished);
  try {
    assert.throws(() => resumed.append(observation), /Unpublished tail requires an interrupted boundary/);
    resumed.append({ ...observation, kind: 'interrupted', artifactDigest: saved.unpublishedDigest });
    resumed.append(observation);
  } finally { resumed.close(); }
  const complete = inspectSoakLedger(directory, header, anchor, saved.unpublished);
  assert.equal(complete.records.length, 3);
  assert.deepEqual(await readFile(join(directory, '000000000001.json')), originalRecord);
  assert.equal(await readFile(tail, 'utf8'), '{"torn":');
});

test('resume inventories require an explicit prefix and refuse duplicates, unsafe names or extra fields', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'ltm-ledger-inventory-input-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'ledger');
  const writer = createSoakLedger(directory, header);
  writer.close();
  const saved = inspectSoakLedger(directory, header);
  const anchor = { sequence: 0, digest: saved.terminalDigest };
  assert.throws(() => inspectSoakLedger(directory, header, undefined, []), /requires a prefix/);
  assert.throws(() => openSoakLedger(directory, header, undefined, []), /requires a prefix/);
  const entry = { name: '.pending-00000000-0000-4000-8000-000000000008', digest: 'c'.repeat(64) };
  for (const inventory of [[entry, entry], [{ ...entry, name: '../external' }], [Object.assign({}, entry, { extra: true })], [{ ...entry, digest: 'invalid' }]]) {
    assert.throws(() => inspectSoakLedger(directory, header, anchor, inventory), Error);
    assert.throws(() => openSoakLedger(directory, header, anchor, inventory), Error);
  }
  assert.equal(inspectSoakLedger(directory, header, anchor, []).records.length, 0);
  const admitted = openSoakLedger(directory, header, anchor, []);
  admitted.close();
});

for (const artifact of ['header.json', '000000000001.json', '.pending-00000000-0000-4000-8000-000000000009']) {
  test(`retained evidence detects added UTF-8 BOM bytes in ${artifact}`, async (t) => {
    const parent = await mkdtemp(join(tmpdir(), 'ltm-ledger-exact-bytes-'));
    t.after(() => rm(parent, { recursive: true, force: true }));
    const directory = join(parent, 'ledger');
    const writer = createSoakLedger(directory, header);
    writer.append(observation);
    writer.close();
    if (artifact.startsWith('.pending-')) await writeFile(join(directory, artifact), '{"torn":', { mode: 0o600 });
    const saved = inspectSoakLedger(directory, header);
    const anchor = { sequence: saved.records.length, digest: saved.terminalDigest };
    const original = await readFile(join(directory, artifact));
    const changed = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), original]);
    await writeFile(join(directory, artifact), changed);
    assert.throws(() => inspectSoakLedger(directory, header, anchor, saved.unpublished), Error);
    assert.throws(() => openSoakLedger(directory, header, anchor, saved.unpublished), Error);
    assert.deepEqual(await readFile(join(directory, artifact)), changed);
  });
}

test('inspection refuses an unfinished-file name that is not a UUID before any resume admission', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'ltm-ledger-tail-name-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'ledger');
  const writer = createSoakLedger(directory, header);
  writer.close();
  await writeFile(join(directory, '.pending-' + '-'.repeat(36)), '{"torn":', { mode: 0o600 });
  assert.throws(() => inspectSoakLedger(directory, header), /evidence name is unexpected/);
  assert.throws(() => openSoakLedger(directory, header), /evidence name is unexpected/);
});
