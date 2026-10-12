import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

test("the real retention timer removes expired native run graphs without losing retained originals or protected executions", { timeout: 30000 }, () => {
  const result = spawnSync(process.execPath, ["--import", "tsx", "tests/support/run-retention-process.ts"], { encoding: "utf8", timeout: 25000 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /retention graph verified/);
});
