import { spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const cli = require.resolve('@playwright/test/cli');
const args = process.argv.slice(2);
let child;
let interrupted = false;

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    interrupted = true;
    process.exitCode = signal === 'SIGINT' ? 130 : 143;
    child?.kill(signal);
  });
}

async function run(arguments_, { env = process.env, capture = false } = {}) {
  child = spawn(process.execPath, [cli, 'test', ...arguments_], {
    stdio: capture ? ['inherit', 'pipe', 'inherit'] : 'inherit',
    env,
  });
  let stdout = '';
  if (capture) child.stdout.on('data', data => { stdout += data; });
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', code => resolve({ code: code ?? 1, stdout }));
  });
}

if (args.length) {
  // Explicit filters and CLI options retain Playwright's normal behavior.
  const { code } = await run(args);
  if (!interrupted) process.exitCode = code;
} else {
  const saasFiles = ['saas-workspaces.spec.ts', 'saas-story-audit.spec.ts'];
  const baseline = (await readdir('tests/browser'))
    .filter(file => file.endsWith('.spec.ts') && !saasFiles.includes(file))
    .sort()
    .map(file => `tests/browser/${file}`);
  const discoveryEnv = { ...process.env };
  for (const key of ['PLAYWRIGHT_JSON_OUTPUT_FILE', 'PLAYWRIGHT_JSON_OUTPUT_NAME', 'PLAYWRIGHT_JSON_OUTPUT_DIR']) {
    delete discoveryEnv[key];
  }
  const discovery = await run([...saasFiles.map(file => `tests/browser/${file}`), '--list', '--reporter=json'], {
    env: discoveryEnv,
    capture: true,
  });
  if (discovery.code !== 0) {
    if (!interrupted) process.exitCode = discovery.code;
    process.stdout.write(discovery.stdout);
  } else {
    const report = JSON.parse(discovery.stdout);
    function collectSpecs(suites) {
      return suites.flatMap(suite => [
        ...(suite.specs ?? []),
        ...collectSpecs(suite.suites ?? []),
      ]);
    }
    const stories = collectSpecs(report.suites);
    if (!stories.length) throw new Error('Playwright discovered no SaaS browser stories.');
    const cohorts = [
      ['baseline', baseline],
      ...stories.map((spec, index) => [
        `saas-${String(index + 1).padStart(2, '0')}`,
        [`${join(report.config.rootDir, spec.file)}:${spec.line}`],
      ]),
    ];

    // Each invocation owns a fresh webServer, SQLite store, and provider process.
    for (const [name, files] of cohorts) {
      if (interrupted) break;
      console.info(`\nBrowser acceptance cohort: ${name}`);
      const { code } = await run([...files, '--output', `test-results/${name}`], {
        env: {
          ...process.env,
          PLAYWRIGHT_HTML_OUTPUT_DIR: `playwright-report/${name}`,
        },
      });
      if (code !== 0 && !interrupted) process.exitCode = code;
    }
  }
}
