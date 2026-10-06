import { createService } from "../../apps/service/src/service.js";
const service = await createService({
  databasePath: process.env.OPS_DATABASE_PATH,
  origin: process.env.OPS_ORIGIN,
  schedulerIntervalMs: 100000,
});
service.server.listen(0, "127.0.0.1", () => console.info(JSON.stringify({ base: `http://127.0.0.1:${(service.server.address() as { port: number }).port}` })));
process.on("SIGTERM", () => { void service.close().then(() => process.exit(0)); });
