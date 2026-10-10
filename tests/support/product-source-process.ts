import { createService } from "../../apps/service/src/service.js";
import { hashStaffPassword } from "../../apps/service/src/auth.js";
import { productSecret } from "./product-identity.js";
import { sourcesRollout } from "./product-sources-fixture.js";
import { testOrigin, testPassword } from "../api/helpers.js";

const clockOrigin = Date.now();
const sourceNow = Number(process.env.SOURCE_PROCESS_NOW);
const rollout: typeof sourcesRollout = process.env.SOURCE_PROCESS_CUSTOMER_FIELDS === "true" ? {
  ...sourcesRollout,
  async resolveBooleanEvaluation(key, value, context, options) {
    return key === "ui.customer-fields" ? { value: true, reason: "STATIC" } : sourcesRollout.resolveBooleanEvaluation(key, value, context, options);
  },
} : sourcesRollout;
const app = await createService({
  legacyAdministrationTestMode: true,
  databasePath: process.env.SOURCE_PROCESS_DB!, origin: testOrigin,
  staffPasswordHash: hashStaffPassword(testPassword),
  productIdentity: { secret: productSecret },
  productPlatform: { rolloutProvider: rollout },
  integrationProfiles: JSON.parse(process.env.SOURCE_PROCESS_PROFILES!),
  now: () => sourceNow + Date.now() - clockOrigin, schedulerIntervalMs: 100000,
});
app.server.listen(0, "127.0.0.1", () => {
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("The process did not bind an ephemeral port.");
  console.log(JSON.stringify({ base: `http://127.0.0.1:${address.port}` }));
});
process.once("SIGTERM", () => void app.close().then(() => process.exit(0)));
