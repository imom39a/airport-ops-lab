import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import type { IntegrationProfile } from "../../apps/service/src/integrations/runtime.js";

export async function launchProductSourceProcess(databasePath: string, profile: IntegrationProfile, now: number, options: { customerFields?: boolean } = {}) {
  const child = spawn(process.execPath, ["--import", "tsx", "tests/support/product-source-process.ts"], {
    env: { ...process.env, SOURCE_PROCESS_DB: databasePath, SOURCE_PROCESS_PROFILES: JSON.stringify([profile]), SOURCE_PROCESS_NOW: String(now), SOURCE_PROCESS_CUSTOMER_FIELDS: options.customerFields === true ? "true" : "false" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let diagnostic = "";
  child.stderr.on("data", chunk => { diagnostic = (diagnostic + String(chunk)).slice(-2000); });
  const exited = once(child, "exit");
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await exited;
  };
  try {
    const base = await new Promise<string>((resolve, reject) => {
      let output = "";
      const deadline = setTimeout(() => reject(new Error("The Native source process did not become ready.")), 5000);
      child.once("exit", () => { clearTimeout(deadline); reject(new Error("The Native source process exited before readiness: " + diagnostic)); });
      child.stdout.on("data", chunk => {
        output = (output + String(chunk)).slice(-2000);
        const line = output.split("\n")[0];
        if (!line) return;
        try { const ready = JSON.parse(line); if (typeof ready.base === "string") { clearTimeout(deadline); resolve(ready.base); } } catch { /* Wait for the complete handshake. */ }
      });
    });
    assert.equal((await fetch(base + "/health/ready")).status, 200);
    return { child, base, stop };
  } catch (error) { await stop(); throw error; }
}
