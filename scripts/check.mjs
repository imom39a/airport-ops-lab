import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { commandRunner } from './lib/check-process.mjs';

const args = process.argv.slice(2);
if (args.some(arg => arg !== '--verbose')) throw new Error('Usage: pnpm check [--verbose]');
const out = process.env.AIRLINE_CHECK_LOG_DIR
  ? resolve(process.env.AIRLINE_CHECK_LOG_DIR)
  : resolve('.scratch/checks', `${Date.now()}-${process.pid}`);
await mkdir(out, { recursive: true });
const runner = commandRunner({ verbose: args.includes('--verbose') });
const checks = [];
const definitions = [
  { id: 'types', argv: ['pnpm', 'typecheck'] },
  { id: 'tests', argv: ['pnpm', 'test'] },
  { id: 'contracts', argv: [process.execPath, '--import', 'tsx', 'scripts/generate-customer-contracts.ts', '--check'] },
  { id: 'ui-boundaries', argv: ['pnpm', 'ui:boundaries'] },
  { id: 'ui-catalog', argv: ['pnpm', 'ui:catalog:check'] },
];
try {
  for (const check of definitions) {
    if (runner.interruptedSignal) break;
    const logPath = join(out, `${check.id}.log`);
    checks.push({ ...check, ...await runner.run({ ...check, cwd: process.cwd(), logPath }), logPath });
  }
  const passed = checks.filter(check => check.exitCode === 0 && !check.signal && !check.error).length;
  await writeFile(join(out, 'manifest.json'), JSON.stringify({ checks, interruptedSignal: runner.interruptedSignal ?? null }, null, 2) + '\n');
  process.stdout.write(`Checks: ${passed}/${definitions.length} passed · ${out}\n`);
  process.exitCode = runner.interruptedSignal === 'SIGINT' ? 130 : runner.interruptedSignal === 'SIGTERM' ? 143 : passed === definitions.length ? 0 : 1;
} finally { await runner.dispose(); }
