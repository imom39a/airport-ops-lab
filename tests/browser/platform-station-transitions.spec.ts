import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { stationBoardEnvelopeSchema, sourceConnectionSchema, productAdministrationWorkspaceSchema, sourceSnapshotSchema } from "@airline/contracts";
import { nativeHomeFixture, currentNativeRun, chooseOwned, nativePlatform, nativeOperating } from "./support/product-home.js";
import { holdSourceReply, providerInspection, recordSourceBrowserHTTP, nativeRead, nativeSave } from "./support/product-sources.js";

async function stationFixture(page: Page) {
  const fixture = await nativeHomeFixture(page, "station-operations");
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, stationBoard: { enabled: true, available: true }, gate: { enabled: true, available: true } }));
  return fixture;
}

test("P18-04 Native Station supersedes an old returned query and preserves applied station attribution, repeated-hour UTC and zero variance", async ({ page }, info) => {
  info.annotations.push({ type: "baseline-story", description: "browser:station-board.spec.ts:522:single; browser:station-board.spec.ts:1231:single; browser:station-board.spec.ts:1278:single" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const flushHTTP = await recordSourceBrowserHTTP(page, info), held: Awaited<ReturnType<typeof holdSourceReply>>[] = [], facts: unknown[] = [];
  try {
    const fixture = await stationFixture(page);
    const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
    await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, lab: { enabled: true, available: true } }));
    // The paused preset still settles work already due at its initial instant.
    // Establish that public boundary before measuring any Station interaction.
    await expect.poll(async () => {
      const reply = await page.request.get(`${nativeOperating}/lab/runs/${fixture.run.runId}/export`);
      expect(reply.status()).toBe(200);
      const exported = await reply.json();
      const time = Date.parse(exported.finalSnapshot.clock.simulationTime);
      return exported.pendingWork.filter((work: { status: string; timeBasis: string; dueTime: string }) => work.status === "pending" && work.timeBasis === "simulation" && Date.parse(work.dueTime) <= time).length;
    }).toBe(0);
    const before = await currentNativeRun(page, fixture.run.runId);
    const providerBefore = await providerInspection(page, Number(process.env.OPS_E2E_PROVIDER_PORT ?? 4372));
    const boardPath = `/api/v1/app/workspaces/${fixture.workspace.id}/station-board`;
    const boardReplies = page.waitForResponse(response => new URL(response.url()).pathname === boardPath);
    await page.goto(`/app/workspaces/${fixture.workspace.id}/station-board`);
    await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
    const initial = stationBoardEnvelopeSchema.parse(await (await boardReplies).json());
    expect(initial).toMatchObject({ sourceMode: "emulator", runId: before.runId, query: { station: "JFK", date: "2026-10-04" } });
    await page.getByRole("button", { name: "LAB102", exact: true }).click();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Open Gate", exact: true })).toBeEnabled();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Open Lobby", exact: true })).toBeEnabled();
    await page.keyboard.press("Escape");
    const old = await holdSourceReply(page, boardPath + "?*", info); held.push(old);
    await page.getByRole("button", { name: "Refresh board", exact: true }).click();
    const captured = await old.started; expect(captured.status).toBe(200);
    const oldBoard = stationBoardEnvelopeSchema.parse(captured.payload); expect(oldBoard.query.date).toBe("2026-10-04");
    await page.getByLabel("Station date", { exact: true }).fill("2026-11-01");
    // Deliberate new submission must supersede the old read without waiting for its caller release.
    const submit = page.getByRole("button", { name: "Get flights", exact: true }); await expect(submit).toBeEnabled();
    const newerReply = page.waitForResponse(response => new URL(response.url()).pathname === boardPath && new URL(response.url()).searchParams.get("date") === "2026-11-01");
    await submit.click();
    await expect.poll(() => captured.request.failure()?.errorText ?? null, { message: "A newer submitted Station query cancels the returned old board before caller release." }).toBe("net::ERR_ABORTED");
    const newerResponse = await newerReply; expect(newerResponse.status()).toBe(200); const newer = stationBoardEnvelopeSchema.parse(await newerResponse.json());
    await expect(page.getByRole("button", { name: "LAB621", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "LAB102", exact: true })).toHaveCount(0); old.release();
    await expect(page.getByRole("region", { name: "Station source context", exact: true })).toContainText("Scheduled station date 2026-11-01");
    await expect(page.getByLabel("Station date", { exact: true })).toHaveValue("2026-11-01");
    await expect(page.getByRole("button", { name: "LAB102", exact: true })).toHaveCount(0);
    for (const [id, label, instant, offset] of [
      ["leg-621-20261101", "LAB621", "2026-11-01T05:30:00Z", "GMT-4"],
      ["leg-622-20261101", "LAB622", "2026-11-01T06:30:00Z", "GMT-5"],
    ] as const) {
      const movement = newer.rows.find(row => row.reference.externalId === id)!; expect(movement).toBeTruthy();
      expect(movement.movement).toMatchObject({ scheduled: instant, estimated: instant, varianceMinutes: 0, varianceBasis: "estimated" });
      const row = page.getByRole("table", { name: "Departures", exact: true }).getByRole("row").filter({ has: page.getByRole("button", { name: label, exact: true }) });
      await expect(row.locator("time").first()).toHaveAttribute("datetime", instant);
      await expect(row.locator("time").first()).toContainText("01:30"); await expect(row.locator("time").first()).toContainText(offset);
      await expect(row).toContainText("No variance"); await expect(row).toContainText("Estimated"); await expect(row).not.toContainText("min early"); await expect(row).not.toContainText("min late");
    }
    await page.getByRole("button", { name: "Today", exact: true }).click();
    await expect(page.getByLabel("Station date", { exact: true })).toHaveValue("2026-10-04");
    await page.getByRole("button", { name: "Next day", exact: true }).click(); await expect(page.getByLabel("Station date", { exact: true })).toHaveValue("2026-10-05");
    await expect(page.getByRole("table", { name: "Arrivals", exact: true }).getByRole("button", { name: "LAB613", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Previous day", exact: true }).click(); await expect(page.getByLabel("Station date", { exact: true })).toHaveValue("2026-10-04");
    await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
    await chooseOwned(page, "Station", "BOS");
    const appliedStation = await holdSourceReply(page, boardPath + "?*", info); held.push(appliedStation);
    await submit.click(); const pending = await appliedStation.started; expect(pending.status).toBe(200);
    const bos = stationBoardEnvelopeSchema.parse(pending.payload); expect(bos.query.station).toBe("BOS");
    const sourceContext = page.getByRole("region", { name: "Station source context", exact: true });
    await expect(sourceContext).toContainText("JFK · Scheduled station date 2026-10-04"); await expect(sourceContext).not.toContainText("BOS · Scheduled station date");
    await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeDisabled();
    await expect(page.getByRole("table", { name: "Arrivals", exact: true }).getByRole("button", { name: "LAB610", exact: true })).toBeDisabled();
    await expect(page.getByRole("dialog")).toHaveCount(0); appliedStation.release();
    await expect(sourceContext).toContainText("BOS · Scheduled station date 2026-10-04");
    await page.getByRole("table", { name: "Departures", exact: true }).getByRole("button", { name: "LAB610", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "LAB610 · Flight details", exact: true }); await expect(dialog).toContainText("BOS → JFK");
    await expect(dialog.getByRole("button", { name: "Open Gate", exact: true })).toBeEnabled(); await expect(dialog.getByRole("button", { name: "Open Lobby", exact: true })).toBeEnabled();
    const after = await currentNativeRun(page, before.runId), providerAfter = await providerInspection(page, Number(process.env.OPS_E2E_PROVIDER_PORT ?? 4372));
    expect(after).toEqual(before); expect(providerAfter.effects).toEqual(providerBefore.effects); expect(providerAfter.operations).toEqual(providerBefore.operations);
    facts.push({ initial, oldBoard, oldRequestFailure: captured.request.failure(), newer, bos, before, after, providerBefore, providerAfter });
    await page.screenshot({ path: info.outputPath("native-station-query-times-attribution.png"), fullPage: true });
  } finally { for (const barrier of held) barrier.release(); await info.attach("native-station-query-time-attribution", { body: JSON.stringify(facts), contentType: "application/json" }); await page.close(); await flushHTTP(); }
});

async function connectedStationFixture(page: Page, info: TestInfo, profileId = "browser-connector-controlled") {
  const retained = await stationFixture(page), configuration = JSON.parse(await readFile(retained.configurationPath, "utf8"));
  await writeFile(retained.configurationPath, JSON.stringify({ ...configuration, sources: { available: true, enabled: true } }));
  await page.goto(`/app/workspaces/${retained.workspace.id}/station-board`);
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
  const before = await currentNativeRun(page, retained.run.runId);
  const created = await page.request.post(`${nativePlatform}/tenants/${retained.tenant.id}/workspaces`, { headers: retained.headers, data: { name: "Native Station transition source", mode: "connected", airlines: ["LAB"], stations: ["JFK", "BOS"] } });
  expect(created.status()).toBe(201); const workspace = productAdministrationWorkspaceSchema.parse(await created.json());
  const source = { workspace, tenant: retained.tenant, root: `${nativePlatform}/workspaces/${workspace.id}`, headers: retained.headers, actorId: retained.actorId, configurationPath: retained.configurationPath };
  const grant = { actorId: source.actorId, role: "administrator", airlines: ["LAB"], stations: ["JFK", "BOS"], capabilities: ["flight.read", "flight.setGate", "operation.lookup", "passenger.read"] };
  expect((await nativeSave(page, source, source.root + "/grants", grant, info)).response.status()).toBe(201);
  const activeReply = await nativeSave(page, source, source.root + "/connections", { profileId }, info); expect(activeReply.response.status()).toBe(201); const active = sourceConnectionSchema.parse(activeReply.body);
  expect((await nativeSave(page, source, source.root + "/connections/" + active.id + "/sync", {}, info)).response.status()).toBe(200);
  expect((await nativeSave(page, source, source.root + "/connections/" + active.id + "/activate", {}, info)).response.status()).toBe(200);
  const candidateReply = await nativeSave(page, source, source.root + "/connections", { profileId: "browser-connector-flat" }, info); expect(candidateReply.response.status()).toBe(201); const candidate = sourceConnectionSchema.parse(candidateReply.body);
  expect((await nativeSave(page, source, source.root + "/connections/" + candidate.id + "/sync", {}, info)).response.status()).toBe(200);
  const boardPath = `/api/v1/app/workspaces/${workspace.id}/station-board`;
  const open = async (flight = profileId === "browser-station" ? "LAB811" : "LAB821") => { await page.goto(`/app/workspaces/${workspace.id}/station-board`); await expect(page.getByRole("heading", { name: "Station Board", level: 1, exact: true })).toBeVisible(); await expect(page.getByRole("button", { name: "Get flights", exact: true })).toBeEnabled(); await page.getByLabel("Station date", { exact: true }).fill("2026-10-04"); await page.getByRole("button", { name: "Get flights", exact: true }).click(); await expect(page.getByRole("button", { name: flight, exact: true })).toBeVisible(); };
  const activate = async (connection = candidate) => {
    expect((await nativeSave(page, source, `${source.root}/connections/${connection.id}/sync`, {}, info)).response.status()).toBe(200);
    const comparison = await nativeRead(page, `${source.root}/connections/${connection.id}/comparison`, info); expect(comparison.response.status()).toBe(200);
    const transferred = await nativeSave(page, source, `${source.root}/connections/${connection.id}/activate`, { capabilities: ["flight.read"], replace: true, reviewFingerprint: comparison.body.reviewFingerprint }, info); expect(transferred.response.status()).toBe(200); return transferred.body;
  };
  return { retained, before, source, grant, active, candidate, boardPath, open, activate };
}

test("P18-05 Native Station rejects held board and detail bytes under unobserved current authority changes and deliberately recovers a permitted airport without a run", async ({ page }, info) => {
  info.annotations.push({ type: "baseline-story", description: "browser:station-board.spec.ts:570:single; browser:station-board.spec.ts:1364:access; browser:station-board.spec.ts:1419:access" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const flushHTTP = await recordSourceBrowserHTTP(page, info), held: Awaited<ReturnType<typeof holdSourceReply>>[] = [], facts: unknown[] = [];
  try {
    const fixture = await connectedStationFixture(page, info, "browser-station"), { source, boardPath, grant } = fixture;
    await fixture.open();
    await expect(page.getByRole("button", { name: "LAB811", exact: true })).toBeVisible();
    const requests: string[] = [], registrations: string[] = [];
    page.on("request", request => { if (new URL(request.url()).pathname === boardPath) requests.push(request.url()); if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/workstations")) registrations.push(request.url()); });
    const board = await holdSourceReply(page, boardPath + "?*", info); held.push(board);
    await page.getByRole("button", { name: "Refresh board", exact: true }).click(); const captured = await board.started; expect(captured.status).toBe(200); const original = stationBoardEnvelopeSchema.parse(captured.payload); expect(original.runId).toBeUndefined();
    const count = requests.length;
    const withdrawn = await nativeSave(page, source, source.root + "/grants", { ...grant, capabilities: [] }, info); expect(withdrawn.response.status()).toBe(201);
    const forbidden = await nativeRead(page, boardPath + "?station=JFK&date=2026-10-04", info); expect(forbidden.response.status()).toBe(403);
    // No Refresh access or Refresh board occurs between the independent change and caller release.
    board.release(); await expect(page.getByRole("button", { name: "LAB811", exact: true })).toHaveCount(0); await expect(page.getByRole("table", { name: "Departures", exact: true })).toHaveCount(0); expect(requests).toHaveLength(count);
    facts.push({ phase: "No-refresh board withdrawal", original, currentStatus: forbidden.response.status(), browserBoards: [...requests] });
    expect((await nativeSave(page, source, source.root + "/grants", grant, info)).response.status()).toBe(201); await fixture.open();
    await chooseOwned(page, "Station", "BOS");
    const narrowed = await nativeSave(page, source, source.root + "/grants", { ...grant, stations: ["JFK"] }, info); expect(narrowed.response.status()).toBe(201);
    const deniedPending = page.waitForResponse(response => new URL(response.url()).pathname === boardPath && new URL(response.url()).searchParams.get("station") === "BOS");
    await page.getByRole("button", { name: "Get flights", exact: true }).click(); const denied = await deniedPending; expect(denied.status()).toBe(403);
    await expect(page.getByRole("status").filter({ hasText: "Station data could not be updated" })).toBeVisible();
    await expect(page.getByRole("button", { name: "LAB811", exact: true })).toHaveCount(0); await expect(page.getByRole("heading", { name: "Station Board", level: 1, exact: true })).toBeVisible();
    await chooseOwned(page, "Station", "JFK"); await page.getByLabel("Station date", { exact: true }).fill("2026-10-04");
    const recoveredPending = page.waitForResponse(response => new URL(response.url()).pathname === boardPath && new URL(response.url()).searchParams.get("station") === "JFK");
    await page.getByRole("button", { name: "Get flights", exact: true }).click(); const recoveredResponse = await recoveredPending; expect(recoveredResponse.status()).toBe(200); const recovered = stationBoardEnvelopeSchema.parse(await recoveredResponse.json());
    expect(recovered).toMatchObject({ sourceMode: "connected", clock: { basis: "service" }, query: { station: "JFK" } }); expect(recovered.runId).toBeUndefined();
    await expect(page.getByRole("button", { name: "LAB811", exact: true })).toBeVisible(); await expect(page.getByRole("combobox", { name: "Emulator run", exact: true })).toHaveCount(0); await expect(page.getByRole("button", { name: "Return to Home", exact: true })).toHaveCount(0);
    expect((await nativeSave(page, source, source.root + "/grants", grant, info)).response.status()).toBe(201); await fixture.open();
    const detail = await holdSourceReply(page, boardPath + "/flights/*?*", info); held.push(detail);
    await page.getByRole("button", { name: "LAB811", exact: true }).click(); const oldDetail = await detail.started; expect(oldDetail.status).toBe(200); const beforeDetailCount = requests.length;
    expect((await nativeSave(page, source, source.root + "/grants", { ...grant, capabilities: ["flight.read"] }, info)).response.status()).toBe(201);
    // Settle the actual post-await current-authority read before the independent polling cadence can supersede this detail request.
    const detailWitness = await holdSourceReply(page, boardPath + "/context?*", info); held.push(detailWitness);
    detail.release(); const rejectedDetailWitness = await detailWitness.started;
    expect(rejectedDetailWitness.status).toBe(409); expect(rejectedDetailWitness.payload).toMatchObject({ error: { code: "VIEW_SCOPE_CHANGED" } });
    detailWitness.release(); await expect(page.getByRole("status").filter({ hasText: "Station data could not be updated" })).toContainText("source or authorized view changed");
    await expect(page.getByRole("dialog")).toHaveCount(0); await expect(page.getByRole("button", { name: "LAB811", exact: true })).toHaveCount(0); expect(requests).toHaveLength(beforeDetailCount);
    const after = await currentNativeRun(page, fixture.before.runId); expect(after).toEqual(fixture.before); expect(registrations).toEqual([]);
    const controlled = await providerInspection(page, Number(process.env.OPS_E2E_STATION_PROVIDER_PORT ?? 4375)); expect(controlled.effects).toEqual([]);
    facts.push({ phase: "Denied airport deliberate correction and no-refresh detail", deniedStatus: denied.status(), recovered, oldDetail: oldDetail.payload, rejectedDetailWitness: rejectedDetailWitness.payload, browserBoards: requests, registrations, before: fixture.before, after, controlled });
    // The frozen unknown-zone branch uses the declared source profile, never the browser zone or a synthetic fallback.
    expect((await nativeSave(page, source, source.root + "/grants", grant, info)).response.status()).toBe(201);
    const unknownConnectionReply = await nativeSave(page, source, source.root + "/connections", { profileId: "browser-station-unknown-zone" }, info); expect(unknownConnectionReply.response.status()).toBe(201);
    const unknownConnection = sourceConnectionSchema.parse(unknownConnectionReply.body), unknownActivation = await fixture.activate(unknownConnection);
    const unknownPending = page.waitForResponse(response => new URL(response.url()).pathname === boardPath && response.request().method() === "GET");
    await page.goto(`/app/workspaces/${source.workspace.id}/station-board`);
    const unknownResponse = await unknownPending; expect(unknownResponse.status()).toBe(200); const unknown = stationBoardEnvelopeSchema.parse(await unknownResponse.json());
    expect(unknown).toMatchObject({ sourceMode: "connected", station: { code: "JFK", timeZone: null }, clock: { basis: "service" }, coverage: { state: "unknown" } }); expect(unknown.runId).toBeUndefined();
    expect(unknown.rows.some(row => row.reference.externalId === "station-client-811" && row.source.namespace === "station-unknown-zone")).toBe(true);
    await expect(page.getByRole("table", { name: "Departures", exact: true })).toContainText("LAB811");
    const unknownContext = page.getByRole("region", { name: "Station source context", exact: true }); await expect(unknownContext).toContainText("Station time zone unavailable"); await expect(unknownContext).toContainText("Unknown source coverage");
    await expect(page.getByLabel("Station date", { exact: true })).toBeDisabled();
    await chooseOwned(page, "Direction", "Departures");
    const directionPending = page.waitForResponse(response => new URL(response.url()).pathname === boardPath && new URL(response.url()).searchParams.get("direction") === "departures");
    await page.getByRole("button", { name: "Get flights", exact: true }).click(); const directionResponse = await directionPending; expect(directionResponse.status()).toBe(200); const directionBoard = stationBoardEnvelopeSchema.parse(await directionResponse.json());
    expect(directionBoard.query.direction).toBe("departures"); expect(directionBoard.station.timeZone).toBeNull(); expect(directionBoard.rows.every(row => row.direction === "departures")).toBe(true);
    await expect(page.getByRole("table", { name: "Arrivals", exact: true })).toHaveCount(0);
    await page.getByRole("table", { name: "Departures", exact: true }).getByRole("button", { name: "LAB811", exact: true }).click();
    const unknownDetail = page.getByRole("dialog", { name: "LAB811 · Flight details", exact: true }); await expect(unknownDetail).toContainText("station-client-811"); await expect(unknownDetail.getByRole("button", { name: /Open Gate|Open Lobby/ })).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "Emulator run", exact: true })).toHaveCount(0); await expect(page.getByRole("button", { name: "Return to Home", exact: true })).toHaveCount(0);
    const afterUnknown = await currentNativeRun(page, fixture.before.runId), unknownProvider = await providerInspection(page, Number(process.env.OPS_E2E_STATION_PROVIDER_PORT ?? 4375)); expect(afterUnknown).toEqual(fixture.before); expect(unknownProvider.effects).toEqual([]); expect(registrations).toEqual([]);
    facts.push({ phase: "Declared unknown-zone date refusal and explicit direction", unknownActivation, unknown, directionBoard, retainedBefore: fixture.before, retainedAfter: afterUnknown, registrations, provider: unknownProvider });
  } finally { for (const barrier of held) barrier.release(); await info.attach("native-station-unobserved-authority", { body: JSON.stringify(facts), contentType: "application/json" }); await page.close(); await flushHTTP(); }
});

test("P18-06 Native Station rejects complete old source pages and board replies across reviewed cutover, then receives weak polling and failed coverage without altering its retained emulator", async ({ page }, info) => {
  info.annotations.push({ type: "baseline-story", description: "browser:station-board.spec.ts:629:single; browser:station-board.spec.ts:830:single; browser:station-board.spec.ts:1364:source; browser:station-connected.spec.ts:92:single; browser:station-connected.spec.ts:173:single" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const flushHTTP = await recordSourceBrowserHTTP(page, info), held: Awaited<ReturnType<typeof holdSourceReply>>[] = [], facts: unknown[] = [];
  try {
    const fixture = await connectedStationFixture(page, info), { source, boardPath } = fixture;
    const connectorPort = Number(process.env.OPS_E2E_CONNECTOR_PROVIDER_PORT ?? 4378), inventoryPort = Number(process.env.OPS_E2E_INVENTORY_PROVIDER_PORT ?? 4377);
    const controlledBefore = await providerInspection(page, connectorPort), outbound = controlledBefore.records.find((record: { externalId: string }) => record.externalId === "client-controlled-out"); expect(outbound).toBeTruthy();
    for (let index = 0; index < 9; index++) await providerInspection(page, connectorPort, { record: { ...outbound, externalId: `native-station-page-${index}`, revision: 1, data: { ...outbound.data, flightNumber: String(830 + index), displayFlight: `LAB${830 + index}` } } });
    expect((await nativeSave(page, source, `${source.root}/connections/${fixture.active.id}/sync`, {}, info)).response.status()).toBe(200);
    const requests: string[] = [], writes: string[] = [];
    page.on("request", request => { const path = new URL(request.url()).pathname; if (path === boardPath) requests.push(request.url()); if (request.method() === "POST" && (path.endsWith("/workstations") || path.endsWith("/commands") || path === nativeOperating + "/runs")) writes.push(path); });
    await fixture.open(); await chooseOwned(page, "Page size", "5 flights"); await page.getByRole("button", { name: "Get flights", exact: true }).click();
    await expect(page.getByText("5 of 11 movements loaded · More pages remain", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Load more flights", exact: true }).click(); await expect(page.getByText("10 of 11 movements loaded · More pages remain", { exact: true })).toBeVisible();
    const cursor = await holdSourceReply(page, boardPath + "?*cursor=*", info); held.push(cursor);
    await page.getByRole("button", { name: "Load more flights", exact: true }).click(); const oldCursor = await cursor.started; expect(oldCursor.status).toBe(200);
    const complete = stationBoardEnvelopeSchema.parse(oldCursor.payload); expect(complete.collection).toMatchObject({ total: 11, complete: true }); expect(complete.rows).toHaveLength(1);
    const beforeCursorCount = requests.length, transfer = await fixture.activate();
    const current = await nativeRead(page, boardPath + "/context?" + new URLSearchParams({ station: "JFK", contextId: complete.contextId }), info); expect(current.response.status()).toBe(409);
    cursor.release(); await expect(page.getByRole("status").filter({ hasText: "Station data could not be updated" })).toContainText("source or authorized view changed");
    await expect(page.getByText("11 of 11 movements loaded · All pages loaded", { exact: true })).toHaveCount(0); await expect(page.getByRole("button", { name: "LAB821", exact: true })).toHaveCount(0); expect(requests).toHaveLength(beforeCursorCount);
    await page.getByRole("button", { name: "Refresh board", exact: true }).click(); await expect(page.getByRole("button", { name: "LAB901", exact: true })).toBeVisible();
    const flatReply = await nativeRead(page, boardPath + "?station=JFK&date=2026-10-04&limit=5", info); expect(flatReply.response.status()).toBe(200); const flatBoard = stationBoardEnvelopeSchema.parse(flatReply.body);
    expect(flatBoard).toMatchObject({ sourceMode: "connected", clock: { basis: "service" }, coverage: { state: "partial" } }); expect(flatBoard.runId).toBeUndefined(); expect(flatBoard.generation).not.toBe(complete.generation);
    expect(flatBoard.rows.every(row => row.reference.runId === undefined && row.source.namespace === "client-flat-account" && row.source.ordering === "none" && row.source.revision === null && row.source.observedAt === null && !row.workflows.gate && !row.workflows.lobby)).toBe(true);
    expect(flatBoard.rows.find(row => row.direction === "arrivals")!.movement.gate).toBeNull();
    await fixture.activate(fixture.active);
    // The eleven restored rows retain their actual identity ordering. Deliberately request all of them before finding the original flight.
    await chooseOwned(page, "Page size", "20 flights");
    const restoredPending = page.waitForResponse(response => new URL(response.url()).pathname === boardPath && new URL(response.url()).searchParams.get("limit") === "20" && !new URL(response.url()).searchParams.has("cursor"));
    await page.getByRole("button", { name: "Get flights", exact: true }).click();
    const restoredResponse = await restoredPending; expect(restoredResponse.status()).toBe(200); const restoredBoard = stationBoardEnvelopeSchema.parse(await restoredResponse.json());
    expect(restoredBoard.collection).toMatchObject({ total: 11, complete: true }); expect(restoredBoard.rows).toHaveLength(11);
    expect(restoredBoard.rows.some(row => row.reference.externalId === "client-controlled-out" && row.source.namespace === "client-controlled-account")).toBe(true);
    await expect(page.getByRole("button", { name: "LAB821", exact: true })).toBeVisible();
    const returned = await holdSourceReply(page, boardPath + "?*", info); held.push(returned);
    await page.getByRole("button", { name: "Refresh board", exact: true }).click(); const oldBoardReply = await returned.started; expect(oldBoardReply.status).toBe(200); const oldBoard = stationBoardEnvelopeSchema.parse(oldBoardReply.payload), beforeBoardCount = requests.length;
    await fixture.activate(); returned.release(); await expect(page.getByRole("status").filter({ hasText: "Station data could not be updated" })).toContainText("source or authorized view changed");
    await expect(page.getByRole("button", { name: "LAB821", exact: true })).toHaveCount(0); expect(requests).toHaveLength(beforeBoardCount);
    await page.getByRole("button", { name: "Refresh board", exact: true }).click(); await expect(page.getByRole("button", { name: "LAB901", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "LAB901", exact: true }).click(); const detail = page.getByRole("dialog", { name: "LAB901 · Flight details", exact: true });
    await expect(detail).toContainText("client-flat-account"); await expect(detail.getByRole("button", { name: /Open Gate|Open Lobby/ })).toHaveCount(0); await page.keyboard.press("Escape");
    const inventoryHeaders = { "X-Control-Key": "independent-inventory-control" }, inventoryBase = `http://127.0.0.1:${inventoryPort}`;
    const inventoryBeforeResponse = await page.request.get(inventoryBase + "/inspection", { headers: inventoryHeaders }); expect(inventoryBeforeResponse.status()).toBe(200); const inventoryBefore = await inventoryBeforeResponse.json();
    const published = { ...inventoryBefore.publication, publicationId: "native-station-later-poll", inventory: inventoryBefore.publication.inventory.map((record: { key: string }) => record.key === "client-flat-out" ? { ...record, stand: "F96" } : record) };
    const update = await page.request.post(inventoryBase + "/control", { headers: inventoryHeaders, data: { publication: published } }); expect(update.status()).toBe(200);
    await page.getByLabel("Station date", { exact: true }).fill("2026-10-07");
    // No Source sync, Station refresh, Get flights or access refresh installs this later publication.
    await expect(page.getByRole("table", { name: "Departures", exact: true })).toContainText("F96"); await expect(page.getByLabel("Station date", { exact: true })).toHaveValue("2026-10-07");
    await expect(page.getByRole("region", { name: "Station source context", exact: true })).toContainText("Scheduled station date 2026-10-04");
    const unavailable = await page.request.post(inventoryBase + "/control", { headers: inventoryHeaders, data: { available: false } }); expect(unavailable.status()).toBe(200);
    const sourceContext = page.getByRole("region", { name: "Station source context", exact: true });
    await expect(sourceContext).toContainText("failed"); await expect(sourceContext).toContainText("Stale observations"); await expect(sourceContext).toContainText("Service clock · Running"); await expect(sourceContext).toContainText("Partial source coverage");
    await expect(page.getByRole("table", { name: "Departures", exact: true })).toContainText("F96"); await expect(page.getByRole("button", { name: "Return to Home", exact: true })).toHaveCount(0); await expect(page.getByRole("combobox", { name: "Emulator run", exact: true })).toHaveCount(0);
    const controlledAfter = await providerInspection(page, connectorPort), inventoryAfterResponse = await page.request.get(inventoryBase + "/inspection", { headers: inventoryHeaders }); expect(inventoryAfterResponse.status()).toBe(200); const inventoryAfter = await inventoryAfterResponse.json();
    expect(controlledAfter.effects).toEqual([]); expect(inventoryAfter.effects).toEqual([]); expect(inventoryAfter.requests.filter((request: { path: string }) => request.path === "/inventory").length).toBeGreaterThan(inventoryBefore.requests.filter((request: { path: string }) => request.path === "/inventory").length);
    expect(inventoryAfter.requests.every((request: { method: string; path: string }) => request.method === "GET" && ["/inventory", "/readiness"].includes(request.path))).toBe(true);
    expect(requests.every(url => !new URL(url).searchParams.has("runId"))).toBe(true); expect(writes).toEqual([]);
    const retainedAfter = await currentNativeRun(page, fixture.before.runId); expect(retainedAfter).toEqual(fixture.before);
    facts.push({ complete, transfer, currentStatus: current.response.status(), flatBoard, oldBoard, providerBefore: controlledBefore, providerAfter: controlledAfter, inventoryBefore, inventoryAfter, retainedBefore: fixture.before, retainedAfter, browserBoards: requests, writes });
  } finally { for (const barrier of held) barrier.release(); await info.attach("native-station-source-pages-polling", { body: JSON.stringify(facts), contentType: "application/json" }); await page.close(); await flushHTTP(); }
});
