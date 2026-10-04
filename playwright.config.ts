import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90000,
  expect: { timeout: 10000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL: 'http://127.0.0.1:4371', viewport: { width: 1440, height: 900 }, actionTimeout: 15000, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: { command: 'node --import tsx scripts/e2e-server.ts', url: 'http://127.0.0.1:4371/health/ready', timeout: 60000, reuseExistingServer: false },
});
