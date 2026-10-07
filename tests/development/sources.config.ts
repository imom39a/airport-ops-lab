import { defineConfig } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

// Development lifecycle proof uses the actual Vite entry and isolated native
// resources. It has no production build or fixed-port browser server.
const output = resolve(".scratch/sources09-development", randomUUID());
mkdirSync(output, { recursive: true });
export default defineConfig({
  testDir: resolve("tests/development"), testMatch: "sources.spec.ts",
  metadata: { sourceDevelopmentOutput: output },
  outputDir: resolve(output, "test-results"), workers: 1, retries: 0, timeout: 60000,
  expect: { timeout: 10000 },
  reporter: [["line"], ["json", { outputFile: resolve(output, "report.json") }], ["html", { outputFolder: resolve(output, "playwright-report"), open: "never" }]],
  use: { headless: true, viewport: { width: 1280, height: 900 }, trace: "retain-on-failure", screenshot: "only-on-failure" },
});
