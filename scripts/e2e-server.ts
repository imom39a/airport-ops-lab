import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createService } from "../apps/service/src/server.ts";
import { hashStaffPassword } from "../apps/service/src/auth.ts";
import { createControlledProvider } from "../apps/controlled-provider/src/provider.ts";

const receipt = process.env.OPS_E2E_BUILD_RECEIPT;
const build = receipt
  ? spawn(process.execPath, ["scripts/browser-build.mjs", "verify", "--receipt", receipt], { stdio: "inherit" })
  : spawn("pnpm", ["build"], { stdio: "inherit" });
await new Promise<void>((resolve, reject) => {
  build.on("error", reject);
  build.on("exit", (code) =>
    code === 0
      ? resolve()
      : reject(
          new Error(
            receipt
              ? "Prepared browser build is invalid. Run pnpm test:e2e again to prepare current sources and assets."
              : "Browser verification requires a passing production build.",
          ),
        ),
  );
});
const directory = await mkdtemp(join(tmpdir(), "airline-browser-"));
const port = Number(process.env.OPS_E2E_PORT ?? 4371);
const origin = `http://127.0.0.1:${port}`;
const password =
  process.env.OPS_E2E_PASSWORD ?? "Synthetic-browser-testing-only-2026";
const providerPort = Number(process.env.OPS_E2E_PROVIDER_PORT ?? 4372);
const providerToken = "Synthetic-browser-provider-only-2026";
const provider = await createControlledProvider({
  databasePath: join(directory, "provider.sqlite"),
  token: providerToken,
  controlToken: "Synthetic-browser-control-only-2026",
});
provider.server.listen(providerPort, "127.0.0.1");
await once(provider.server, "listening");
// The baseline fidelity browser suite owns 4373 for its isolated authority.
const secondProviderPort = Number(process.env.OPS_E2E_SECOND_PROVIDER_PORT ?? 4374);
const secondProvider = await createControlledProvider({ databasePath: join(directory, "passenger-provider.sqlite"), token: providerToken, controlToken: "Synthetic-browser-control-only-2026" });
secondProvider.server.listen(secondProviderPort, "127.0.0.1");
await once(secondProvider.server, "listening");
const passengerControl = async (body?: unknown) => (await fetch(`http://127.0.0.1:${secondProviderPort}` + (body ? "/control" : "/inspection"), { method: body ? "POST" : "GET", headers: { Authorization: "Bearer Synthetic-browser-control-only-2026", "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).json();
const passengerSeed = (await passengerControl()).records[0];
await passengerControl({ record: { ...passengerSeed, revision: 2, deleted: true } });
await passengerControl({ record: { externalId: "browser-passenger-leg", kind: "passengerLeg", airline: "LAB", station: "JFK", revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { passengerId: "browser-synthetic-passenger", operatingLegId: passengerSeed.externalId } } });
const schemaProviderPort = Number(process.env.OPS_E2E_SCHEMA_PROVIDER_PORT ?? 4375);
const schemaProvider = await createControlledProvider({ databasePath: join(directory, "schema-provider.sqlite"), token: providerToken, controlToken: "Synthetic-browser-control-only-2026" });
schemaProvider.server.listen(schemaProviderPort, "127.0.0.1");
await once(schemaProvider.server, "listening");
await fetch(`http://127.0.0.1:${schemaProviderPort}/control`, { method: "POST", headers: { Authorization: "Bearer Synthetic-browser-control-only-2026", "Content-Type": "application/json" }, body: JSON.stringify({ fixture: "party-passengers" }) });
const stationProviderPort = Number(process.env.OPS_E2E_STATION_PROVIDER_PORT ?? 4376);
const stationProvider = await createControlledProvider({ databasePath: join(directory, "station-provider.sqlite"), token: providerToken, controlToken: "Synthetic-browser-control-only-2026" });
stationProvider.server.listen(stationProviderPort, "127.0.0.1");
await once(stationProvider.server, "listening");
const stationSeed = (await (await fetch(`http://127.0.0.1:${stationProviderPort}/inspection`, { headers: { Authorization: "Bearer Synthetic-browser-control-only-2026" } })).json()).records[0];
await fetch(`http://127.0.0.1:${stationProviderPort}/control`, { method: "POST", headers: { Authorization: "Bearer Synthetic-browser-control-only-2026", "Content-Type": "application/json" }, body: JSON.stringify({ record: { ...stationSeed, externalId: "station-client-811", data: { ...stationSeed.data, flightNumber: "811", displayFlight: "LAB811", gate: "C81", aircraftId: "CLIENT-811" } } }) });
await fetch(`http://127.0.0.1:${stationProviderPort}/control`, { method: "POST", headers: { Authorization: "Bearer Synthetic-browser-control-only-2026", "Content-Type": "application/json" }, body: JSON.stringify({ record: { ...stationSeed, revision: 2, deleted: true } }) });
const stationProfile = { tenantIds: ["*"], baseUrl: `http://127.0.0.1:${stationProviderPort}`, secretRef: "primary", secrets: { primary: providerToken }, capabilities: ["flight.read"], airlines: ["LAB"], stations: ["JFK", "BOS"], pollIntervalMs: 1000, maxRequestsPerMinute: 300, stationBoard: { stations: { JFK: { timeZone: "America/New_York", departures: "complete" as const, arrivals: "complete" as const }, BOS: { timeZone: "America/New_York", departures: "complete" as const, arrivals: "complete" as const } } } };
const service = await createService({
  databasePath: join(directory, "operations.sqlite"),
  origin,
  staffPasswordHash: hashStaffPassword(password),
  staticDir: "apps/workstation/dist",
  integrationProfiles: [
    { ...stationProfile, id: "browser-station", label: "Station browser observations", namespace: "station-browser" },
    { ...stationProfile, id: "browser-station-next", label: "Station next source context", namespace: "station-next" },
    { ...stationProfile, id: "browser-station-unknown-zone", label: "Station unavailable zone", namespace: "station-unknown-zone", stations: ["JFK"], stationBoard: { stations: { JFK: { departures: "unknown", arrivals: "unknown" } } } },
    {
      id: "browser-source",
      label: "Controlled browser source",
      namespace: "controlled-lab",
      tenantIds: ["*"],
      baseUrl: `http://127.0.0.1:${providerPort}`,
      secretRef: "primary",
      secrets: { primary: providerToken, rotated: providerToken },
      capabilities: ["flight.read", "flight.setGate", "operation.lookup"],
      airlines: ["LAB"],
      stations: ["JFK"],
    },
    { id: "browser-mapping-two", label: "Controlled mapping two", namespace: "controlled-lab", tenantIds: ["*"], baseUrl: `http://127.0.0.1:${providerPort}`, secretRef: "primary", secrets: { primary: providerToken }, capabilities: ["flight.read", "flight.setGate", "operation.lookup"], airlines: ["LAB"], stations: ["JFK"], mappingVersion: 2 },
    { id: "browser-passengers", label: "Independent passenger observations", namespace: "controlled-passengers", relationshipNamespaces: { operatingLegId: "controlled-lab" }, tenantIds: ["*"], baseUrl: `http://127.0.0.1:${secondProviderPort}`, secretRef: "primary", secrets: { primary: providerToken }, capabilities: ["passenger.read"], airlines: ["LAB"], stations: ["JFK"] },
    { id: "browser-schema", label: "Customer field and party laboratory", namespace: "controlled-schema", tenantIds: ["*"], baseUrl: `http://127.0.0.1:${schemaProviderPort}`, secretRef: "primary", secrets: { primary: providerToken }, capabilities: ["flight.read", "passenger.read", "reservation.read", "entitlement.read", "acceptance.read", "boarding.read", "acceptance.checkIn", "boarding.board", "operation.lookup"], airlines: ["LAB"], stations: ["JFK"], pollIntervalMs: 1000, maxRequestsPerMinute: 300 },
  ],
});
service.server.listen(port, "127.0.0.1", () =>
  console.info(`Browser acceptance service ready at ${origin}`),
);
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await service.close();
  await provider.close();
  await secondProvider.close();
  await schemaProvider.close();
  await stationProvider.close();
  await rm(directory, { recursive: true, force: true });
  process.exit(0);
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => void stop());
