import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, type TestContext } from 'node:test';

const cli = fileURLToPath(new URL('../../scripts/browser-build.mjs', import.meta.url));

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'browser-build-contract-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = join(directory, 'project');
  const bin = join(directory, 'bin');
  await mkdir(join(root, 'apps/workstation/src'), { recursive: true });
  await mkdir(bin);
  await writeFile(join(root, 'package.json'), JSON.stringify({ scripts: { build: 'fixture' } }));
  await writeFile(join(root, 'pnpm-lock.yaml'), 'fixture-lock-v1');
  await writeFile(join(root, 'apps/workstation/src/main.ts'), 'export const label = "synthetic desk";');
  // Only the fixture builder runs. Negative probes never build the real UI.
  await writeFile(join(bin, 'pnpm'), `#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
if (process.argv[2] !== 'build') process.exit(2);
if (process.env.BROWSER_FIXTURE_FAIL) process.exit(9);
let count = 0;
try { count = Number(readFileSync('build-count', 'utf8')); } catch {}
writeFileSync('build-count', String(count + 1));
mkdirSync('apps/workstation/dist/assets', { recursive: true });
writeFileSync('apps/workstation/dist/index.html', '<script src="/assets/ui.js"></script>');
writeFileSync('apps/workstation/dist/assets/ui.js', 'synthetic-fixture-ui');
`);
  await chmod(join(bin, 'pnpm'), 0o755);
  const receipt = join(directory, 'receipt.json');
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  const run = (command: string, extraEnv: NodeJS.ProcessEnv = {}) => spawnSync(process.execPath, [cli, command, '--receipt', receipt, '--root', root], { env: { ...env, ...extraEnv }, encoding: 'utf8' });
  const prepare = run('prepare');
  assert.equal(prepare.status, 0, prepare.stderr);
  return { root, receipt, run, count: () => readFile(join(root, 'build-count'), 'utf8') };
}

test('prepared browser assets can be reused across cohorts without another build', async t => {
  const lab = await fixture(t);
  for (let cohort = 0; cohort < 3; cohort++) {
    const result = lab.run('verify', { PLAYWRIGHT_HTML_OUTPUT_DIR: `report/${cohort}` });
    assert.equal(result.status, 0, result.stderr);
  }
  assert.equal(await lab.count(), '1');
});

test('changed source and lockfile invalidate a prepared build by content', async t => {
  const lab = await fixture(t);
  const source = join(lab.root, 'apps/workstation/src/main.ts');
  const original = await readFile(source);
  await writeFile(source, 'export const label = "another desk";');
  assert.equal(lab.run('verify').status, 1);
  await writeFile(source, original);
  assert.equal(lab.run('verify').status, 0);
  await writeFile(join(lab.root, 'pnpm-lock.yaml'), 'fixture-lock-v2');
  assert.equal(lab.run('verify').status, 1);
  await writeFile(join(lab.root, 'pnpm-lock.yaml'), 'fixture-lock-v1');
  await writeFile(join(lab.root, 'tsconfig.json'), '{"compilerOptions":{"strict":false}}');
  assert.equal(lab.run('verify').status, 1);
  assert.equal(await lab.count(), '1');
});

test('altered or missing production assets cannot reuse the receipt', async t => {
  const lab = await fixture(t);
  const asset = join(lab.root, 'apps/workstation/dist/assets/ui.js');
  await writeFile(asset, 'changed-fixture-ui');
  assert.equal(lab.run('verify').status, 1);
  await rm(join(lab.root, 'apps/workstation/dist/index.html'));
  const missing = lab.run('verify');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /missing index.html/);
  assert.equal(await lab.count(), '1');
});

test('missing, malformed and altered receipts fail without starting a build', async t => {
  const lab = await fixture(t);
  const original = await readFile(lab.receipt, 'utf8');
  await writeFile(lab.receipt, '{malformed');
  assert.equal(lab.run('verify').status, 1);
  const altered = JSON.parse(original);
  altered.source = 'forged-source-fingerprint';
  await writeFile(lab.receipt, JSON.stringify(altered));
  assert.equal(lab.run('verify').status, 1);
  await rm(lab.receipt);
  assert.equal(lab.run('verify').status, 1);
  assert.equal(await lab.count(), '1');
});

test('build environment changes invalidate reuse and failed preparation removes the old receipt', async t => {
  const lab = await fixture(t);
  assert.equal(lab.run('verify', { VITE_BROWSER_FIXTURE: 'changed-build-setting' }).status, 1);
  const failed = lab.run('prepare', { BROWSER_FIXTURE_FAIL: '1' });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /passing production build/);
  assert.equal(lab.run('verify').status, 1);
  assert.equal(await lab.count(), '1');
});

test('the browser server rejects an explicitly invalid receipt before creating test services', async t => {
  const lab = await fixture(t);
  await writeFile(lab.receipt, '{}');
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/e2e-server.ts'], {
    env: { ...process.env, OPS_E2E_BUILD_RECEIPT: lab.receipt },
    encoding: 'utf8',
    timeout: 10000,
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Prepared browser build is invalid/);
  assert.ok(!result.stdout.includes('Browser acceptance service ready'));
});
