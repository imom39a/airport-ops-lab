import { spawnSync } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { commandRunner } from './lib/check-process.mjs';

const root = process.cwd();
let temporary;
let runner;
function git(args, env = process.env, binary = false, input) {
  const result = spawnSync('git', args, { cwd: root, env, input, encoding: binary ? undefined : 'utf8', maxBuffer: 128 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(result.stderr?.toString().trim() || result.error?.message || `git ${args[0]} failed.`);
  return binary ? result.stdout : result.stdout.trim();
}
async function exportTree(tree, directory) {
  // Plumbing reads raw blobs. Archive exclusions, substitutions and checkout
  // filters must not change the source that the checks actually receive.
  const entries = git(['ls-tree', '-rz', '--full-tree', tree]).split('\0').filter(Boolean).map(entry => {
    const tab = entry.indexOf('\t');
    const [mode, type, id] = entry.slice(0, tab).split(' ');
    const path = entry.slice(tab + 1);
    const inside = relative(directory, resolve(directory, path));
    if (tab < 0 || !inside || inside === '..' || inside.startsWith(`..${sep}`) || type !== 'blob' || !['100644', '100755', '120000'].includes(mode)) throw new Error(`Unsupported staged entry: ${path}`);
    return { mode, id, path: resolve(directory, path) };
  });
  const bytes = git(['cat-file', '--batch'], process.env, true, entries.map(entry => entry.id).join('\n') + '\n');
  let offset = 0;
  for (const entry of entries) {
    const headerEnd = bytes.indexOf(10, offset);
    const header = bytes.subarray(offset, headerEnd).toString().match(/^([a-f0-9]+) blob ([0-9]+)$/);
    if (!header || header[1] !== entry.id) throw new Error(`Cannot read staged blob: ${entry.path}`);
    const start = headerEnd + 1, end = start + Number(header[2]);
    if (end >= bytes.length || bytes[end] !== 10) throw new Error(`Incomplete staged blob: ${entry.path}`);
    await mkdir(dirname(entry.path), { recursive: true });
    if (entry.mode === '120000') await symlink(bytes.subarray(start, end).toString(), entry.path);
    else {
      await writeFile(entry.path, bytes.subarray(start, end));
      await chmod(entry.path, parseInt(entry.mode, 8) & 0o777);
    }
    offset = end + 1;
  }
  if (offset !== bytes.length) throw new Error('Unexpected staged blob output.');
}
async function stagedTree() {
  // write-tree can refresh the index. Use a disposable index so the user's bytes
  // remain untouched, including during partially staged commits and failures.
  const index = resolve(root, process.env.GIT_INDEX_FILE || git(['rev-parse', '--git-path', 'index']));
  const copy = join(temporary, 'index');
  await copyFile(index, copy);
  const shared = git(['rev-parse', '--shared-index-path']);
  if (shared) await copyFile(resolve(root, shared), join(temporary, basename(shared)));
  return git(['write-tree'], { ...process.env, GIT_INDEX_FILE: copy });
}
try {
  if (git(['rev-parse', '--show-toplevel']) !== root) throw new Error('Run the hook from the repository root.');
  const paths = git(['diff', '--cached', '--name-only', '-z', '--no-renames']).split('\0');
  const relevant = /^(apps\/|packages\/|scripts\/|tests\/|\.githooks\/|package\.json$|pnpm-.*\.yaml$|tsconfig.*\.json$|playwright\.config\.|\.nvmrc$|\.npmrc$|\.gitattributes$|\.pnpmfile\.|docs\/specifications\/contracts\/)/;
  if (!paths.some(path => relevant.test(path))) {
    process.stdout.write('Pre-commit: no executable or generated-contract changes.\n');
  } else {
    temporary = await mkdtemp(join(tmpdir(), 'airline staged checks '));
    const tree = await stagedTree();
    const snapshot = join(temporary, 'snapshot');
    await mkdir(snapshot);
    await exportTree(tree, snapshot);
    const out = resolve(root, git(['rev-parse', '--git-path', `agent-checks/${Date.now()}-${process.pid}`]));
    await mkdir(out, { recursive: true });
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
    // Keep detailed sub-check logs after removing the temporary staged export.
    env.AIRLINE_CHECK_LOG_DIR = join(out, 'checks');
    runner = commandRunner({ verbose: process.argv.includes('--verbose') });
    process.stdout.write(`Pre-commit: staged tree ${tree}\n`);
    const checks = [];
    for (const check of [
      { id: 'dependencies', argv: ['bash', 'scripts/agent-env.sh', 'pnpm', 'install', '--offline', '--frozen-lockfile', '--ignore-scripts'] },
      { id: 'check', argv: ['bash', 'scripts/agent-env.sh', 'pnpm', 'check'] },
    ]) {
      if (runner.interruptedSignal) break;
      const result = await runner.run({ ...check, cwd: snapshot, env, logPath: join(out, `${check.id}.log`) });
      checks.push({ ...check, ...result });
      if (result.exitCode !== 0 || result.signal || result.error) break;
    }
    const unchanged = !runner.interruptedSignal && tree === await stagedTree();
    const passed = unchanged && checks.length === 2 && checks.every(check => check.exitCode === 0 && !check.signal && !check.error);
    await writeFile(join(out, 'manifest.json'), JSON.stringify({ tree, unchanged, passed, interruptedSignal: runner.interruptedSignal ?? null, checks }, null, 2) + '\n');
    if (!unchanged && !runner.interruptedSignal) throw new Error(`Staged index changed during checks. Retry the commit. Logs: ${out}`);
    if (!passed) {
      process.exitCode = runner.interruptedSignal === 'SIGINT' ? 130 : runner.interruptedSignal === 'SIGTERM' ? 143 : 1;
      process.stderr.write(`Pre-commit blocked. Checks require the pinned tools and cached frozen-lockfile dependencies. Logs: ${out}\n`);
    } else process.stdout.write(`Pre-commit passed · ${tree} · ${out}\n`);
  }
} catch (error) {
  process.stderr.write(`Pre-commit blocked: ${error.message}\n`);
  process.exitCode = 1;
} finally {
  if (runner) await runner.dispose();
  if (temporary) await rm(temporary, { recursive: true, force: true });
}
