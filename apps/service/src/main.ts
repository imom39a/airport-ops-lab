import { createService } from "./service.js";
import { loadIntegrationProfiles } from "./integration-config.js";
import { loadDeploymentConfig } from "./deployment-config.js";
import { RuntimeTelemetry } from "./runtime-telemetry.js";
// Local process policy protects newly created authority and identity files.
process.umask(0o077);
const telemetry = process.env.OPS_RUNTIME_TELEMETRY === "1" ? new RuntimeTelemetry({write: bytes => process.stdout.write(bytes)}) : undefined;
telemetry?.observeHost();
if (telemetry) process.stdout.on("error", () => telemetry.transportFailed());
if (telemetry) for (const [event, origin] of [["uncaughtException", "uncaughtException"], ["unhandledRejection", "unhandledRejection"]] as const)
  process.on(event, () => {
    telemetry.emit("process-failure", {origin});
    // Preserve the default fatal process outcome without printing raw errors.
    // A bounded row may be lost at exit; collectors must refuse that segment.
    process.exit(1);
  });
const port = Number(process.env.OPS_PORT ?? 4318);
try {
  const service = await createService({
    staticDir: process.env.OPS_LEGACY_UI === "1" ? "legacy/workstation/dist" : undefined,
    deployment: loadDeploymentConfig(),
    origin: process.env.OPS_ORIGIN ?? `http://127.0.0.1:${port}`,
    integrationProfiles: loadIntegrationProfiles(process.env.OPS_INTEGRATION_PROFILES_FILE),
    runtimeTelemetry: telemetry,
    log: entry => telemetry ? telemetry.log(entry) : console.info(JSON.stringify(entry)),
  });
  telemetry?.bindStorage(service.store.db.location());
  telemetry?.observeStorage();
  const storageTimer=telemetry ? setInterval(()=>telemetry.observeStorage(),3000) : undefined;
  storageTimer?.unref();
  if (telemetry) service.server.on("error", () => {telemetry.emit("process-failure", {origin: "listen"}); process.exit(1);});
  service.server.listen(port, "0.0.0.0", () => {if (!telemetry) console.info(`Airline operations service ready on ${port}`);});
  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    clearInterval(storageTimer);
    telemetry?.emit("shutdown-begin", {reason: signal});
    void service.close().then(async () => {
      if (!telemetry) {process.exit(0);return;}
      if (!await telemetry.waitForConnectionsClosed()) telemetry.transportFailed();
      telemetry.emit("shutdown-complete", {});
      process.exitCode = 0;
    }).catch(error => {if (telemetry) telemetry.emit("process-failure", {origin: "shutdown"});else console.error(error);process.exit(1);});
  });
} catch (error) {
  if (!telemetry) throw error;
  telemetry.emit("process-failure", {origin: "startup"});
  process.exit(1);
}
