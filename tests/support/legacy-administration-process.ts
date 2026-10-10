import { createService } from "../../apps/service/src/service.js";
import { loadIntegrationProfiles } from "../../apps/service/src/integration-config.js";
import { loadDeploymentConfig } from "../../apps/service/src/deployment-config.js";

// Historical native setup tests opt in here. The production main never does.
const port = Number(process.env.OPS_PORT ?? 4318);
const service = await createService({
  legacyAdministrationTestMode: true,
  staticDir: process.env.OPS_LEGACY_UI === "1" ? "legacy/workstation/dist" : undefined,
  deployment: loadDeploymentConfig(),
  origin: process.env.OPS_ORIGIN ?? `http://127.0.0.1:${port}`,
  integrationProfiles: loadIntegrationProfiles(process.env.OPS_INTEGRATION_PROFILES_FILE),
  log: entry => console.info(JSON.stringify(entry)),
});
service.server.listen(port, "0.0.0.0", () => console.info(`Historical setup test service ready on ${port}`));
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void service.close().then(() => process.exit(0)).catch(error => {
      console.error(error); process.exit(1);
    });
  });
}
