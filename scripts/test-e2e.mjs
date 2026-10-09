import { spawn } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { terminateProcessTree } from './process-tree.mjs';

const require = createRequire(import.meta.url);
const cli = require.resolve('@playwright/test/cli');
const args = process.argv.slice(2);
const isolatedFiles = ['platform-ui.spec.ts', 'platform-station.spec.ts', 'platform-administration.spec.ts', 'platform-home.spec.ts', 'platform-client-naming.spec.ts', 'platform-transport-recovery.spec.ts', 'platform-passenger.spec.ts', 'platform-sources.spec.ts', 'platform-customer-fields.spec.ts', 'platform-customer-field-recovery.spec.ts', 'platform-lab.spec.ts', 'platform-lab-controls.spec.ts', 'platform-source-recovery.spec.ts', 'saas-workspaces.spec.ts', 'saas-story-audit.spec.ts', 'ux-updates.spec.ts', 'customer-schema.spec.ts', 'customer-schema-audit.spec.ts', 'boarding-pass-scanner.spec.ts', 'boarding-pass-scanner-acceptance.spec.ts', 'workstation-naming.spec.ts', 'station-board.spec.ts', 'station-connected.spec.ts'];
const requestedFilesOnly = args.length > 0 && args.every(arg => /(?:^|[\\/])[\w-]+\.spec\.ts$/.test(arg));
const isolatedFileRequest = requestedFilesOnly && args.some(arg => isolatedFiles.includes(arg.split(/[\\/]/).at(-1)));
let child;
let interrupted = false;
let cancellation = Promise.resolve();

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    interrupted = true;
    process.exitCode = signal === 'SIGINT' ? 130 : 143;
    if (child) cancellation = Promise.all([cancellation, terminateProcessTree(child, signal)]).then(() => {});
  });
}

async function run(arguments_, { env = process.env, capture = false } = {}) {
  return runNode([cli, 'test', ...arguments_], { env, capture });
}

async function runNode(arguments_, { env = process.env, capture = false } = {}) {
  child = spawn(process.execPath, arguments_, {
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

let buildDirectory;
async function preparedEnvironment() {
  buildDirectory = await mkdtemp(join(tmpdir(), 'airline-browser-build-'));
  if (interrupted) return undefined;
  const receipt = join(buildDirectory, 'receipt.json');
  const { code } = await runNode(['scripts/browser-build.mjs', 'prepare', '--receipt', receipt]);
  if (code !== 0 || interrupted) {
    if (!interrupted) process.exitCode = code;
    return undefined;
  }
  return { ...process.env, OPS_E2E_BUILD_RECEIPT: receipt, OPS_E2E_PRODUCT_FIXTURE: join(buildDirectory, 'product-fixture.json') };
}

try {
  if (args.length && !isolatedFileRequest) {
    // Explicit filters and CLI options retain Playwright's normal behavior.
    // Listing/help never launches a server and needs no production assets.
    const discoveryOnly = args.some(arg => ['--list', '--help', '-h', '--version', '-V'].includes(arg));
    const env = discoveryOnly ? process.env : await preparedEnvironment();
    if (env && !interrupted) {
      const { code } = await run(args, { env });
      if (!interrupted) process.exitCode = code;
    }
  } else {
    const baseline = isolatedFileRequest ? args.filter(arg => !isolatedFiles.includes(arg.split(/[\\/]/).at(-1))) : (await readdir('tests/browser'))
      .filter(file => file.endsWith('.spec.ts') && !isolatedFiles.includes(file))
      .sort()
      .map(file => `tests/browser/${file}`);
    const discoveryEnv = { ...process.env };
    for (const key of ['PLAYWRIGHT_JSON_OUTPUT_FILE', 'PLAYWRIGHT_JSON_OUTPUT_NAME', 'PLAYWRIGHT_JSON_OUTPUT_DIR']) {
      delete discoveryEnv[key];
    }
    const discovery = await run([...(isolatedFileRequest ? args.filter(arg => isolatedFiles.includes(arg.split(/[\\/]/).at(-1))) : isolatedFiles.map(file => `tests/browser/${file}`)), '--list', '--reporter=json'], {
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
      if (!stories.length) throw new Error('Playwright discovered no isolated browser stories.');
      const counts = { saas: 0, ux: 0, scanner: 0, naming: 0, station: 0, platform: 0 };
      const cohorts = [
        ...(baseline.length ? [['baseline', baseline]] : []),
        ...stories.map(spec => {
          const kind = /platform-(ui|station|administration|home|client-naming|transport-recovery|passenger|sources|customer-fields|customer-field-recovery|lab|source-recovery)/.test(spec.file) ? 'platform' : /station-(board|connected)/.test(spec.file) ? 'station' : spec.file.includes('workstation-naming') ? 'naming' : spec.file.includes('boarding-pass-scanner') ? 'scanner' : spec.file.includes('ux-updates') ? 'ux' : 'saas';
          return [`${kind}-${String(++counts[kind]).padStart(2, '0')}`, [`${join(report.config.rootDir, spec.file)}:${spec.line}`]];
        }),
      ];

      const preparedEnv = interrupted ? undefined : await preparedEnvironment();
      // Isolate the added staff stories so shared sign-in limits do not cross scenarios.
      // Each invocation owns a fresh webServer, SQLite store, and provider process.
      for (const [name, files] of cohorts) {
        if (interrupted || !preparedEnv) break;
        const receiptCheck = await runNode(['scripts/browser-build.mjs', 'verify', '--receipt', preparedEnv.OPS_E2E_BUILD_RECEIPT], { env: preparedEnv });
        if (receiptCheck.code !== 0 || interrupted) {
          if (!interrupted) process.exitCode = receiptCheck.code;
          break;
        }
        console.info(`\nBrowser acceptance cohort: ${name}`);
        const { code } = await run([...files, '--output', `test-results/${name}`], {
          env: {
            ...preparedEnv,
            PLAYWRIGHT_HTML_OUTPUT_DIR: `playwright-report/${name}`,
          },
        });
        if (code !== 0 && !interrupted) process.exitCode = code;
      }
    }
  }
} finally {
  await cancellation;
  if (buildDirectory) await rm(buildDirectory, { recursive: true, force: true });
}
