import { test, expect } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { FULL_RUN_READ_CAPABILITIES, productBootstrapSchema, productModuleAdmissionSchema, operatingWorkstationsSchema, commandEnvelopeSchema, originalRunResultSchema, receiptSchema, type CommandName } from "@airline/contracts";
import { nativeHomeFixture, openHomeRun, currentNativeRun, nativeOperating, nativePlatform, chooseOwned } from "./support/product-home.js";
import { emptyEmployee } from "../support/product-platform-fixture.js";
import { scannerPairingReplySchema, scannerStateSchema, scannerHistorySchema, issuedPassSchema } from "@airline/contracts/scanner";
import { openBoardingSetup, openReaderSetup, openGateRegistration , visibleBoardingFeedback } from "./support/native-reader-ui";
import { holdNextRequest } from "./helpers.js";

test("P15-01 Native Gate shows its exact dated flight, owned Gate registration and whole-flight manifest", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, gate: { available: true, enabled: true } }));
  await openHomeRun(page, fixture);
  const before = await currentNativeRun(page, fixture.run.runId);
  const flight = before.state.flights.find(row => row.id === "leg-102-20261004")!;
  const legs = before.state.passengerLegs.filter(row => row.flightLegId === flight.id);
  const admission = await page.request.get(`/api/v1/app/workspaces/${fixture.workspace.id}/modules/gate`);
  expect(admission.status()).toBe(200);
  expect(productModuleAdmissionSchema.parse(await admission.json()).module).toMatchObject({ id: "gate", authorized: true, status: "ready" });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/gate/flights/${flight.id}/boarding?runId=${fixture.run.runId}`);
  await expect(page.getByRole("heading", { name: "Gate", exact: true, level: 1 })).toBeVisible();
  const context = page.getByRole("region", { name: "Gate context", exact: true });
  for (const value of [flight.displayFlight, flight.departureStation, new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date((flight.departureLocalDate ?? flight.originDate) + "T12:00:00Z")), `Gate ${flight.gate}`]) await expect(context).toContainText(value);
  const registrations = await page.request.get(`${nativeOperating}/runs/${fixture.run.runId}/workstations`);
  expect(registrations.status()).toBe(200);
  const owned = operatingWorkstationsSchema.parse(await registrations.json()).workstations.filter(row => row.mode === "gate");
  expect(owned).toHaveLength(1);
  await openGateRegistration(page);
  const registration = page.getByRole("region", { name: "Gate registration", exact: true });
  await expect(registration).toContainText(fixture.run.runId.slice(0, 8));
  await expect(registration).toContainText(owned[0]!.workstationId);
  await expect(registration).toContainText(owned[0]!.readerId!);
  await page.getByRole("tab", { name: "Manifest", exact: true }).click();
  const manifest = page.getByRole("region", { name: "Flight manifest", exact: true });
  await expect(manifest).toContainText(`${legs.length} travellers`);
  await expect(manifest.getByRole("row")).toHaveCount(legs.length + 1);
  await expect(manifest.getByRole("checkbox")).toHaveCount(0);
  for (const leg of legs.slice(0, 2)) {
    const person = before.state.passengers.find(row => row.id === leg.passengerId)!;
    const reservation = before.state.reservations.find(row => row.id === person.reservationId)!;
    const row = manifest.getByRole("row").filter({ hasText: `${person.givenName} ${person.familyName}` }).filter({ hasText: reservation.locator });
    await expect(row).toContainText(leg.seat ?? "Unassigned");
    await expect(row).toContainText(leg.accepted ? "Accepted" : "Not accepted");
    await expect(row).toContainText(leg.boarded ? "Boarded" : leg.hold ? "Review hold" : "Awaiting");
  }
  const after = await currentNativeRun(page, fixture.run.runId);
  expect(after.state.passengerLegs).toEqual(before.state.passengerLegs);
  expect(after.state.boardingDocuments).toEqual(before.state.boardingDocuments);
  expect(after.state.bags).toEqual(before.state.bags);
  await info.attach("gate-read-facts", { body: JSON.stringify({ runId: before.runId, flight, owned, travellers: legs.length, samePassengerFacts: true, sameIssuances: true, sameBags: true }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-gate-manifest.png"), fullPage: true });
});

test("P15-07 Native Gate opens and arms its separate reader and awaits confirmed pause before task and Home exits", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page), flightId = "leg-102-20261004", root = `${nativeOperating}/runs/${fixture.run.runId}`;
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, gate: { available: true, enabled: true }, lab: { available: true, enabled: true } }));
  await openHomeRun(page, fixture);
  const lobby = operatingWorkstationsSchema.parse(await (await page.request.get(root + "/workstations")).json()).workstations.find(row => row.mode === "lobby")!;
  const advance = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: "advance", workstationId: lobby.workstationId, expected: {}, payload: { flightLegId: flightId, milestone: "boarding-open" } });
  expect([200, 202]).toContain((await page.request.post(root + "/commands", { headers: fixture.headers, data: advance })).status());
  await expect.poll(async () => originalRunResultSchema.parse(await (await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${advance.operationId}`)).json()).receipt.outcome.status).toBe("committed");
  await page.goto(`/app/workspaces/${fixture.workspace.id}/gate/flights/${flightId}/boarding?runId=${fixture.run.runId}`);
  const flight = (await currentNativeRun(page, fixture.run.runId)).state.flights.find(row => row.id === flightId)!;
  for (const label of ["Gate prepared", `Aircraft ${flight.aircraftId} acknowledged`, `Reader at ${flight.gate} acknowledged`]) {
    const checkbox = page.getByRole("checkbox", { name: label, exact: true }); await checkbox.click(); await expect(checkbox).toBeChecked(); await expect(checkbox).toBeDisabled();
  }
  await page.getByRole("button", { name: "Start boarding", exact: true }).click(); await expect(page.getByRole("button", { name: "Stop boarding", exact: true })).toBeEnabled();
  const before = await currentNativeRun(page, fixture.run.runId), panel = page.getByRole("region", { name: "Paired boarding pass reader", exact: true });
  await openReaderSetup(panel);
  await expect(panel.getByRole("button", { name: "Open emulator", exact: true })).toBeEnabled();
  const opened = page.waitForEvent("popup"), paired = page.waitForResponse(reply => new URL(reply.url()).pathname === root + "/scanner/pairings" && reply.request().method() === "POST");
  await panel.getByRole("button", { name: "Open emulator", exact: true }).click();
  const reader = await opened, reply = await paired; expect(reply.status()).toBe(201);
  const launch = scannerPairingReplySchema.parse(await reply.json());
  try {
    await expect(reader.getByRole("heading", { name: "Gate reader emulator", level: 1, exact: true })).toBeVisible();
    await expect(panel).toContainText("Emulator connected"); await expect(panel).toContainText("Paused");
    await panel.getByRole("button", { name: "Arm reader", exact: true }).click(); await expect(panel).toContainText("Armed");
    const taskPause = await holdNextRequest(page, `**${root}/scanner/pause`);
    await page.getByRole("tab", { name: "Manifest", exact: true }).click(); await taskPause.started;
    await expect(page.getByRole("tab", { name: "Boarding", exact: true })).toHaveAttribute("aria-selected", "true");
    taskPause.release(); await expect(page.getByRole("tab", { name: "Manifest", exact: true })).toHaveAttribute("aria-selected", "true");
    const state = async () => { const response = await page.request.get(root + `/scanner/state?gateContextId=${launch.pairing.gateContextId}`); expect(response.status()).toBe(200); return scannerStateSchema.parse(await response.json()); };
    expect(await state()).toMatchObject({ armed: false, canScan: false });
    await page.getByRole("tab", { name: "Boarding", exact: true }).click(); await expect(panel).toContainText("Paused");
    await panel.getByRole("button", { name: "Arm reader", exact: true }).click(); await expect(panel).toContainText("Armed");
    const homePause = await holdNextRequest(page, `**${root}/scanner/pause`);
    await page.getByRole("button", { name: "Back to Home", exact: true }).click(); await homePause.started;
    await expect(page.getByRole("heading", { name: "Gate", level: 1, exact: true })).toBeVisible();
    homePause.release(); await expect(page.getByRole("heading", { name: "Home", level: 1, exact: true })).toBeVisible();
    expect(await state()).toMatchObject({ armed: false, canScan: false });
    await expect.poll(async () => (await state()).reason).toBe("ARM_REQUIRED");
    expect((await state()).pairing).toMatchObject({ id: launch.pairing.id, status: "active" });
    const after = await currentNativeRun(page, fixture.run.runId);
    expect(after.state.passengerLegs).toEqual(before.state.passengerLegs); expect(after.state.boardingDocuments).toEqual(before.state.boardingDocuments); expect(after.state.bags).toEqual(before.state.bags);
    await info.attach("native-parent-reader-pause-facts", { body: JSON.stringify({ pairing: launch.pairing, state: await state(), zeroScanEffects: true, heldTaskExit: true, heldHomeExit: true }), contentType: "application/json" });
  } finally { await reader.close(); }
});

test("P15-08 Native Gate retains Boarding after a failed pause and rejects exit while an arm reply is held", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page), flightId = "leg-102-20261004", root = `${nativeOperating}/runs/${fixture.run.runId}`;
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, gate: { available: true, enabled: true }, lab: { available: true, enabled: true } }));
  await openHomeRun(page, fixture);
  const lobby = operatingWorkstationsSchema.parse(await (await page.request.get(root + "/workstations")).json()).workstations.find(row => row.mode === "lobby")!;
  const advance = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: "advance", workstationId: lobby.workstationId, expected: {}, payload: { flightLegId: flightId, milestone: "boarding-open" } });
  expect([200, 202]).toContain((await page.request.post(root + "/commands", { headers: fixture.headers, data: advance })).status());
  await expect.poll(async () => originalRunResultSchema.parse(await (await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${advance.operationId}`)).json()).receipt.outcome.status).toBe("committed");
  await page.goto(`/app/workspaces/${fixture.workspace.id}/gate/flights/${flightId}/boarding?runId=${fixture.run.runId}`);
  const flight = (await currentNativeRun(page, fixture.run.runId)).state.flights.find(row => row.id === flightId)!;
  for (const label of ["Gate prepared", `Aircraft ${flight.aircraftId} acknowledged`, `Reader at ${flight.gate} acknowledged`]) {
    const checkbox = page.getByRole("checkbox", { name: label, exact: true }); await checkbox.click(); await expect(checkbox).toBeChecked(); await expect(checkbox).toBeDisabled();
  }
  await page.getByRole("button", { name: "Start boarding", exact: true }).click(); await expect(page.getByRole("button", { name: "Stop boarding", exact: true })).toBeEnabled();
  const before = await currentNativeRun(page, fixture.run.runId), panel = page.getByRole("region", { name: "Paired boarding pass reader", exact: true });
  await openReaderSetup(panel);
  await expect(panel.getByRole("button", { name: "Open emulator", exact: true })).toBeEnabled();
  const opened = page.waitForEvent("popup"), paired = page.waitForResponse(reply => new URL(reply.url()).pathname === root + "/scanner/pairings" && reply.request().method() === "POST");
  await panel.getByRole("button", { name: "Open emulator", exact: true }).click();
  const reader = await opened, reply = await paired; expect(reply.status()).toBe(201);
  const launch = scannerPairingReplySchema.parse(await reply.json());
  const state = async () => { const response = await page.request.get(root + `/scanner/state?gateContextId=${launch.pairing.gateContextId}`); expect(response.status()).toBe(200); return scannerStateSchema.parse(await response.json()); };
  try {
    await expect(reader.getByRole("heading", { name: "Gate reader emulator", level: 1, exact: true })).toBeVisible(); await expect(panel).toContainText("Emulator connected");
    const heldArm = await holdNextRequest(page, `**${root}/scanner/arm`);
    await panel.getByRole("button", { name: "Arm reader", exact: true }).click(); await heldArm.started;
    await page.getByRole("button", { name: "Back to Home", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Gate", level: 1, exact: true })).toBeVisible();
    expect(await state()).toMatchObject({ armed: false, canScan: false });
    heldArm.release(); await expect(panel).toContainText("Armed");
    await page.route(`**${root}/scanner/pause`, route => route.abort("failed"), { times: 1 });
    await page.getByRole("tab", { name: "Manifest", exact: true }).click();
    await expect(page.getByRole("tab", { name: "Boarding", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(panel).toContainText("Reader pause was not confirmed");
    await expect(panel.getByRole("button", { name: "Arm reader", exact: true })).toBeDisabled();
    expect(await state()).toMatchObject({ armed: true, canScan: true });
    await panel.getByRole("button", { name: "Pause reader", exact: true }).click();
    await expect.poll(async () => (await state()).armed).toBe(false);
    await expect(panel.getByRole("button", { name: "Arm reader", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Back to Home", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Home", level: 1, exact: true })).toBeVisible();
    await expect.poll(async () => (await state()).reason).toBe("ARM_REQUIRED");
    expect((await state()).pairing).toMatchObject({ id: launch.pairing.id, status: "active" });
    const after = await currentNativeRun(page, fixture.run.runId);
    expect(after.state.passengerLegs).toEqual(before.state.passengerLegs); expect(after.state.boardingDocuments).toEqual(before.state.boardingDocuments); expect(after.state.bags).toEqual(before.state.bags);
    await info.attach("gate-failed-pause-and-held-arm-facts", { body: JSON.stringify({ pairing: launch.pairing, state: await state(), failedPauseRetainedBoarding: true, heldArmPreventedExit: true, pausedExitRetiredPairing: false, pausedExitRetainedPairing: true, zeroScanEffects: true }), contentType: "application/json" });
  } finally { await reader.close(); }
});

test("P15-06 Native observer selects an authorized operating Gate desk and the narrow manifest preserves keyboard scroll", async ({ page, browser }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page), origin = new URL(page.url()).origin;
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, gate: { available: true, enabled: true }, lab: { available: true, enabled: true } }));
  const root = `${nativeOperating}/runs/${fixture.run.runId}`, flightId = "leg-102-20261004";
  await page.goto(`/app/workspaces/${fixture.workspace.id}/gate/flights/${flightId}/boarding?runId=${fixture.run.runId}`);
  await expect(page.getByRole("heading", { name: "Gate", level: 1, exact: true })).toBeVisible();
  const acknowledged = page.getByRole("checkbox", { name: "Gate prepared", exact: true });
  await acknowledged.click(); await expect(acknowledged).toBeChecked();
  const owned = operatingWorkstationsSchema.parse(await (await page.request.get(root + "/workstations")).json()).workstations.find(row => row.mode === "gate")!;expect(owned).toBeDefined();
  const before = await currentNativeRun(page, fixture.run.runId);
  const context = await browser.newContext({ baseURL: origin });
  try {
    const observer = await context.newPage();
    expect((await observer.request.post("/api/auth/sign-in/username", { headers: { Origin: origin }, data: { username: emptyEmployee.username, password: emptyEmployee.password } })).status()).toBe(200);
    const identity = productBootstrapSchema.parse(await (await observer.request.get("/api/v1/app/bootstrap")).json()), actorId = identity.identity.actorId;
    expect((await page.request.post(`${nativePlatform}/tenants/${fixture.tenant.id}/memberships`, { headers: fixture.headers, data: { actorId, role: "member" } })).status()).toBe(201);
    expect((await page.request.post(`${nativePlatform}/workspaces/${fixture.workspace.id}/grants`, { headers: fixture.headers, data: { actorId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: [...FULL_RUN_READ_CAPABILITIES] } })).status()).toBe(201);
    const invite = await page.request.post(`${nativeOperating}/lab/runs/${fixture.run.runId}/invitations`, { headers: fixture.headers, data: { role: "observer" } });
    expect(invite.status()).toBe(201);
    expect((await observer.request.post(nativeOperating + "/invitations/redeem", { headers: { Origin: origin, "X-CSRF-Token": identity.csrfToken }, data: { token: (await invite.json()).token } })).status()).toBe(200);
    const writes: string[] = [];
    observer.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname.startsWith(root)) writes.push(new URL(request.url()).pathname); });
    await observer.goto(`/app/workspaces/${fixture.workspace.id}/gate/flights/${flightId}/boarding?runId=${fixture.run.runId}`);
    await expect(observer.getByRole("heading", { name: "Gate", level: 1, exact: true })).toBeVisible();
    await openGateRegistration(observer);
    await chooseOwned(observer, "Operating Gate desk", `JFK Gate desk · ${owned.workstationId.slice(0, 8)}`);
    const registration = observer.getByRole("region", { name: "Gate registration", exact: true });
    await expect(registration).toContainText(owned.workstationId); await expect(registration).toContainText(owned.readerId!);
    await openBoardingSetup(observer);
    await expect(observer.getByRole("checkbox", { name: "Gate prepared", exact: true })).toBeChecked();
    const flight = before.state.flights.find(row => row.id === flightId)!;
    for (const label of ["Gate prepared", `Aircraft ${flight.aircraftId} acknowledged`, `Reader at ${flight.gate} acknowledged`]) await expect(observer.getByRole("checkbox", { name: label, exact: true })).toBeDisabled();
    for (const label of ["Start boarding", "Stop boarding", "Board"]) await expect(observer.getByRole("button", { name: label, exact: true })).toHaveCount(0);
    await expect(observer.getByRole("textbox",{name:"Scan virtual boarding token",exact:true})).toHaveCount(0);
    await observer.getByRole("tab",{name:"Closeout",exact:true}).click();await expect(observer.getByRole("button",{name:"Close out flight",exact:true})).toHaveCount(0);await expect(observer.getByRole("region",{name:"Departure reconciliation",exact:true})).toContainText("accepted travellers not boarded");
    await observer.setViewportSize({ width: 320, height: 740 });
    await observer.getByRole("tab", { name: "Manifest", exact: true }).click();
    const table = observer.getByRole("region", { name: "Gate travellers", exact: true });
    await table.focus(); await expect(table).toBeFocused();
    const horizontalEnd = table.evaluate(element => new Promise<void>(resolve => element.addEventListener("scrollend", () => resolve(), { once: true })));
    await table.press("ArrowRight"); await horizontalEnd;
    await expect.poll(() => table.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
    const left = await table.evaluate(element => element.scrollLeft);
    const verticalEnd = table.evaluate(element => new Promise<void>(resolve => element.addEventListener("scrollend", () => resolve(), { once: true })));
    await table.press("PageDown"); await verticalEnd; await expect.poll(() => table.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    const top = await table.evaluate(element => element.scrollTop);
    await observer.getByRole("tab", { name: "Boarding", exact: true }).click(); await observer.getByRole("tab", { name: "Manifest", exact: true }).click();
    await expect.poll(() => table.evaluate(element => element.scrollLeft)).toBe(left); await expect.poll(() => table.evaluate(element => element.scrollTop)).toBe(top);
    const after = await currentNativeRun(page, fixture.run.runId);
    expect(after.state.workstations).toEqual(before.state.workstations); expect(after.state.devices).toEqual(before.state.devices); expect(after.state.readiness).toEqual(before.state.readiness);
    expect(after.state.passengerLegs).toEqual(before.state.passengerLegs); expect(after.state.bags).toEqual(before.state.bags); expect(writes).toEqual([]);
    await info.attach("gate-observer-read-only-facts", { body: JSON.stringify({ actorId, observedWorkstation: owned, left, top, writes, unchangedOperationalFacts: true }), contentType: "application/json" });
    await observer.screenshot({ path: info.outputPath("native-gate-observer-narrow.png"), fullPage: true });
  } finally { await context.close(); }
});

test("P15-02 Native Gate rebinds the current gate, acknowledges its own readiness and boards one SIM traveller exactly once", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, lab: { available: true, enabled: true }, gate: { available: true, enabled: true } }));
  await openHomeRun(page, fixture);
  const root = `${nativeOperating}/runs/${fixture.run.runId}`;
  const lobby = operatingWorkstationsSchema.parse(await (await page.request.get(root + "/workstations")).json()).workstations.find(row => row.mode === "lobby")!;
  async function setup(command: CommandName, payload: Record<string, unknown>, expected: Record<string, number> = {}) {
    const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command, workstationId: lobby.workstationId, expected, payload });
    const reply = await page.request.post(root + "/commands", { headers: fixture.headers, data: envelope });
    expect([200, 202]).toContain(reply.status());
    await expect.poll(async () => {
      const original = await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${envelope.operationId}`);
      expect(original.status()).toBe(200);
      const result = originalRunResultSchema.parse(await original.json());
      expect(result.envelope).toEqual(envelope); return result.receipt.outcome.status;
    }).toBe("committed");
  }
  const flightId = "leg-102-20261004";
  const initial = await currentNativeRun(page, fixture.run.runId), manualLeg = initial.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!, targetSeat = initial.state.seats.find(row => row.flightLegId === flightId && row.label === "20A")!;
  expect(manualLeg.accepted).toBe(false); expect(targetSeat.passengerLegId).toBeNull();
  await setup("assignSeat", { passengerLegId: manualLeg.id, seat: targetSeat.label }, { passengerLegRevision: manualLeg.revision, targetSeatRevision: targetSeat.revision });
  const seated = (await currentNativeRun(page, fixture.run.runId)).state.passengerLegs.find(row => row.id === manualLeg.id)!;
  await setup("checkIn", { passengerLegId: seated.id }, { passengerLegRevision: seated.revision });
  await setup("advance", { flightLegId: flightId, milestone: "boarding-open" });
  let before = await currentNativeRun(page, fixture.run.runId);
  await setup("changeGate", { flightLegId: flightId, gate: "B18" }, { flightRevision: before.state.flights.find(row => row.id === flightId)!.revision });
  before = await currentNativeRun(page, fixture.run.runId);
  const leg = before.state.passengerLegs.find(row => row.id === manualLeg.id)!;
  expect(leg.accepted).toBe(true); expect(leg.boarded).toBe(false); expect(leg.hold).toBeNull();
  const person = before.state.passengers.find(row => row.id === leg.passengerId)!;
  const document = before.state.boardingDocuments.find(row => row.id === leg.boardingDocumentId)!;
  expect(document.token).toMatch(/^SIM:/);
  await page.goto(`/app/workspaces/${fixture.workspace.id}/gate/flights/${flightId}/boarding?runId=${fixture.run.runId}`);
  await expect(page.getByRole("heading", { name: "Gate", exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "Gate registration", exact: true })).toContainText("Gate B12");
  const owned = operatingWorkstationsSchema.parse(await (await page.request.get(root + "/workstations")).json()).workstations.find(row => row.mode === "gate")!;
  const writes: ReturnType<typeof commandEnvelopeSchema.parse>[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") writes.push(commandEnvelopeSchema.parse(request.postDataJSON())); });
  await page.getByRole("button", { name: "Bind reader to B18", exact: true }).click();
  await expect(page.getByRole("region", { name: "Gate registration", exact: true })).toContainText("Gate B18");
  for (const label of ["Gate prepared", `Aircraft ${before.state.flights.find(row => row.id === flightId)!.aircraftId} acknowledged`, "Reader at B18 acknowledged"]) {
    const check = page.getByRole("checkbox", { name: label, exact: true });
    await check.click(); await expect(check).toBeChecked(); await expect(check).toBeDisabled();
  }
  await page.getByRole("button", { name: "Start boarding", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stop boarding", exact: true })).toBeEnabled();
  const scanner = page.getByRole("textbox", { name: "Scan virtual boarding token", exact: true });
  await scanner.fill(document.token); await scanner.press("Enter");
  const result = page.getByRole("status", { name: "Latest boarding result", exact: true });
  await expect(result).toContainText("Boarding completed"); await expect(result).toContainText(`${person.givenName} ${person.familyName}`); await expect(scanner).toHaveValue(""); await expect(scanner).toBeFocused();
  const after = await currentNativeRun(page, fixture.run.runId);
  expect(after.state.passengerLegs.find(row => row.id === leg.id)!.boarded).toBe(true);
  expect(after.state.bags).toEqual(before.state.bags); expect(after.state.boardingDocuments).toEqual(before.state.boardingDocuments);
  await scanner.fill(document.token); await scanner.press("Enter"); await expect(result).toContainText("Already boarded");
  const duplicate = await currentNativeRun(page, fixture.run.runId);
  expect(duplicate.state.passengerLegs).toEqual(after.state.passengerLegs);
  await page.getByRole("button", { name: "Stop boarding", exact: true }).click();
  await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.flights.find(row => row.id === flightId)!.mode).toBe("paused");
  await expect(page.getByRole("button", { name: "Stop boarding", exact: true })).toBeDisabled();
  expect(writes.map(row => row.command)).toEqual(["bindReader", "acknowledgeReadiness", "acknowledgeReadiness", "acknowledgeReadiness", "startBoarding", "boardPassenger", "boardPassenger", "pauseBoarding"]);
  for (const envelope of writes) {
    expect(envelope.workstationId).toBe(owned.workstationId); expect("flightLegId" in envelope.payload ? envelope.payload.flightLegId : null).toBe(flightId);
    const original = originalRunResultSchema.parse(await (await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${envelope.operationId}`)).json());
    expect(original.envelope).toEqual(envelope);
    expect(receiptSchema.parse(original.receipt).outcome.status).toBe(envelope.command === "boardPassenger" && envelope.operationId === writes[6]!.operationId ? "rejected" : "committed");
  }
  await info.attach("gate-boarding-facts", { body: JSON.stringify({ runId: fixture.run.runId, owned, exactOriginals: writes, traveller: leg.id, oneBoardingEffect: true, noBagOrIssuanceChanges: true }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-gate-boarding.png"), fullPage: true });
});

test("P15-03 Native Gate retains its own manifest filters, traveller and scroll across tasks and Lobby return", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, gate: { available: true, enabled: true } }));
  await openHomeRun(page, fixture);
  const before = await currentNativeRun(page, fixture.run.runId), flight = before.state.flights.find(row => row.id === "leg-102-20261004")!;
  const gatePerson = before.state.passengers.find(row => row.id === "pax-001")!, lobbyPerson = before.state.passengers.find(row => row.id === "pax-002")!;
  const reservation = before.state.reservations.find(row => row.id === gatePerson.reservationId)!;
  const gateName = `${gatePerson.givenName} ${gatePerson.familyName}`, lobbyName = `${lobbyPerson.givenName} ${lobbyPerson.familyName}`;
  await page.getByRole("button", { name: `Open PNR ${reservation.locator}`, exact: true }).click();
  await page.getByRole("button", { name: "Open Passenger Desk", exact: true }).click();
  const lobbyRoster = page.getByRole("region", { name: "Passenger roster", exact: true });
  await lobbyRoster.getByRole("checkbox", { name: `Select ${gateName}`, exact: true }).uncheck();
  await lobbyRoster.getByRole("button", { name: lobbyName, exact: true }).click();
  await page.getByRole("textbox", { name: "Filter passenger, PNR, or seat", exact: true }).fill(lobbyPerson.familyName);
  await expect(page.getByRole("button", { name: "Check in 1 selected traveller", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to Home", exact: true }).click();
  const departure = page.getByRole("region", { name: "Upcoming departures", exact: true }).getByRole("row").filter({ hasText: flight.displayFlight });
  await departure.getByRole("button", { name: "Gate", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Gate", exact: true, level: 1 })).toBeVisible();
  await page.getByRole("tab", { name: "Manifest", exact: true }).click();
  const manifest = page.getByRole("region", { name: "Flight manifest", exact: true });
  await expect(manifest.getByRole("checkbox")).toHaveCount(0);
  const scroll = manifest.getByRole("region", { name: "Gate travellers", exact: true });
  await expect(page.getByRole("tab", { name: "Manifest", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(manifest.getByRole("row")).toHaveCount(before.state.passengerLegs.filter(leg => leg.flightLegId === flight.id).length + 1);
  await expect.poll(() => scroll.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
  const beforeScroll = await scroll.evaluate(element => ({ rows: element.querySelectorAll("tbody tr").length, height: element.clientHeight, contentHeight: element.scrollHeight, top: element.scrollTop }));
  await scroll.focus();
  const naturalScrollEnded = scroll.evaluate(element => new Promise<void>(resolve => element.addEventListener("scrollend", () => resolve(), { once: true })));
  await scroll.press("PageDown"); await naturalScrollEnded;
  await expect.poll(() => scroll.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await info.attach("actual-mounted-manifest-before-natural-scroll", { body: JSON.stringify(beforeScroll), contentType: "application/json" });
  const position = await scroll.evaluate(element => ({ top: element.scrollTop, left: element.scrollLeft }));
  expect(position.top).toBeGreaterThan(0);
  await page.getByRole("tab", { name: "Boarding", exact: true }).click();
  await page.getByRole("tab", { name: "Manifest", exact: true }).click();
  await expect.poll(() => scroll.evaluate(element => ({ top: element.scrollTop, left: element.scrollLeft }))).toEqual(position);
  const gateFilter = page.getByRole("textbox", { name: "Filter Gate traveller, PNR, or seat", exact: true });
  await gateFilter.fill(reservation.locator);
  await chooseOwned(page, "Gate passenger category", "Not accepted");
  const row = manifest.getByRole("row").filter({ hasText: reservation.locator }).filter({ has: page.getByRole("button", { name: gateName, exact: true }) });
  await row.getByRole("button", { name: gateName, exact: true }).click();
  await expect(page.getByRole("tab", { name: "Boarding", exact: true })).toHaveAttribute("aria-selected", "true");
  const active = page.getByRole("region", { name: "Active Gate traveller", exact: true });
  await expect(active).toContainText(gateName); await expect(active).toContainText(reservation.locator);
  await page.getByRole("tab", { name: "Closeout", exact: true }).click();
  await page.getByRole("tab", { name: "Boarding", exact: true }).click();
  await expect(active).toContainText(gateName);
  await page.getByRole("button", { name: "Back to Home", exact: true }).click();
  await page.getByRole("button", { name: `Open PNR ${reservation.locator}`, exact: true }).click();
  await page.getByRole("button", { name: "Open Passenger Desk", exact: true }).click();
  await expect(page.getByRole("region", { name: "Active traveller", exact: true })).toContainText(lobbyName);
  await expect(page.getByRole("textbox", { name: "Filter passenger, PNR, or seat", exact: true })).toHaveValue(lobbyPerson.familyName);
  await expect(page.getByRole("button", { name: "Check in 1 selected traveller", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to Home", exact: true }).click();
  await departure.getByRole("button", { name: "Gate", exact: true }).click();
  await expect(active).toContainText(gateName);
  await page.getByRole("tab", { name: "Manifest", exact: true }).click();
  await expect(gateFilter).toHaveValue(reservation.locator);
  await expect(page.getByRole("combobox", { name: "Gate passenger category", exact: true })).toContainText("Not accepted");
  const after = await currentNativeRun(page, fixture.run.runId);
  expect(after.state.passengerLegs).toEqual(before.state.passengerLegs); expect(after.state.boardingDocuments).toEqual(before.state.boardingDocuments); expect(after.state.bags).toEqual(before.state.bags);
  await info.attach("gate-distinct-intent-facts", { body: JSON.stringify({ flightId: flight.id, gatePerson: gatePerson.id, lobbyPerson: lobbyPerson.id, reservationId: reservation.id, gateFilter: reservation.locator, lobbyFilter: lobbyPerson.familyName, manifestScroll: position, noPassengerOrOutputEffects: true }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-gate-distinct-intent.png"), fullPage: true });
});

test("P15-04 Native Gate reconciles blockers and recovers one committed closeout without cancelling booked no-shows", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, gate: { available: true, enabled: true }, lab: { available: true, enabled: true } }));
  await openHomeRun(page, fixture);
  const root = `${nativeOperating}/runs/${fixture.run.runId}`, initial = await currentNativeRun(page, fixture.run.runId);
  const flight = initial.state.flights.find(row => row.id === "leg-102-20261004")!, legs = initial.state.passengerLegs.filter(row => row.flightLegId === flight.id);
  const blocked = legs.find(leg => leg.accepted && !leg.boarded)!, person = initial.state.passengers.find(row => row.id === blocked.passengerId)!;
  const blockedName = `${person.givenName} ${person.familyName}`, reservation = initial.state.reservations.find(row => row.id === person.reservationId)!;
  const lobby = operatingWorkstationsSchema.parse(await (await page.request.get(root + "/workstations")).json()).workstations.find(row => row.mode === "lobby")!;
  async function advance(milestone: "boarding-open" | "boarding-close") {
    const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: "advance", workstationId: lobby.workstationId, expected: {}, payload: { flightLegId: flight.id, milestone } });
    const reply = await page.request.post(root + "/commands", { headers: fixture.headers, data: envelope });
    expect([200, 202]).toContain(reply.status());
    await expect.poll(async () => {
      const original = originalRunResultSchema.parse(await (await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${envelope.operationId}`)).json());
      expect(original.envelope).toEqual(envelope); return original.receipt.outcome.status;
    }).toBe("committed");
  }
  await page.goto(`/app/workspaces/${fixture.workspace.id}/gate/flights/${flight.id}/closeout?runId=${fixture.run.runId}`);
  const reconciliation = page.getByRole("region", { name: "Departure reconciliation", exact: true });
  await expect(reconciliation).toContainText(`${legs.filter(leg => leg.accepted && !leg.boarded).length} accepted travellers not boarded`);
  const closeout = page.getByRole("button", { name: "Close out flight", exact: true });
  await expect(closeout).toBeDisabled();
  await reconciliation.getByText("Review outstanding accepted travellers", { exact: true }).click();
  await reconciliation.getByRole("button", { name: `${blockedName} · ${blocked.seat ?? "Unassigned"}`, exact: true }).click();
  await expect(page.getByRole("tab", { name: "Boarding", exact: true })).toHaveAttribute("aria-selected", "true");
  const active = page.getByRole("region", { name: "Active Gate traveller", exact: true });
  await expect(active).toContainText(blockedName); await expect(active).toContainText(reservation.locator);
  await advance("boarding-open");
  for (const label of ["Gate prepared", `Aircraft ${flight.aircraftId} acknowledged`, `Reader at ${flight.gate} acknowledged`]) {
    const check = page.getByRole("checkbox", { name: label, exact: true });
    await check.click(); await expect(check).toBeChecked(); await expect(check).toBeDisabled();
  }
  await page.getByRole("button", { name: "Start boarding", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stop boarding", exact: true })).toBeEnabled();
  await advance("boarding-close");
  await page.getByRole("button", { name: "Stop boarding", exact: true }).click();
  await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.flights.find(row => row.id === flight.id)!.mode).toBe("paused");
  await page.getByRole("tab", { name: "Closeout", exact: true }).click();
  await expect(reconciliation).toContainText("0 accepted travellers not boarded"); await expect(reconciliation).toContainText("0 accepted bags not loaded");
  await expect(closeout).toBeEnabled();
  const before = await currentNativeRun(page, fixture.run.runId), submissions: ReturnType<typeof commandEnvelopeSchema.parse>[] = [];
  const lostReply = `**${root}/commands`;
  let replyAborted!: () => void;
  const abortCompleted = new Promise<void>(resolve => { replyAborted = resolve; });
  await page.route(lostReply, async route => {
    const envelope = commandEnvelopeSchema.parse(route.request().postDataJSON());
    if (envelope.command !== "closeoutFlight") { await route.continue(); return; }
    submissions.push(envelope);
    const actual = await route.fetch(); expect([200, 202]).toContain(actual.status());
    await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.flights.find(row => row.id === flight.id)!.mode).toBe("closed");
    await route.abort("failed");
    replyAborted();
  });
  await closeout.click();
  await abortCompleted;
  await expect(page.getByRole("button", { name: "Resolve original closeout request", exact: true })).toBeVisible();
  await page.unroute(lostReply);
  expect(submissions).toHaveLength(1);
  await page.reload();
  await expect(page.getByRole("button", { name: "Resolve original closeout request", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Resolve original closeout request", exact: true }).click();
  await expect(page.getByRole("status", { name: "Gate closeout result", exact: true })).toContainText("Completed");
  await expect(closeout).toBeDisabled();
  const after = await currentNativeRun(page, fixture.run.runId), original = originalRunResultSchema.parse(await (await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${submissions[0]!.operationId}`)).json());
  expect(original.envelope).toEqual(submissions[0]); expect(original.receipt.outcome.status).toBe("committed");
  expect(after.state.reservations).toEqual(before.state.reservations); expect(after.state.coupons).toEqual(before.state.coupons);
  expect(after.state.passengerLegs.filter(row => row.flightLegId === flight.id && row.accepted && !row.boarded)).toHaveLength(0);
  expect(after.state.passengerLegs.filter(row => row.flightLegId === flight.id && !row.accepted).map(row => row.passengerId)).toEqual(["pax-001", "pax-002", "pax-003"]);
  expect(after.state.bags).toEqual(before.state.bags); expect(after.state.boardingDocuments).toEqual(before.state.boardingDocuments);
  await page.reload();
  await expect(page.getByRole("status", { name: "Gate closeout result", exact: true })).toContainText("Completed");
  await expect(page.getByRole("status", { name: "Gate closeout result", exact: true })).toContainText(submissions[0]!.operationId);
  await expect(closeout).toBeDisabled();
  expect((await currentNativeRun(page, fixture.run.runId)).state).toEqual(after.state);
  await info.attach("gate-closeout-original-facts", { body: JSON.stringify({ runId: fixture.run.runId, flightId: flight.id, blocker: blocked.id, submissions, original, reservationsUnchanged: true, couponsUnchanged: true, noRepeatedCloseout: true }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-gate-closeout.png"), fullPage: true });
});

test("P15-05 Native SIM samples retain a newer draft and eight exact scan outcomes across task return and reload", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, gate: { available: true, enabled: true }, lab: { available: true, enabled: true } }));
  await openHomeRun(page, fixture);
  const root = `${nativeOperating}/runs/${fixture.run.runId}`, flightId = "leg-102-20261004";
  const lobby = operatingWorkstationsSchema.parse(await (await page.request.get(root + "/workstations")).json()).workstations.find(row => row.mode === "lobby")!;
  // Use the manual traveller, outside generated boarding activity. Start
  // boarding legitimately dispatches due generated work in this paused fixture.
  async function prepare(command: CommandName, payload: Record<string, unknown>, expected: Record<string, number>) {
    const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command, workstationId: lobby.workstationId, expected, payload });
    const reply = await page.request.post(root + "/commands", { headers: fixture.headers, data: envelope });
    expect([200, 202]).toContain(reply.status());
    await expect.poll(async () => originalRunResultSchema.parse(await (await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${envelope.operationId}`)).json()).receipt.outcome.status).toBe("committed");
  }
  const initial = await currentNativeRun(page, fixture.run.runId), manual = initial.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!, seat = initial.state.seats.find(row => row.flightLegId === flightId && row.label === "20A")!;
  await prepare("assignSeat", { passengerLegId: manual.id, seat: seat.label }, { passengerLegRevision: manual.revision, targetSeatRevision: seat.revision });
  const seated = (await currentNativeRun(page, fixture.run.runId)).state.passengerLegs.find(row => row.id === manual.id)!;
  await prepare("checkIn", { passengerLegId: seated.id }, { passengerLegRevision: seated.revision });
  const advance = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: "advance", workstationId: lobby.workstationId, expected: {}, payload: { flightLegId: flightId, milestone: "boarding-open" } });
  const advanced = await page.request.post(root + "/commands", { headers: fixture.headers, data: advance });
  expect([200, 202]).toContain(advanced.status());
  await expect.poll(async () => originalRunResultSchema.parse(await (await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${advance.operationId}`)).json()).receipt.outcome.status).toBe("committed");
  const before = await currentNativeRun(page, fixture.run.runId), flight = before.state.flights.find(row => row.id === flightId)!;
  const leg = before.state.passengerLegs.find(row => row.id === manual.id)!;
  expect(leg).toMatchObject({ accepted: true, boarded: false, hold: null });
  const person = before.state.passengers.find(row => row.id === leg.passengerId)!, name = `${person.givenName} ${person.familyName}`;
  const reservation = before.state.reservations.find(row => row.id === person.reservationId)!;
  const document = before.state.boardingDocuments.find(row => row.id === leg.boardingDocumentId)!;
  const wrong = before.state.boardingDocuments.find(row => before.state.passengerLegs.find(value => value.id === row.passengerLegId)?.flightLegId !== flightId)!;
  expect(document.token).toMatch(/^SIM:/); expect(wrong.token).toMatch(/^SIM:/);
  await page.goto(`/app/workspaces/${fixture.workspace.id}/gate/flights/${flightId}/manifest?runId=${fixture.run.runId}`);
  const manifest = page.getByRole("region", { name: "Flight manifest", exact: true });
  await manifest.getByRole("row").filter({ hasText: reservation.locator }).filter({ has: page.getByRole("button", { name, exact: true }) }).getByRole("button", { name, exact: true }).click();
  const scanner = page.getByRole("textbox", { name: "Scan virtual boarding token", exact: true });
  for (const label of ["Gate prepared", `Aircraft ${flight.aircraftId} acknowledged`, `Reader at ${flight.gate} acknowledged`]) {
    const check = page.getByRole("checkbox", { name: label, exact: true });
    await check.click(); await expect(check).toBeChecked(); await expect(check).toBeDisabled();
  }
  await page.getByRole("button", { name: "Start boarding", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stop boarding", exact: true })).toBeEnabled();
  const scanBefore = await currentNativeRun(page, fixture.run.runId);
  expect(scanBefore.state.passengerLegs.find(row => row.id === leg.id)!.boarded).toBe(false);
  const submissions: ReturnType<typeof commandEnvelopeSchema.parse>[] = [];
  page.on("request", request => {
    if (request.method() !== "POST" || new URL(request.url()).pathname !== root + "/commands") return;
    const envelope = commandEnvelopeSchema.parse(request.postDataJSON());
    if (envelope.command === "boardPassenger") submissions.push(envelope);
  });
  await openBoardingSetup(page);
  await page.getByRole("button", { name: `Load ${name} pass`, exact: true }).click();
  await expect(scanner).toHaveValue(document.token); await expect(scanner).toBeFocused();
  const held = await holdNextRequest(page, `**${root}/commands`);
  await scanner.press("Enter"); await held.started;
  await scanner.fill("A newer draft stays here"); held.release();
  const result = page.getByRole("status", { name: "Latest boarding result", exact: true });
  await expect(result).toContainText("Boarding completed"); await expect(result).toContainText(name);
  await expect(scanner).toHaveValue("A newer draft stays here"); await expect(scanner).toBeFocused();
  await page.getByRole("tab", { name: "Manifest", exact: true }).click();
  await page.getByRole("tab", { name: "Boarding", exact: true }).click();
  await expect(scanner).toHaveValue("A newer draft stays here"); await expect(result).toContainText("Boarding completed");
  await openBoardingSetup(page);
  for (let attempt = 0; attempt < 7; attempt++) {
    await page.getByRole("button", { name: `Load ${name} pass`, exact: true }).click();
    await scanner.press("Enter");
    await expect.poll(() => submissions.length).toBe(attempt + 2);
    await expect(result).toContainText(submissions.at(-1)!.operationId); await expect(result).toContainText("Already boarded");
  }
  await page.getByRole("button", { name: "Load wrong-flight sample", exact: true }).click();
  await expect(scanner).toHaveValue(wrong.token); await expect(scanner).toBeFocused();
  await scanner.press("Enter"); await expect.poll(() => submissions.length).toBe(9);
  await expect(result).toContainText("Wrong flight"); await expect(result).toContainText(submissions[8]!.operationId);
  await page.reload();
  await expect(result).toContainText("Wrong flight"); await expect(result).toContainText(submissions[8]!.operationId);
  const history = page.getByRole("group", { name: "Recent scan attempts · 8", exact: true });
  await expect(history.getByRole("list", { includeHidden: true })).toBeHidden();
  const viewportControls = [];
  for (const [width, height] of [[1280, 800], [1024, 800], [390, 844], [320, 700]]) {
    await page.setViewportSize({ width: width!, height: height! });
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(await page.evaluate(() => window.document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.getByRole("region", { name: "Gate context", exact: true })).toBeInViewport();
    await expect(page.locator("footer")).toContainText("Current");
    const stop = page.getByRole("button", { name: "Stop boarding", exact: true });
    await expect(stop).toBeEnabled();
    for (const [control, locator] of [["scanner", scanner], ["stop", stop], ["result", result]] as const) {
      const bounds = await locator.boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.y).toBeGreaterThanOrEqual(0);
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(height!);
      viewportControls.push({ width, height, control, bounds });
    }
    const businessFeedback = await visibleBoardingFeedback(result); expect(businessFeedback.length).toBeGreaterThanOrEqual(3); expect(businessFeedback.every(row => row.visible)).toBe(true);
    viewportControls.push({ width, height, businessFeedback });
    await scanner.focus(); await expect(scanner).toBeFocused();
    await expect(history.getByRole("list", { includeHidden: true })).toBeHidden();
    await page.screenshot({ path: info.outputPath(`native-gate-after-scans-${width}.png`), fullPage: true });
  }
  await result.getByText("Original boarding details", { exact: true }).click();
  const exactVisibleOriginal = result.getByText(`Original ${submissions[8]!.operationId}`, { exact: true });
  await exactVisibleOriginal.scrollIntoViewIfNeeded(); await expect(exactVisibleOriginal).toBeInViewport();
  await page.screenshot({ path: info.outputPath("native-SIM-expanded-exact-original-320.png"), fullPage: true });
  await page.getByText("Recent scan attempts · 8", { exact: true }).click();
  await expect(history.getByRole("listitem")).toHaveCount(8);
  for (const envelope of submissions.slice(1)) await expect(history).toContainText(envelope.operationId);
  await expect(history).not.toContainText(submissions[0]!.operationId);
  const after = await currentNativeRun(page, fixture.run.runId), originals = [];
  for (const envelope of submissions) {
    const original = originalRunResultSchema.parse(await (await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${envelope.operationId}`)).json());
    expect(original.envelope).toEqual(envelope); originals.push(original);
  }
  expect(originals.map(row => row.receipt.outcome.status)).toEqual(["committed", ...Array(8).fill("rejected")]);
  expect(originals.slice(1, 8).map(row => row.receipt.outcome.code)).toEqual(Array(7).fill("ALREADY_BOARDED"));
  expect(originals[8]!.receipt.outcome.code).toBe("WRONG_FLIGHT");
  expect(after.state.passengerLegs.filter(row => row.boarded && !scanBefore.state.passengerLegs.find(value => value.id === row.id)?.boarded).map(row => row.id)).toEqual([leg.id]);
  expect(after.state.bags).toEqual(scanBefore.state.bags); expect(after.state.boardingDocuments).toEqual(scanBefore.state.boardingDocuments);
  await info.attach("gate-sim-original-facts", { body: JSON.stringify({ runId: fixture.run.runId, flightId, target: leg.id, scanBefore, after, originals, displayedHistory: submissions.slice(1).map(row => row.operationId), oneBoardingEffect: true, newerDraftRetained: true, viewportControls }), contentType: "application/json" });
});

test("P15-09 Native Gate fences manual SIM input behind an unresolved paired-reader original and recovers its previous pairing once", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, gate: { available: true, enabled: true }, lab: { available: true, enabled: true } }));
  await openHomeRun(page, fixture);
  const root = `${nativeOperating}/runs/${fixture.run.runId}`, flightId = "leg-102-20261004";
  const lobby = operatingWorkstationsSchema.parse(await (await page.request.get(root + "/workstations")).json()).workstations.find(row => row.mode === "lobby")!;
  // Use the manual traveller, outside generated boarding activity. Start
  // boarding legitimately dispatches due generated work in this paused fixture.
  async function prepare(command: CommandName, payload: Record<string, unknown>, expected: Record<string, number>) {
    const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command, workstationId: lobby.workstationId, expected, payload });
    const reply = await page.request.post(root + "/commands", { headers: fixture.headers, data: envelope });
    expect([200, 202]).toContain(reply.status());
    await expect.poll(async () => originalRunResultSchema.parse(await (await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${envelope.operationId}`)).json()).receipt.outcome.status).toBe("committed");
  }
  const initial = await currentNativeRun(page, fixture.run.runId), manual = initial.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!, seat = initial.state.seats.find(row => row.flightLegId === flightId && row.label === "20A")!;
  await prepare("assignSeat", { passengerLegId: manual.id, seat: seat.label }, { passengerLegRevision: manual.revision, targetSeatRevision: seat.revision });
  const seated = (await currentNativeRun(page, fixture.run.runId)).state.passengerLegs.find(row => row.id === manual.id)!;
  await prepare("checkIn", { passengerLegId: seated.id }, { passengerLegRevision: seated.revision });
  const advance = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: "advance", workstationId: lobby.workstationId, expected: {}, payload: { flightLegId: flightId, milestone: "boarding-open" } });
  const advanced = await page.request.post(root + "/commands", { headers: fixture.headers, data: advance });
  expect([200, 202]).toContain(advanced.status());
  await expect.poll(async () => originalRunResultSchema.parse(await (await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${advance.operationId}`)).json()).receipt.outcome.status).toBe("committed");
  const before = await currentNativeRun(page, fixture.run.runId), flight = before.state.flights.find(row => row.id === flightId)!;
  const leg = before.state.passengerLegs.find(row => row.id === manual.id)!;
  expect(leg).toMatchObject({ accepted: true, boarded: false, hold: null });
  const person = before.state.passengers.find(row => row.id === leg.passengerId)!, name = `${person.givenName} ${person.familyName}`;
  const reservation = before.state.reservations.find(row => row.id === person.reservationId)!;
  const document = before.state.boardingDocuments.find(row => row.id === leg.boardingDocumentId)!;
  expect(document.token).toMatch(/^SIM:/);
  await page.goto(`/app/workspaces/${fixture.workspace.id}/gate/flights/${flightId}/manifest?runId=${fixture.run.runId}`);
  const manifest = page.getByRole("region", { name: "Flight manifest", exact: true });
  await manifest.getByRole("row").filter({ hasText: reservation.locator }).filter({ has: page.getByRole("button", { name, exact: true }) }).getByRole("button", { name, exact: true }).click();
  const scanner = page.getByRole("textbox", { name: "Scan virtual boarding token", exact: true });
  for (const label of ["Gate prepared", `Aircraft ${flight.aircraftId} acknowledged`, `Reader at ${flight.gate} acknowledged`]) {
    const check = page.getByRole("checkbox", { name: label, exact: true });
    await check.click(); await expect(check).toBeChecked(); await expect(check).toBeDisabled();
  }
  await page.getByRole("button", { name: "Start boarding", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stop boarding", exact: true })).toBeEnabled();
  const scanBefore = await currentNativeRun(page, fixture.run.runId);
  expect(scanBefore.state.passengerLegs.find(row => row.id === leg.id)!.boarded).toBe(false);

  const panel = page.getByRole("region", { name: "Paired boarding pass reader", exact: true });
  await openReaderSetup(panel);
  await expect(panel.getByRole("button", { name: "Open emulator", exact: true })).toBeEnabled();
  const opened = page.waitForEvent("popup"), paired = page.waitForResponse(reply => new URL(reply.url()).pathname === root + "/scanner/pairings" && reply.request().method() === "POST");
  await panel.getByRole("button", { name: "Open emulator", exact: true }).click();
  const reader = await opened, pairingReply = await paired; expect(pairingReply.status()).toBe(201);
  const launch = scannerPairingReplySchema.parse(await pairingReply.json());
  let replacement: typeof reader | undefined;
  try {
    await expect(reader.getByRole("heading", { name: "Gate reader emulator", level: 1, exact: true })).toBeVisible();
    await expect(panel).toContainText("Emulator connected");
    const loaded = reader.waitForResponse(response => new URL(response.url()).pathname === root + `/scanner/pairings/${launch.pairing.id}/passes/${leg.id}`);
    await reader.getByRole("button", { name: `Load pass for ${name}, seat ${leg.seat}`, exact: true }).click();
    const loadedResponse = await loaded; expect(loadedResponse.status()).toBe(200);
    const issuance = issuedPassSchema.parse(await loadedResponse.json());
    expect(issuance).toMatchObject({ passengerLegId: leg.id, documentRevision: document.revision, flight: { id: flightId } });
    await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(issuance.issuedReference);
    expect(await reader.getByLabel("Loaded decoded payload", { exact: true }).textContent()).toBe(issuance.rawPayload);
    await panel.getByRole("button", { name: "Arm reader", exact: true }).click(); await expect(panel).toContainText("Armed");
    expect((await page.request.post(root + `/scanner/pairings/${launch.pairing.id}/faults`, { headers: fixture.headers, data: { fault: "lost-reply" } })).status()).toBe(200);
    const manualPosts: ReturnType<typeof commandEnvelopeSchema.parse>[] = [];
    page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === root + "/commands") manualPosts.push(commandEnvelopeSchema.parse(request.postDataJSON())); });
    await reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click();
    await expect(reader.getByRole("status", { name: "Scanner result", exact: true })).toContainText("Outcome unknown");
    await expect(panel).toContainText("Original scan unresolved");
    const state = async () => scannerStateSchema.parse(await (await page.request.get(root + `/scanner/state?gateContextId=${launch.pairing.gateContextId}`)).json());
    const pending = await state(); expect(pending.unresolvedScanId).toBeTruthy(); expect(pending.canScan).toBe(false);
    expect((await currentNativeRun(page, fixture.run.runId)).state.passengerLegs.find(row => row.id === leg.id)!.boarded).toBe(true);
    await scanner.fill(document.token);
    await expect(page.getByRole("button", { name: "Board", exact: true })).toBeDisabled();
    await scanner.press("Enter"); expect(manualPosts).toEqual([]);
    await openReaderSetup(panel);
    const reopened = page.waitForEvent("popup"); await panel.getByRole("button", { name: "Replace emulator", exact: true }).click(); replacement = await reopened;
    await expect(replacement.getByRole("heading", { name: "Gate reader emulator", level: 1, exact: true })).toBeVisible();
    await expect.poll(async () => (await state()).unresolvedScanId).toBe(pending.unresolvedScanId);
    const previous = panel.locator('details[aria-label="Previous pairing scans"]');
    await expect(previous).toContainText(pending.unresolvedScanId!); await previous.locator(":scope > summary").click();
    const originalHistory = scannerHistorySchema.parse(await (await page.request.get(root + `/scanner/pairings/${launch.pairing.id}/history`)).json());
    const original = [...originalHistory.current, ...originalHistory.previousPairings].find(row => row.scanId === pending.unresolvedScanId)!;
    expect(original).toMatchObject({ pairingId: launch.pairing.id, runId: fixture.run.runId, issuedPass: { passengerLegId: leg.id, issuedReference: issuance.issuedReference }, rawPayload: issuance.rawPayload, status: "outcome-unknown" });
    await previous.getByRole("button", { name: "Recover original scan", exact: true }).click();
    await expect(previous).toContainText("Boarding completed"); await expect(previous).toContainText(original.operationId!);
    await expect.poll(async () => (await state()).unresolvedScanId).toBeNull();
    await expect(page.getByRole("button", { name: "Board", exact: true })).toBeEnabled(); await expect(scanner).toHaveValue(document.token);
    const recovered = scannerHistorySchema.parse(await (await page.request.get(root + `/scanner/pairings/${launch.pairing.id}/history`)).json());
    const own = [...recovered.current, ...recovered.previousPairings].find(row => row.scanId === original.scanId)!;
    expect(own.scanId).toBe(original.scanId); expect(own.operationId).toBe(original.operationId); expect(own.rawPayload).toBe(original.rawPayload); expect(own.receipt!.outcome.status).toBe("committed");
    const receipt = originalRunResultSchema.parse(await (await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${own.operationId}`)).json());
    expect(receipt.receipt).toEqual(own.receipt); expect(receipt.envelope.payload).toMatchObject({ flightLegId: flightId, readerId: original.readerId, token: document.token });
    const after = await currentNativeRun(page, fixture.run.runId);
    expect(after.state.passengerLegs.filter(row => row.id !== leg.id)).toEqual(scanBefore.state.passengerLegs.filter(row => row.id !== leg.id));
    expect(after.state.bags).toEqual(scanBefore.state.bags); expect(after.state.boardingDocuments).toEqual(scanBefore.state.boardingDocuments); expect(manualPosts).toEqual([]);
    expect(after.state.audit.filter(row => row.operationId === own.operationId && row.command === "boardPassenger")).toHaveLength(1);
    await info.attach("gate-reader-original-manual-fence-facts", { body: JSON.stringify({ original, recovered: own, receipt, manualPosts, oneBoardingEffect: true, replacedPairingPreservedOriginal: true }), contentType: "application/json" });
  } finally { await replacement?.close(); await reader.close(); }
});

test("P15-10 Native manual SIM lost-reply recovery preserves its exact Original and a newer draft without another boarding effect", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, gate: { available: true, enabled: true }, lab: { available: true, enabled: true } }));
  await openHomeRun(page, fixture);
  const root = `${nativeOperating}/runs/${fixture.run.runId}`, flightId = "leg-102-20261004";
  const lobby = operatingWorkstationsSchema.parse(await (await page.request.get(root + "/workstations")).json()).workstations.find(row => row.mode === "lobby")!;
  // Use the manual traveller, outside generated boarding activity. Start
  // boarding legitimately dispatches due generated work in this paused fixture.
  async function prepare(command: CommandName, payload: Record<string, unknown>, expected: Record<string, number>) {
    const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command, workstationId: lobby.workstationId, expected, payload });
    const reply = await page.request.post(root + "/commands", { headers: fixture.headers, data: envelope });
    expect([200, 202]).toContain(reply.status());
    await expect.poll(async () => originalRunResultSchema.parse(await (await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${envelope.operationId}`)).json()).receipt.outcome.status).toBe("committed");
  }
  const initial = await currentNativeRun(page, fixture.run.runId), manual = initial.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!, seat = initial.state.seats.find(row => row.flightLegId === flightId && row.label === "20A")!;
  await prepare("assignSeat", { passengerLegId: manual.id, seat: seat.label }, { passengerLegRevision: manual.revision, targetSeatRevision: seat.revision });
  const seated = (await currentNativeRun(page, fixture.run.runId)).state.passengerLegs.find(row => row.id === manual.id)!;
  await prepare("checkIn", { passengerLegId: seated.id }, { passengerLegRevision: seated.revision });
  const advance = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: "advance", workstationId: lobby.workstationId, expected: {}, payload: { flightLegId: flightId, milestone: "boarding-open" } });
  const advanced = await page.request.post(root + "/commands", { headers: fixture.headers, data: advance });
  expect([200, 202]).toContain(advanced.status());
  await expect.poll(async () => originalRunResultSchema.parse(await (await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${advance.operationId}`)).json()).receipt.outcome.status).toBe("committed");
  const before = await currentNativeRun(page, fixture.run.runId), flight = before.state.flights.find(row => row.id === flightId)!;
  const leg = before.state.passengerLegs.find(row => row.id === manual.id)!;
  expect(leg).toMatchObject({ accepted: true, boarded: false, hold: null });
  const person = before.state.passengers.find(row => row.id === leg.passengerId)!, name = `${person.givenName} ${person.familyName}`;
  const reservation = before.state.reservations.find(row => row.id === person.reservationId)!;
  const document = before.state.boardingDocuments.find(row => row.id === leg.boardingDocumentId)!;
  expect(document.token).toMatch(/^SIM:/);
  await page.goto(`/app/workspaces/${fixture.workspace.id}/gate/flights/${flightId}/manifest?runId=${fixture.run.runId}`);
  const manifest = page.getByRole("region", { name: "Flight manifest", exact: true });
  await manifest.getByRole("row").filter({ hasText: reservation.locator }).filter({ has: page.getByRole("button", { name, exact: true }) }).getByRole("button", { name, exact: true }).click();
  const scanner = page.getByRole("textbox", { name: "Scan virtual boarding token", exact: true });
  for (const label of ["Gate prepared", `Aircraft ${flight.aircraftId} acknowledged`, `Reader at ${flight.gate} acknowledged`]) {
    const check = page.getByRole("checkbox", { name: label, exact: true });
    await check.click(); await expect(check).toBeChecked(); await expect(check).toBeDisabled();
  }
  await page.getByRole("button", { name: "Start boarding", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stop boarding", exact: true })).toBeEnabled();
  const scanBefore = await currentNativeRun(page, fixture.run.runId);
  expect(scanBefore.state.passengerLegs.find(row => row.id === leg.id)!.boarded).toBe(false);

  const submissions: ReturnType<typeof commandEnvelopeSchema.parse>[] = [];
  let lost!: () => void;
  const lostReply = new Promise<void>(resolve => { lost = resolve; });
  const commands = `**${root}/commands`;
  await page.route(commands, async route => {
    const envelope = commandEnvelopeSchema.parse(route.request().postDataJSON());
    if (envelope.command !== "boardPassenger") { await route.continue(); return; }
    submissions.push(envelope);
    const actual = await route.fetch(); expect([200, 202]).toContain(actual.status());
    await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.passengerLegs.find(row => row.id === leg.id)!.boarded).toBe(true);
    await route.abort("failed"); lost();
  });
  await scanner.fill(document.token); await scanner.press("Enter"); await lostReply;
  const result = page.getByRole("status", { name: "Latest boarding result", exact: true });
  await expect(result).toContainText("Boarding result not confirmed");
  expect(submissions).toHaveLength(1);
  const originalId = submissions[0]!.operationId;
  await expect(result).toContainText(originalId);
  await expect(page.getByRole("button", { name: "Board", exact: true })).toBeDisabled();
  await page.unroute(commands);
  const originalPath = `${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${originalId}`;
  const first = originalRunResultSchema.parse(await (await page.request.get(originalPath)).json());
  expect(first.envelope).toEqual(submissions[0]); expect(first.receipt.outcome.status).toBe("committed");
  await page.getByRole("tab", { name: "Manifest", exact: true }).click();
  await page.getByRole("tab", { name: "Boarding", exact: true }).click();
  await expect(result).toContainText("Boarding result not confirmed");
  const newer = "SIM:newer-intent-must-survive:8";
  await scanner.fill(newer);
  const recovery = await holdNextRequest(page, `**${originalPath}`);
  await result.getByRole("button", { name: "Resolve original boarding request", exact: true }).click(); await recovery.started;
  const newest = newer + ":9";
  await scanner.fill(newest); recovery.release();
  await expect(result).toContainText("Boarding completed"); await expect(result).toContainText(originalId);
  await expect(scanner).toHaveValue(newest);
  await expect(page.getByRole("button", { name: "Board", exact: true })).toBeEnabled();
  const after = await currentNativeRun(page, fixture.run.runId);
  const recovered = originalRunResultSchema.parse(await (await page.request.get(originalPath)).json());
  expect(recovered).toEqual(first); expect(submissions).toHaveLength(1);
  expect(after.state.audit.filter(row => row.operationId === originalId && row.command === "boardPassenger")).toHaveLength(1);
  expect(after.state.passengerLegs.filter(row => row.id !== leg.id)).toEqual(scanBefore.state.passengerLegs.filter(row => row.id !== leg.id));
  expect(after.state.boardingDocuments).toEqual(scanBefore.state.boardingDocuments); expect(after.state.bags).toEqual(scanBefore.state.bags);
  await openBoardingSetup(page); await page.getByRole("button", { name: "Focus scanner", exact: true }).click(); await expect(scanner).toBeFocused();
  await info.attach("gate-manual-original-recovery-facts", { body: JSON.stringify({ submissions, first, recovered, latestDraft: newest, oneBoardingEffect: true, exactOriginalGet: true }), contentType: "application/json" });
});

test("P15-11 an unresolved Native manual SIM Original pauses its paired reader until explicit recovery and rearming", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, gate: { available: true, enabled: true }, lab: { available: true, enabled: true } }));
  await openHomeRun(page, fixture);
  const root = `${nativeOperating}/runs/${fixture.run.runId}`, flightId = "leg-102-20261004";
  const lobby = operatingWorkstationsSchema.parse(await (await page.request.get(root + "/workstations")).json()).workstations.find(row => row.mode === "lobby")!;
  // Use the manual traveller, outside generated boarding activity. Start
  // boarding legitimately dispatches due generated work in this paused fixture.
  async function prepare(command: CommandName, payload: Record<string, unknown>, expected: Record<string, number>) {
    const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command, workstationId: lobby.workstationId, expected, payload });
    const reply = await page.request.post(root + "/commands", { headers: fixture.headers, data: envelope });
    expect([200, 202]).toContain(reply.status());
    await expect.poll(async () => originalRunResultSchema.parse(await (await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${envelope.operationId}`)).json()).receipt.outcome.status).toBe("committed");
  }
  const initial = await currentNativeRun(page, fixture.run.runId), manual = initial.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!, seat = initial.state.seats.find(row => row.flightLegId === flightId && row.label === "20A")!;
  await prepare("assignSeat", { passengerLegId: manual.id, seat: seat.label }, { passengerLegRevision: manual.revision, targetSeatRevision: seat.revision });
  const seated = (await currentNativeRun(page, fixture.run.runId)).state.passengerLegs.find(row => row.id === manual.id)!;
  await prepare("checkIn", { passengerLegId: seated.id }, { passengerLegRevision: seated.revision });
  const advance = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: "advance", workstationId: lobby.workstationId, expected: {}, payload: { flightLegId: flightId, milestone: "boarding-open" } });
  const advanced = await page.request.post(root + "/commands", { headers: fixture.headers, data: advance });
  expect([200, 202]).toContain(advanced.status());
  await expect.poll(async () => originalRunResultSchema.parse(await (await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${advance.operationId}`)).json()).receipt.outcome.status).toBe("committed");
  const before = await currentNativeRun(page, fixture.run.runId), flight = before.state.flights.find(row => row.id === flightId)!;
  const leg = before.state.passengerLegs.find(row => row.id === manual.id)!;
  expect(leg).toMatchObject({ accepted: true, boarded: false, hold: null });
  const person = before.state.passengers.find(row => row.id === leg.passengerId)!, name = `${person.givenName} ${person.familyName}`;
  const reservation = before.state.reservations.find(row => row.id === person.reservationId)!;
  const document = before.state.boardingDocuments.find(row => row.id === leg.boardingDocumentId)!;
  expect(document.token).toMatch(/^SIM:/);
  await page.goto(`/app/workspaces/${fixture.workspace.id}/gate/flights/${flightId}/manifest?runId=${fixture.run.runId}`);
  const manifest = page.getByRole("region", { name: "Flight manifest", exact: true });
  await manifest.getByRole("row").filter({ hasText: reservation.locator }).filter({ has: page.getByRole("button", { name, exact: true }) }).getByRole("button", { name, exact: true }).click();
  const scanner = page.getByRole("textbox", { name: "Scan virtual boarding token", exact: true });
  for (const label of ["Gate prepared", `Aircraft ${flight.aircraftId} acknowledged`, `Reader at ${flight.gate} acknowledged`]) {
    const check = page.getByRole("checkbox", { name: label, exact: true });
    await check.click(); await expect(check).toBeChecked(); await expect(check).toBeDisabled();
  }
  await page.getByRole("button", { name: "Start boarding", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stop boarding", exact: true })).toBeEnabled();
  const scanBefore = await currentNativeRun(page, fixture.run.runId);
  expect(scanBefore.state.passengerLegs.find(row => row.id === leg.id)!.boarded).toBe(false);

  const panel = page.getByRole("region", { name: "Paired boarding pass reader", exact: true });
  await openReaderSetup(panel);
  await expect(panel.getByRole("button", { name: "Open emulator", exact: true })).toBeEnabled();
  const opened = page.waitForEvent("popup"), pairedReply = page.waitForResponse(reply => new URL(reply.url()).pathname === root + "/scanner/pairings" && reply.request().method() === "POST");
  await panel.getByRole("button", { name: "Open emulator", exact: true }).click();
  const reader = await opened, pairingResponse = await pairedReply; expect(pairingResponse.status()).toBe(201);
  const launch = scannerPairingReplySchema.parse(await pairingResponse.json());
  try {
    await expect(reader.getByRole("heading", { name: "Gate reader emulator", exact: true, level: 1 })).toBeVisible();
    await expect(panel).toContainText("Emulator connected");
    const loaded = reader.waitForResponse(reply => new URL(reply.url()).pathname === root + `/scanner/pairings/${launch.pairing.id}/passes/${leg.id}`);
    await reader.getByRole("button", { name: `Load pass for ${name}, seat ${leg.seat}`, exact: true }).click();
    const loadedResponse = await loaded; expect(loadedResponse.status()).toBe(200); const pass = issuedPassSchema.parse(await loadedResponse.json());
    expect(await reader.getByLabel("Loaded decoded payload", { exact: true }).textContent()).toBe(pass.rawPayload);
    await panel.getByRole("button", { name: "Arm reader", exact: true }).click();
    await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled();
  const submissions: ReturnType<typeof commandEnvelopeSchema.parse>[] = [];
  let lost!: () => void;
  const lostReply = new Promise<void>(resolve => { lost = resolve; });
  const commands = `**${root}/commands`;
  await page.route(commands, async route => {
    const envelope = commandEnvelopeSchema.parse(route.request().postDataJSON());
    if (envelope.command !== "boardPassenger") { await route.continue(); return; }
    submissions.push(envelope);
    const actual = await route.fetch(); expect([200, 202]).toContain(actual.status());
    await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.passengerLegs.find(row => row.id === leg.id)!.boarded).toBe(true);
    await route.abort("failed"); lost();
  });
  await scanner.fill(document.token); await scanner.press("Enter"); await lostReply;
  const result = page.getByRole("status", { name: "Latest boarding result", exact: true });
  await expect(result).toContainText("Boarding result not confirmed");
  await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled();
  await expect(panel.getByRole("button", { name: "Arm reader", exact: true })).toBeDisabled();
  await expect(panel.getByRole("button", { name: "Pause reader", exact: true })).toBeEnabled();
  const paused = scannerStateSchema.parse(await (await page.request.get(root + `/scanner/state?gateContextId=${launch.pairing.gateContextId}`)).json());
  expect(paused).toMatchObject({ armed: false, canScan: false });
  expect(await reader.getByLabel("Loaded decoded payload", { exact: true }).textContent()).toBe(pass.rawPayload);
  expect(submissions).toHaveLength(1);
  const originalId = submissions[0]!.operationId;
  await expect(result).toContainText(originalId);
  await expect(page.getByRole("button", { name: "Board", exact: true })).toBeDisabled();
  await page.unroute(commands);
  const originalPath = `${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${originalId}`;
  const first = originalRunResultSchema.parse(await (await page.request.get(originalPath)).json());
  expect(first.envelope).toEqual(submissions[0]); expect(first.receipt.outcome.status).toBe("committed");
  await page.getByRole("tab", { name: "Manifest", exact: true }).click();
  await page.getByRole("tab", { name: "Boarding", exact: true }).click();
  await expect(result).toContainText("Boarding result not confirmed");
  const newer = "SIM:newer-intent-must-survive:8";
  await scanner.fill(newer);
  const recovery = await holdNextRequest(page, `**${originalPath}`);
  await result.getByRole("button", { name: "Resolve original boarding request", exact: true }).click(); await recovery.started;
  const newest = newer + ":9";
  await scanner.fill(newest); recovery.release();
  await expect(result).toContainText("Boarding completed"); await expect(result).toContainText(originalId);
  await expect(scanner).toHaveValue(newest);
  await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled();
  await panel.getByRole("button", { name: "Arm reader", exact: true }).click();
  await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Board", exact: true })).toBeEnabled();
  const after = await currentNativeRun(page, fixture.run.runId);
  const recovered = originalRunResultSchema.parse(await (await page.request.get(originalPath)).json());
  expect(recovered).toEqual(first); expect(submissions).toHaveLength(1);
  expect(after.state.audit.filter(row => row.operationId === originalId && row.command === "boardPassenger")).toHaveLength(1);
  expect(after.state.passengerLegs.filter(row => row.id !== leg.id)).toEqual(scanBefore.state.passengerLegs.filter(row => row.id !== leg.id));
  expect(after.state.boardingDocuments).toEqual(scanBefore.state.boardingDocuments); expect(after.state.bags).toEqual(scanBefore.state.bags);
  await openBoardingSetup(page); await page.getByRole("button", { name: "Focus scanner", exact: true }).click(); await expect(scanner).toBeFocused();
  await info.attach("gate-manual-original-recovery-facts", { body: JSON.stringify({ submissions, first, recovered, latestDraft: newest, oneBoardingEffect: true, exactOriginalGet: true }), contentType: "application/json" });
  } finally { await reader.close(); }
});
