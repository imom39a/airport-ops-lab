import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { ltmBrowserTransport } from "../tests/support/ltm-browser-transport.js";
import { prepareLtmBrowser } from "../tests/support/ltm-browser-fixture.js";
import { prepareBrowserAdministration } from "../tests/support/administration-browser-fixture.js";
import { createService, type ServiceConfig } from "../apps/service/src/server.ts";
import { hashStaffPassword } from "../apps/service/src/auth.ts";
import { createControlledProvider } from "../apps/controlled-provider/src/provider.ts";
import { snapshotProvider } from "../tests/support/snapshot-provider.ts";
import { provisionPlatformFixture, grantPlatformFixture, grantStationFixture, assignStationFixture } from "../tests/support/product-platform-fixture.js";
import { productSecret } from "../tests/support/product-identity.js";
import { grantGateBrowserFixture } from "../tests/support/agent-browser-fixture.js";

const receipt = process.env.OPS_E2E_BUILD_RECEIPT;
const build = receipt
  ? spawn(process.execPath, ["scripts/browser-build.mjs", "verify", "--receipt", receipt], { stdio: "inherit" })
  : spawn("pnpm", [process.env.OPS_LEGACY_UI === "1" ? "build:comparison" : "build"], { stdio: "inherit" });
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
// Connector stories own unlike protocols; existing Station fixtures stay isolated.
const connectorProviderPort = Number(process.env.OPS_E2E_CONNECTOR_PROVIDER_PORT ?? 4378);
const connectorProvider = await createControlledProvider({ databasePath: join(directory, "connector-provider.sqlite"), token: providerToken, controlToken: "Synthetic-browser-control-only-2026" });
connectorProvider.server.listen(connectorProviderPort, "127.0.0.1");
await once(connectorProvider.server, "listening");
const connectorControl = async (body?: unknown) => (await fetch(`http://127.0.0.1:${connectorProviderPort}` + (body ? "/control" : "/inspection"), { method: body ? "POST" : "GET", headers: { Authorization: "Bearer Synthetic-browser-control-only-2026", "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).json();
const connectorSeed = (await connectorControl()).records[0];
await connectorControl({ record: { ...connectorSeed, revision: 2, deleted: true } });
for (const [externalId, station, destination, number, gate, arrivalGate] of [["client-controlled-out", "JFK", "BOS", "821", "C82", "B82"], ["client-controlled-in", "BOS", "JFK", "822", "ORIGIN-C83", "C83"]]) {
  await connectorControl({ record: { externalId, kind: "flightLeg", airline: "LAB", station, revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { operatingCarrier: "LAB", operatingFlightNumber: number, originDate: "2026-10-04", departureStation: station, arrivalStation: destination, scheduledDeparture: "2026-10-04T17:00:00.000Z", scheduledArrival: "2026-10-04T18:00:00.000Z", gate, arrivalGate, aircraftId: `CLIENT-${number}` } } });
}
const inventoryProvider = await snapshotProvider(Number(process.env.OPS_E2E_INVENTORY_PROVIDER_PORT ?? 4377));
await inventoryProvider.control({ publication: { publicationId: "station-flat-A", coverage: "partial", inventory: [
  { key: "client-flat-out", category: "flight", carrier: "LAB", airport: "JFK", origin: "JFK", destination: "BOS", flightNo: "901", stand: "F90", equipment: "CLIENT-FLAT-901" },
  { key: "client-flat-in", category: "flight", carrier: "LAB", airport: "BOS", origin: "BOS", destination: "JFK", flightNo: "902", stand: "ORIGIN-F91" },
] } });
const connectorStationBoard = { stations: { JFK: { timeZone: "America/New_York", departures: "complete" as const, arrivals: "complete" as const } } };
const databasePath = join(directory, "operations.sqlite");
const platformAccounts = provisionPlatformFixture(databasePath, origin);
const ltmCohort = process.env.OPS_E2E_LTM_FIXTURE === "1";
const ltmHealthCohort = process.env.OPS_E2E_LTM_HEALTH_FIXTURE === "1";
const ltmParityCohort = process.env.OPS_E2E_LTM_PARITY_FIXTURE === "1";
const ltmFixture = ltmCohort ? prepareLtmBrowser(databasePath, origin, { secondDesk: process.env.OPS_E2E_LTM_DEPARTURE_FIXTURE === "1" || ltmParityCohort || ltmHealthCohort, rolling: process.env.OPS_E2E_LTM_GENERATION_FIXTURE === "1" || ltmParityCohort || ltmHealthCohort, gate: ltmParityCohort, ...(ltmHealthCohort ? { residentLegLimit: 26 } : {}) }) : undefined;
const administrationCohort = process.env.OPS_E2E_ADMIN_AGENT_FIXTURE === "1";
const administrationFixture = administrationCohort || ltmCohort ? await prepareBrowserAdministration(databasePath, origin, ltmFixture ? {username:"ltm.administrator",tenantId:ltmFixture.resources.tenantId} : {}) : undefined;
const platformConfigPath = join(directory, "platform.json");
const agentCohort = process.env.OPS_E2E_AGENT_FIXTURE === "1";
const agentModules = agentCohort || administrationCohort || ltmCohort ? Object.fromEntries(["workspaceAdmin", "home", "passengerDesk", "gate", "lab", "customerFields", "agentWork"].map(key => [key, { available: true, enabled: true }])) : {};
await writeFile(platformConfigPath, JSON.stringify({ ...agentModules, stationBoard: { enabled: true } }));
const serviceConfig: ServiceConfig = {
  databasePath,
  origin,
  staffPasswordHash: hashStaffPassword(password),
  staticDir: process.env.OPS_LEGACY_UI === "1" ? "legacy/workstation/dist" : undefined,
  productIdentity: { secret: productSecret },
  productPlatform: { configurationPath: platformConfigPath },
  // Historical fixture provisioning runs before the production listener.
  legacyAdministrationTestMode: true,
  ...(agentCohort || ltmParityCohort ? { agentRuntime: {} } : {}),
  ...(administrationFixture ? { administrationAgentModel: administrationFixture.model } : {}),
  integrationProfiles: [
    // Preserve the operational default; Station stories select their profiles explicitly.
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
    // Only ordered recovery fixtures select this declared first-poll exclusion window.
    { id: "browser-source-recovery-ordered", label: "Controlled ordered recovery source", namespace: "controlled-lab", tenantIds: ["*"], baseUrl: `http://127.0.0.1:${providerPort}`, secretRef: "primary", secrets: { primary: providerToken, rotated: providerToken }, capabilities: ["flight.read", "flight.setGate", "operation.lookup"], airlines: ["LAB"], stations: ["JFK"], pollIntervalMs: 60000 },
    { id: "browser-mapping-two", label: "Controlled mapping two", namespace: "controlled-lab", tenantIds: ["*"], baseUrl: `http://127.0.0.1:${providerPort}`, secretRef: "primary", secrets: { primary: providerToken }, capabilities: ["flight.read", "flight.setGate", "operation.lookup"], airlines: ["LAB"], stations: ["JFK"], mappingVersion: 2 },
    { id: "browser-passengers", label: "Independent passenger observations", namespace: "controlled-passengers", relationshipNamespaces: { operatingLegId: "controlled-lab" }, tenantIds: ["*"], baseUrl: `http://127.0.0.1:${secondProviderPort}`, secretRef: "primary", secrets: { primary: providerToken }, capabilities: ["passenger.read"], airlines: ["LAB"], stations: ["JFK"] },
    { id: "browser-schema", label: "Customer field and party laboratory", namespace: "controlled-schema", tenantIds: ["*"], baseUrl: `http://127.0.0.1:${schemaProviderPort}`, secretRef: "primary", secrets: { primary: providerToken }, capabilities: ["flight.read", "passenger.read", "reservation.read", "entitlement.read", "acceptance.read", "boarding.read", "acceptance.checkIn", "boarding.board", "operation.lookup"], airlines: ["LAB"], stations: ["JFK"], pollIntervalMs: 1000, maxRequestsPerMinute: 300 },
    { ...stationProfile, id: "browser-station", label: "Station browser observations", namespace: "station-browser" },
    { ...stationProfile, id: "browser-station-next", label: "Station next source context", namespace: "station-next" },
    { ...stationProfile, id: "browser-station-unknown-zone", label: "Station unavailable zone", namespace: "station-unknown-zone", stations: ["JFK"], stationBoard: { stations: { JFK: { departures: "unknown", arrivals: "unknown" } } } },
    { ...stationProfile, id: "browser-connector-controlled", label: "Client controlled station source", namespace: "client-controlled-account", baseUrl: `http://127.0.0.1:${connectorProviderPort}`, stations: ["JFK"], stationBoard: connectorStationBoard },
    { ...stationProfile, id: "browser-connector-flat", label: "Client flat station observations", namespace: "client-flat-account", baseUrl: inventoryProvider.base, adapterId: "snapshot-inventory", secrets: { primary: "independent-inventory-secret" }, stations: ["JFK"], stationBoard: connectorStationBoard, freshnessMs: 2000 },
    { id: "browser-incomplete-inventory", label: "Incomplete inventory without station approval", namespace: "incomplete-inventory-account", tenantIds: ["*"], baseUrl: inventoryProvider.base, adapterId: "snapshot-inventory", secretRef: "primary", secrets: { primary: "independent-inventory-secret" }, capabilities: ["flight.read"], airlines: ["LAB"], stations: ["JFK"], pollIntervalMs: 1000, freshnessMs: 2000, maxRequestsPerMinute: 300 },
  ],
};
let service = await createService(serviceConfig);
// Seed through HTTP before advertising the final ready origin.
service.server.listen(0, "127.0.0.1");
await once(service.server, "listening");
const setupAddress = service.server.address();
if (!setupAddress || typeof setupAddress === "string") throw new Error("No fixture setup listener.");
const platformFixture = await grantPlatformFixture(`http://127.0.0.1:${setupAddress.port}`, origin, password, platformAccounts[0]!.actorId);
const stationFixture = await grantStationFixture(`http://127.0.0.1:${setupAddress.port}`, origin, platformFixture);
const agentFixture = agentCohort ? await grantGateBrowserFixture(service, `http://127.0.0.1:${setupAddress.port}`, origin) : undefined;
const platformWorkspaces = platformFixture.workspaces;
await writeFile(platformConfigPath, JSON.stringify({ ...agentModules, stationBoard: { enabled: true, tenants: {
  [platformWorkspaces.unavailable!.tenantId]: { available: false },
  [platformWorkspaces.withdrawn!.tenantId]: { enabled: false },
} } }));
await writeFile(process.env.OPS_E2E_PRODUCT_FIXTURE ?? join(directory, "product-fixture.json"), JSON.stringify({ ...platformFixture, clock: process.env.OPS_E2E_CLOCK_DIRECTORY ? { directory: process.env.OPS_E2E_CLOCK_DIRECTORY, initialWallTime: Number(process.env.OPS_E2E_CLOCK_INITIAL_WALL_TIME) } : undefined, transport: process.env.OPS_E2E_LTM_PARITY_FIXTURE === "1" ? { directory } : undefined, ltm: ltmFixture, station: stationFixture, agent: agentFixture, administrationAgent: administrationFixture?.fixture, administrationActorId: platformAccounts[2]!.actorId, configurationPath: platformConfigPath }));
await service.close();
assignStationFixture(databasePath, origin, stationFixture.runs);
service = await createService({ ...serviceConfig, legacyAdministrationTestMode: !(agentCohort || administrationCohort || ltmCohort) });
const closeTransport = process.env.OPS_E2E_LTM_PARITY_FIXTURE === "1" ? await ltmBrowserTransport(service.server, directory) : undefined;
if (ltmCohort) {
  // Autonomous LTM runs settle their initial graph in timer pulses after
  // activation. Browser cohorts start from the settled graph, so wait for
  // the run queues to stay empty before accepting requests.
  const settleDeadline = performance.now() + 180_000;
  for (let quiet = 0; quiet < 6 && performance.now() < settleDeadline; ) {
    await new Promise(resolve => setTimeout(resolve, 300));
    quiet = service.authority.queues.size === 0 ? quiet + 1 : 0;
  }
}
service.server.listen(port, "127.0.0.1", () =>
  console.info(`Browser acceptance service ready at ${origin}`),
);
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  closeTransport?.();
  await service.close();
  await administrationFixture?.close();
  await provider.close();
  await secondProvider.close();
  await schemaProvider.close();
  await stationProvider.close();
  await connectorProvider.close();
  await inventoryProvider.close();
  await rm(directory, { recursive: true, force: true });
  if (process.env.OPS_E2E_CLOCK_DIRECTORY) await rm(process.env.OPS_E2E_CLOCK_DIRECTORY, { recursive: true, force: true });
  process.exit(0);
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => void stop());
