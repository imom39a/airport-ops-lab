import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

function command(args: string[]) {
  return spawnSync(process.execPath, ["--import", "tsx", "scripts/verify-ltm-portable.ts", ...args], {
    encoding: "utf8", timeout: 30000, maxBuffer: 1024 * 1024,
  });
}

test("portable CLI documents the separate functional run and completed read-only verification", () => {
  const result = command(["--help"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /--out <fresh-private-directory>/);
  assert.match(result.stdout, /--verify --result <completed-result.json>/);
});

test("read-only portable verification rejects failed runs and preserves their evidence", async t => {
  const directory = await mkdtemp(join(tmpdir(), "ltm-portable-rejected-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "result.json");
  const bytes = JSON.stringify({ result: "failed", failure: { step: "stopped-restore" } });
  await writeFile(path, bytes, { mode: 0o600 });
  const result = command(["--verify", "--result", path]);
  assert.notEqual(result.status, 0);
  assert.equal(await readFile(path, "utf8"), bytes);
});

test("portable setup refuses an existing evidence directory before creating Docker resources", async t => {
  const directory = await mkdtemp(join(tmpdir(), "ltm-portable-existing-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const marker = join(directory, "preserved.txt"); await writeFile(marker, "preserved", { mode: 0o600 });
  const result = command(["--out", directory]);
  assert.notEqual(result.status, 0); assert.match(result.stderr, /EEXIST/);
  assert.equal(await readFile(marker, "utf8"), "preserved");
});


test("portable CLI accepts an explicit whole plan while preserving an existing output directory", async t => {
  const directory = await mkdtemp(join(tmpdir(), "ltm-portable-plan-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const marker = join(directory, "preserved.txt"); await writeFile(marker, "preserved", { mode: 0o600 });
  const result = command(["--out", directory, "--plan", "docs/agents/acceptance/ltm-airlines.json"]);
  assert.notEqual(result.status, 0); assert.match(result.stderr, /EEXIST/);
  assert.equal(await readFile(marker, "utf8"), "preserved");
});


test("read-only portable verification rejects a symbolic-link result before following its target", async t => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "ltm-portable-link-")));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const target = join(directory, "original.json"), link = join(directory, "result.json");
  await writeFile(target, JSON.stringify({ result: "failed" }), { mode: 0o600 });
  await symlink(target, link);
  const result = command(["--verify", "--result", link]);
  assert.notEqual(result.status, 0); assert.match(result.stderr, /symbolic link/);
  assert.equal(await readFile(target, "utf8"), JSON.stringify({ result: "failed" }));
});


test("owned packaging command timeout drains an inherited child process without leaving it alive", async () => {
  const modulePath = "../../scripts/verify-ui-platform-container.mjs";
  const { runOwnedProcess } = await import(modulePath);
  const result = await runOwnedProcess(process.execPath, ["-e", `
    const { spawn } = require("node:child_process");
    process.on("SIGTERM", () => {});
    const child = spawn(process.execPath, ["-e", "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"], { stdio: "inherit" });
    console.log(child.pid);
    setInterval(()=>{},1000);
  `], { timeout: 250, killGraceMs: 100 });
  assert.equal(result.timedOut, true);
  assert.equal(result.signal, "SIGKILL");
  const childPid = Number(result.stdout); assert.ok(Number.isInteger(childPid) && childPid > 0);
  assert.throws(() => process.kill(childPid, 0), { code: "ESRCH" });
});
