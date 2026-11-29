import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { terminateProcessTree } from './process-tree.mjs';

const require = createRequire(import.meta.url);
const cli = require.resolve('@playwright/test/cli');
const legacy = process.argv.includes('--legacy');
if (legacy) process.env.OPS_LEGACY_UI = '1';
else process.env.OPS_LEGACY_UI = '0';
const args = process.argv.slice(2).filter(arg => arg !== '--legacy');
const allIsolatedFiles = ["ltm-health.spec.ts", "ltm-environments.spec.ts", "ltm-departure.spec.ts", "platform-ltm-environments.spec.ts", "platform-ltm-generation.spec.ts", "platform-console.spec.ts", "platform-gate-agent.spec.ts", "platform-agent-view.spec.ts", "platform-accounts.spec.ts", "fidelity-revalidation.spec.ts", "recovery.spec.ts", "transport-recovery.spec.ts", "ui-controls.spec.ts", "usability.spec.ts", "workstation.spec.ts", 'platform-scanner-restart.spec.ts', 'platform-naming-operating-parity.spec.ts', 'platform-fields-naming.spec.ts', 'platform-demo-parity.spec.ts', 'platform-station-transitions.spec.ts', 'platform-source-transitions.spec.ts', 'platform-training-parity.spec.ts', 'platform-parity-passenger.spec.ts', 'platform-demo.spec.ts', 'platform-demo-lifecycle.spec.ts', 'platform-scanner-parity.spec.ts', 'platform-scanner.spec.ts', 'platform-scanner-acceptance.spec.ts', 'platform-lab-parity.spec.ts', 'platform-scanner-parent.spec.ts', 'platform-parity-gate.spec.ts', 'platform-parity-fields.spec.ts', 'platform-migration-transitions.spec.ts', 'platform-parity.spec.ts', 'platform-ui.spec.ts', 'platform-station.spec.ts', 'platform-station-parity.spec.ts', 'platform-administration.spec.ts', 'platform-home.spec.ts', 'platform-client-naming.spec.ts', 'platform-transport-recovery.spec.ts', 'platform-passenger.spec.ts', 'platform-gate.spec.ts', 'platform-sources.spec.ts', 'platform-customer-fields.spec.ts', 'platform-customer-party.spec.ts', 'platform-customer-party-recovery.spec.ts', 'platform-customer-field-recovery.spec.ts', 'platform-lab.spec.ts', 'platform-lab-controls.spec.ts', 'platform-training.spec.ts', 'platform-source-recovery.spec.ts', 'saas-workspaces.spec.ts', 'saas-story-audit.spec.ts', 'ux-updates.spec.ts', 'customer-schema.spec.ts', 'customer-schema-audit.spec.ts', 'boarding-pass-scanner.spec.ts', 'boarding-pass-scanner-acceptance.spec.ts', 'workstation-naming.spec.ts', 'station-board.spec.ts', 'station-connected.spec.ts'];
const isolatedFiles = allIsolatedFiles.filter(file => legacy || file.startsWith('platform-') || file === 'ui-controls.spec.ts' || file === 'ltm-departure.spec.ts' || file === 'ltm-environments.spec.ts' || file === 'ltm-health.spec.ts');
const isLtmParity = file => /(?:^|[\\/])ltm-environments\.spec\.ts(?::\d+)?$/.test(file);
const isLtmHealth = file => /(?:^|[\\/])ltm-health\.spec\.ts(?::\d+)?$/.test(file);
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
  if (process.env.OPS_E2E_ARTIFACT_DIR) {
    await mkdir(process.env.OPS_E2E_ARTIFACT_DIR, { recursive: true });
    await copyFile(receipt, join(process.env.OPS_E2E_ARTIFACT_DIR, 'build-receipt.json'));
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
      if (args.some(file => /platform-(accounts|administration)\.spec\.ts/.test(file))) env.OPS_E2E_ADMIN_AGENT_FIXTURE = "1";
      if (args.some(file => (file.includes("platform-ltm-environments.spec.ts") || file.includes("platform-ltm-generation.spec.ts") || isLtmParity(file) || isLtmHealth(file) || file.includes("ltm-departure.spec.ts")))) env.OPS_E2E_LTM_FIXTURE = "1";
      if (args.some(file => file.includes("ltm-departure.spec.ts"))) env.OPS_E2E_LTM_DEPARTURE_FIXTURE = "1";
      if (args.some(file => file.includes("platform-ltm-generation.spec.ts"))) env.OPS_E2E_LTM_GENERATION_FIXTURE = "1";
      if (args.some(isLtmParity)) env.OPS_E2E_LTM_PARITY_FIXTURE = "1";
      if (args.some(isLtmHealth)) env.OPS_E2E_LTM_HEALTH_FIXTURE = "1";
      const { code } = await run([...args, ...(env.OPS_E2E_ARTIFACT_DIR ? ["--output", join(env.OPS_E2E_ARTIFACT_DIR, "test-results")] : [])], { env: { ...env, ...(env.OPS_E2E_ARTIFACT_DIR ? { PLAYWRIGHT_HTML_OUTPUT_DIR: join(env.OPS_E2E_ARTIFACT_DIR, "playwright-report") } : {}) } });
      if (!interrupted) process.exitCode = code;
    }
  } else {
    const baseline = isolatedFileRequest ? args.filter(arg => !isolatedFiles.includes(arg.split(/[\\/]/).at(-1))) : (await readdir('tests/browser'))
      .filter(file => file.endsWith('.spec.ts') && !isolatedFiles.includes(file) && (legacy || file.startsWith('platform-') || file === 'ui-controls.spec.ts' || file === 'ltm-departure.spec.ts' || file === 'ltm-environments.spec.ts' || file === 'ltm-health.spec.ts'))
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
          const kind = /(?:^|[\\/])(?:platform-[\w-]+|ltm-departure|ltm-environments|ltm-health)\.spec\.ts$/.test(spec.file) ? 'platform' : /station-(board|connected)/.test(spec.file) ? 'station' : spec.file.includes('workstation-naming') ? 'naming' : spec.file.includes('boarding-pass-scanner') ? 'scanner' : spec.file.includes('ux-updates') ? 'ux' : 'saas';
          return [`${kind}-${String(++counts[kind]).padStart(2, '0')}`, [`${join(report.config.rootDir, spec.file)}:${spec.line}`, "--grep", spec.title.replace(/[.*+?^$\{\}()|[\]\\]/g, "\\$&")+"$"]];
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
        const { code } = await run([...files, '--output', preparedEnv.OPS_E2E_ARTIFACT_DIR ? join(preparedEnv.OPS_E2E_ARTIFACT_DIR, 'test-results', name) : `test-results/${name}`], {
          env: {
            ...preparedEnv,
            OPS_E2E_LTM_FIXTURE: files.some(file => (file.includes("platform-ltm-environments.spec.ts") || file.includes("platform-ltm-generation.spec.ts") || isLtmParity(file) || isLtmHealth(file) || file.includes("ltm-departure.spec.ts"))) ? "1" : "0",
            OPS_E2E_LTM_GENERATION_FIXTURE: files.some(file => file.includes("platform-ltm-generation.spec.ts")) ? "1" : "0",
            OPS_E2E_LTM_PARITY_FIXTURE: files.some(isLtmParity) ? "1" : "0",
            OPS_E2E_LTM_HEALTH_FIXTURE: files.some(isLtmHealth) ? "1" : "0",
            OPS_E2E_LTM_DEPARTURE_FIXTURE: files.some(file => file.includes("ltm-departure.spec.ts")) ? "1" : "0",
            OPS_E2E_AGENT_FIXTURE: files.some(file => file.includes("platform-gate-agent.spec.ts") || file.includes("platform-console.spec.ts")) ? "1" : "0",
            OPS_E2E_ADMIN_AGENT_FIXTURE: files.some(file => /platform-(accounts|administration)\.spec\.ts/.test(file)) ? "1" : "0",
            PLAYWRIGHT_HTML_OUTPUT_DIR: preparedEnv.OPS_E2E_ARTIFACT_DIR ? join(preparedEnv.OPS_E2E_ARTIFACT_DIR, 'playwright-report', name) : `playwright-report/${name}`,
            ...(preparedEnv.OPS_E2E_ARTIFACT_DIR ? { OPS_E2E_JSON_REPORT: join(preparedEnv.OPS_E2E_ARTIFACT_DIR, `cohort-${name}.json`) } : {}),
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
