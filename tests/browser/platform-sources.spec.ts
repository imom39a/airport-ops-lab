import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { sourceComparisonSchema, sourceConnectionSchema, type SourceConnection } from "@airline/contracts";
import { administrationEmployee, emptyEmployee } from "../support/product-platform-fixture.js";
import { LabClient } from "../api/helpers.js";
import { chooseSource, createSourceUI, holdSourceDispatch, holdSourceReply, inventoryInspection, namedSourceActor, nativeRead, nativeSave, nativeSourceConnection, nativeSourceSnapshot, nativeSourcesBrowserFixture, openSources, providerInspection, recordSourceBrowserHTTP, sourceActionUI, sourceCard, sourceConnections, sourcesPlatform, type SourcesBrowserFixture } from "./support/product-sources.js";

declare global { interface Window { sources09ObservedFrames: { type: string; bytes: string }[] } }
const collectors = new WeakMap<Page, () => Promise<void>>();
test.beforeEach(async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  collectors.set(page, await recordSourceBrowserHTTP(page, info));
  await page.addInitScript(() => {
    const frames: { type: string; bytes: string }[] = []; Object.defineProperty(window, "sources09ObservedFrames", { value: frames });
    const Original = window.EventSource;
    window.EventSource = class extends Original { constructor(url: string | URL, configuration?: EventSourceInit) { super(url, configuration); for (const type of ["snapshot", "refreshed", "source.status"]) this.addEventListener(type, event => { frames.push({ type, bytes: (event as MessageEvent<string>).data }); }); } };
  });
});
test.afterEach(async ({ page }, info) => {
  await collectors.get(page)?.();
  if (!page.isClosed()) { await info.attach("actual-source-events", { body: JSON.stringify(await page.evaluate(() => window.sources09ObservedFrames ?? [])), contentType: "application/json" }); await page.screenshot({ path: info.outputPath("source-result.png"), fullPage: true }); }
  for (const port of [4372, 4374, 4378]) await info.attach(`independent-provider-${port}`, { body: JSON.stringify(await providerInspection(page, port)), contentType: "application/json" });
  await info.attach("independent-flat-provider", { body: JSON.stringify(await inventoryInspection(page)), contentType: "application/json" });
});

async function synchronized(page: Page, fixture: SourcesBrowserFixture, label: string, info: TestInfo, activate = false) {
  const connection = await createSourceUI(page, fixture, label, info); await sourceActionUI(page, fixture, connection, "Sync source", "sync", info);
  if (activate) await sourceActionUI(page, fixture, connection, "Activate source", "activate", info);
  return connection;
}
async function reviewUI(page: Page, fixture: SourcesBrowserFixture, connection: SourceConnection, info: TestInfo) {
  const card = sourceCard(page, connection); await card.getByRole("tab", { name: "Review", exact: true }).click();
  const reply = page.waitForResponse(response => response.url().endsWith(`${fixture.root}/connections/${connection.id}/comparison`)); await card.getByRole("button", { name: "Review connection", exact: true }).click();
  const response = await reply, raw = await response.text(); expect(response.status()).toBe(200); await info.attach("current-comparison", { body: raw, contentType: "application/json" });
  await expect(card.getByText("Current comparison", { exact: true })).toBeVisible(); return sourceComparisonSchema.parse(JSON.parse(raw));
}
async function transferUI(page: Page, fixture: SourcesBrowserFixture, connection: SourceConnection, info: TestInfo, rollback = false) {
  const card = sourceCard(page, connection); await card.getByRole("checkbox", { name: "Transfer selected capability owners explicitly", exact: true }).check();
  return sourceActionUI(page, fixture, connection, rollback ? "Rollback selected capabilities" : "Activate selected capabilities", "activate", info);
}

test("P09-01 a named administrator prepares tests previews synchronizes and activates without a simulator run", async ({ page }, info) => {
  const fixture = await nativeSourcesBrowserFixture(page), requests: string[] = [];
  page.on("request", request => { if (request.method() === "POST") requests.push(new URL(request.url()).pathname); });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/sources`);
  await expect(page.getByRole("heading", { name: "Sources", exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "Source observations", exact: true })).toContainText("No active source observations");
  expect(requests.filter(path => path.endsWith("/runs"))).toEqual([]);
  expect((await providerInspection(page)).effects).toEqual([]);
  await page.screenshot({ path: info.outputPath("native-sources-empty.png"), fullPage: true });
  const connection = await createSourceUI(page, fixture, "Controlled browser source", info);
  expect(connection.configurationVersion).toBe(1); expect(connection.generation).toBe(0); expect(connection.active).toBe(false);
  await sourceActionUI(page, fixture, connection, "Test source", "test", info); expect((await nativeSourceConnection(page, fixture, connection.id, info)).ready).toBe(false);
  await sourceActionUI(page, fixture, connection, "Preview source", "preview", info); await expect(sourceCard(page, connection).getByRole("region", { name: "Source preview", exact: true })).toContainText("1 records · Complete");
  expect((await nativeSourceSnapshot(page, fixture, info)).records).toEqual([]);
  await sourceActionUI(page, fixture, connection, "Sync source", "sync", info); expect((await nativeSourceSnapshot(page, fixture, info)).records).toEqual([]);
  await sourceActionUI(page, fixture, connection, "Activate source", "activate", info); const view = await nativeSourceSnapshot(page, fixture, info); expect(view.generation).toBe(1); expect(view.records[0]!.provenance.connectionId).toBe(connection.id);
  await page.getByRole("tab", { name: "Observations", exact: true }).click(); await expect(page.getByRole("table", { name: "Current source records", exact: true })).toContainText(view.records[0]!.externalId);
  const origin = page.getByRole("button", { name: `Source details for ${view.records[0]!.externalId}`, exact: true }); await origin.click(); await expect(page.getByRole("dialog", { name: "Source record details", exact: true })).toContainText(connection.namespace); await page.getByRole("button", { name: "Close dialog", exact: true }).click(); await expect(origin).toBeFocused();
  expect(requests.filter(path => path.endsWith("/runs"))).toEqual([]); expect((await providerInspection(page)).effects).toEqual([]);
});

test("P09-02 accepted older rotation and prepared saves preserve newer same-card and unrelated drafts", async ({ page }, info) => {
  const fixture = await nativeSourcesBrowserFixture(page); await openSources(page, fixture);
  const first = await synchronized(page, fixture, "Controlled browser source", info, true), second = await createSourceUI(page, fixture, "Controlled browser source", info);
  const card = sourceCard(page, first), other = sourceCard(page, second);
  await card.getByRole("tab", { name: "Credentials", exact: true }).click(); const reference = card.getByLabel("Approved credential reference", { exact: true }); await reference.fill("missing-reference"); await sourceActionUI(page, fixture, first, "Rotate credential reference", "rotate", info, 422); await expect(card).toContainText("Choose a server-approved credential reference");
  await sourceActionUI(page, fixture, second, "Test source", "test", info); await expect(reference).toHaveValue("missing-reference"); await expect(card).toContainText("Choose a server-approved credential reference");
  await other.getByRole("tab", { name: "Credentials", exact: true }).click(); await other.getByLabel("Approved credential reference", { exact: true }).fill("other-private-draft");
  const held = await holdSourceReply(page, `${fixture.root}/connections/${first.id}/rotate`, info); await reference.fill("rotated"); await card.getByRole("button", { name: "Rotate credential reference", exact: true }).click();
  try { const returned = await held.started; expect(returned.status).toBe(200); await reference.fill("newer-reference"); expect((await nativeSourceConnection(page, fixture, first.id, info)).configurationVersion).toBe(2); }
  finally { held.release(); }
  await expect(reference).toHaveValue("newer-reference"); await expect(other.getByLabel("Approved credential reference", { exact: true })).toHaveValue("other-private-draft");
  await other.getByRole("tab", { name: "Prepared configuration", exact: true }).click();
  const invalid = other.getByLabel("Prepared station scope", { exact: true }); await invalid.fill("UNAPPROVED"); await sourceActionUI(page, fixture, second, "Save prepared configuration", "update", info, 422); await expect(other).toContainText("inside the approved profile and current grant");
  await invalid.fill("JFK"); const saved = await holdSourceReply(page, `${fixture.root}/connections/${second.id}/update`, info); await other.getByRole("button", { name: "Save prepared configuration", exact: true }).click();
  try { expect((await saved.started).status).toBe(200); await invalid.fill("JFK, BOS"); } finally { saved.release(); }
  await expect(invalid).toHaveValue("JFK, BOS"); await expect(reference).toHaveValue("newer-reference");
  expect((await nativeSourceConnection(page, fixture, first.id, info)).namespace).toBe(first.namespace); expect((await providerInspection(page)).effects).toEqual([]);
});

test("P09-03 weak inventory keeps complete empty preview partial retention and missing facts honest", async ({ page }, info) => {
  const fixture = await nativeSourcesBrowserFixture(page); await openSources(page, fixture);
  await inventoryInspection(page, { publication: { publicationId: "default-incomplete", coverage: "partial", inventory: [{ key: "weak-only", category: "flight", carrier: "LAB", airport: "JFK", origin: "JFK", destination: "BOS", stand: "W2" }] } });
  const unsupported = await createSourceUI(page, fixture, "Incomplete inventory without station approval", info); const denied = await sourceActionUI(page, fixture, unsupported, "Sync source", "sync", info, 409); expect(denied.error.code).toBe("SNAPSHOT_INCOMPLETE");
  await inventoryInspection(page, { publication: { publicationId: "empty/opaque?1", coverage: "complete", inventory: [] } });
  const flat = await createSourceUI(page, fixture, "Client flat station observations", info); await sourceActionUI(page, fixture, flat, "Preview source", "preview", info); await expect(sourceCard(page, flat).getByRole("region", { name: "Source preview", exact: true })).toContainText("0 records · Complete · checkpoint Unavailable · publication empty/opaque?1"); expect((await nativeSourceSnapshot(page, fixture, info)).records).toEqual([]);
  await inventoryInspection(page, { publication: { publicationId: "partial/opaque?2", coverage: "partial", inventory: [{ key: "weak-only", category: "flight", carrier: "LAB", airport: "JFK", origin: "JFK", destination: "BOS", stand: "W2" }] } });
  await sourceActionUI(page, fixture, flat, "Sync source", "sync", info); const review = await reviewUI(page, fixture, flat, info); expect(review.activation.mode).toBe("observations"); expect(review.recovery.lookup).toBe(false); await transferUI(page, fixture, flat, info);
  await page.getByRole("tab", { name: "Observations", exact: true }).click(); await expect(page.getByRole("table", { name: "Current source records", exact: true })).toContainText("Origin date Unavailable · Flight number Unavailable");
  await page.getByRole("button", { name: "Source details for weak-only", exact: true }).click(); const detail = page.getByRole("dialog", { name: "Source record details", exact: true }); await expect(detail).toContainText("Unavailable"); await expect(detail.getByRole("row", { name: "bookedCount Unavailable", exact: true })).toBeVisible(); await page.getByRole("button", { name: "Close dialog", exact: true }).click();
  await sourceConnections(page); await sourceCard(page, flat).getByRole("tab", { name: "Overview", exact: true }).click();
  await inventoryInspection(page, { publication: { publicationId: "partial/empty?3", coverage: "partial", inventory: [] } }); await sourceActionUI(page, fixture, flat, "Sync source", "sync", info); expect((await nativeSourceSnapshot(page, fixture, info)).records).toHaveLength(1);
  await inventoryInspection(page, { publication: { publicationId: "complete/empty?4", coverage: "complete", inventory: [] } }); await sourceActionUI(page, fixture, flat, "Sync source", "sync", info); expect((await nativeSourceSnapshot(page, fixture, info)).records).toEqual([]);
  await page.getByRole("tab", { name: "Observations", exact: true }).click(); await expect(page.getByRole("region", { name: "Source observations", exact: true })).toContainText("No active source observations"); const independent = await inventoryInspection(page); expect(independent.effects).toEqual([]); expect(independent.requests.every((request: { method: string; path: string }) => request.method === "GET" && ["/inventory", "/readiness"].includes(request.path))).toBe(true);
});

test("P09-04 real polling and measured freshness distinguish connectivity from observation coverage", async ({ page }, info) => {
  const fixture = await nativeSourcesBrowserFixture(page); await openSources(page, fixture);
  await inventoryInspection(page, { publication: { publicationId: "health-initial", coverage: "complete", inventory: [{ key: "health-flight", category: "flight", carrier: "LAB", airport: "JFK", origin: "JFK", destination: "BOS", flightNo: "401", businessDate: "2026-10-07", stand: "H1" }] } });
  const flat = await synchronized(page, fixture, "Client flat station observations", info, true);
  await inventoryInspection(page, { publication: { publicationId: "health-polled", coverage: "complete", inventory: [{ key: "health-flight", category: "flight", carrier: "LAB", airport: "JFK", origin: "JFK", destination: "BOS", flightNo: "401", businessDate: "2026-10-07", stand: "H2" }] } });
  await page.getByRole("tab", { name: "Observations", exact: true }).click(); await expect(page.getByRole("table", { name: "Current source records", exact: true })).toContainText("Gate H2");
  await sourceConnections(page); const card = sourceCard(page, flat); await card.getByRole("tab", { name: "Maintenance", exact: true }).click(); await sourceActionUI(page, fixture, flat, "Pause ingestion", "pause", info);
  const previous = (await nativeSourceConnection(page, fixture, flat.id, info)).health.lastSuccessAt; await expect.poll(async () => (await nativeSourceSnapshot(page, fixture)).sourceHealth.stale).toBe(true);
  await card.getByRole("tab", { name: "Overview", exact: true }).click(); await sourceActionUI(page, fixture, flat, "Test source", "test", info); expect((await nativeSourceConnection(page, fixture, flat.id, info)).health.lastSuccessAt).toBe(previous); expect((await nativeSourceSnapshot(page, fixture, info)).sourceHealth.stale).toBe(true);
  await inventoryInspection(page, { available: false }); await card.getByRole("tab", { name: "Maintenance", exact: true }).click(); await sourceActionUI(page, fixture, flat, "Resume ingestion", "pause", info); await expect.poll(async () => (await nativeSourceSnapshot(page, fixture)).sourceHealth.state).toBe("failed");
  await sourceActionUI(page, fixture, flat, "Pause ingestion", "pause", info); await inventoryInspection(page, { available: true }); await card.getByRole("tab", { name: "Overview", exact: true }).click(); await sourceActionUI(page, fixture, flat, "Test source", "test", info); expect((await nativeSourceConnection(page, fixture, flat.id, info)).ready).toBe(false);
  await card.getByRole("tab", { name: "Maintenance", exact: true }).click(); await sourceActionUI(page, fixture, flat, "Resume ingestion", "pause", info); await card.getByRole("tab", { name: "Overview", exact: true }).click(); await sourceActionUI(page, fixture, flat, "Sync source", "sync", info); expect((await nativeSourceSnapshot(page, fixture, info)).sourceHealth.stale).toBe(false); expect((await inventoryInspection(page)).effects).toEqual([]);
});

test("P09-05 observer narrowing exact device replacement and rollout restoration withdraw old private replies", async ({ page, browser }, info) => {
  const fixture = await nativeSourcesBrowserFixture(page); await openSources(page, fixture); const connection = await synchronized(page, fixture, "Controlled browser source", info, true);
  const observer = await namedSourceActor(page, emptyEmployee), second = await namedSourceActor(page, administrationEmployee); const observerContext = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    expect((await nativeSave(page, fixture, `${sourcesPlatform}/tenants/${fixture.tenant.id}/memberships`, { actorId: observer.actorId, role: "member" }, info)).response.status()).toBe(201);
    expect((await nativeSave(page, fixture, fixture.root + "/grants", { actorId: observer.actorId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] }, info)).response.status()).toBe(201);
    const reader = await observerContext.newPage(); await reader.goto("/app/"); await reader.getByRole("textbox", { name: "Username", exact: true }).fill(emptyEmployee.username); await reader.getByLabel("Password", { exact: true }).fill(emptyEmployee.password); await reader.getByRole("button", { name: "Sign in", exact: true }).click(); await expect(reader.getByText(emptyEmployee.name, { exact: true })).toBeVisible();
    await reader.goto(`/app/workspaces/${fixture.workspace.id}/sources`); await expect(reader.getByRole("region", { name: "Source observations", exact: true })).toContainText("flightLeg"); await expect(reader.getByText("Read-only source access", { exact: true })).toBeVisible(); await reader.getByRole("tab", { name: "Connections", exact: true }).click(); await expect(reader.getByRole("button", { name: "Test source", exact: true })).toHaveCount(0);
    expect((await observer.client.post(`${fixture.root}/connections/${connection.id}/rotate`, { headers: observer.headers, data: { secretRef: "rotated" } })).status()).toBe(403);
    expect((await nativeSave(page, fixture, fixture.root + "/grants", { actorId: observer.actorId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: [] }, info)).response.status()).toBe(201);
    await expect(reader.getByRole("region", { name: "Source observations", exact: true })).toHaveCount(0); expect((await observer.client.get(fixture.root + "/snapshot")).status()).toBe(403);
    expect((await nativeSave(page, fixture, fixture.root + "/grants", { actorId: observer.actorId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] }, info)).response.status()).toBe(201); await reader.reload(); await expect(reader.getByRole("region", { name: "Source observations", exact: true })).toContainText("flightLeg");
    await page.getByRole("tab", { name: "Observations", exact: true }).click(); const held = await holdSourceReply(page, fixture.root + "/snapshot", info); await page.getByRole("button", { name: "Refresh observations", exact: true }).click();
    try {
      expect((await held.started).status).toBe(200);
      const origin = new URL(page.url()).origin, legacy = await LabClient.create(origin, origin); await page.context().addCookies(legacy.cookie.split(";").filter(Boolean).map(pair => { const index = pair.indexOf("="); return { name: pair.slice(0, index).trim(), value: pair.slice(index + 1), url: origin }; }));
      await page.getByRole("button", { name: "Sign out", exact: true }).click(); await expect(page.getByRole("textbox", { name: "Username", exact: true })).toBeVisible(); expect((await second.client.get(fixture.root + "/snapshot")).status()).toBe(200); expect((await page.request.get(fixture.root + "/snapshot")).status()).toBe(401); expect((await legacy.request("/platform/context")).status).toBe(200);
      await page.getByRole("textbox", { name: "Username", exact: true }).fill(administrationEmployee.username); await page.getByLabel("Password", { exact: true }).fill(administrationEmployee.password); const authenticated = page.waitForResponse(response => response.url().endsWith("/api/auth/sign-in/username") && response.request().method() === "POST"); await page.getByRole("button", { name: "Sign in", exact: true }).click(); expect((await authenticated).status()).toBe(200); await expect(page.getByText(administrationEmployee.name, { exact: true })).toBeVisible(); await openSources(page, fixture); await sourceConnections(page); await sourceCard(page, connection).getByRole("tab", { name: "Credentials", exact: true }).click(); await sourceCard(page, connection).getByLabel("Approved credential reference", { exact: true }).fill("fresh-device-draft");
    } finally { held.release(); }
    await expect(sourceCard(page, connection).getByLabel("Approved credential reference", { exact: true })).toHaveValue("fresh-device-draft");
    const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8")); await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, sources: { enabled: false, available: true } })); await page.getByRole("button", { name: "Refresh access", exact: true }).click(); await expect(page.getByRole("heading", { name: "Sources", level: 1, exact: true })).toHaveCount(0); expect((await second.client.get(fixture.root + "/snapshot")).status()).toBe(404);
    await writeFile(fixture.configurationPath, JSON.stringify(configuration)); await openSources(page, fixture); expect((await second.client.get(fixture.root + "/snapshot")).status()).toBe(200);
  } finally { await observer.client.dispose(); await second.client.dispose(); await observerContext.close(); }
  expect((await providerInspection(page)).effects).toEqual([]);
});

test("P09-06 both maintenance axes work and native resume cannot adopt a retained legacy unsent original", async ({ page }, info) => {
  const fixture = await nativeSourcesBrowserFixture(page); await openSources(page, fixture); const connection = await synchronized(page, fixture, "Controlled browser source", info, true), card = sourceCard(page, connection);
  await card.getByRole("tab", { name: "Maintenance", exact: true }).click(); await sourceActionUI(page, fixture, connection, "Pause ingestion", "pause", info); await sourceActionUI(page, fixture, connection, "Pause dispatch", "pause", info); await sourceActionUI(page, fixture, connection, "Resume ingestion", "pause", info); expect((await nativeSourceConnection(page, fixture, connection.id, info)).dispatchPaused).toBe(true); await sourceActionUI(page, fixture, connection, "Resume dispatch", "pause", info);
  const origin = new URL(page.url()).origin, legacy = await LabClient.create(origin, origin), legacyActor = (await legacy.request("/session")).body.actorId;
  expect((await nativeSave(page, fixture, `${sourcesPlatform}/tenants/${fixture.tenant.id}/memberships`, { actorId: legacyActor, role: "member" }, info)).response.status()).toBe(201); expect((await nativeSave(page, fixture, fixture.root + "/grants", { actorId: legacyActor, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read", "flight.setGate", "operation.lookup"] }, info)).response.status()).toBe(201);
  const view = await nativeSourceSnapshot(page, fixture, info), flight = view.records.find(record => record.kind === "flightLeg")!;
  const original = { operationId: randomUUID(), command: "setGate", recordId: flight.id, generation: view.generation, expectedRevision: flight.provenance.sourceRevision, payload: { gate: "SAFE77" } };
  await providerInspection(page, 4372, { holdChanges: true }); await card.getByRole("tab", { name: "Overview", exact: true }).click(); const syncing = page.waitForResponse(response => response.url().endsWith(`/connections/${connection.id}/sync`)); await card.getByRole("button", { name: "Sync source", exact: true }).click();
  try {
    await expect.poll(async () => (await providerInspection(page)).heldChanges).toBe(1); const accepted = await legacy.request(`/platform/workspaces/${fixture.workspace.id}/commands`, original); expect(accepted.status).toBe(202);
    await card.getByRole("tab", { name: "Maintenance", exact: true }).click(); await sourceActionUI(page, fixture, connection, "Pause dispatch", "pause", info);
    const retained = await legacy.request(`/platform/workspaces/${fixture.workspace.id}/operations/${original.operationId}`); expect(retained.body.status).toBe("localaccepted"); expect(retained.body.dispatchAdmission).toBe("not-sent"); await info.attach("retained-real-legacy-original", { body: JSON.stringify({ requestRealm: "legacy", legacyActor, nativeAdministrator: fixture.actorId, submitted: JSON.stringify(original), current: retained.body }), contentType: "application/json" });
  } finally { await providerInspection(page, 4372, { releaseChanges: true }); }
  expect((await syncing).status()).toBe(200);
  const denied = await sourceActionUI(page, fixture, connection, "Resume dispatch", "pause", info, 409); expect(denied.error.code).toBe("RECONCILIATION_REQUIRED"); await expect(card).toContainText("cannot adopt their credentials"); expect((await nativeSourceConnection(page, fixture, connection.id, info)).dispatchPaused).toBe(true);
  const originalRead = await legacy.request(`/platform/workspaces/${fixture.workspace.id}/operations/${original.operationId}`); expect(originalRead.body.operationId).toBe(original.operationId); expect(originalRead.body.connectionId).toBe(connection.id); expect(originalRead.body.dispatchAdmission).toBe("not-sent"); expect((await providerInspection(page)).effects).toEqual([]);
  const audit = await nativeRead(page, fixture.root + "/audit", info); expect(JSON.stringify(audit.body)).not.toContain(original.operationId);
});

test("P09-07 reviewed flight transfer and rollback preserve an independent passenger owner", async ({ page }, info) => {
  const fixture = await nativeSourcesBrowserFixture(page); await openSources(page, fixture); const first = await synchronized(page, fixture, "Controlled browser source", info, true), passenger = await synchronized(page, fixture, "Independent passenger observations", info, true);
  const original = await nativeSourceSnapshot(page, fixture, info); expect(original.generation).toBe(2); const passengerRecords = original.records.filter(record => record.provenance.connectionId === passenger.id); expect(passengerRecords.length).toBeGreaterThan(0);
  const candidate = await createSourceUI(page, fixture, "Controlled mapping two", info), candidateCard = sourceCard(page, candidate); await candidateCard.getByRole("tab", { name: "Prepared configuration", exact: true }).click(); await candidateCard.getByLabel("Prepared station scope", { exact: true }).fill("JFK"); await sourceActionUI(page, fixture, candidate, "Save prepared configuration", "update", info); await candidateCard.getByRole("tab", { name: "Overview", exact: true }).click(); await sourceActionUI(page, fixture, candidate, "Sync source", "sync", info);
  const comparison = await reviewUI(page, fixture, candidate, info); expect(comparison.mapping.activeVersions).toEqual([1]); expect(comparison.mapping.candidate).toBe(2);
  expect(comparison.scope.active).not.toBeNull(); expect(comparison.currentBindings.length).toBeGreaterThan(0);
  await info.attach("review-required-facts", { body: JSON.stringify({ scope: comparison.scope, currentBindings: comparison.currentBindings }), contentType: "application/json" });
  const currentScope = `${comparison.scope.active!.airlines.join(", ")} · ${comparison.scope.active!.stations.join(", ")}`, candidateScope = `${comparison.scope.candidate.airlines.join(", ")} · ${comparison.scope.candidate.stations.join(", ")}`;
  const scopeRow = candidateCard.getByRole("table", { name: "Source candidate scope", exact: true }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Airlines and stations", exact: true }) });
  await expect(scopeRow.getByRole("cell")).toHaveText([currentScope, candidateScope]);
  const owners = candidateCard.getByRole("table", { name: "Comparison capability owners", exact: true }); await expect(owners.getByRole("row")).toHaveCount(comparison.currentBindings.length + 1);
  for (const [index, binding] of comparison.currentBindings.entries()) await expect(owners.getByRole("row").nth(index + 1).getByRole("cell")).toHaveText([binding.capability, binding.airline, binding.station, binding.connectionId]);
  await transferUI(page, fixture, candidate, info); const moved = await nativeSourceSnapshot(page, fixture, info); expect(moved.generation).toBe(3); expect(moved.bindings.find(binding => binding.capability === "flight.read")!.connectionId).toBe(candidate.id); expect(moved.records.filter(record => record.provenance.connectionId === passenger.id)).toEqual(passengerRecords);
  const firstCard = sourceCard(page, first); await firstCard.getByRole("tab", { name: "Overview", exact: true }).click(); await sourceActionUI(page, fixture, first, "Sync source", "sync", info); await reviewUI(page, fixture, first, info); await transferUI(page, fixture, first, info, true); const rollback = await nativeSourceSnapshot(page, fixture, info); expect(rollback.generation).toBe(4); expect(rollback.bindings.find(binding => binding.capability === "flight.read")!.connectionId).toBe(first.id); expect(rollback.records.filter(record => record.provenance.connectionId === passenger.id)).toEqual(passengerRecords); expect((await providerInspection(page)).effects).toEqual([]); expect((await providerInspection(page, 4374)).partyEffects).toEqual([]);
});

test("P09-08 partial read-only owner transfer and later polled observations require no run", async ({ page }, info) => {
  const fixture = await nativeSourcesBrowserFixture(page), requests: string[] = []; page.on("request", request => { if (request.method() === "POST") requests.push(new URL(request.url()).pathname); }); await openSources(page, fixture);
  const first = await synchronized(page, fixture, "Client controlled station source", info, true), flat = await synchronized(page, fixture, "Client flat station observations", info); const comparison = await reviewUI(page, fixture, flat, info); expect(comparison.activation.mode).toBe("observations"); expect(comparison.activation.eligibleCapabilities).toEqual(["flight.read"]); await transferUI(page, fixture, flat, info);
  const view = await nativeSourceSnapshot(page, fixture, info); expect(view.generation).toBe(2); expect(view.records.every(record => record.provenance.connectionId === flat.id)).toBe(true); expect(view.records.some(record => record.provenance.connectionId === first.id)).toBe(false); expect(view.capabilities).not.toContain("flight.setGate");
  await page.getByRole("tab", { name: "Observations", exact: true }).click(); await expect(page.getByRole("region", { name: "Source observations", exact: true })).toContainText("Operational actions unavailable");
  await inventoryInspection(page, { publication: { publicationId: "later-polled-partial", coverage: "partial", inventory: [{ key: "client-flat-out", category: "flight", carrier: "LAB", airport: "JFK", origin: "JFK", destination: "BOS", flightNo: "901", stand: "F99" }] } }); await expect(page.getByRole("table", { name: "Current source records", exact: true })).toContainText("Gate F99");
  expect(requests.filter(path => path.endsWith("/runs"))).toEqual([]); expect((await inventoryInspection(page)).effects).toEqual([]); expect((await providerInspection(page, 4378)).effects).toEqual([]);
});

test("P09-09 held activation rejects a newer inventory capture before a deliberate fresh transfer", async ({ page }, info) => {
  const fixture = await nativeSourcesBrowserFixture(page); await openSources(page, fixture);
  const first = await synchronized(page, fixture, "Client controlled station source", info, true), flat = await synchronized(page, fixture, "Client flat station observations", info), card = sourceCard(page, flat);
  await reviewUI(page, fixture, flat, info); await card.getByRole("tab", { name: "Maintenance", exact: true }).click(); await sourceActionUI(page, fixture, flat, "Pause ingestion", "pause", info);
  await card.getByRole("tab", { name: "Review", exact: true }).click(); await expect(card.getByText("Current comparison", { exact: true })).toHaveCount(0);
  await card.getByRole("tab", { name: "Maintenance", exact: true }).click(); await sourceActionUI(page, fixture, flat, "Resume ingestion", "pause", info); await card.getByRole("tab", { name: "Overview", exact: true }).click(); await sourceActionUI(page, fixture, flat, "Sync source", "sync", info);
  const before = await nativeSourceSnapshot(page, fixture, info), comparison = await reviewUI(page, fixture, flat, info); await card.getByRole("checkbox", { name: "Transfer selected capability owners explicitly", exact: true }).check();
  const held = await holdSourceDispatch(page, `${fixture.root}/connections/${flat.id}/activate`), reply = page.waitForResponse(response => response.url().endsWith(`/connections/${flat.id}/activate`)); await card.getByRole("button", { name: "Activate selected capabilities", exact: true }).click();
  try {
    const request = await held.started; expect(JSON.parse(request.postData()!).reviewFingerprint).toBe(comparison.reviewFingerprint); await info.attach("held-activation-body", { body: request.postData()!, contentType: "application/json" });
    await inventoryInspection(page, { publication: { publicationId: "advanced-after-review", coverage: "partial", inventory: [{ key: "client-flat-out", category: "flight", carrier: "LAB", airport: "JFK", origin: "JFK", destination: "BOS", flightNo: "901", stand: "A9" }] } });
    const changed = await nativeSave(page, fixture, `${fixture.root}/connections/${flat.id}/sync`, {}, info); expect(changed.response.status()).toBe(200);
  } finally { held.release(); }
  const rejected = await reply; expect(rejected.status()).toBe(409); expect((await rejected.json()).error.code).toBe("SOURCE_REVIEW_STALE");
  const unchanged = await nativeSourceSnapshot(page, fixture, info); expect(unchanged.generation).toBe(before.generation); expect(unchanged.bindings.find(binding => binding.capability === "flight.read")!.connectionId).toBe(first.id);
  await expect(card).toContainText("Repeat the comparison"); await reviewUI(page, fixture, flat, info); const transfer = card.getByRole("checkbox", { name: "Transfer selected capability owners explicitly", exact: true }); await transfer.focus(); if (!await transfer.isChecked()) await page.keyboard.press("Space");
  const accepted = page.waitForResponse(response => response.url().endsWith(`/connections/${flat.id}/activate`)); await card.getByRole("button", { name: "Activate selected capabilities", exact: true }).focus(); await page.keyboard.press("Enter"); expect((await accepted).status()).toBe(200);
  expect((await nativeSourceSnapshot(page, fixture, info)).generation).toBe(before.generation + 1); expect((await inventoryInspection(page)).effects).toEqual([]); expect((await providerInspection(page, 4378)).effects).toEqual([]);
});

test("P09-10 changed and restored evidence cannot revive a held comparison or clear newer review work", async ({ page }, info) => {
  const fixture = await nativeSourcesBrowserFixture(page); await openSources(page, fixture); await synchronized(page, fixture, "Controlled browser source", info, true);
  const candidate = await synchronized(page, fixture, "Controlled mapping two", info), card = sourceCard(page, candidate); await card.getByRole("tab", { name: "Review", exact: true }).click();
  const held = await holdSourceReply(page, `${fixture.root}/connections/${candidate.id}/comparison`, info); await card.getByRole("button", { name: "Review connection", exact: true }).click();
  try {
    const original = sourceComparisonSchema.parse((await held.started).payload); await card.getByRole("tab", { name: "Prepared configuration", exact: true }).click(); await chooseSource(page, "Prepared profile", "Controlled browser source"); await card.getByLabel("Prepared airline scope", { exact: true }).fill("LAB, NEW"); await card.getByLabel("Prepared station scope", { exact: true }).fill("JFK, BOS"); await card.getByRole("group", { name: "Prepared capabilities", exact: true }).getByRole("checkbox", { name: "operation.lookup", exact: true }).uncheck();
    await card.getByRole("tab", { name: "Maintenance", exact: true }).click(); await sourceActionUI(page, fixture, candidate, "Pause ingestion", "pause", info); await sourceActionUI(page, fixture, candidate, "Resume ingestion", "pause", info);
    const current = await nativeRead(page, `${fixture.root}/connections/${candidate.id}/comparison`, info); expect(current.response.status()).toBe(200); expect(sourceComparisonSchema.parse(current.body).reviewFingerprint).toBe(original.reviewFingerprint);
  } finally { held.release(); }
  await card.getByRole("tab", { name: "Review", exact: true }).click(); await expect(card.getByText("Current comparison", { exact: true })).toHaveCount(0); await expect(card.getByRole("button", { name: "Activate selected capabilities", exact: true })).toHaveCount(0);
  await reviewUI(page, fixture, candidate, info); await card.getByRole("tab", { name: "Prepared configuration", exact: true }).click(); await expect(card.getByLabel("Prepared airline scope", { exact: true })).toHaveValue("LAB, NEW"); await expect(card.getByLabel("Prepared station scope", { exact: true })).toHaveValue("JFK, BOS"); await expect(card.getByRole("group", { name: "Prepared capabilities", exact: true }).getByRole("checkbox", { name: "operation.lookup", exact: true })).not.toBeChecked();
  await card.getByRole("tab", { name: "Review", exact: true }).click(); const draftOnly = await holdSourceReply(page, `${fixture.root}/connections/${candidate.id}/comparison`, info); await card.getByRole("button", { name: "Review connection", exact: true }).click();
  try { expect((await draftOnly.started).status).toBe(200); await card.getByRole("tab", { name: "Prepared configuration", exact: true }).click(); await card.getByLabel("Prepared station scope", { exact: true }).fill("JFK, BOS, NEW"); } finally { draftOnly.release(); }
  await card.getByRole("tab", { name: "Review", exact: true }).click(); await expect(card.getByText("Current comparison", { exact: true })).toHaveCount(0); await expect(card.getByRole("button", { name: "Review connection", exact: true })).toBeEnabled();
  const newer = await holdSourceReply(page, `${fixture.root}/connections/${candidate.id}/comparison`, info); await card.getByRole("button", { name: "Review connection", exact: true }).click();
  try { expect((await newer.started).status).toBe(200); await expect(card.getByRole("button", { name: "Review connection", exact: true })).toBeDisabled(); } finally { newer.release(); }
  await expect(card.getByText("Current comparison", { exact: true })).toBeVisible(); expect((await providerInspection(page)).effects).toEqual([]);
});

test("P09-11 abandoned replies and committed configuration delivery failures preserve exact action meaning", async ({ page }, info) => {
  const fixture = await nativeSourcesBrowserFixture(page); await openSources(page, fixture); const connection = await synchronized(page, fixture, "Controlled browser source", info, true), candidate = await synchronized(page, fixture, "Controlled browser source", info);
  const otherReply = await nativeSave(page, fixture, `${sourcesPlatform}/tenants/${fixture.tenant.id}/workspaces`, { name: "Synthetic other Sources desk", mode: "connected", airlines: ["LAB"], stations: ["JFK"] }, info); expect(otherReply.response.status()).toBe(201);
  const otherId = otherReply.body.id; expect((await nativeSave(page, fixture, `${sourcesPlatform}/workspaces/${otherId}/grants`, { actorId: fixture.actorId, role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read", "flight.setGate", "operation.lookup"] }, info)).response.status()).toBe(201);
  let card = sourceCard(page, candidate); await card.getByRole("tab", { name: "Review", exact: true }).click(); const abandoned = await holdSourceReply(page, `${fixture.root}/connections/${candidate.id}/comparison`, info); await card.getByRole("button", { name: "Review connection", exact: true }).click();
  try { expect((await abandoned.started).status).toBe(200); await page.goto(`/app/workspaces/${otherId}/sources`); await expect(page.getByRole("heading", { name: "Sources", level: 1, exact: true })).toBeVisible(); await openSources(page, fixture); await sourceConnections(page); card = sourceCard(page, candidate); await card.getByRole("tab", { name: "Prepared configuration", exact: true }).click(); await card.getByLabel("Prepared station scope", { exact: true }).fill("fresh-return-draft"); } finally { abandoned.release(); }
  await expect(card.getByLabel("Prepared station scope", { exact: true })).toHaveValue("fresh-return-draft"); await card.getByRole("tab", { name: "Review", exact: true }).click(); await expect(card.getByText("Current comparison", { exact: true })).toHaveCount(0);
  const writes: string[] = []; page.on("request", request => { if (request.method() === "POST" && request.url().endsWith(`/connections/${candidate.id}/rotate`)) writes.push(request.postData()!); });
  for (const delivery of ["drop", "deny"] as const) {
    await openSources(page, fixture); await sourceConnections(page); card = sourceCard(page, candidate); await card.getByRole("tab", { name: "Credentials", exact: true }).click(); await card.getByLabel("Approved credential reference", { exact: true }).fill("rotated");
    const before = await nativeSourceConnection(page, fixture, candidate.id, info), held = await holdSourceReply(page, `${fixture.root}/connections/${candidate.id}/rotate`, info, delivery); const failed = delivery === "drop" ? page.waitForEvent("requestfailed", { predicate: request => request.url().endsWith(`/connections/${candidate.id}/rotate`) }) : page.waitForResponse(response => response.url().endsWith(`/connections/${candidate.id}/rotate`)); await card.getByRole("button", { name: "Rotate credential reference", exact: true }).click();
    try { const committed = sourceConnectionSchema.parse((await held.started).payload); expect(committed.configurationVersion).toBe(before.configurationVersion + 1); expect((await nativeSourceConnection(page, fixture, candidate.id, info)).configurationVersion).toBe(committed.configurationVersion); } finally { held.release(); }
    await failed; if (delivery === "drop") await expect(card).toContainText("Action outcome not confirmed"); else await expect(page.getByRole("region", { name: `${candidate.label} · ${candidate.id.slice(0, 8)}`, exact: true })).toHaveCount(0);
    expect(writes.length).toBe(delivery === "drop" ? 1 : 2); await page.getByRole("button", { name: "Refresh observations", exact: true }).click(); await sourceConnections(page); expect((await nativeSourceConnection(page, fixture, candidate.id, info)).configurationVersion).toBe(before.configurationVersion + 1); expect(writes.length).toBe(delivery === "drop" ? 1 : 2);
  }
  card = sourceCard(page, candidate); await card.getByRole("tab", { name: "Credentials", exact: true }).click(); await card.getByLabel("Approved credential reference", { exact: true }).fill("primary"); const accepted = await holdSourceReply(page, `${fixture.root}/connections/${candidate.id}/rotate`, info); await card.getByRole("button", { name: "Rotate credential reference", exact: true }).click();
  try { expect((await accepted.started).status).toBe(200); await page.route("**" + fixture.root + "/snapshot", route => route.fulfill({ status: 503, json: { error: { code: "CONTROLLED_READ_FAILURE", message: "The current read could not be delivered." } } })); } finally { accepted.release(); }
  await expect(page.getByText(/The action is confirmed\. Current observations could not be refreshed\./)).toBeVisible(); expect(writes).toHaveLength(3); await page.unroute("**" + fixture.root + "/snapshot"); await page.getByRole("button", { name: "Refresh observations", exact: true }).click(); await sourceConnections(page); expect((await nativeSourceConnection(page, fixture, candidate.id, info)).configurationVersion).toBe(4); expect((await nativeSourceSnapshot(page, fixture, info)).bindings.every(binding => binding.connectionId === connection.id)).toBe(true); expect((await providerInspection(page)).effects).toEqual([]);
});

test("P09-12 keyboard themes and compact layouts keep the full source journey reachable", async ({ page }, info) => {
  const fixture = await nativeSourcesBrowserFixture(page); await openSources(page, fixture); await sourceConnections(page);
  const approved = page.getByRole("combobox", { name: "Approved profile", exact: true }); await approved.focus(); await page.keyboard.press("Space"); await page.getByRole("option", { name: "Controlled browser source", exact: true }).focus(); await page.keyboard.press("Enter");
  await expect(approved).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(approved).toContainText("Controlled browser source");
  await expect(approved).toBeFocused();
  const create = page.waitForResponse(response => response.url().endsWith(fixture.root + "/connections") && response.request().method() === "POST"); await page.getByRole("button", { name: "Create prepared connection", exact: true }).focus(); await page.keyboard.press("Enter"); const connection = sourceConnectionSchema.parse(await (await create).json()), card = sourceCard(page, connection), testButton = card.getByRole("button", { name: "Test source", exact: true });
  const tested = page.waitForResponse(response => response.url().endsWith(`/connections/${connection.id}/test`)); await testButton.focus(); await page.keyboard.press("Enter"); expect((await tested).status()).toBe(200); await expect(testButton).toBeEnabled();
  await sourceActionUI(page, fixture, connection, "Preview source", "preview", info); await sourceActionUI(page, fixture, connection, "Sync source", "sync", info); await sourceActionUI(page, fixture, connection, "Activate source", "activate", info);
  for (const theme of ["dark", "light"] as const) {
    { const account = page.getByText("Workspace and account", { exact: true }); if (await account.isVisible() && !(await page.getByRole("button", { name: "Settings", exact: true }).isVisible())) await account.click(); } await page.getByRole("button", { name: "Settings", exact: true }).focus(); await page.keyboard.press("Enter"); await page.getByRole("radio", { name: theme === "dark" ? "Dark" : "Light", exact: true }).click(); await page.keyboard.press("Escape"); await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 420 }); await page.getByRole("tab", { name: "Observations", exact: true }).click(); const view = await nativeSourceSnapshot(page, fixture, info), record = view.records[0]!;
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
      const origin = page.getByRole("button", { name: `Source details for ${record.externalId}`, exact: true }); await origin.focus(); await page.keyboard.press("Enter"); const detail = page.getByRole("dialog", { name: "Source record details", exact: true }); await expect(detail).toBeVisible(); await expect(detail).toContainText(connection.namespace); await expect(detail).toBeFocused(); await page.getByRole("button", { name: "Close dialog", exact: true }).scrollIntoViewIfNeeded(); await page.screenshot({ path: info.outputPath(`source-${theme}-${width}.png`), fullPage: true }); await page.keyboard.press("Escape"); await expect(detail).toHaveCount(0); await expect(origin).toBeFocused();
      await sourceConnections(page); await card.getByRole("tab", { name: "Credentials", exact: true }).focus(); await page.keyboard.press("Enter"); const reference = card.getByLabel("Approved credential reference", { exact: true }); await reference.fill("invalid-compact-reference"); await sourceActionUI(page, fixture, connection, "Rotate credential reference", "rotate", info, 422); await expect(reference).toHaveValue("invalid-compact-reference"); await expect(card).toContainText("Choose a server-approved credential reference"); await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
      await card.getByRole("tab", { name: "Overview", exact: true }).click();
    }
  }
  expect((await providerInspection(page)).effects).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 720 }); await card.getByRole("tab", { name: "Prepared configuration", exact: true }).click();
  const beforeIntent = await nativeSourceConnection(page, fixture, connection.id, info), carrierIntent = card.getByLabel("Prepared airline scope", { exact: true }), stationIntent = card.getByLabel("Prepared station scope", { exact: true });
  await carrierIntent.fill(""); await carrierIntent.pressSequentially("LAB, NEW"); await info.attach("prepared-carrier-keyboard-value", { body: JSON.stringify({ typed: "LAB, NEW", actual: await carrierIntent.inputValue() }), contentType: "application/json" }); await expect(carrierIntent).toHaveValue("LAB, NEW");
  await carrierIntent.press("ArrowLeft"); await carrierIntent.press("ArrowLeft"); await carrierIntent.pressSequentially("X"); await expect(carrierIntent).toHaveValue("LAB, NXEW");
  await stationIntent.fill(""); await stationIntent.pressSequentially("JFK, BOS"); await info.attach("prepared-station-keyboard-value", { body: JSON.stringify({ typed: "JFK, BOS", actual: await stationIntent.inputValue() }), contentType: "application/json" }); await expect(stationIntent).toHaveValue("JFK, BOS");
  const afterIntent = await nativeSourceConnection(page, fixture, connection.id, info); expect(afterIntent.configurationVersion).toBe(beforeIntent.configurationVersion); expect(afterIntent.configurationFingerprint).toBe(beforeIntent.configurationFingerprint); expect(afterIntent.airlines).toEqual(beforeIntent.airlines); expect(afterIntent.stations).toEqual(beforeIntent.stations); expect((await providerInspection(page)).effects).toEqual([]);
});

test("P09-13 an obsolete preview completion cannot clear a new action after genuine owner replacement", async ({ page }, info) => {
  const fixture = await nativeSourcesBrowserFixture(page); await openSources(page, fixture); const first = await synchronized(page, fixture, "Controlled browser source", info, true), replacement = await synchronized(page, fixture, "Controlled browser source", info), card = sourceCard(page, first);
  const oldCompletion = new Promise<void>(resolve => { const completed = (request: import("@playwright/test").Request) => { if (!request.url().endsWith(`/connections/${first.id}/preview`)) return; page.off("requestfinished", completed); page.off("requestfailed", completed); resolve(); }; page.on("requestfinished", completed); page.on("requestfailed", completed); });
  const old = await holdSourceReply(page, `${fixture.root}/connections/${first.id}/preview`, info); await card.getByRole("button", { name: "Preview source", exact: true }).click(); let current: Awaited<ReturnType<typeof holdSourceReply>> | undefined;
  try {
    expect((await old.started).status).toBe(200); const comparison = await nativeRead(page, `${fixture.root}/connections/${replacement.id}/comparison`, info); expect(comparison.response.status()).toBe(200); const review = sourceComparisonSchema.parse(comparison.body);
    const changed = await nativeSave(page, fixture, `${fixture.root}/connections/${replacement.id}/activate`, { capabilities: replacement.capabilities, replace: true, reviewFingerprint: review.reviewFingerprint }, info); expect(changed.response.status()).toBe(200);
    await page.getByRole("tab", { name: "Observations", exact: true }).click(); await expect(page.getByRole("table", { name: "Source capability owners", exact: true })).toContainText(replacement.id); await sourceConnections(page); await expect(card.getByRole("region", { name: "Source preview", exact: true })).toHaveCount(0); await expect(card.getByRole("button", { name: "Preview source", exact: true })).toBeEnabled();
    current = await holdSourceReply(page, `${fixture.root}/connections/${first.id}/preview`, info); await card.getByRole("button", { name: "Preview source", exact: true }).click(); expect((await current.started).status).toBe(200); old.release(); await oldCompletion; await expect(card.getByRole("button", { name: "Preview source", exact: true })).toBeDisabled(); await expect(card.getByRole("region", { name: "Source preview", exact: true })).toHaveCount(0);
  } finally { old.release(); current?.release(); }
  await expect(card.getByRole("button", { name: "Preview source", exact: true })).toBeEnabled(); await expect(card.getByRole("region", { name: "Source preview", exact: true })).toContainText("1 records · Complete"); expect((await nativeSourceSnapshot(page, fixture, info)).generation).toBe(2); expect((await providerInspection(page)).effects).toEqual([]);
});

test("P09-08 successful creation renders while an earlier catalog reply is still held", async ({ page }, info) => {
  const { sourceCatalogSchema } = await import("@airline/contracts");
  const { createHash } = await import("node:crypto");
  const fixture = await nativeSourcesBrowserFixture(page);
  const posts: string[] = [], reads: { order: number; at: string; path: string }[] = [];
  const events: { order: number; at: string; event: string; status?: number; connectionIds?: string[]; bodySha256?: string; disposition?: "finished" | "failed"; requestFailure?: string; sameHeldRequest?: boolean }[] = [];
  const record = (event: string, details: Omit<(typeof events)[number], "order" | "at" | "event"> = {}) => events.push({ order: events.length + 1, at: new Date().toISOString(), event, ...details });
  const observe = (request: import("@playwright/test").Request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST") posts.push(path);
    if (request.method() === "GET" && path === fixture.root + "/connections") reads.push({ order: reads.length + 1, at: new Date().toISOString(), path });
  };
  page.on("request", observe);
  await openSources(page, fixture);
  const first = await createSourceUI(page, fixture, "Client controlled station source", info);
  await sourceActionUI(page, fixture, first, "Sync source", "sync", info);

  let release!: () => void, reached!: (value: { status: number; connectionIds: string[]; bodySha256: string }) => void;
  type OldCatalogDisposition = { kind: "finished"; status: number; bodySha256: string } | { kind: "failed"; errorText: string };
  let failReached!: (error: unknown) => void, delivered!: (value: OldCatalogDisposition) => void;
  let heldRequest: import("@playwright/test").Request | undefined, failedRequest!: (value: Extract<OldCatalogDisposition, { kind: "failed" }>) => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const held = new Promise<{ status: number; connectionIds: string[]; bodySha256: string }>((resolve, reject) => { reached = resolve; failReached = reject; });
  const delivery = new Promise<OldCatalogDisposition>(resolve => { delivered = resolve; });
  const failure = new Promise<Extract<OldCatalogDisposition, { kind: "failed" }>>(resolve => { failedRequest = resolve; });
  const observeFailure = (request: import("@playwright/test").Request) => {
    if (request !== heldRequest) return;
    const actual = request.failure(); if (!actual?.errorText) return;
    record("same-old-catalog-request-failed", { disposition: "failed", requestFailure: actual.errorText, sameHeldRequest: true });
    failedRequest({ kind: "failed", errorText: actual.errorText });
  };
  page.on("requestfailed", observeFailure);
  void held.catch(() => {});
  let claimed = false, released = false;
  const releaseOlder = () => { if (!released) { released = true; record("caller-release-old-catalog"); release(); } };
  const pattern = "**" + fixture.root + "/connections";
  const intercept = async (route: import("@playwright/test").Route) => {
    if (route.request().method() !== "GET" || claimed) { await route.fallback(); return; }
    try {
      const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 }), raw = await response.text();
      if (response.status() !== 200) { await route.fulfill({ response, body: raw }); failReached(new Error("The current catalog did not return 200.")); return; }
      const catalog = sourceCatalogSchema.parse(JSON.parse(raw));
      if (!catalog.connections.some(connection => connection.id === first.id && connection.generation === 1)) { await route.fulfill({ response, body: raw }); return; }
      if (claimed) { await route.fulfill({ response, body: raw }); return; }
      claimed = true; heldRequest = route.request();
      observeFailure(heldRequest);
      const original = { status: response.status(), connectionIds: catalog.connections.map(connection => connection.id), bodySha256: createHash("sha256").update(raw).digest("hex") };
      record("old-catalog-native-response-captured", original); reached(original);
      await waiting;
      await route.fulfill({ response, body: raw });
      const completion = heldRequest.response().then(async (browserResponse): Promise<OldCatalogDisposition> => {
        if (!browserResponse) return failure;
        const finishError = await browserResponse.finished();
        if (finishError) return failure;
        const browserBody = await browserResponse.text();
        const bodySha256 = createHash("sha256").update(browserBody).digest("hex");
        record("same-old-catalog-response-body-finished", { status: browserResponse.status(), connectionIds: original.connectionIds, bodySha256, disposition: "finished", sameHeldRequest: true });
        return { kind: "finished", status: browserResponse.status(), bodySha256 };
      });
      delivered(await Promise.race([completion, failure]));
    } catch (error) {
      if (!claimed) { failReached(error); await route.abort("failed").catch(() => {}); return; }
      // A retired read is accepted only through the actual same-request public
      // failure fact. This catch never manufactures cancellation with abort().
      observeFailure(route.request()); delivered(await failure);
    }
  };
  await page.route(pattern, intercept);
  try {
    await sourceActionUI(page, fixture, first, "Activate source", "activate", info);
    const original = await held;
    expect(original.status).toBe(200); expect(original.connectionIds).toEqual([first.id]);
    const before = await nativeSourceSnapshot(page, fixture, info);
    expect(before.generation).toBe(1); expect(before.canAdmin).toBe(true);
    expect(before.bindings.length).toBeGreaterThan(0);
    expect(before.bindings.every(binding => binding.connectionId === first.id)).toBe(true);
    await expect(sourceCard(page, first).getByText("Active", { exact: true })).toBeVisible();
    const create = page.getByRole("button", { name: "Create prepared connection", exact: true });
    await expect(create).toBeEnabled();
    await sourceConnections(page); await chooseSource(page, "Approved profile", "Client flat station observations");
    const reply = page.waitForResponse(response => response.url().endsWith(fixture.root + "/connections") && response.request().method() === "POST");
    await create.click(); const response = await reply;
    expect(response.status()).toBe(201); const flat = sourceConnectionSchema.parse(await response.json());
    expect(flat.profileId).toBe("browser-connector-flat"); expect(flat.workspaceId).toBe(fixture.workspace.id);
    record("second-create-native-201-delivered", { status: response.status(), connectionIds: [flat.id] });
    const current = await nativeRead(page, fixture.root + "/connections", info);
    expect(current.response.status()).toBe(200); const currentCatalog = sourceCatalogSchema.parse(current.body);
    expect(currentCatalog.connections.map(connection => connection.id).sort()).toEqual([first.id, flat.id].sort());
    record("independent-current-catalog-proves-second-connection", { status: current.response.status(), connectionIds: currentCatalog.connections.map(connection => connection.id) });
    const after = await nativeSourceSnapshot(page, fixture, info);
    expect(after.generation).toBe(before.generation); expect(after.canAdmin).toBe(true);
    const owners = (view: typeof before) => view.bindings.map(binding => ({ capability: binding.capability, airline: binding.airline, station: binding.station, connectionId: binding.connectionId, namespace: binding.namespace, installation: binding.installation, configurationVersion: binding.configurationVersion, configurationFingerprint: binding.configurationFingerprint, mappingVersion: binding.mappingVersion, policyVersion: binding.policyVersion }));
    expect(owners(after)).toEqual(owners(before));
    expect(posts.filter(path => path.endsWith("/runs"))).toEqual([]);
    expect(posts.filter(path => path === fixture.root + "/connections")).toHaveLength(2);
    for (const port of [4372, 4374, 4378]) expect((await providerInspection(page, port)).effects).toEqual([]);
    expect((await inventoryInspection(page)).effects).toEqual([]);
    expect(released).toBe(false);
    await expect(page.getByRole("status").filter({ hasText: "Source preparation result" })).toContainText("Prepared Client flat station observations. No source ownership changed.");
    record("current-authority-and-effect-prerequisites-proven-old-catalog-still-held");

    // The changed-behavior assertion follows real Native admission, exact current
    // catalog identity and unchanged current ownership. Holding this older read
    // must not serialize a confirmed new preparation behind stale observations.
    await expect(sourceCard(page, flat)).toBeVisible();
    await expect(create).toBeEnabled();
    record("second-card-visible-and-create-settled-before-old-release", { connectionIds: [flat.id] });
    releaseOlder(); const late = await delivery;
    if (late.kind === "finished") { expect(late.status).toBe(200); expect(late.bodySha256).toBe(original.bodySha256); }
    else expect(late.errorText).not.toBe("");
    record("old-catalog-terminal-disposition-observed", { disposition: late.kind, sameHeldRequest: true, ...(late.kind === "failed" ? { requestFailure: late.errorText } : { status: late.status, bodySha256: late.bodySha256 }) });
    await expect(sourceCard(page, flat)).toBeVisible();
    await expect(create).toBeEnabled();
    const final = await nativeRead(page, fixture.root + "/connections", info);
    expect(final.response.status()).toBe(200);
    expect(sourceCatalogSchema.parse(final.body).connections.map(connection => connection.id).sort()).toEqual([first.id, flat.id].sort());
    await expect(sourceCard(page, flat)).toBeVisible();
    await expect(create).toBeEnabled();
    await expect(page.getByText("Current", { exact: true })).toBeVisible();
    record("late-old-catalog-cannot-remove-new-connection-after-final-native-read", { connectionIds: [flat.id] });
  } finally {
    releaseOlder(); await page.unroute(pattern, intercept); page.off("request", observe);
    page.off("requestfailed", observeFailure);
    record("owned-catalog-interceptor-removed");
    await info.attach("source-create-causal-safe-order", { body: JSON.stringify({ released, claimed, events, catalogRequestEntries: reads, postPaths: posts }), contentType: "application/json" });
  }
});

import { sourceCatalogSchema, sourceSnapshotSchema } from "@airline/contracts";

test("P09-04 confirmed ingestion control settles independently of an older observation read", async ({ page }, info) => {
  const fixture = await nativeSourcesBrowserFixture(page); await openSources(page, fixture);
  await inventoryInspection(page, { publication: { publicationId: "held-health-initial", coverage: "complete", inventory: [{ key: "held-health-flight", category: "flight", carrier: "LAB", airport: "JFK", origin: "JFK", destination: "BOS", flightNo: "401", businessDate: "2026-10-07", stand: "H1" }] } });
  const flat = await synchronized(page, fixture, "Client flat station observations", info, true);
  await sourceConnections(page); const card = sourceCard(page, flat);
  await card.getByRole("tab", { name: "Maintenance", exact: true }).click();
  await sourceActionUI(page, fixture, flat, "Pause ingestion", "pause", info);
  await expect(card.getByRole("button", { name: "Resume ingestion", exact: true })).toBeEnabled();
  const before = await nativeSourceSnapshot(page, fixture, info);
  const bindingOwners = (snapshot: typeof before) => snapshot.bindings.map(binding => ({ capability: binding.capability, airline: binding.airline, station: binding.station, connectionId: binding.connectionId, namespace: binding.namespace, installation: binding.installation, configurationVersion: binding.configurationVersion, configurationFingerprint: binding.configurationFingerprint, mappingVersion: binding.mappingVersion, policyVersion: binding.policyVersion }));
  const observationFacts = (snapshot: typeof before) => ({ sourceHealth: snapshot.sourceHealth, ready: snapshot.ready, ingestionPaused: snapshot.ingestionPaused, dispatchPaused: snapshot.dispatchPaused, bindings: snapshot.bindings.map(binding => ({ capability: binding.capability, airline: binding.airline, station: binding.station, connectionId: binding.connectionId, ready: binding.ready, available: binding.available, dispatchPaused: binding.dispatchPaused, health: binding.health, freshness: binding.freshness })) });
  const observations: { phase: string; facts: ReturnType<typeof observationFacts> }[] = [{ phase: "before-held-read", facts: observationFacts(before) }];
  expect(before.canAdmin).toBe(true); expect(before.generation).toBe(1);
  expect((await nativeSourceConnection(page, fixture, flat.id, info)).ingestionPaused).toBe(true);
  type BrowserRequest = import("@playwright/test").Request;
  type TerminalDisposition = { event: "requestfinished"; observedAt: string } | { event: "requestfailed"; observedAt: string; errorText: string | null };
  const dispositions = new Map<BrowserRequest, TerminalDisposition>();
  const awaitingTerminal = new Map<BrowserRequest, (value: TerminalDisposition) => void>();
  const recordTerminal = (request: BrowserRequest, value: TerminalDisposition) => { dispositions.set(request, value); awaitingTerminal.get(request)?.(value); awaitingTerminal.delete(request); };
  const requestFinished = (request: BrowserRequest) => recordTerminal(request, { event: "requestfinished", observedAt: new Date().toISOString() });
  const requestFailed = (request: BrowserRequest) => recordTerminal(request, { event: "requestfailed", observedAt: new Date().toISOString(), errorText: request.failure()?.errorText ?? null });
  const requestTerminal = (request: BrowserRequest): Promise<TerminalDisposition> => { const observed = dispositions.get(request); return observed ? Promise.resolve(observed) : new Promise(resolve => { awaitingTerminal.set(request, resolve); }); };
  page.on("requestfinished", requestFinished); page.on("requestfailed", requestFailed);
  try {
    const catalogBarrier = await holdSourceReply(page, fixture.root + "/connections", info);
    const snapshotBarrier = await holdSourceReply(page, fixture.root + "/snapshot", info);
    const failures: unknown[] = [];
    const check = async (work: () => Promise<void>) => { try { await work(); } catch (failure) { failures.push(failure); } };
    try {
      await card.getByRole("tab", { name: "Overview", exact: true }).click();
      await sourceActionUI(page, fixture, flat, "Test source", "test", info);
      const [oldCatalog, oldSnapshot] = await Promise.all([catalogBarrier.started, snapshotBarrier.started]);
      expect(oldCatalog.request.method()).toBe("GET"); expect(oldSnapshot.request.method()).toBe("GET");
      expect(new URL(oldCatalog.request.url()).pathname).toBe(fixture.root + "/connections");
      expect(new URL(oldSnapshot.request.url()).pathname).toBe(fixture.root + "/snapshot");
      expect(oldCatalog.status).toBe(200); expect(oldSnapshot.status).toBe(200);
      const catalog = sourceCatalogSchema.parse(oldCatalog.payload), snapshot = sourceSnapshotSchema.parse(oldSnapshot.payload);
      const heldConnection = catalog.connections.find(connection => connection.id === flat.id);
      expect(heldConnection?.ingestionPaused).toBe(true);
      expect(snapshot).toMatchObject({ generation: before.generation, canAdmin: true });
      expect(bindingOwners(snapshot)).toEqual(bindingOwners(before)); expect(snapshot.cursor.viewId).toBe(before.cursor.viewId);
    observations.push({ phase: "held-native-read", facts: observationFacts(snapshot) });
      await inventoryInspection(page, { available: false });
      await card.getByRole("tab", { name: "Maintenance", exact: true }).click();
      const resumed = sourceConnectionSchema.parse(await sourceActionUI(page, fixture, flat, "Resume ingestion", "pause", info));
      expect(resumed).toMatchObject({ id: flat.id, workspaceId: flat.workspaceId, ingestionPaused: false });
      await expect.poll(async () => (await nativeSourceSnapshot(page, fixture)).sourceHealth.state).toBe("failed");
      const current = await nativeSourceSnapshot(page, fixture, info);
      expect(current).toMatchObject({ generation: before.generation, canAdmin: true }); expect(bindingOwners(current)).toEqual(bindingOwners(before)); expect(current.cursor.viewId).toBe(before.cursor.viewId);
    observations.push({ phase: "after-confirmed-resume", facts: observationFacts(current) });
      expect((await nativeSourceConnection(page, fixture, flat.id, info)).ingestionPaused).toBe(false);
      await expect(card.getByText("Ingestion resume confirmed.", { exact: true })).toBeVisible();
      await check(async () => { await expect(card.getByRole("button", { name: "Pause ingestion", exact: true })).toBeEnabled(); });
      await check(async () => { await expect(card.getByRole("button", { name: "Pause ingestion", exact: true })).not.toHaveAttribute("aria-busy", "true"); });
    } finally { catalogBarrier.release(); snapshotBarrier.release(); }
    const [oldCatalog, oldSnapshot] = await Promise.all([catalogBarrier.started, snapshotBarrier.started]);
    const terminal = async (held: typeof oldCatalog, resource: string) => {
      const disposition = await requestTerminal(held.request);
      if (disposition.event === "requestfailed") return { resource, kind: "same-request-failed", ...disposition };
      const response = await held.request.response();
      if (!response) throw new Error("The finished held request has no browser response.");
      expect(await response.finished()).toBeNull();
      expect(response.request()).toBe(held.request); expect(response.status()).toBe(200); expect(await response.text()).toBe(held.raw);
      return { resource, kind: "same-request-body-finished", status: response.status(), ...disposition };
    };
    const terminals = await Promise.all([terminal(oldCatalog, "connections"), terminal(oldSnapshot, "snapshot")]);
    const final = await nativeSourceSnapshot(page, fixture, info), connection = await nativeSourceConnection(page, fixture, flat.id, info);
    expect(final).toMatchObject({ generation: before.generation, canAdmin: true }); expect(bindingOwners(final)).toEqual(bindingOwners(before)); expect(final.cursor.viewId).toBe(before.cursor.viewId);
    observations.push({ phase: "after-same-request-terminal", facts: observationFacts(final) }); expect(connection.ingestionPaused).toBe(false);
    await check(async () => { await expect(card.getByRole("button", { name: "Pause ingestion", exact: true })).toBeEnabled(); });
    await check(async () => { await expect(card.getByRole("button", { name: "Pause ingestion", exact: true })).not.toHaveAttribute("aria-busy", "true"); });
    expect((await inventoryInspection(page)).effects).toEqual([]);
    await info.attach("confirmed-ingestion-held-read-safe-result", { body: JSON.stringify({ terminals, generation: final.generation, canAdmin: final.canAdmin, ingestionPaused: connection.ingestionPaused, behavioralFailures: failures.length, providerEffects: 0, observations }), contentType: "application/json" });
    if (failures.length) throw new AggregateError(failures, "A confirmed ingestion control depended on an older observation read or installed its older state.");
  } finally { page.off("requestfinished", requestFinished); page.off("requestfailed", requestFailed); }
});
