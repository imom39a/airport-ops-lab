import { mock } from "node:test";
import { mkdtemp, readFile, writeFile, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// This test process controls only Date. Device and scheduler timers remain real.
// Import authentication and the service after selecting the coherent wall clock.
if (process.env.OPS_E2E_LTM_DEPARTURE_FIXTURE === "1" || process.env.OPS_E2E_LTM_PARITY_FIXTURE === "1" || process.env.OPS_E2E_LTM_HEALTH_FIXTURE === "1") {
  const directory = await mkdtemp(join(tmpdir(), "ltm-browser-clock-"));
  const initialWallTime = Date.now();
  mock.timers.enable({ apis: ["Date"], now: initialWallTime });
  process.env.OPS_E2E_CLOCK_DIRECTORY = directory;
  process.env.OPS_E2E_CLOCK_INITIAL_WALL_TIME = String(initialWallTime);
  const started = performance.now();
  let offset = 0, revision = 0, reading = false;
  const update = () => { const wallTime = initialWallTime + Math.floor(performance.now() - started) + offset; mock.timers.setTime(wallTime); return wallTime; };
  await writeFile(join(directory, "ack.json"), JSON.stringify({ revision, wallTime: update() }));
  const interval = setInterval(async () => {
    update();
    if (reading) return;
    reading = true;
    try {
      const command = JSON.parse(await readFile(join(directory, "command.json"), "utf8"));
      if (Number.isSafeInteger(command.revision) && command.revision > revision && Number.isSafeInteger(command.advanceMs) && command.advanceMs >= 0) {
        offset += command.advanceMs; revision = command.revision;
        await writeFile(join(directory, "ack.tmp"), JSON.stringify({ revision, wallTime: update(), advanceMs: command.advanceMs, offset }));
        await rename(join(directory, "ack.tmp"), join(directory, "ack.json"));
      }
    } catch (failure) {
      if (!(failure instanceof Error && "code" in failure && failure.code === "ENOENT")) console.error("Controlled browser clock command failed.");
    } finally { reading = false; }
  }, 50);
  interval.unref();

}
await import("./e2e-server.js");
