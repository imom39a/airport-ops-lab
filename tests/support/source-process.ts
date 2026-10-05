import { createService } from "../../apps/service/src/server.js";
import { hashStaffPassword } from "../../apps/service/src/auth.js";
const app = await createService({ databasePath: process.env.SOURCE_PROCESS_DB!, origin: "http://127.0.0.1:4317", staffPasswordHash: hashStaffPassword("Synthetic-testing-only-2026"), integrationProfiles: JSON.parse(process.env.SOURCE_PROCESS_PROFILES!), now: () => Number(process.env.SOURCE_PROCESS_NOW) });
app.server.listen(0, "127.0.0.1", () => console.log(JSON.stringify({ base: `http://127.0.0.1:${(app.server.address() as { port: number }).port}` })));
process.once("SIGTERM", () => void app.close().then(() => process.exit(0)));
