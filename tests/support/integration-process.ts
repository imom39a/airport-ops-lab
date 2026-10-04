import { createService } from "../../apps/service/src/server.js";
import { createControlledProvider } from "../../apps/controlled-provider/src/provider.js";
import { hashStaffPassword } from "../../apps/service/src/auth.js";
const mode = process.env.PROCESS_KIND;
const app =
  mode === "provider"
    ? await createControlledProvider({
        databasePath: process.env.PROCESS_DB!,
        token: "provider-server-secret",
        controlToken: "provider-control-secret",
      })
    : await createService({
        databasePath: process.env.PROCESS_DB!,
        origin: "http://127.0.0.1:4317",
        staffPasswordHash: hashStaffPassword("Synthetic-testing-only-2026"),
        integrationProfiles: JSON.parse(process.env.PROCESS_PROFILE ?? "[]"),
      });
app.server.listen(0, "127.0.0.1", () => {
  const address = app.server.address() as { port: number };
  console.log(JSON.stringify({ base: `http://127.0.0.1:${address.port}` }));
});
process.once("SIGTERM", () => {
  void app.close().then(() => process.exit(0));
});
