import { createService } from "../../apps/service/src/service.js";
import { hashStaffPassword } from "../../apps/service/src/auth.js";
import { configurationTaskDomain } from "./agent-task-fixture.js";
import { productSecret } from "./product-identity.js";
import { testOrigin, testPassword } from "../api/helpers.js";

const [databasePath, portText, configurationPath] = process.argv.slice(2);
if (!databasePath || !configurationPath || !portText || !/^\d+$/.test(portText)) throw new Error("Use an isolated database, ephemeral port and explicit platform config.");
const adapter = configurationTaskDomain();
const service = await createService({ databasePath, origin: testOrigin, staffPasswordHash: hashStaffPassword(testPassword), productIdentity: { secret: productSecret }, productPlatform: { configurationPath }, agentRuntime: { domains: [adapter.domain] }, schedulerIntervalMs: 100_000 });
adapter.initialize(service.store);
service.server.listen(Number(portText), "127.0.0.1");
process.on("SIGTERM", () => { void service.close().then(() => process.exit(0)); });
