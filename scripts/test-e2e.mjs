import { spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const cli = require.resolve('@playwright/test/cli');
const args = process.argv.slice(2);
let child;
let interrupted = false;

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    interrupted = true;
    child?.kill(signal);
  });
}

async function run(arguments_, env = process.env) {
  child = spawn(process.execPath, [cli, 'test', ...arguments_], {
    stdio: 'inherit',
    env,
  });
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', code => resolve(code ?? 1));
  });
}

if (args.length) {
  // Explicit filters and CLI options retain Playwright's normal behavior.
  process.exitCode = await run(args);
} else {
  const saasFile = 'saas-workspaces.spec.ts';
  const baseline = (await readdir('tests/browser'))
    .filter(file => file.endsWith('.spec.ts') && file !== saasFile)
    .sort()
    .map(file => `tests/browser/${file}`);
  const cohorts = [
    ['baseline', baseline],
    ['saas', [`tests/browser/${saasFile}`]],
  ];

  // Each invocation owns a fresh webServer, SQLite store, and provider process.
  for (const [name, files] of cohorts) {
    console.info(`\nBrowser acceptance cohort: ${name}`);
    const code = await run([...files, '--output', `test-results/${name}`], {
      ...process.env,
      PLAYWRIGHT_HTML_OUTPUT_DIR: `playwright-report/${name}`,
    });
    if (code !== 0) process.exitCode = code;
    if (interrupted) break;
  }
}
