import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { openReaderSetup, openGateRegistration } from "./support/native-reader-ui";
import { readFile, writeFile } from "node:fs/promises";
import { FULL_RUN_READ_CAPABILITIES, commandEnvelopeSchema, receiptSchema, snapshotSchema, productModuleAdmissionSchema, stationBoardEnvelopeSchema, stationFlightDetailSchema, operatingWorkstationsSchema, type StationFlightReference } from "@airline/contracts";
import { nativeHomeFixture, currentNativeRun, nativeOperating, nativePlatform, chooseOwned } from "./support/product-home.js";
import { nativeRead, providerInspection, recordSourceBrowserHTTP, holdSourceReply } from "./support/product-sources.js";

async function stationFixture(page: Page) {
  const fixture = await nativeHomeFixture(page, "station-operations");
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, stationBoard: { enabled: true, available: true }, gate: { enabled: true, available: true } }));
  return fixture;
}
async function openStation(page: Page, fixture: Awaited<ReturnType<typeof stationFixture>>) {
  await page.goto(`/app/workspaces/${fixture.workspace.id}/station-board`);
  await expect(page.getByRole("heading", { name: "Station Board", level: 1, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
  await expect(page.getByLabel("Station date", { exact: true })).toHaveValue("2026-10-04");
}
async function exactDetail(page: Page, reference: StationFlightReference, info: TestInfo) {
  const parameters = new URLSearchParams({ station: "JFK", namespace: reference.namespace, contextId: reference.contextId, runId: reference.runId! });
  const result = await nativeRead(page, `/api/v1/app/workspaces/${reference.workspaceId}/station-board/flights/${reference.recordId}?${parameters}`, info);
  expect(result.response.status()).toBe(200);
  const detail = stationFlightDetailSchema.parse(result.body);
  expect(detail.movement.reference).toEqual(reference);
  return detail;
}

test("P18-01 Native Station hands the exact permitted departure to Lobby, Gate and Home while arrivals remain read-only", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const flushHTTP = await recordSourceBrowserHTTP(page, info), facts: unknown[] = [];
  try {
    const fixture = await stationFixture(page), before = await currentNativeRun(page, fixture.run.runId);
    const providerBefore = await providerInspection(page, Number(process.env.OPS_E2E_PROVIDER_PORT ?? 4372));
    expect(providerBefore.effects).toEqual([]);
    const module = await nativeRead(page, `/api/v1/app/workspaces/${fixture.workspace.id}/modules/station-board`, info);
    expect(module.response.status()).toBe(200);
    expect(productModuleAdmissionSchema.parse(module.body).module).toMatchObject({ authorized: true, rollout: true, status: "ready" });
    const query = new URLSearchParams({ runId: before.runId, station: "JFK", mode: "calendar", date: "2026-10-04", direction: "both" });
    const reply = await nativeRead(page, `/api/v1/app/workspaces/${fixture.workspace.id}/station-board?${query}`, info);
    expect(reply.response.status()).toBe(200);
    const board = stationBoardEnvelopeSchema.parse(reply.body);
    const outbound = board.rows.find(row => row.reference.externalId === "leg-102-20261004" && row.direction === "departures")!;
    const inbound = board.rows.find(row => row.reference.externalId === "leg-610-20261004" && row.direction === "arrivals")!;
    const flight = before.state.flights.find(row => row.id === outbound.reference.externalId)!;
    expect(outbound.reference).toMatchObject({ workspaceId: fixture.workspace.id, namespace: `synthetic:${before.runId}`, runId: before.runId, contextId: board.contextId });
    expect(outbound.flight).toMatchObject({ originDate: flight.originDate, departureStation: flight.departureStation, arrivalStation: flight.arrivalStation });
    expect(outbound.workflows).toEqual({ gate: true, lobby: true });
    expect(inbound.workflows).toEqual({ gate: false, lobby: false });
    const inboundDetail = await exactDetail(page, inbound.reference, info), outboundDetail = await exactDetail(page, outbound.reference, info);
    facts.push({ board, inboundDetail, outboundDetail });
    await openStation(page, fixture);
    await page.getByRole("table", { name: "Arrivals", exact: true }).getByRole("button", { name: "LAB610", exact: true }).click();
    const arrivalDialog = page.getByRole("dialog", { name: "LAB610 · Flight details", exact: true });
    await expect(arrivalDialog).toContainText(inbound.reference.recordId);
    await expect(arrivalDialog.getByRole("button", { name: /Open Gate|Open Lobby/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
    const devicesBefore = operatingWorkstationsSchema.parse((await nativeRead(page, `${nativeOperating}/runs/${before.runId}/workstations`, info)).body);
    expect(devicesBefore.workstations).toEqual([]);
    await page.getByRole("table", { name: "Departures", exact: true }).getByRole("button", { name: "LAB102", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "LAB102 · Flight details", exact: true });
    await expect(dialog).toContainText(outbound.reference.recordId);
    await expect(dialog).toContainText(before.runId);
    await expect(dialog.getByRole("button", { name: "Open Lobby", exact: true })).toBeEnabled();
    const lobbyRegistration = page.waitForResponse(response => new URL(response.url()).pathname === `${nativeOperating}/runs/${before.runId}/workstations` && response.request().method() === "POST");
    await dialog.getByRole("button", { name: "Open Lobby", exact: true }).click();
    const registeredLobby = await lobbyRegistration; expect(registeredLobby.status()).toBe(201); expect(registeredLobby.request().postDataJSON()).toEqual({ mode: "lobby", station: "JFK" });
    await expect(page).toHaveURL(`${new URL(page.url()).origin}/app/workspaces/${fixture.workspace.id}/home/flights/${flight.id}/lobby?runId=${before.runId}`);
    await expect(page.getByRole("region", { name: "Flight and reservation context", exact: true })).toContainText(flight.displayFlight);
    await expect(page.getByRole("region", { name: "Flight and reservation context", exact: true })).toContainText(flight.originDate);
    const lobbyDevices = operatingWorkstationsSchema.parse((await nativeRead(page, `${nativeOperating}/runs/${before.runId}/workstations`, info)).body);
    expect(lobbyDevices.workstations.filter(row => row.mode === "lobby")).toHaveLength(1);
    await openStation(page, fixture);
    await page.getByRole("table", { name: "Departures", exact: true }).getByRole("button", { name: "LAB102", exact: true }).click();
    const gateRegistration = page.waitForResponse(response => new URL(response.url()).pathname === `${nativeOperating}/runs/${before.runId}/workstations` && response.request().method() === "POST");
    await page.getByRole("dialog").getByRole("button", { name: "Open Gate", exact: true }).click();
    const registeredGate = await gateRegistration; expect(registeredGate.status()).toBe(201); expect(registeredGate.request().postDataJSON()).toEqual({ mode: "gate", station: "JFK" });
    await expect(page).toHaveURL(`${new URL(page.url()).origin}/app/workspaces/${fixture.workspace.id}/gate/flights/${flight.id}/boarding?runId=${before.runId}`);
    await expect(page.getByRole("region", { name: "Gate context", exact: true })).toContainText(flight.displayFlight);
    await expect(page.getByRole("region", { name: "Gate context", exact: true })).toContainText(new Intl.DateTimeFormat("en-GB",{day:"2-digit",month:"short",year:"numeric",timeZone:"UTC"}).format(new Date(flight.originDate+"T12:00:00Z")));await openGateRegistration(page);await expect(page.getByRole("region", { name: "Gate registration", exact: true })).toContainText(fixture.run.runId.slice(0,8));
    const gateDevices = operatingWorkstationsSchema.parse((await nativeRead(page, `${nativeOperating}/runs/${before.runId}/workstations`, info)).body);
    expect(gateDevices.workstations.filter(row => row.mode === "gate")).toHaveLength(1);
    await openStation(page, fixture);
    await page.getByRole("button", { name: "Return to Home", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Home", level: 1, exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText(before.runId.slice(0, 8));
    const after = await currentNativeRun(page, before.runId), providerAfter = await providerInspection(page, Number(process.env.OPS_E2E_PROVIDER_PORT ?? 4372));
    for (const collection of ["flights", "passengers", "passengerLegs", "boardingDocuments", "bags"] as const) expect(after.state[collection]).toEqual(before.state[collection]);
    expect(providerAfter.received).toEqual(providerBefore.received); expect(providerAfter.effects).toEqual(providerBefore.effects);
    facts.push({ devicesBefore, lobbyDevices, gateDevices, exactRunId: after.runId, flightId: flight.id, providerBefore, providerAfter });
    await page.screenshot({ path: info.outputPath("native-station-home-handoff.png"), fullPage: true });
  } finally {
    await info.attach("station-handoff-public-facts", { body: JSON.stringify(facts), contentType: "application/json" });
    await page.close(); await flushHTTP();
  }
});


test("P18-02 Native Station retires held passenger admissions on newer query, narrower authority and explicit run replacement", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const flushHTTP = await recordSourceBrowserHTTP(page, info), facts: unknown[] = [], held: Awaited<ReturnType<typeof holdSourceReply>>[] = [];
  try {
    const fixture = await stationFixture(page), root = `${nativeOperating}/runs/${fixture.run.runId}`;
    const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
    await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, lab: { enabled: true, available: true } }));
    // Settle background work already due before measuring Station interactions.
    await expect.poll(async () => {
      const reply = await page.request.get(`${nativeOperating}/lab/runs/${fixture.run.runId}/export`);
      expect(reply.status()).toBe(200);
      const exported = await reply.json();
      const time = Date.parse(exported.finalSnapshot.clock.simulationTime);
      return exported.pendingWork.filter((work: { status: string; timeBasis: string; dueTime: string }) => work.status === "pending" && work.timeBasis === "simulation" && Date.parse(work.dueTime) <= time).length;
    }).toBe(0);
    const before = await currentNativeRun(page, fixture.run.runId), providerBefore = await providerInspection(page, Number(process.env.OPS_E2E_PROVIDER_PORT ?? 4372));
    await openStation(page, fixture);
    const newerDraft = await holdSourceReply(page, root + "/snapshot", info); held.push(newerDraft);
    await page.getByRole("button", { name: "Return to Home", exact: true }).click();
    const oldDraftRead = await newerDraft.started; expect(oldDraftRead.status).toBe(200);
    expect(snapshotSchema.parse(oldDraftRead.payload).runId).toBe(before.runId);
    await page.getByLabel("Station date", { exact: true }).fill("2026-11-01");
    await expect.poll(() => oldDraftRead.request.failure()?.errorText ?? null, { message: "Newer Station intent cancels the held destination admission before caller release." }).toBe("net::ERR_ABORTED");
    newerDraft.release();
    await expect(page.getByRole("heading", { name: "Station Board", level: 1, exact: true })).toBeVisible();
    await expect(page.getByLabel("Station date", { exact: true })).toHaveValue("2026-11-01");
    await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
    await page.getByLabel("Station date", { exact: true }).fill("2026-10-04");
    const grantPath = `${nativePlatform}/workspaces/${fixture.workspace.id}/grants`;
    const scope = { actorId: fixture.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK", "ATL", "BOS", "ORD", "LAX"] };
    const unobservedWithdrawal = await holdSourceReply(page, root + "/snapshot", info); held.push(unobservedWithdrawal);
    await page.getByRole("button", { name: "Return to Home", exact: true }).click();
    const alreadyReturned = await unobservedWithdrawal.started; expect(alreadyReturned.status).toBe(200);
    const lostPurpose = await page.request.post(grantPath, { headers: fixture.headers, data: { ...scope, capabilities: ["flight.read"] } }); expect(lostPurpose.status()).toBe(201);
    // No access refresh: the post-await server context check must reject these older successful bytes.
    unobservedWithdrawal.release();
    await expect(page.getByRole("status").filter({ hasText: "Station data could not be updated" })).toContainText("source or authorized view changed");
    await expect(page.getByRole("button", { name: "LAB102", exact: true })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Station Board", level: 1, exact: true })).toBeVisible();
    facts.push({ phase: "Already returned full read rejected without access refresh", captured: alreadyReturned.payload, withdrawal: await lostPurpose.json() });
    const restoredPurpose = await page.request.post(grantPath, { headers: fixture.headers, data: scope }); expect(restoredPurpose.status()).toBe(201);
    await page.getByRole("button", { name: "Refresh access", exact: true }).click();
    await expect(page.getByRole("button", { name: "Return to Home", exact: true })).toBeEnabled();
    const weakened = await holdSourceReply(page, root + "/snapshot", info); held.push(weakened);
    await page.getByRole("button", { name: "Return to Home", exact: true }).click();
    const oldAuthorityRead = await weakened.started; expect(oldAuthorityRead.status).toBe(200);
    const withdrawn = await page.request.post(grantPath, { headers: fixture.headers, data: { ...scope, capabilities: ["flight.read"] } }); expect(withdrawn.status()).toBe(201);
    await page.getByRole("button", { name: "Refresh access", exact: true }).click();
    await expect.poll(() => oldAuthorityRead.request.failure()?.errorText ?? null, { message: "Current read-purpose withdrawal cancels the held old full passenger read before caller release." }).toBe("net::ERR_ABORTED");
    weakened.release();
    await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Return to Home", exact: true })).toHaveCount(0);
    const forbidden = await nativeRead(page, root + "/snapshot", info); expect(forbidden.response.status()).toBe(403);
    const currentBoard = stationBoardEnvelopeSchema.parse((await nativeRead(page, `/api/v1/app/workspaces/${fixture.workspace.id}/station-board?${new URLSearchParams({ station: "JFK", runId: before.runId, mode: "calendar", date: "2026-10-04" })}`, info)).body);
    expect(currentBoard.rows.every(row => !row.workflows.gate && !row.workflows.lobby)).toBe(true);
    const restored = await page.request.post(grantPath, { headers: fixture.headers, data: scope }); expect(restored.status()).toBe(201);
    await page.getByRole("button", { name: "Refresh access", exact: true }).click();
    await expect(page.getByRole("button", { name: "Return to Home", exact: true })).toBeEnabled();
    const create = await page.request.post(`${nativeOperating}/runs`, { headers: fixture.headers, data: { preset: "station-operations", kind: "staff", workspaceId: fixture.workspace.id } }); expect(create.status()).toBe(201);
    const nextRun = snapshotSchema.parse(await create.json());
    await page.getByRole("button", { name: "Refresh runs", exact: true }).click();
    const changedRun = await holdSourceReply(page, root + "/snapshot", info); held.push(changedRun);
    await page.getByRole("button", { name: "Return to Home", exact: true }).click();
    const oldRunRead = await changedRun.started; expect(oldRunRead.status).toBe(200);
    await chooseOwned(page, "Emulator run", `station operations · ${nextRun.runId.slice(0, 8)} · paused`);
    await expect.poll(() => oldRunRead.request.failure()?.errorText ?? null, { message: "Explicit new run selection retires the old held destination before caller release." }).toBe("net::ERR_ABORTED");
    changedRun.release();
    await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "LAB102", exact: true }).click();
    await expect(page.getByRole("dialog")).toContainText(nextRun.runId);
    await expect(page.getByRole("dialog")).not.toContainText(before.runId);
    await page.keyboard.press("Escape");
    for (const runId of [before.runId, nextRun.runId]) {
      const devices = operatingWorkstationsSchema.parse((await nativeRead(page, `${nativeOperating}/runs/${runId}/workstations`, info)).body);
      expect(devices.workstations).toEqual([]); facts.push({ phase: "No stale handoff registered a device", runId, devices });
    }
    const oldAfter = await currentNativeRun(page, before.runId);
    expect(oldAfter).toEqual(before);
    await page.getByRole("button", { name: "Return to Home", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Home", level: 1, exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText(nextRun.runId.slice(0, 8));
    const devices = operatingWorkstationsSchema.parse((await nativeRead(page, `${nativeOperating}/runs/${nextRun.runId}/workstations`, info)).body);
    expect(devices.workstations).toHaveLength(1);
    await page.goto(`/app/workspaces/${fixture.workspace.id}/station-board`);
    await expect(page.getByRole("heading", { name: "Station Board", level: 1, exact: true })).toBeVisible();
    await chooseOwned(page, "Emulator run", `station operations · ${nextRun.runId.slice(0, 8)} · paused`);
    await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
    const resetting = await holdSourceReply(page, `${nativeOperating}/runs/${nextRun.runId}/snapshot`, info); held.push(resetting);
    await page.getByRole("button", { name: "Return to Home", exact: true }).click();
    const retiredRead = await resetting.started; expect(retiredRead.status).toBe(200);
    const request = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: "reset", workstationId: devices.workstations[0]!.workstationId, expected: {}, payload: { preset: "station-operations" } });
    const resetReply = await page.request.post(`${nativeOperating}/runs/${nextRun.runId}/commands`, { headers: fixture.headers, data: request }); expect(resetReply.status()).toBe(200);
    const reset = receiptSchema.parse(await resetReply.json()); expect(reset.outcome).toMatchObject({ status: "committed", code: "RUN_REPLACED" });
    const replacementId = reset.outcome.details?.replacementRunId; if (typeof replacementId !== "string") throw Error("Reset has no exact replacement reference.");
    await page.getByRole("button", { name: "Refresh runs", exact: true }).click();
    await expect.poll(() => retiredRead.request.failure()?.errorText ?? null, { message: "Explicit run refresh retires the reset run's held passenger admission before caller release." }).toBe("net::ERR_ABORTED");
    resetting.release();
    await expect(page.getByRole("button", { name: "LAB102", exact: true })).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "Emulator run", exact: true })).not.toContainText(replacementId.slice(0, 8));
    await chooseOwned(page, "Emulator run", `station operations · ${replacementId.slice(0, 8)} · paused`);
    await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
    const replacement = await currentNativeRun(page, replacementId);
    expect(replacement.runId).not.toBe(nextRun.runId); expect(replacement.run.status).toBe("active");
    expect(operatingWorkstationsSchema.parse((await nativeRead(page, `${nativeOperating}/runs/${replacementId}/workstations`, info)).body).workstations).toEqual([]);
    const providerAfter = await providerInspection(page, Number(process.env.OPS_E2E_PROVIDER_PORT ?? 4372));
    expect(providerAfter.received).toEqual(providerBefore.received); expect(providerAfter.effects).toEqual(providerBefore.effects);
    facts.push({ oldAuthorityRead: oldAuthorityRead.payload, currentBoard, originalRunUnchanged: oldAfter, nextRunId: nextRun.runId, resetRequest: request, reset, replacementId, providerBefore, providerAfter });
    await page.screenshot({ path: info.outputPath("native-station-explicit-reset-context.png"), fullPage: true });
  } finally {
    for (const barrier of held) barrier.release();
    await info.attach("station-transition-public-facts", { body: JSON.stringify(facts), contentType: "application/json" });
    await page.close(); await flushHTTP();
  }
});


test("P18-03 Native historical Station handoffs retain Gate and Lobby history while physical observations fence reader, passenger, gate and delay actions", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const flushHTTP = await recordSourceBrowserHTTP(page, info), facts: unknown[] = [], commands: unknown[] = [];
  try {
    const fixture = await stationFixture(page), before = await currentNativeRun(page, fixture.run.runId), root = `${nativeOperating}/runs/${before.runId}`;
    const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
    await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, lab: { enabled: true, available: true } }));
    const providerBefore = await providerInspection(page, Number(process.env.OPS_E2E_PROVIDER_PORT ?? 4372));
    page.on("request", request => { if (request.method() === "POST" && [root + "/commands", `${nativeOperating}/lab/runs/${before.runId}/commands`].includes(new URL(request.url()).pathname)) commands.push(request.postDataJSON()); });
    const cases = [
      { flightId: "leg-615-20261004", reason: "Canceled observation", status: "canceled" },
      { flightId: "leg-616-20261004", reason: "Diverted observation", status: "diverted" },
      { flightId: "leg-611-20261004", reason: "Aircraft movement recorded", status: null },
    ];
    for (const scenario of cases) {
      const flight = before.state.flights.find(row => row.id === scenario.flightId)!;
      expect(flight).toBeTruthy();
      if (scenario.status !== null) expect(flight.movementStatus).toBe(scenario.status);
      else expect(flight.actualDeparture && flight.actualTakeoff && flight.actualLanding && flight.actualArrival).toBeTruthy();
      const legs = before.state.passengerLegs.filter(row => row.flightLegId === flight.id);
      const target = legs.find(row => !row.accepted)!;
      expect(target).toBeTruthy();
      const person = before.state.passengers.find(row => row.id === target.passengerId)!;
      const reservation = before.state.reservations.find(row => row.id === person.reservationId)!;
      const query = new URLSearchParams({ station: flight.departureStation, runId: before.runId, mode: "calendar", date: "2026-10-04", direction: "departures" });
      const boardReply = await nativeRead(page, `/api/v1/app/workspaces/${fixture.workspace.id}/station-board?${query}`, info); expect(boardReply.response.status()).toBe(200);
      const board = stationBoardEnvelopeSchema.parse(boardReply.body), row = board.rows.find(row => row.reference.externalId === flight.id)!;
      expect(row.reference).toMatchObject({ namespace: `synthetic:${before.runId}`, runId: before.runId, contextId: board.contextId });
      expect(row.workflows).toEqual({ gate: true, lobby: true });
      expect(row.movement.status).toBe(scenario.status);
      if (scenario.status === null) expect(row.movement.actual).toBe(flight.actualDeparture);
      const detailParameters = new URLSearchParams({ station: flight.departureStation, runId: before.runId, namespace: row.reference.namespace, contextId: row.reference.contextId });
      const detailReply = await nativeRead(page, `/api/v1/app/workspaces/${fixture.workspace.id}/station-board/flights/${row.reference.recordId}?${detailParameters}`, info); expect(detailReply.response.status()).toBe(200);
      const detail = stationFlightDetailSchema.parse(detailReply.body);
      expect(detail.movement.reference).toEqual(row.reference);
      if (scenario.status === null) expect(detail.runway).toEqual({ takeoff: flight.actualTakeoff, landing: flight.actualLanding });
      await openStation(page, fixture);
      await chooseOwned(page, "Station", flight.departureStation);
      await page.getByRole("button", { name: "Get flights", exact: true }).click();
      await page.getByRole("table", { name: "Departures", exact: true }).getByRole("button", { name: flight.displayFlight, exact: true }).click();
      await expect(page.getByRole("dialog")).toContainText(row.reference.recordId);
      const enrolled = page.waitForResponse(response => new URL(response.url()).pathname === root + "/scanner/gates" && response.request().method() === "POST");
      await page.getByRole("dialog").getByRole("button", { name: "Open Gate", exact: true }).click();
      await expect(page.getByRole("region", { name: "Gate context", exact: true })).toContainText(flight.displayFlight);
      await expect(page.getByRole("region", { name: "Gate context", exact: true })).toContainText(new Intl.DateTimeFormat("en-GB",{day:"2-digit",month:"short",year:"numeric",timeZone:"UTC"}).format(new Date(flight.originDate+"T12:00:00Z")));await openGateRegistration(page);await expect(page.getByRole("region", { name: "Gate registration", exact: true })).toContainText(fixture.run.runId.slice(0,8));
      await expect(page.getByRole("status").filter({ hasText: "Boarding prerequisite" })).toContainText(scenario.reason);
      const enrollment = await enrolled; facts.push({ phase: "Historical Gate admission", scenario, board, detail, enrollment: { status: enrollment.status(), body: await enrollment.json() } });
      const boarding = page.getByRole("region", { name: "Boarding control", exact: true });
      for (const name of ["Start boarding", "Stop boarding", "Board"]) await expect(boarding.getByRole("button", { name, exact: true })).toBeDisabled();
      for (const checkbox of await boarding.getByRole("checkbox").all()) await expect(checkbox).toBeDisabled();
      const reader = page.getByRole("region", { name: "Paired boarding pass reader", exact: true });
      await openReaderSetup(reader);
      await expect(reader).toContainText("Gate connected");
      await expect(reader.getByRole("button", { name: "Open emulator", exact: true })).toBeDisabled();
      await expect(reader.getByRole("button", { name: "Arm reader", exact: true })).toBeDisabled();
      await page.getByRole("tab", { name: "Manifest", exact: true }).click();
      await expect(page.getByRole("region", { name: "Flight manifest", exact: true }).getByRole("row")).toHaveCount(legs.length + 1);
      await page.getByRole("tab", { name: "Closeout", exact: true }).click();
      await expect(page.getByRole("button", { name: "Close out flight", exact: true })).toBeDisabled();
      await page.screenshot({ path: info.outputPath(`historical-gate-${scenario.status}.png`), fullPage: true });
      await openStation(page, fixture);
      await chooseOwned(page, "Station", flight.departureStation);
      await page.getByRole("button", { name: "Get flights", exact: true }).click();
      await page.getByRole("table", { name: "Departures", exact: true }).getByRole("button", { name: flight.displayFlight, exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Open Lobby", exact: true }).click();
      await expect(page.getByRole("region", { name: "Flight and reservation context", exact: true })).toContainText(scenario.reason);
      await page.getByRole("button", { name: `Open PNR ${reservation.locator}`, exact: true }).click();
      await page.getByRole("button", { name: "Open Passenger Desk", exact: true }).click();
      await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText(flight.displayFlight);
      const name = `${person.givenName} ${person.familyName}`;
      for (const checkbox of await page.getByRole("table", { name: "Passenger roster", exact: true }).getByRole("checkbox").all()) await checkbox.uncheck();
      await page.getByRole("checkbox", { name: `Select ${name}`, exact: true }).check();
      await expect(page.getByRole("button", { name: "Check in 1 selected traveller", exact: true })).toBeDisabled();
      await page.getByRole("tab", { name: "Seats", exact: true }).click();
      for (const seat of await page.getByRole("button", { name: /^Seat / }).all()) await expect(seat).toBeDisabled();
      await page.getByRole("tab", { name: "History", exact: true }).click();
      await expect(page.getByRole("region", { name: "Reservation history", exact: true })).toContainText(`History · ${reservation.locator}`);
      await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText("Paused");
      await page.screenshot({ path: info.outputPath(`historical-lobby-${scenario.status}.png`), fullPage: true });
      await page.goto(`/app/workspaces/${fixture.workspace.id}/lab?runId=${before.runId}`);
      await expect(page.getByRole("region", { name: "Lab operating context", exact: true })).toContainText("Current");
      await page.getByRole("button", { name: "Run controls", exact: true }).click();
      await chooseOwned(page, "Run control flight", `${flight.displayFlight} · ${flight.departureStation} → ${flight.arrivalStation} · ${flight.departureLocalDate ?? flight.originDate}`);
      const form = page.getByRole("form", { name: "Change flight gate and delay", exact: true });
      await expect(form).toContainText(scenario.reason);
      await form.getByLabel("New gate", { exact: true }).fill("HISTORY-ONLY");
      await expect(form.getByRole("button", { name: "Change gate and delay", exact: true })).toBeDisabled();
      await form.getByLabel("Delay (minutes)", { exact: true }).press("Enter");
      expect(commands).toEqual([]);
      await page.keyboard.press("Escape");
      facts.push({ phase: "Historical Lobby/Passenger/Lab visible and fenced", scenario, reservationId: reservation.id, passengerLegId: target.id, passengerActionsDisabled: true, gateAndDelayActionDisabled: true });
    }
    const after = await currentNativeRun(page, before.runId), providerAfter = await providerInspection(page, Number(process.env.OPS_E2E_PROVIDER_PORT ?? 4372));
    facts.push({ phase: "Actual final Native and provider observations before assertions", before, after, commands, providerBefore, providerAfter });
    for (const collection of ["flights", "passengers", "passengerLegs", "boardingDocuments", "bags"] as const) expect(after.state[collection]).toEqual(before.state[collection]);
    // Both legal ISO forms denote the same paused instant. State, speed and all other clock fields remain exact.
    expect({ ...after.clock, simulationTime: Date.parse(after.clock.simulationTime) }).toEqual({ ...before.clock, simulationTime: Date.parse(before.clock.simulationTime) }); expect(commands).toEqual([]);
    expect(providerAfter.received).toEqual(providerBefore.received); expect(providerAfter.effects).toEqual(providerBefore.effects);
    facts.push({ unchangedOperationalFacts: true, beforeClock: before.clock, afterClock: after.clock, commands, providerBefore, providerAfter });
  } finally {
    await info.attach("station-ga12-historical-public-facts", { body: JSON.stringify(facts), contentType: "application/json" });
    await page.close(); await flushHTTP();
  }
});
