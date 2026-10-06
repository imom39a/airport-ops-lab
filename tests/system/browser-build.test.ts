import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const cli = fileURLToPath(new URL('../../scripts/browser-build.mjs', import.meta.url));

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'browser-build-contract-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = join(directory, 'project');
  const bin = join(directory, 'bin');
  await mkdir(join(root, 'apps/workstation/src'), { recursive: true });
  await mkdir(join(root, 'apps/platform-ui/src'), { recursive: true });
  await mkdir(join(root, 'packages/ui/.storybook'), { recursive: true });
  await mkdir(bin);
  await writeFile(join(root, 'package.json'), JSON.stringify({ scripts: { build: 'fixture' } }));
  await writeFile(join(root, 'pnpm-lock.yaml'), 'fixture-lock-v1');
  await writeFile(join(root, 'apps/workstation/src/main.ts'), 'export const label = "synthetic desk";');
  await writeFile(join(root, 'apps/platform-ui/src/main.ts'), 'export const label = "synthetic platform";');
  await writeFile(join(root, 'packages/ui/.storybook/main.ts'), 'export default { stories: [] };');
  // Only the fixture builder runs. Negative probes never build the real UI.
  await writeFile(join(bin, 'pnpm'), `#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
if (process.argv[2] !== 'build') process.exit(2);
if (process.env.BROWSER_FIXTURE_FAIL) process.exit(9);
if (process.env.BROWSER_FIXTURE_HOLD) {
  const detached = spawn(process.execPath, ['-e', 'process.send("ready"); process.disconnect(); setInterval(() => {}, 1000);'], { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  detached.once('message', () => process.stdout.write('DETACHED_READY:' + detached.pid + '\\n'));
  await new Promise(() => setInterval(() => {}, 1000));
}
let count = 0;
try { count = Number(readFileSync('build-count', 'utf8')); } catch {}
writeFileSync('build-count', String(count + 1));
mkdirSync('apps/workstation/dist/assets', { recursive: true });
writeFileSync('apps/workstation/dist/index.html', '<script src="/assets/ui.js"></script>');
writeFileSync('apps/workstation/dist/assets/ui.js', 'synthetic-fixture-ui');
mkdirSync('apps/platform-ui/dist/assets', { recursive: true });
writeFileSync('apps/platform-ui/dist/index.html', '<script src="/app/assets/ui.js"></script>');
writeFileSync('apps/platform-ui/dist/assets/ui.js', 'synthetic-fixture-platform');
mkdirSync('packages/ui/storybook-static', { recursive: true });
writeFileSync('packages/ui/storybook-static/index.html', '<title>Shared catalog</title>');
writeFileSync('packages/ui/storybook-static/iframe.html', '<title>Catalog preview</title>');
`);
  await chmod(join(bin, 'pnpm'), 0o755);
  const receipt = join(directory, 'receipt.json');
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  const run = (command: string, extraEnv: NodeJS.ProcessEnv = {}) => spawnSync(process.execPath, [cli, command, '--receipt', receipt, '--root', root], { env: { ...env, ...extraEnv }, encoding: 'utf8' });
  const prepare = run('prepare');
  assert.equal(prepare.status, 0, prepare.stderr);
  return { root, bin, receipt, env, run, count: () => readFile(join(root, 'build-count'), 'utf8') };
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

test('platform assets, component catalog outputs and catalog configuration belong to the same certified browser build', async t => {
  const lab = await fixture(t);
  for (const path of ['apps/platform-ui/dist/assets/ui.js', 'packages/ui/storybook-static/iframe.html']) {
    const file = join(lab.root, path);
    const original = await readFile(file);
    await writeFile(file, 'changed-platform-or-catalog-output');
    assert.equal(lab.run('verify').status, 1, `Changed ${path} must invalidate the certified build.`);
    await writeFile(file, original);
    assert.equal(lab.run('verify').status, 0);
  }
  await writeFile(join(lab.root, 'packages/ui/.storybook/main.ts'), 'export default { stories: ["new controls"] };');
  assert.equal(lab.run('verify').status, 1);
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

for (const [target, signal] of [
  ['build', 'SIGINT'], ['build', 'SIGTERM'],
  ['runner', 'SIGINT'], ['runner', 'SIGTERM'],
] as const) {
  test(`canceling browser ${target} with ${signal} also stops detached descendants`, { skip: process.platform === 'win32' }, async t => {
    const lab = await fixture(t);
    let arguments_ = [cli, 'prepare', '--receipt', lab.receipt, '--root', lab.root];
    if (target === 'runner') {
      const scripts = join(lab.root, 'scripts');
      const playwright = join(lab.root, 'node_modules/@playwright/test');
      await mkdir(scripts, { recursive: true });
      await mkdir(playwright, { recursive: true });
      for (const name of ['test-e2e.mjs', 'process-tree.mjs']) {
        await writeFile(join(scripts, name), await readFile(new URL(`../../scripts/${name}`, import.meta.url)));
      }
      await writeFile(join(playwright, 'package.json'), JSON.stringify({ exports: { './cli': './cli.mjs' } }));
      const fixtureCLI = (await readFile(join(lab.bin, 'pnpm'), 'utf8')).replace("process.argv[2] !== 'build'", "process.argv[2] !== 'test'");
      await writeFile(join(playwright, 'cli.mjs'), fixtureCLI);
      arguments_ = [join(scripts, 'test-e2e.mjs'), '--list'];
    }
    const command = spawn(process.execPath, arguments_, {
      cwd: lab.root,
      env: { ...lab.env, BROWSER_FIXTURE_HOLD: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let descendant: number | undefined;
    let output = '';
    command.stderr.resume();
    t.after(() => {
      command.kill('SIGKILL');
      if (descendant) {
        try { process.kill(descendant, 'SIGKILL'); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
      }
    });
    const completed = once(command, 'close');
    await new Promise<void>((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error('Fixture descendant did not become ready.')), 10000);
      command.stdout.on('data', chunk => {
        output += String(chunk);
        const match = /DETACHED_READY:(\d+)/.exec(output);
        if (match) {
          descendant = Number(match[1]);
          clearTimeout(deadline);
          resolve();
        }
      });
      command.once('error', error => { clearTimeout(deadline); reject(error); });
    });
    assert.ok(descendant);
    command.kill(signal);
    const [code] = await completed;
    assert.equal(code, signal === 'SIGINT' ? 130 : 143);
    if (target === 'build') await assert.rejects(readFile(lab.receipt), { code: 'ENOENT' });
    let alive = true;
    for (let probe = 0; probe < 100 && alive; probe++) {
      try { process.kill(descendant, 0); await delay(20); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
        alive = false;
      }
    }
    assert.equal(alive, false, `Detached fixture ${descendant} survived cancellation.`);
  });
}
