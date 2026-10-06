import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';

async function fixture(t: TestContext) {
  const cwd = await mkdtemp(join(tmpdir(), 'staged hook fixture '));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const bin = join(cwd, 'fixture-bin');
  for (const path of ['.githooks', 'scripts/lib', 'packages/fixture', 'tests', 'fixture-bin']) await mkdir(join(cwd, path), { recursive: true });
  for (const path of ['.githooks/pre-commit', 'scripts/agent-env.sh', 'scripts/pre-commit.mjs', 'scripts/install-hooks.mjs', 'scripts/process-tree.mjs', 'scripts/lib/check-process.mjs']) await copyFile(resolve(path), join(cwd, path));
  await writeFile(join(cwd, '.nvmrc'), process.versions.node);
  await writeFile(join(cwd, 'package.json'), JSON.stringify({ type: 'module', packageManager: 'pnpm@11.19.0', scripts: { check: 'node scripts/check-fixture.mjs' } }));
  await writeFile(join(cwd, 'pnpm-lock.yaml'), 'fixture lockfile\n');
  await writeFile(join(cwd, 'packages/fixture/code.js'), 'export const value = 1;\n');
  await writeFile(join(cwd, 'packages/fixture/type.ts'), 'export const typed: number = 1;\n');
  await writeFile(join(cwd, 'tests/behavior.mjs'), "import assert from 'node:assert/strict';import {value} from '../packages/fixture/code.js';assert.equal(value,1);\n");
  await writeFile(join(bin, 'node'), `#!/bin/sh\nexec '${process.execPath.replaceAll("'", "'\\''")}' "$@"\n`, { mode: 0o755 });
  await writeFile(join(bin, 'pnpm'), `#!/bin/sh\nexec node '${join(bin, 'pnpm-fixture.mjs').replaceAll("'", "'\\''")}' "$@"\n`, { mode: 0o755 });
  await writeFile(join(bin, 'pnpm-fixture.mjs'), `
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
const args=process.argv.slice(2);
if(args[0]==='--version') console.log('11.19.0');
else if(args[0]==='install') {
  assert.deepEqual(args,['install','--offline','--frozen-lockfile','--ignore-scripts']);
  if(process.env.FIXTURE_CACHE==='missing') {console.error('offline dependency is not cached');process.exitCode=1;}
} else if(args[0]==='check') {
  const result=spawnSync(process.execPath,['scripts/check-fixture.mjs'],{stdio:'inherit'});process.exitCode=result.status??1;
} else throw new Error('Unexpected pnpm arguments '+JSON.stringify(args));
`);
  await writeFile(join(cwd, 'scripts/check-fixture.mjs'), `
import {spawnSync} from 'node:child_process';
import {writeFileSync,readdirSync} from 'node:fs';
if(process.env.FIXTURE_MUTATE_INDEX) {
  writeFileSync(process.env.FIXTURE_MUTATE_INDEX+'/packages/fixture/code.js','export const value = 2;\\n');
  const changed=spawnSync('git',['-C',process.env.FIXTURE_MUTATE_INDEX,'add','packages/fixture/code.js']);
  if(changed.status!==0) throw new Error('Cannot change test index');
}
if(process.env.FIXTURE_HOLD) {console.log('check ready');setInterval(()=>{},1000);}
else for(const args of [[${JSON.stringify(resolve('node_modules/typescript/bin/tsc'))},'--noEmit','--skipLibCheck','--target','esnext','--module','esnext','packages/fixture/type.ts'],['--check','packages/fixture/code.js'],...readdirSync('tests').filter(name=>name.endsWith('.mjs')).map(name=>['tests/'+name])]) {
  const result=spawnSync(process.execPath,args,{stdio:'inherit'});if(result.status!==0){process.exitCode=result.status??1;break;}
}
`);
  const env = { ...process.env, PATH: `${bin}:${dirname(process.execPath)}:${process.env.PATH}`, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  function git(...args: string[]) { return spawnSync('git', args, { cwd, env, encoding: 'utf8' }); }
  function ok(...args: string[]) { const result = git(...args); assert.equal(result.status, 0, result.stderr); return result.stdout.trim(); }
  ok('init', '--quiet');
  ok('config', 'user.name', 'Hook fixture');
  ok('config', 'user.email', 'hook-fixture@example.invalid');
  ok('add', '.');
  ok('commit', '--quiet', '-m', 'fixture baseline');
  function install(...args: string[]) { return spawnSync(process.execPath, ['scripts/install-hooks.mjs', ...args], { cwd, env, encoding: 'utf8' }); }
  assert.equal(install().status, 0);
  async function stage(content: string) { await writeFile(join(cwd, 'packages/fixture/code.js'), content); ok('add', 'packages/fixture/code.js'); }
  const index = () => readFile(join(cwd, '.git/index'));
  const commit = (extra: NodeJS.ProcessEnv = {}) => spawnSync('git', ['commit', '--quiet', '-m', 'checked change'], { cwd, env: { ...env, ...extra }, encoding: 'utf8' });
  const check = () => spawnSync(process.execPath, ['scripts/pre-commit.mjs'], { cwd, env, encoding: 'utf8' });
  return { cwd, env, git, ok, install, stage, index, commit, check };
}

test('a staged syntax error cannot hide behind an unstaged fix; hook preserves index and working bytes', async (t) => {
  const f = await fixture(t);
  await f.stage('export const value = ;\n');
  await writeFile(join(f.cwd, 'packages/fixture/code.js'), 'export const value = 1; // unstaged fix\n');
  const index = await f.index();
  const head = f.ok('rev-parse', 'HEAD');
  assert.equal(f.check().status, 1);
  assert.deepEqual(await f.index(), index);
  const result = f.commit();
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout + result.stderr, /SyntaxError/);
  assert.equal(f.ok('rev-parse', 'HEAD'), head);
  assert.equal(await readFile(join(f.cwd, 'packages/fixture/code.js'), 'utf8'), 'export const value = 1; // unstaged fix\n');
  assert.equal(f.ok('show', ':packages/fixture/code.js'), 'export const value = ;');
});

test('a valid staged tree commits despite an unrelated unstaged syntax error', async (t) => {
  const f = await fixture(t);
  await f.stage('export const value = 1; // staged change\n');
  await writeFile(join(f.cwd, 'packages/fixture/code.js'), 'export const value = ; // unstaged draft\n');
  const index = await f.index();
  assert.equal(f.check().status, 0);
  assert.deepEqual(await f.index(), index);
  const result = f.commit();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout + result.stderr, /Pre-commit passed/);
  assert.equal(f.ok('show', 'HEAD:packages/fixture/code.js'), 'export const value = 1; // staged change');
  assert.equal(await readFile(join(f.cwd, 'packages/fixture/code.js'), 'utf8'), 'export const value = ; // unstaged draft\n');
  assert.equal(f.ok('diff', '--cached', '--name-only'), '');
});

test('a staged TypeScript error is rejected even after fixing only the working file', async (t) => {
  const f = await fixture(t);
  await writeFile(join(f.cwd, 'packages/fixture/type.ts'), "export const typed: number = 'broken';\n");
  f.ok('add', 'packages/fixture/type.ts');
  await writeFile(join(f.cwd, 'packages/fixture/type.ts'), 'export const typed: number = 1; // working fix\n');
  const index = await f.index();
  assert.equal(f.check().status, 1);
  assert.deepEqual(await f.index(), index);
  const result = f.commit();
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout + result.stderr, /TS2322/);
  assert.equal(f.ok('show', ':packages/fixture/type.ts'), "export const typed: number = 'broken';");
  assert.equal(await readFile(join(f.cwd, 'packages/fixture/type.ts'), 'utf8'), 'export const typed: number = 1; // working fix\n');
});

test('archive exclusions cannot omit a staged failing test from the installed hook', async t => {
  const f = await fixture(t);
  await writeFile(join(f.cwd, 'tests/broken.mjs'), "throw new Error('staged failing test');\n");
  await writeFile(join(f.cwd, '.gitattributes'), 'tests/broken.mjs export-ignore\n');
  f.ok('add', 'tests/broken.mjs', '.gitattributes');
  const head = f.ok('rev-parse', 'HEAD');
  const result = f.commit();
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout + result.stderr, /staged failing test/);
  assert.equal(f.ok('rev-parse', 'HEAD'), head);
});

test('the staged export preserves literal source bytes despite export-subst attributes', async t => {
  const f = await fixture(t);
  await writeFile(join(f.cwd, 'tests/behavior.mjs'), "import assert from 'node:assert/strict';assert.equal('$Format:%H$', '$Format:'+'%H$');\n");
  await writeFile(join(f.cwd, '.gitattributes'), 'tests/behavior.mjs export-subst\n');
  f.ok('add', 'tests/behavior.mjs', '.gitattributes');
  const result = f.commit();
  assert.equal(result.status, 0, result.stderr);
  assert.match(f.ok('show', 'HEAD:tests/behavior.mjs'), /\$Format:%H\$/);
});

test('unstaged runtime-pin drafts do not control checks of a valid staged tree', async t => {
  const f = await fixture(t);
  await f.stage('export const value = 1; // staged change\n');
  await writeFile(join(f.cwd, '.nvmrc'), 'unfinished runtime draft\n');
  await writeFile(join(f.cwd, 'package.json'), 'unfinished package draft\n');
  const result = f.commit();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await readFile(join(f.cwd, '.nvmrc'), 'utf8'), 'unfinished runtime draft\n');
  assert.equal(await readFile(join(f.cwd, 'package.json'), 'utf8'), 'unfinished package draft\n');
});

test('a staged behavioral regression or unavailable offline dependencies blocks the actual commit', async (t) => {
  for (const kind of ['behavior', 'dependencies'] as const) {
    const f = await fixture(t);
    await f.stage(kind === 'behavior' ? 'export const value = 2;\n' : 'export const value = 1; // valid\n');
    const head = f.ok('rev-parse', 'HEAD');
    const result = f.commit(kind === 'dependencies' ? { FIXTURE_CACHE: 'missing' } : {});
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout + result.stderr, kind === 'behavior' ? /AssertionError/ : /not cached/);
    assert.equal(f.ok('rev-parse', 'HEAD'), head);
  }
});

test('an index changed during checks is rejected instead of accepting a different staged tree', async (t) => {
  const f = await fixture(t);
  await f.stage('export const value = 1; // staged\n');
  const head = f.ok('rev-parse', 'HEAD');
  const result = f.commit({ FIXTURE_MUTATE_INDEX: f.cwd });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout + result.stderr, /index changed during checks/);
  assert.equal(f.ok('rev-parse', 'HEAD'), head);
  assert.equal(f.ok('show', ':packages/fixture/code.js'), 'export const value = 2;');
});

test('setup preserves custom hooks and explicitly requested replacement installs the managed hook', async (t) => {
  const f = await fixture(t);
  f.ok('config', 'core.hooksPath', 'custom-hooks');
  const result = f.install();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /custom Git hooks preserved/);
  assert.equal(f.ok('config', '--get', 'core.hooksPath'), 'custom-hooks');
  assert.equal(f.install('--replace').status, 0);
  assert.equal(f.ok('config', '--get', 'core.hooksPath'), '.githooks');
  f.ok('config', '--unset', 'core.hooksPath');
  await writeFile(join(f.cwd, '.git/hooks/pre-commit'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  assert.equal(f.install().status, 1);
  assert.equal(await readFile(join(f.cwd, '.git/hooks/pre-commit'), 'utf8'), '#!/bin/sh\nexit 0\n');
});

test('interrupting staged checks preserves the user index and stops the check process tree', { timeout: 10_000 }, async (t) => {
  const f = await fixture(t);
  await f.stage('export const value = 1; // checked\n');
  const index = await f.index();
  const child = spawn(process.execPath, ['scripts/pre-commit.mjs', '--verbose'], { cwd: f.cwd, env: { ...f.env, FIXTURE_HOLD: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  let stdout = '', stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk.toString(); });
  const exited = new Promise<number | null>(settle => child.on('exit', settle));
  await new Promise<void>((settle, reject) => {
    child.stdout.on('data', chunk => { stdout += chunk.toString(); if (stdout.includes('check ready')) settle(); });
    child.on('error', reject);
    child.on('exit', () => reject(new Error(`Exited before readiness: ${stderr}`)));
  });
  child.kill('SIGTERM');
  assert.equal(await exited, 143, stderr);
  assert.deepEqual(await f.index(), index);
  assert.equal(f.ok('show', ':packages/fixture/code.js'), 'export const value = 1; // checked');
});
