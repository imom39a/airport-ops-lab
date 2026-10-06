import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';

const wrapper = resolve('scripts/agent-env.sh');
const realNode = process.execPath;
const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
async function fixture(t: TestContext) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'agent env ')));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const repo = join(directory, 'repo with spaces');
  const bin = join(directory, 'bin');
  const home = join(directory, 'home');
  await Promise.all([mkdir(join(repo, 'scripts'), { recursive: true }), mkdir(bin), mkdir(home)]);
  await copyFile(wrapper, join(repo, 'scripts/agent-env.sh'));
  await writeFile(join(repo, '.nvmrc'), '24.18.1\n');
  await writeFile(join(repo, 'package.json'), JSON.stringify({ packageManager: 'pnpm@11.19.0' }));
  async function node(path: string, version: string) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `#!/bin/sh\nif [ "$1" = --version ]; then echo v${version}; else exec ${quote(realNode)} "$@"; fi\n`, { mode: 0o755 });
  }
  async function pnpm(version: string) {
    await writeFile(join(bin, 'pnpm'), `#!/bin/sh\necho ${quote(version)}\n`, { mode: 0o755 });
  }
  function run(...args: string[]) {
    return spawnSync('/bin/bash', [join(repo, 'scripts/agent-env.sh'), ...args], {
      cwd: directory, encoding: 'utf8',
      env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, NVM_DIR: join(home, '.nvm'), PRIVATE_SECRET: 'never-print-this' },
    });
  }
  return { repo, bin, home, node, pnpm, run };
}

test('doctor verifies the pinned runtime and manager from any directory without exposing secrets', async (t) => {
  const env = await fixture(t);
  await env.node(join(env.bin, 'node'), '24.18.1');
  await env.pnpm('11.19.0');
  const result = env.run();
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.node, '24.18.1');
  assert.equal(summary.pnpm, '11.19.0');
  assert.equal(summary.cwd, env.repo);
  assert.ok(!result.stdout.includes('never-print-this'));
});

test('an installed pinned Node replaces a newer shell runtime', async (t) => {
  const env = await fixture(t);
  await env.node(join(env.bin, 'node'), '25.9.0');
  await env.node(join(env.home, '.nvm/versions/node/v24.18.1/bin/node'), '24.18.1');
  await env.pnpm('11.19.0');
  const result = env.run('--doctor');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).node, '24.18.1');
});

test('missing pinned Node stops with an installation instruction', async (t) => {
  const env = await fixture(t);
  await env.node(join(env.bin, 'node'), '25.9.0');
  const result = env.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Node 24\.18\.1 is not installed.*nvm install/);
});

test('missing or mismatched pnpm stops before the requested command', async (t) => {
  const env = await fixture(t);
  await env.node(join(env.bin, 'node'), '24.18.1');
  for (const version of [undefined, '10.0.0']) {
    if (version) await env.pnpm(version);
    const result = env.run('node', '-e', "console.log('command-ran')");
    assert.equal(result.status, 1);
    assert.match(result.stderr, /pnpm 11\.19\.0 is unavailable or mismatched/);
    assert.ok(!result.stdout.includes('command-ran'));
  }
});

test('commands receive exact arguments in the repository and retain exit and signal results', async (t) => {
  const env = await fixture(t);
  await env.node(join(env.bin, 'node'), '24.18.1');
  await env.pnpm('11.19.0');
  const result = env.run('node', '-e', 'console.log(JSON.stringify({cwd:process.cwd(),args:process.argv.slice(1)}));process.exitCode=23', 'with spaces', 'literal $HOME', '', "quote'and\"double");
  assert.equal(result.status, 23, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { cwd: env.repo, args: ['with spaces', 'literal $HOME', '', "quote'and\"double"] });
  const signal = env.run('node', '-e', "process.kill(process.pid,'SIGTERM')");
  assert.equal(signal.signal, 'SIGTERM');
});

test('a mismatched PATH manager rejects commands even when Corepack has a cached version', async (t) => {
  const env = await fixture(t);
  await env.node(join(env.bin, 'node'), '24.18.1');
  await env.pnpm('10.0.0');
  await writeFile(join(env.bin, 'corepack'), `#!/bin/sh
if [ "$COREPACK_ENABLE_NETWORK" != 0 ]; then exit 99; fi
if [ "$1" != pnpm ]; then exit 98; fi
shift
if [ "$1" = --version ]; then echo 11.19.0; else printf '%s\\n' "$@"; fi
`, { mode: 0o755 });
  const result = env.run('pnpm', 'test', 'argument with spaces');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /pnpm 11\.19\.0 is unavailable or mismatched on the selected PATH/);
  assert.equal(result.stdout, '');
});

test('runtime and package manager selection follows repository pins', async (t) => {
  const env = await fixture(t);
  await writeFile(join(env.repo, '.nvmrc'), 'v24.19.0\n');
  await writeFile(join(env.repo, 'package.json'), JSON.stringify({ packageManager: 'pnpm@11.20.0' }));
  await env.node(join(env.bin, 'node'), '24.19.0');
  await env.pnpm('11.20.0');
  const result = env.run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { node: '24.19.0', pnpm: '11.20.0', packageManagerCommand: 'pnpm', cwd: env.repo });
});
