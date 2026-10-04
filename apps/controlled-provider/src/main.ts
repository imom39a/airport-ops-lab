import { resolve } from "node:path";
import { createControlledProvider } from "./provider.js";
const token = process.env.CONTROLLED_PROVIDER_TOKEN;
if (!token)
  throw new Error(
    "Set CONTROLLED_PROVIDER_TOKEN for the local controlled provider.",
  );
const provider = await createControlledProvider({
  databasePath:
    process.env.CONTROLLED_PROVIDER_DATABASE ??
    resolve("data/controlled-provider.sqlite"),
  token,
});
provider.server.listen(
  Number(process.env.CONTROLLED_PROVIDER_PORT ?? 4320),
  "127.0.0.1",
  () =>
    console.log(
      "Controlled HTTP provider listening on loopback. This is synthetic contract evidence.",
    ),
);
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, () => {
    void provider.close().then(() => process.exit(0));
  });
