import { once } from "node:events";
import { createService } from "../../apps/service/src/service.js";
import { productSecret } from "./product-identity.js";
import { testOrigin } from "../api/helpers.js";

const [databasePath, configurationPath, endpoint, holdHash] = process.argv.slice(2);
if (!databasePath || !configurationPath || !endpoint) throw new Error("Use an isolated Administration database, configuration and model fixture.");
const service = await createService({ databasePath, origin: testOrigin, productIdentity: { secret: productSecret },
  productPlatform: { configurationPath }, schedulerIntervalMs: 100_000,
  administrationAgentModel: { endpoint, apiKey: "Synthetic-admin-model-token-2026", model: "independent/typed-admin-fixture" },
});
if (holdHash === "hold") {
  const identity = service.productIdentity!, prepare = identity.preparePassword.bind(identity);
  identity.preparePassword = async password => {
    const hash = await prepare(password);
    process.stdout.write(JSON.stringify({ event: "hash-prepared" }) + "\n");
    await new Promise<void>(() => {});
    return hash;
  };
}
service.server.listen(0, "127.0.0.1"); await once(service.server, "listening");
process.stdout.write(JSON.stringify({ event: "ready", base: `http://127.0.0.1:${(service.server.address() as { port: number }).port}` }) + "\n");
process.on("SIGTERM", () => { void service.close().then(() => process.exit(0)); });
