import { defineConfig } from '@playwright/test';

const origin = `http://127.0.0.1:${process.env.OPS_E2E_PORT ?? 4371}`;

export default defineConfig({
  testDir: './tests/browser',
  testMatch: process.env.OPS_LEGACY_UI === '1' ? '**/*.spec.ts' : ['**/platform-*.spec.ts', '**/ui-controls.spec.ts', '**/ltm-departure.spec.ts', '**/ltm-environments.spec.ts', '**/ltm-health.spec.ts'],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90000,
  expect: { timeout: 10000 },
  reporter: [['./tests/support/invitation-diagnostics-reporter.ts'], ['list'], ['html', { open: 'never' }], ...(process.env.OPS_E2E_JSON_REPORT ? [['json', { outputFile: process.env.OPS_E2E_JSON_REPORT }] as const] : [])],
  // Existing stories exercise lab controls, emulators and original identities, so they
  // start with Developer mode on at the Lobby desk. Agent-view stories opt out with
  // test.use({ storageState: { cookies: [], origins: [] } }).
  use: { baseURL: origin, viewport: { width: 1440, height: 900 }, actionTimeout: 15000, trace: 'retain-on-failure', screenshot: 'only-on-failure', storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: 'airline-platform-developer-mode', value: 'on' }, { name: 'airline-platform-desk', value: 'lobby' }] }] } },
  webServer: { command: 'node --import tsx scripts/e2e-clock-server.ts', url: `${origin}/health/ready`, timeout: 180000, reuseExistingServer: false },
});
