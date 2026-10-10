import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { basename } from 'node:path';

const require = createRequire(import.meta.url);
const cli = require.resolve('@playwright/test/cli');
function discover(legacy) {
  const result = spawnSync(process.execPath, [cli, 'test', '--list', '--reporter=json'], {
    env: { ...process.env, OPS_LEGACY_UI: legacy ? '1' : '0' },
    encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  const specs = suites => suites.flatMap(suite => [...(suite.specs ?? []), ...specs(suite.suites ?? [])]);
  return [...new Set(specs(report.suites).map(spec => basename(spec.file)))].sort();
}
const primary = discover(false), comparison = discover(true);
assert.ok(primary.includes('platform-ui.spec.ts'));
assert.ok(primary.includes('platform-demo.spec.ts'));
assert.ok(primary.includes('ui-controls.spec.ts'));
assert.ok(primary.every(file => file.startsWith('platform-') || file === 'ui-controls.spec.ts'), 'Default discovery must select only migrated platform and shared control stories.');
assert.ok(comparison.includes('workstation.spec.ts'), 'Explicit comparison must preserve original browser stories.');
assert.ok(primary.every(file => comparison.includes(file)), 'Comparison must retain every migrated browser family.');
console.log(JSON.stringify({ primaryFiles: primary, comparisonFileCount: comparison.length, originalWorkstationIncludedOnlyInComparison: true }, null, 2));
