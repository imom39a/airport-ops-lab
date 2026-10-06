import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
if (args.some(arg => arg !== '--replace')) throw new Error('Usage: pnpm hooks:install [--replace]');
function git(args) {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr.trim() || `git ${args[0]} failed.`);
  return result.stdout.trim();
}
try {
  const root = git(['rev-parse', '--show-toplevel']);
  if (root !== process.cwd()) throw new Error('Run hooks:install from the repository root through scripts/agent-env.sh.');
  const current = spawnSync('git', ['config', '--get', 'core.hooksPath'], { encoding: 'utf8' });
  if (current.status !== 0 && current.status !== 1) throw new Error(current.stderr.trim());
  const hook = resolve('.githooks/pre-commit');
  if (!existsSync(hook)) throw new Error('Missing repository pre-commit hook.');
  const configured = current.stdout.trim();
  const legacyHook = git(['rev-parse', '--git-path', 'hooks/pre-commit']);
  const isManaged = configured && resolve(root, configured) === resolve(root, '.githooks');
  if (!args.includes('--replace') && (configured && !isManaged || !configured && existsSync(legacyHook))) {
    throw new Error(`Existing custom Git hooks preserved (${configured || legacyHook}). Review them before explicitly using --replace.`);
  }
  if (!readFileSync(hook, 'utf8').includes('scripts/pre-commit.mjs')) throw new Error('Unexpected repository hook contents.');
  git(['config', '--local', 'core.hooksPath', '.githooks']);
  process.stdout.write('Local Git hooks installed: .githooks (exact staged tree; pinned tools; offline dependencies).\n');
} catch (error) {
  process.stderr.write(`Hook setup failed: ${error.message}\n`);
  process.exitCode = 1;
}
