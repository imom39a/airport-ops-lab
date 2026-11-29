import { openSettings } from "./support/product-home.js";
import { test, expect, type Page } from "@playwright/test";
import { LabClient } from "../api/helpers.js";
import { platformEmployee } from "../support/product-platform-fixture.js";
import { readFile, writeFile, rename } from "node:fs/promises";

async function fixture() {
  if (!process.env.OPS_E2E_PRODUCT_FIXTURE) throw new Error("Use the browser runner's isolated operator fixture.");
  return JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE, "utf8"));
}
async function login(page: Page) {
  await page.goto("/app/");
  await page.getByRole("textbox", { name: "Username", exact: true }).fill(platformEmployee.username);
  await page.getByLabel("Password", { exact: true }).fill(platformEmployee.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText(platformEmployee.name, { exact: true })).toBeVisible();
}
async function select(page: Page, name: string, option: string) {
  await page.getByRole("combobox", { name, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}
async function open(page: Page, label = "North Air · North station desk") {
  await select(page, "Workspace", label);
  await page.getByRole("link", { name: "Station Board", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Station Board", exact: true, level: 1 })).toBeVisible();
}

async function holdReply(page: Page, pattern: string | RegExp) {
  let release!: () => void, reached!: (value: any) => void;
  let consumed = false;
  const held = new Promise<void>(resolve => { release = resolve; }), started = new Promise<any>(resolve => { reached = resolve; });
  await page.route(pattern, async route => {
    if (consumed) { await route.continue(); return; }
    consumed = true;
    const response = await route.fetch(), body = await response.json(); reached({ status: response.status(), body, url: route.request().url() });
    await held; await route.fulfill({ response, json: body }).catch(() => {});
  });
  return { started, release };
}
async function operatorRequest(page: Page, setup: any, path: string, data?: unknown, method = data === undefined ? "GET" : "POST") {
  const response = await page.request.fetch(`/api/v1${path}`, { method, headers: { Cookie: setup.operator.cookie, "X-CSRF-Token": setup.operator.csrf, Origin: new URL(page.url()).origin }, ...(data === undefined ? {} : { data }) });
  expect(response.ok(), await response.text()).toBe(true); return response.json();
}

test("the built platform Station module reads the explicit emulator run and exact inbound movement without passenger work", async ({ page }, info) => {
  const setup = await fixture();
  await login(page); await open(page);
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Arrivals", exact: true }).getByRole("button", { name: "LAB610", exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Arrivals", exact: true }).getByRole("row").filter({ has: page.getByRole("button", { name: "LAB610", exact: true }) }).getByText("Aircraft ID: DEMO-610", { exact: true })).toBeVisible();
  await expect(page.getByText("Simulation clock · Paused", { exact: true })).toBeVisible();
  for (const direction of ["Departures", "Arrivals"]) {
    const scroll = page.getByRole("region", { name: `${direction} table scroll`, exact: true });
    expect(await scroll.evaluate(element => element.scrollWidth <= element.clientWidth), `${direction} columns fit the desktop viewport`).toBe(true);
  }
  const runs = await (await page.request.get(`/api/v1/app/workspaces/${setup.workspaces.north.id}/station-board/runs`)).json();
  expect(runs.runs.map((run: any) => run.runId)).toEqual([setup.station.runs.north]);
  await page.getByRole("button", { name: "LAB610", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "LAB610 · Flight details", exact: true });
  await expect(dialog).toContainText("BOS → JFK");
  await expect(dialog).toContainText("B6");
  await expect(dialog).toContainText("Read-only movement details");
  await expect(dialog.getByText("leg-610-20261004", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Gate|Lobby|Board passenger/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "LAB610", exact: true })).toBeFocused();
  await page.screenshot({ path: info.outputPath("platform-station-light.png"), fullPage: true });
});

test("Station filters, paging and paused rolling windows preserve newer drafts across navigation and access refresh at narrow widths", async ({ page }, info) => {
  const setup = await fixture(); await login(page); await open(page);
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await page.getByRole("link", { name: "Station Board", exact: true }).click();
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
  await expect(page.getByLabel("Station date", { exact: true })).toHaveValue("2026-10-04");
  await page.getByLabel("Station date", { exact: true }).fill("");
  await page.getByRole("button", { name: "Get flights", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Station data could not be updated" })).toContainText("Choose a valid date");
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await page.getByRole("link", { name: "Station Board", exact: true }).click();
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
  await expect(page.getByLabel("Station date", { exact: true })).toHaveValue("");
  await page.getByLabel("Station date", { exact: true }).fill("2026-10-04");
  const held = await holdReply(page, /\/api\/v1\/app\/workspaces\/[^/]+\/station-board\?/);
  await page.getByRole("button", { name: "Refresh board", exact: true }).click();
  expect((await held.started).body.query.date).toBe("2026-10-04");
  await page.getByLabel("Station date", { exact: true }).fill("2026-11-01"); held.release();
  await expect(page.getByRole("button", { name: "Refresh board", exact: true })).toBeEnabled();
  await expect(page.getByLabel("Station date", { exact: true })).toHaveValue("2026-11-01");
  await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  await expect(page.getByRole("button", { name: "Refresh access", exact: true })).toBeEnabled();
  await expect(page.getByLabel("Station date", { exact: true })).toHaveValue("2026-11-01");
  const remount = await holdReply(page, /\/api\/v1\/app\/workspaces\/[^/]+\/station-board\?/);
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "Station Board", exact: true }).click();
  const restored = await remount.started;
  expect(restored.status).toBe(200);
  expect(restored.body.query.date).toBe("2026-10-04");
  expect(restored.body.runId).toBe(setup.station.runs.north);
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toHaveCount(0);
  const checked = page.waitForResponse(response => response.url().includes(`/api/v1/app/workspaces/${setup.workspaces.north.id}/station-board/context?`));
  remount.release();
  const admission = await checked;
  expect(admission.status()).toBe(200);
  expect((await admission.json()).contextId).toBe(restored.body.contextId);
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "LAB621", exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Station date", { exact: true })).toHaveValue("2026-11-01");
  await page.screenshot({ path: info.outputPath("platform-station-draft-remount.png"), fullPage: true });
  await page.getByRole("button", { name: "Get flights", exact: true }).click();
  await expect(page.getByRole("button", { name: "LAB621", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Departures", exact: true })).toContainText("GMT-4");
  await expect(page.getByRole("table", { name: "Departures", exact: true })).toContainText("GMT-5");
  await select(page, "Direction", "Departures"); await select(page, "Page size", "5 flights");
  await page.getByLabel("Station date", { exact: true }).fill("2026-10-04");
  await page.getByRole("button", { name: "Get flights", exact: true }).click();
  await expect(page.getByText("5 of 8 movements loaded · More pages remain", { exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Arrivals", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Load more flights", exact: true }).click();
  await expect(page.getByText("8 of 8 movements loaded · All pages loaded", { exact: true })).toBeVisible();
  await page.getByLabel("Time range", { exact: true }).check();
  await page.getByLabel("From", { exact: true }).fill("14:00"); await page.getByLabel("Until", { exact: true }).fill("14:30");
  await page.getByRole("button", { name: "Get flights", exact: true }).click();
  await expect(page.getByRole("table", { name: "Departures", exact: true }).getByRole("button")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
  await page.getByLabel("Until", { exact: true }).fill("13:00");
  await page.getByRole("button", { name: "Get flights", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Station data could not be updated" })).toContainText("end time after the start time");
  await select(page, "Window", "Next 4 hours"); await select(page, "Direction", "Both"); await select(page, "Page size", "20 flights");
  await page.getByRole("button", { name: "Get flights", exact: true }).click();
  await expect(page.getByLabel("Station date", { exact: true })).toBeDisabled();
  await expect(page.getByText("Movement confirmation overdue", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "LAB611", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "LAB615", exact: true })).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Departures", exact: true })).toContainText("Scheduled fallback");
  const query = `/api/v1/app/workspaces/${setup.workspaces.north.id}/station-board?runId=${setup.station.runs.north}&station=JFK&mode=upcoming&hours=4`;
  const before = await (await page.request.get(query)).json();
  await page.getByRole("button", { name: "Refresh board", exact: true }).click();
  await expect(page.getByRole("button", { name: "Refresh board", exact: true })).toBeEnabled();
  expect((await (await page.request.get(query)).json()).clock.time).toBe(before.clock.time);
  await openSettings(page); await page.getByRole("radio", { name: "Dark", exact: true }).click(); await page.keyboard.press("Escape");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({ path: info.outputPath("platform-station-dark.png"), fullPage: true, animations: "disabled" });
  await page.setViewportSize({ width: 320, height: 780 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const scroll = page.getByRole("region", { name: "Departures table scroll", exact: true });
  await scroll.focus(); await page.keyboard.press("ArrowRight");
  await expect.poll(() => scroll.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
  await page.getByRole("button", { name: "LAB102", exact: true }).focus(); await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "LAB102 · Flight details", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeFocused();
  await page.screenshot({ path: info.outputPath("platform-station-320.png"), fullPage: true });
});

test("the same Station module displays independent client updates and rejects a returned detail after reviewed weaker-source replacement", async ({ page }, info) => {
  const setup = await fixture(); await login(page); await open(page, "North Air · Connected station desk");
  await expect(page.getByRole("button", { name: "Refresh board", exact: true })).toBeEnabled();
  await page.getByLabel("Station date", { exact: true }).fill("2026-10-04");
  await page.getByRole("button", { name: "Get flights", exact: true }).click();
  await expect(page.getByRole("button", { name: "LAB821", exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Departures", exact: true }).getByRole("row").filter({ has: page.getByRole("button", { name: "LAB821", exact: true }) }).getByText("Aircraft ID: CLIENT-821", { exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Arrivals", exact: true }).getByRole("row").filter({ has: page.getByRole("button", { name: "LAB822", exact: true }) }).getByText("Aircraft ID: CLIENT-822", { exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Arrivals", exact: true })).toContainText("C83");
  await expect(page.getByText("Service clock · Running", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toHaveCount(0);
  const providerBase = `http://127.0.0.1:${process.env.OPS_E2E_CONNECTOR_PROVIDER_PORT ?? 4378}`, headers = { Authorization: "Bearer Synthetic-browser-control-only-2026" };
  const provider = await (await page.request.get(`${providerBase}/inspection`, { headers })).json();
  const outbound = provider.records.find((record: any) => record.externalId === "client-controlled-out");
  expect(outbound.data.gate).toBe("C82");
  expect((await page.request.post(`${providerBase}/control`, { headers, data: { record: { ...outbound, revision: 2, data: { ...outbound.data, gate: "C88" } } } })).ok()).toBe(true);
  const root = `/platform/workspaces/${setup.workspaces.connected.id}`, connections = setup.station.connections;
  await operatorRequest(page, setup, `${root}/connections/${connections.active}/sync`, {});
  await page.getByRole("button", { name: "Refresh board", exact: true }).click();
  await expect(page.getByRole("table", { name: "Departures", exact: true })).toContainText("C88");
  const held = await holdReply(page, "**/station-board/flights/*?*");
  await page.getByRole("button", { name: "LAB821", exact: true }).click();
  const old = await held.started; expect(old.status).toBe(200); expect(old.body.movement.reference.externalId).toBe("client-controlled-out");
  await operatorRequest(page, setup, `${root}/connections/${connections.candidate}/sync`, {});
  const comparison = await operatorRequest(page, setup, `${root}/connections/${connections.candidate}/comparison`);
  await operatorRequest(page, setup, `${root}/connections/${connections.candidate}/activate`, { capabilities: ["flight.read"], replace: true, reviewFingerprint: comparison.reviewFingerprint });
  const current = await page.request.get(`/api/v1/app/workspaces/${setup.workspaces.connected.id}/station-board/context?station=JFK&contextId=${old.body.contextId}`); expect(current.status()).toBe(409);
  held.release();
  await expect(page.getByRole("status").filter({ hasText: "Station data could not be updated" })).toContainText("source or authorized view changed");
  await expect(page.getByRole("button", { name: "LAB821", exact: true })).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Refresh board", exact: true }).click();
  await expect(page.getByRole("button", { name: "LAB901", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "LAB902", exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Departures", exact: true }).getByRole("row").filter({ has: page.getByRole("button", { name: "LAB901", exact: true }) }).getByText("Aircraft ID: CLIENT-FLAT-901", { exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Arrivals", exact: true }).getByRole("row").filter({ has: page.getByRole("button", { name: "LAB902", exact: true }) }).getByText("Aircraft ID: Unavailable", { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("platform-station-independent-rows.png"), fullPage: true });
  await expect(page.getByRole("table", { name: "Arrivals", exact: true })).not.toContainText("ORIGIN-F91");
  await expect(page.getByRole("table", { name: "Arrivals", exact: true })).toContainText("Unavailable");
  await expect(page.getByRole("table", { name: "Departures", exact: true })).toContainText("Date unavailable");
  await expect(page.getByText("Partial source coverage", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "LAB901", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "LAB901 · Flight details", exact: true });
  await expect(dialog).toContainText("client-flat-account");
  for (const label of ["Observed at", "Source revision", "Source ordering", "Scheduled gate", "Estimated gate", "Actual gate", "Actual takeoff", "Actual landing"])
    await expect(dialog.getByText(label, { exact: true }).locator("..")).toContainText("Unavailable");
  await expect(dialog.getByText("client-flat-out", { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("platform-station-connected-details.png"), fullPage: true });
  await page.keyboard.press("Escape");
  expect((await (await page.request.get(`${providerBase}/inspection`, { headers })).json()).effects).toEqual([]);
  const flat = await (await page.request.get(`http://127.0.0.1:${process.env.OPS_E2E_INVENTORY_PROVIDER_PORT ?? 4377}/inspection`, { headers: { "X-Control-Key": "independent-inventory-control" } })).json();
  expect(flat.effects).toEqual([]);
});

test("returned emulator and cursor pages cannot restore revoked run or workspace facts", async ({ page }) => {
  const setup = await fixture(); await login(page); await open(page);
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
  const held = await holdReply(page, /\/api\/v1\/app\/workspaces\/[^/]+\/station-board\?/);
  await page.getByRole("button", { name: "Refresh board", exact: true }).click();
  const old = await held.started; expect(old.body.runId).toBe(setup.station.runs.north);
  await operatorRequest(page, setup, `/runs/${setup.station.runs.north}/memberships/${setup.actorId}`, undefined, "DELETE");
  held.release();
  await expect(page.getByRole("status").filter({ hasText: "Station data could not be updated" })).toContainText("This credential must be assigned to the exact run.");
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Refresh runs", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "No assigned emulator run" })).toBeVisible();
  expect((await page.request.get(`/api/v1/app/workspaces/${setup.workspaces.north.id}/station-board?runId=${setup.station.runs.north}&station=JFK`)).status()).toBe(403);
  await open(page, "South Air · South station desk");
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
  await select(page, "Page size", "5 flights"); await page.getByRole("button", { name: "Get flights", exact: true }).click();
  await expect(page.getByText("5 of 12 movements loaded · More pages remain", { exact: true })).toBeVisible();
  const pageHeld = await holdReply(page, /\/station-board\?[^#]*cursor=/);
  await page.getByRole("button", { name: "Load more flights", exact: true }).click();
  const cursor = await pageHeld.started; expect(cursor.status).toBe(200); expect(cursor.body.collection.complete).toBe(false);
  await operatorRequest(page, setup, `/platform/workspaces/${setup.workspaces.south.id}/grants/${setup.actorId}`, undefined, "DELETE");
  pageHeld.release();
  await expect(page.getByRole("heading", { name: "Station Board", level: 1, exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toHaveCount(0);
  await expect(page.getByText("10 of 12 movements loaded · More pages remain", { exact: true })).toHaveCount(0);
  expect((await page.request.get(`/api/v1/app/workspaces/${setup.workspaces.south.id}/station-board/runs`)).status()).toBe(403);
});

test("workspace replacement and logout discard already returned Station context completions", async ({ page }) => {
  const setup = await fixture(); await login(page);
  const boardHeld = await holdReply(page, /\/api\/v1\/app\/workspaces\/[^/]+\/station-board\?/); await open(page);
  const board = await boardHeld.started; expect(board.body.runId).toBe(setup.station.runs.north);
  await select(page, "Workspace", "South Air · South station desk"); boardHeld.release();
  await expect(page.getByRole("heading", { name: "Station Board", level: 1, exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "Station Board", exact: true }).click();
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
  const contextHeld = await holdReply(page, "**/station-board/context?*");
  await page.getByRole("button", { name: "Refresh board", exact: true }).click();
  const checked = await contextHeld.started; expect(checked.status).toBe(200); expect(checked.body.runId).toBe(setup.station.runs.south);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Welcome back", exact: true })).toBeVisible();
  contextHeld.release();
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toHaveCount(0);
  expect((await page.request.get(`/api/v1/app/workspaces/${setup.workspaces.south.id}/station-board/context?station=JFK&runId=${setup.station.runs.south}&contextId=${checked.body.contextId}`)).status()).toBe(401);
});

test("rollout withdrawal during a returned board removes the protected projection and module navigation", async ({ page }) => {
  const setup = await fixture(); await login(page); await open(page);
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
  const held = await holdReply(page, /\/api\/v1\/app\/workspaces\/[^/]+\/station-board\?/);
  await page.getByRole("button", { name: "Refresh board", exact: true }).click();
  const old = await held.started; expect(old.status).toBe(200);
  const configuration = JSON.parse(await readFile(setup.configurationPath, "utf8"));
  configuration.stationBoard.tenants[setup.workspaces.north.tenantId] = { enabled: false };
  await writeFile(`${setup.configurationPath}.next`, JSON.stringify(configuration));
  await rename(`${setup.configurationPath}.next`, setup.configurationPath);
  expect((await page.request.get(`/api/v1/app/workspaces/${setup.workspaces.north.id}/station-board/context?station=JFK&runId=${setup.station.runs.north}&contextId=${old.body.contextId}`)).status()).toBe(404);
  held.release();
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Station Board", exact: true, level: 1 })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Station Board", exact: true })).toHaveCount(0);
  for (const path of ["?station=JFK", "/context?station=JFK", "/flights/old?station=JFK", "/runs"])
    expect((await page.request.get(`/api/v1/app/workspaces/${setup.workspaces.north.id}/station-board${path}`)).status()).toBe(404);
});

test("a resolved calendar day survives clock changes during refresh and navigation while Today, submission and rolling windows remain deliberate", async ({ page }, info) => {
  const setup = await fixture(); await login(page);
  const boardPath = `/api/v1/app/workspaces/${setup.workspaces.north.id}/station-board`, boardPattern = /\/api\/v1\/app\/workspaces\/[^/]+\/station-board\?/;
  const firstReturned = page.waitForResponse(response => response.url().includes(`${boardPath}?`));
  await open(page);
  const first = await firstReturned, initial = await first.json();
  expect(new URL(first.url()).searchParams.get("date")).toBeNull();
  expect(initial.query.date).toBe("2026-10-04");
  expect(initial.clock.time).toBe("2026-10-04T17:15:00.000Z");
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
  await expect(page.getByLabel("Station date", { exact: true })).toHaveValue("2026-10-04");
  await page.getByLabel("Station date", { exact: true }).fill("2026-11-01");

  const origin = new URL(page.url()).origin, operator = await LabClient.create(origin, origin);
  operator.cookie = setup.operator.cookie; operator.csrf = setup.operator.csrf; operator.runId = setup.station.runs.north;
  await operator.register();
  expect((await operator.advance("leg-621-20261101", "boarding-open")).outcome.status).toBe("committed");
  const movedResponse = await page.request.get(`${boardPath}?runId=${setup.station.runs.north}&station=JFK`), moved = await movedResponse.json();
  expect(movedResponse.status()).toBe(200);
  expect(moved.clock.time).toBe("2026-11-01T05:00:00.000Z");
  expect(moved.query.date).toBe("2026-11-01");
  expect(moved.contextId).toBe(initial.contextId); expect(moved.generation).toBe(initial.generation);

  for (const action of ["refresh", "remount"] as const) {
    const held = await holdReply(page, boardPattern);
    if (action === "refresh") await page.getByRole("button", { name: "Refresh board", exact: true }).click();
    else {
      await page.getByRole("link", { name: "Overview", exact: true }).click();
      await expect(page.getByRole("button", { name: "LAB102", exact: true })).toHaveCount(0);
      await page.getByRole("link", { name: "Station Board", exact: true }).click();
    }
    const returned = await held.started;
    const checked = page.waitForResponse(response => response.url().includes(`${boardPath}/context?`));
    held.release();
    const admission = await checked;
    expect(returned.status).toBe(200); expect(admission.status()).toBe(200);
    expect((await admission.json()).contextId).toBe(initial.contextId);
    expect(returned.body.contextId).toBe(initial.contextId); expect(returned.body.generation).toBe(initial.generation);
    expect(returned.body.clock.time).toBe("2026-11-01T05:00:00.000Z");
    await expect(page.getByRole("button", { name: "Refresh board", exact: true })).toBeEnabled();
    await expect(page.getByLabel("Station date", { exact: true })).toHaveValue("2026-11-01");
    const oldFlightVisible = await page.getByRole("button", { name: "LAB102", exact: true }).isVisible(), newFlightVisible = await page.getByRole("button", { name: "LAB621", exact: true }).isVisible();
    console.log(JSON.stringify({ action, requestDate: new URL(returned.url).searchParams.get("date"), appliedDate: returned.body.query.date, draftDate: await page.getByLabel("Station date", { exact: true }).inputValue(), clock: returned.body.clock.time, generation: returned.body.generation, sameContext: returned.body.contextId === initial.contextId, admissionStatus: admission.status(), oldFlightVisible, newFlightVisible }));
    expect.soft(new URL(returned.url).searchParams.get("date"), `${action} sends the applied calendar day`).toBe("2026-10-04");
    expect.soft(returned.body.query.date, `${action} retains the applied calendar day`).toBe("2026-10-04");
    expect.soft(oldFlightVisible, `${action} retains October records`).toBe(true);
    expect.soft(newFlightVisible, `${action} does not submit the November draft`).toBe(false);
    await page.screenshot({ path: info.outputPath(`platform-station-clock-${action}.png`), fullPage: true });
  }

  let returned = page.waitForResponse(response => response.url().includes(`${boardPath}?`));
  await page.getByRole("button", { name: "Get flights", exact: true }).click();
  let response = await returned;
  expect(new URL(response.url()).searchParams.get("date")).toBe("2026-11-01");
  expect((await response.json()).query.date).toBe("2026-11-01");
  await expect(page.getByRole("button", { name: "LAB621", exact: true })).toBeVisible();
  await page.getByLabel("Station date", { exact: true }).fill("2026-10-04");
  await page.getByRole("button", { name: "Get flights", exact: true }).click();
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
  await page.getByLabel("Station date", { exact: true }).fill("");
  returned = page.waitForResponse(response => response.url().includes(`${boardPath}?`));
  await page.getByRole("button", { name: "Refresh board", exact: true }).click(); response = await returned;
  expect(new URL(response.url()).searchParams.get("date")).toBe("2026-10-04");
  expect((await response.json()).query.date).toBe("2026-10-04");
  await expect(page.getByRole("button", { name: "Refresh board", exact: true })).toBeEnabled();
  await expect(page.getByLabel("Station date", { exact: true })).toHaveValue("");
  returned = page.waitForResponse(response => response.url().includes(`${boardPath}?`));
  await page.getByRole("button", { name: "Today", exact: true }).click(); response = await returned;
  expect(new URL(response.url()).searchParams.get("date")).toBeNull();
  expect((await response.json()).query.date).toBe("2026-11-01");
  await expect(page.getByLabel("Station date", { exact: true })).toHaveValue("2026-11-01");
  await expect(page.getByRole("button", { name: "LAB621", exact: true })).toBeVisible();

  await select(page, "Window", "Next 4 hours");
  returned = page.waitForResponse(response => response.url().includes(`${boardPath}?`));
  await page.getByRole("button", { name: "Get flights", exact: true }).click(); response = await returned;
  const rolling = await response.json();
  expect(rolling.query.mode).toBe("upcoming"); expect(rolling.query.date).toBeUndefined();
  expect(rolling.coverage.interval).toEqual({ start: "2026-11-01T05:00:00.000Z", end: "2026-11-01T09:00:00.000Z" });
  await expect(page.getByRole("button", { name: "Refresh board", exact: true })).toBeEnabled();
  expect((await operator.advance("leg-622-20261101", "boarding-open")).outcome.status).toBe("committed");
  returned = page.waitForResponse(response => response.url().includes(`${boardPath}?`));
  await page.getByRole("button", { name: "Refresh board", exact: true }).click(); response = await returned;
  const slid = await response.json();
  expect(new URL(response.url()).searchParams.get("date")).toBeNull();
  expect(slid.query.mode).toBe("upcoming"); expect(slid.query.date).toBeUndefined();
  expect(slid.contextId).toBe(initial.contextId); expect(slid.generation).toBe(initial.generation);
  expect(slid.clock.time).toBe("2026-11-01T06:00:00.000Z");
  expect(slid.coverage.interval).toEqual({ start: "2026-11-01T06:00:00.000Z", end: "2026-11-01T10:00:00.000Z" });
  await expect(page.getByRole("button", { name: "Refresh board", exact: true })).toBeEnabled();
  await page.screenshot({ path: info.outputPath("platform-station-clock-rolling.png"), fullPage: true });
});

test("an undated Today calendar view pages through its original wire query before refreshing the resolved date", async ({ page }, info) => {
  const setup = await fixture(); await login(page); await open(page);
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
  const boardPath = `/api/v1/app/workspaces/${setup.workspaces.north.id}/station-board`;
  await select(page, "Page size", "5 flights");
  const returned = page.waitForResponse(response => response.url().includes(`${boardPath}?`));
  await page.getByRole("button", { name: "Today", exact: true }).click();
  const response = await returned, first = await response.json();
  expect(new URL(response.url()).searchParams.get("date")).toBeNull();
  expect(first.query.date).toBe("2026-10-04");
  expect(first.query.limit).toBe(5); expect(first.collection.complete).toBe(false);
  await expect(page.getByText("5 of 12 movements loaded · More pages remain", { exact: true })).toBeVisible();
  const held = await holdReply(page, /\/station-board\?[^#]*cursor=/);
  await page.getByRole("button", { name: "Load more flights", exact: true }).click();
  const paged = await held.started;
  console.log(JSON.stringify({ action: "undated Today cursor page", requestDate: new URL(paged.url).searchParams.get("date"), status: paged.status, error: paged.body.error?.code, appliedDate: first.query.date }));
  if (paged.status === 200) {
    const checked = page.waitForResponse(response => response.url().includes(`${boardPath}/context?`));
    held.release();
    const admission = await checked;
    expect(admission.status()).toBe(200); expect((await admission.json()).contextId).toBe(first.contextId);
  } else held.release();
  expect(paged.status).toBe(200);
  expect(new URL(paged.url).searchParams.get("date")).toBeNull();
  expect(paged.body.query.date).toBe("2026-10-04");
  await expect(page.getByText("10 of 12 movements loaded · More pages remain", { exact: true })).toBeVisible();
  const lastReturned = page.waitForResponse(response => response.url().includes(`${boardPath}?`) && new URL(response.url()).searchParams.has("cursor"));
  await page.getByRole("button", { name: "Load more flights", exact: true }).click();
  const lastResponse = await lastReturned;
  expect(lastResponse.status()).toBe(200); expect(new URL(lastResponse.url()).searchParams.get("date")).toBeNull();
  expect((await lastResponse.json()).query.date).toBe("2026-10-04");
  await expect(page.getByText("12 of 12 movements loaded · All pages loaded", { exact: true })).toBeVisible();
  const refreshed = page.waitForResponse(response => response.url().includes(`${boardPath}?`));
  await page.getByRole("button", { name: "Refresh board", exact: true }).click();
  const refreshResponse = await refreshed;
  expect(new URL(refreshResponse.url()).searchParams.get("date")).toBe("2026-10-04");
  expect((await refreshResponse.json()).query.date).toBe("2026-10-04");
  await expect(page.getByText("5 of 12 movements loaded · More pages remain", { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("platform-station-undated-paging.png"), fullPage: true });
});
