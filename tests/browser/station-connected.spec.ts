import { test, expect, type Page, type Locator } from "@playwright/test";
import { start, snapshot, workspaceTask, password, holdNextRequest } from "./helpers";
import type { StationBoardEnvelope } from "@airline/contracts";

const controlledBase = `http://127.0.0.1:${process.env.OPS_E2E_CONNECTOR_PROVIDER_PORT ?? 4378}`;
const flatBase = `http://127.0.0.1:${process.env.OPS_E2E_INVENTORY_PROVIDER_PORT ?? 4377}`;
const controlledHeaders = { Authorization: "Bearer Synthetic-browser-control-only-2026" };
const flatHeaders = { "X-Control-Key": "independent-inventory-control" };

async function post(page: Page, path: string, data: unknown) {
  const session = await (await page.request.get("/api/v1/session")).json();
  const response = await page.request.post("/api/v1" + path, { headers: { "X-CSRF-Token": session.csrfToken, Origin: new URL(page.url()).origin }, data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}
async function provision(page: Page, name: string) {
  const session = await (await page.request.get("/api/v1/session")).json();
  const tenant = await post(page, "/platform/tenants", { name });
  const workspace = await post(page, `/platform/tenants/${tenant.id}/workspaces`, { name: name + " desk", mode: "connected", airlines: ["LAB"], stations: ["JFK"] });
  const root = `/platform/workspaces/${workspace.id}`;
  await post(page, root + "/grants", { actorId: session.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] });
  return { tenant, workspace, root };
}
async function selectWorkspace(page: Page, target: { tenant: { id: string }; workspace: { id: string; name: string } }) {
  await page.getByRole("button", { name: "Workspaces", exact: true }).click();
  await page.getByRole("combobox", { name: "Tenant", exact: true }).selectOption(target.tenant.id);
  await page.getByRole("combobox", { name: "Workspace", exact: true }).selectOption(target.workspace.id);
  await expect(page.locator(".context-detail strong")).toHaveText(target.workspace.name);
}
async function createSource(page: Page, profileId: string, label: string) {
  await workspaceTask(page, "Sources");
  await page.getByRole("combobox", { name: "Provider profile", exact: true }).selectOption(profileId);
  await page.getByRole("button", { name: "Create source connection", exact: true }).click();
  const card = page.locator(".connection-card").filter({ has: page.getByRole("heading", { name: label, exact: true }) });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Synchronize source", exact: true }).click();
  await expect(card.getByRole("status")).toContainText("sync completed");
  await card.getByRole("button", { name: "Review source comparison", exact: true }).click();
  await expect(card.getByRole("table", { name: "Source candidate comparison" })).toBeVisible();
  return card;
}
async function activateReviewed(card: Locator, replace = false) {
  const choices = card.getByRole("group", { name: "Capabilities to activate", exact: true });
  await choices.getByRole("checkbox", { name: "flight.read", exact: true }).check();
  if (replace) await card.getByRole("checkbox", { name: "Transfer selected capabilities from current owners", exact: true }).check();
  const activate = card.getByRole("button", { name: "Activate reviewed capabilities", exact: true });
  await expect(activate).toBeEnabled();
  await activate.click();
  await expect(card).toContainText("Active source");
}
async function openStation(page: Page, date = "2026-10-04") {
  await page.getByRole("button", { name: "Open Station", exact: true }).click();
  await page.getByLabel("Station date", { exact: true }).fill(date);
  const response = page.waitForResponse(reply => reply.url().includes("/station-board?") && new URL(reply.url()).searchParams.get("date") === date);
  await page.getByRole("button", { name: "Get flights", exact: true }).click();
  const result = await response;
  expect(result.ok()).toBe(true);
  return result.json() as Promise<StationBoardEnvelope>;
}
async function inspect(page: Page) {
  return {
    controlled: await (await page.request.get(controlledBase + "/inspection", { headers: controlledHeaders })).json(),
    flat: await (await page.request.get(flatBase + "/inspection", { headers: flatHeaders })).json(),
  };
}

test("the same retained emulator client replaces sources through reviewed controls and receives later unlike backend observations", async ({ page }, info) => {
  await start(page, true, "station-operations");
  const original = await snapshot(page);
  await page.getByRole("button", { name: "Station", exact: true }).click();
  await expect(page.getByRole("table", { name: "Departures", exact: true })).toContainText("LAB102");
  const stationRequests: string[] = [], operationalWrites: string[] = [];
  page.on("request", request => {
    if (request.url().includes("/station-board")) stationRequests.push(request.url());
    if (request.method() === "POST" && (/\/runs$/.test(request.url()) || request.url().endsWith("/commands") || request.url().includes("/scanner/") || request.url().includes("/training/"))) operationalWrites.push(request.url());
  });
  const target = await provision(page, "Independent connector replacement");
  await selectWorkspace(page, target);
  const controlled = await createSource(page, "browser-connector-controlled", "Client controlled station source");
  await activateReviewed(controlled);
  const first = await openStation(page);
  expect(first.clock.basis).toBe("service");
  expect(first.rows.map(row => row.reference.externalId).sort()).toEqual(["client-controlled-in", "client-controlled-out"]);
  expect(first.rows.every(row => row.reference.runId === undefined && row.source.namespace === "client-controlled-account")).toBe(true);
  await expect(page.getByRole("table", { name: "Departures", exact: true })).toContainText("LAB821");
  await expect(page.getByRole("table", { name: "Departures", exact: true })).toContainText("C82");
  await expect(page.getByRole("table", { name: "Arrivals", exact: true })).toContainText("LAB822");
  await expect(page.getByRole("table", { name: "Arrivals", exact: true })).toContainText("C83");
  await expect(page.locator(".sim-label")).toHaveText("CONNECTED");
  await expect(page.locator(".clock")).toContainText("Service clock");
  expect(first.rows.find(row => row.reference.externalId === "client-controlled-out")!.movement.scheduled).toBe("2026-10-04T17:00:00.000Z");

  await page.getByRole("button", { name: "Workspaces", exact: true }).click();
  const flat = await createSource(page, "browser-connector-flat", "Client flat station observations");
  const coverage = flat.getByRole("row", { name: /Record coverage/ });
  await expect(coverage).toContainText("flightLeg: 2");
  await expect(coverage.locator("td")).toHaveText(["flightLeg: 2", "flightLeg: 2"]);
  await activateReviewed(flat, true);
  await expect(flat).toContainText("read-only observations");
  const replaced = await openStation(page);
  expect(replaced.clock.basis).toBe("service");
  expect(replaced.coverage.state).toBe("partial");
  expect(replaced.collection).toMatchObject({ matchedTotal: 0, unavailableTotal: 2 });
  expect(replaced.rows.map(row => row.reference.externalId).sort()).toEqual(["client-flat-in", "client-flat-out"]);
  expect(replaced.rows.every(row => row.group === "date-unavailable" && row.source.namespace === "client-flat-account" && row.source.revision === null && row.source.observedAt === null && row.source.ordering === "none" && !row.workflows.gate && !row.workflows.lobby)).toBe(true);
  expect(replaced.rows.find(row => row.direction === "arrivals")!.movement.gate).toBeNull();
  await expect(page.locator(".station-main")).not.toContainText("LAB102");
  await expect(page.locator(".station-main")).not.toContainText("LAB821");
  await expect(page.getByRole("table", { name: "Departures", exact: true })).toContainText("LAB901");
  await expect(page.getByRole("table", { name: "Departures", exact: true })).toContainText("F90");
  await expect(page.getByRole("table", { name: "Arrivals", exact: true })).toContainText("LAB902");
  await expect(page.getByRole("table", { name: "Arrivals", exact: true })).not.toContainText("ORIGIN-F91");
  await page.getByRole("table", { name: "Departures", exact: true }).getByRole("button", { name: "Flight details" }).click();
  const detail = page.getByRole("region", { name: "Station flight details" });
  await expect(detail).toContainText("Read-only movement details");
  await expect(detail).toContainText("client-flat-account");
  await expect(detail).toContainText("observed Unavailable · ordering none");
  await expect(detail.getByRole("button", { name: "Open Gate", exact: true })).toHaveCount(0);
  await expect(detail.getByRole("button", { name: "Open Lobby", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Close flight details", exact: true }).click();
  await page.getByLabel("Station date", { exact: true }).fill("2026-10-07");
  const inspectionBefore = await inspect(page);
  const update = await page.request.post(flatBase + "/control", { headers: flatHeaders, data: { publication: { ...inspectionBefore.flat.publication, publicationId: "station-flat-B", inventory: inspectionBefore.flat.publication.inventory.map((record: any) => record.key === "client-flat-out" ? { ...record, stand: "F92" } : record) } } });
  expect(update.ok()).toBe(true);
  // No product sync or refresh action: configured upstream polling and the open board deliver it.
  await expect(page.getByRole("table", { name: "Departures", exact: true })).toContainText("F92");
  await expect(page.getByLabel("Station date", { exact: true })).toHaveValue("2026-10-07");
  await expect(page.locator(".station-query")).toContainText("Applied: JFK · both · 2026-10-04 · partial coverage");
  const inspection = await inspect(page);
  expect(inspection.controlled.records.filter((record: any) => !record.deleted).map((record: any) => record.externalId).sort()).toEqual(["client-controlled-in", "client-controlled-out"]);
  expect(inspection.controlled.records.find((record: any) => record.externalId === "client-controlled-out").data.gate).toBe("C82");
  expect(inspection.flat.publication.inventory.find((record: any) => record.key === "client-flat-out").stand).toBe("F92");
  expect(inspection.flat.requests.filter((request: any) => request.path === "/inventory").length).toBeGreaterThan(inspectionBefore.flat.requests.filter((request: any) => request.path === "/inventory").length);
  expect(inspection.flat.requests.every((request: any) => request.method === "GET" && ["/inventory", "/readiness"].includes(request.path))).toBe(true);
  expect(inspection.controlled.effects).toEqual([]);
  expect(inspection.flat.effects).toEqual([]);
  expect(stationRequests.filter(url => url.includes(target.workspace.id)).every(url => !new URL(url).searchParams.has("runId"))).toBe(true);
  expect(operationalWrites).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("airline-run"))).toBe(original.runId);
  const retained = await snapshot(page);
  expect(retained.state.flights).toEqual(original.state.flights);
  expect(retained.state.passengerLegs).toEqual(original.state.passengerLegs);
  expect(retained.state.bags).toEqual(original.state.bags);
  expect(retained.state.devices).toEqual(original.state.devices);
  await info.attach("independent-backend-observations", { body: Buffer.from(JSON.stringify({ controlledBoard: first, flatBoard: replaced, inspectionBefore, inspectionAfter: inspection, retainedRunId: original.runId }, null, 2)), contentType: "application/json" });
});

test("a no-run client refreshes partial review admission and rejects delayed activation from an older capture", async ({ page }, info) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Staff lab", exact: true }).click();
  await page.getByLabel("Staff password").fill(password);
  await page.getByRole("button", { name: "Sign in to staff lab" }).click();
  await expect(page.getByRole("button", { name: "Create staff run", exact: true })).toBeVisible();
  const target = await provision(page, "Fresh connector admission");
  await selectWorkspace(page, target);
  const controlled = await createSource(page, "browser-connector-controlled", "Client controlled station source");
  await activateReviewed(controlled);
  const flat = await createSource(page, "browser-connector-flat", "Client flat station observations");
  const activate = flat.getByRole("button", { name: "Activate reviewed capabilities", exact: true });
  await expect(activate).toBeEnabled();
  await flat.getByRole("button", { name: "Pause ingestion", exact: true }).click();
  await expect(flat.getByRole("table", { name: "Source candidate comparison" })).toHaveCount(0);
  await flat.getByRole("button", { name: "Review source comparison", exact: true }).click();
  await expect(activate).toBeDisabled();
  await expect(flat).toContainText("requires healthy synchronization and active ingestion");
  await flat.getByRole("button", { name: "Resume ingestion", exact: true }).click();
  await expect(flat.getByRole("table", { name: "Source candidate comparison" })).toHaveCount(0);
  await flat.getByRole("button", { name: "Review source comparison", exact: true }).click();
  await expect(activate).toBeEnabled();
  await flat.getByRole("button", { name: "Synchronize source", exact: true }).click();
  await expect(flat.getByRole("table", { name: "Source candidate comparison" })).toHaveCount(0);
  await flat.getByRole("button", { name: "Review source comparison", exact: true }).click();
  await expect(activate).toBeEnabled();
  await flat.getByRole("checkbox", { name: "Transfer selected capabilities from current owners", exact: true }).check();
  const catalog = await (await page.request.get(`/api/v1${target.root}/connections`)).json();
  const candidate = catalog.connections.find((connection: any) => connection.profileId === "browser-connector-flat");
  const candidatePath = `${target.root}/connections/${candidate.id}`;
  const held = await holdNextRequest(page, `**/connections/${candidate.id}/activate`);
  const activation = page.waitForResponse(response => response.url().endsWith(`${candidatePath}/activate`));
  await activate.click();
  await held.started;
  const independent = (await inspect(page)).flat;
  expect((await page.request.post(flatBase + "/control", { headers: flatHeaders, data: { publication: { ...independent.publication, publicationId: "station-flat-review-B", inventory: independent.publication.inventory.map((record: any) => record.key === "client-flat-out" ? { ...record, stand: "F94" } : record) } } })).ok()).toBe(true);
  await post(page, candidatePath + "/sync", {});
  held.release();
  const refused = await activation;
  expect(refused.status()).toBe(409);
  expect((await refused.json()).error.code).toBe("SOURCE_REVIEW_STALE");
  await expect(flat.getByRole("alert")).toContainText("Repeat the comparison");
  await expect(controlled).toContainText("Active source");
  await expect(flat).toContainText("Prepared replacement");
  await flat.getByRole("button", { name: "Review source comparison", exact: true }).click();
  await activate.focus();
  await activate.press("Enter");
  await expect(flat).toContainText("Active source");
  const board = await openStation(page);
  expect(board.sourceMode).toBe("connected");
  expect(board.runId).toBeUndefined();
  expect(board.coverage.state).toBe("partial");
  await expect(page.getByRole("table", { name: "Departures", exact: true })).toContainText("F94");
  expect(await page.evaluate(() => localStorage.getItem("airline-run"))).toBeNull();
  await expect(page.getByRole("button", { name: "Home", exact: true })).toHaveCount(0);
  await expect(page.locator(".clock")).toContainText("Service clock");
  expect((await page.request.post(flatBase + "/control", { headers: flatHeaders, data: { available: false } })).ok()).toBe(true);
  await page.locator(".station-coverage summary").click();
  await expect(page.locator(".station-coverage")).toContainText("partial coverage · failed");
  await expect(page.locator(".station-coverage")).toContainText("Stale observations");
  await expect(page.getByRole("table", { name: "Departures", exact: true })).toContainText("F94");
  const inspection = await inspect(page);
  expect(inspection.controlled.effects).toEqual([]);
  expect(inspection.flat.effects).toEqual([]);
  await info.attach("delayed-reviewed-activation", { body: Buffer.from(JSON.stringify({ board, inspection }, null, 2)), contentType: "application/json" });
});
