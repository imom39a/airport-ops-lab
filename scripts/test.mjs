import { readdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { join } from 'node:path';

async function collect(directory) {
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const results = await Promise.all(entries.filter(entry => !['node_modules', 'dist'].includes(entry.name)).map(entry => entry.isDirectory() ? collect(join(directory, entry.name)) : entry.name.endsWith('.test.ts') ? [join(directory, entry.name)] : []));
  return results.flat();
}
const tests = (await Promise.all(['packages', 'apps', 'tests'].map(collect))).flat().sort();
if (!tests.length) throw new Error('No behavioral tests found.');
// Test files own full service fixtures with real-timer deadlines.
const child = spawn(process.execPath, ['--import', 'tsx', '--test', '--test-concurrency=1', ...tests], { stdio: 'inherit' });
child.on('exit', code => { process.exitCode = code ?? 1; });
