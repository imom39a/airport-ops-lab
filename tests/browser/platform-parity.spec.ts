import { openBoardingSetup } from "./support/native-reader-ui";
import { test, expect, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { commandEnvelopeSchema, productBootstrapSchema, originalRunResultSchema, journalEventSchema, operatingWorkstationsSchema, receiptSchema, snapshotSchema, type JournalEvent } from "@airline/contracts";
import { nativeHomeFixture, openHomeRun, currentNativeRun, nativeOperating, nativePlatform, chooseOwned } from "./support/product-home.js";
import { emptyEmployee } from "../support/product-platform-fixture.js";

const main = "leg-102-20261004";
test("P22-01 two independent named workstations complete the Normal domestic departure with the original 96/50 outcome", async ({ page: lobby, browser }, info) => {
  info.annotations.push({ type: "baseline-story", description: "browser:workstation.spec.ts:38:single" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(lobby), origin = new URL(lobby.url()).origin;
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, gate: { enabled: true, available: true }, lab: { enabled: true, available: true } }));
  await openHomeRun(lobby, fixture);
  const root = `${nativeOperating}/runs/${fixture.run.runId}`, before = await currentNativeRun(lobby, fixture.run.runId);
  const context = await browser.newContext({ baseURL: origin, viewport: { width: 1280, height: 800 } });
  const errors: string[] = [], commands: ReturnType<typeof commandEnvelopeSchema.parse>[] = [];
  const originalOwners = new Map<string, Page>();
  const record = (page: Page) => {
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/commands")) { const envelope = commandEnvelopeSchema.parse(request.postDataJSON()); commands.push(envelope); originalOwners.set(envelope.operationId, page); } });
  };
  record(lobby);
  async function pnr(locator: string) {
    await lobby.getByRole("button", { name: "Back to Home", exact: true }).click();
    await lobby.getByRole("button", { name: `Open PNR ${locator}`, exact: true }).click();
    await lobby.getByRole("button", { name: "Open Passenger Desk", exact: true }).click();
    await expect(lobby.getByRole("heading", { name: "Passenger Desk", exact: true, level: 1 })).toBeVisible();
  }
  async function seat(name: string, label: string) {
    await lobby.getByRole("tab", { name: "Seats", exact: true }).click(); await chooseOwned(lobby, "Seat traveller", name);
    const map = lobby.getByRole("region", { name: "Seat map", exact: true });
    await map.getByRole("button", { name: `Seat ${label}, free`, exact: true }).click();
    await map.getByRole("button", { name: `Assign ${label}`, exact: true }).click();
    await expect(map.getByRole("status", { name: `Seat assignment for ${name}`, exact: true })).toContainText("Completed");
  }
  async function advance(label: string) {
    await lobby.goto(`/app/workspaces/${fixture.workspace.id}/lab?runId=${fixture.run.runId}`);
    await expect(lobby.getByRole("heading", { name: "Lab", exact: true, level: 1 })).toBeVisible();
    await chooseOwned(lobby, "Lab workstation station", `JFK · ${before.state.stations.find(row => row.code === "JFK")!.name}`);
    await lobby.getByRole("button", { name: "Use this station", exact: true }).click();
    await lobby.getByRole("button", { name: "Run controls", exact: true }).click();
    const dialog = lobby.getByRole("dialog", { name: "Run controls", exact: true });
    const target = before.state.flights.find(row => row.id === main)!;
    await chooseOwned(lobby, "Run control flight", `${target.displayFlight} · ${target.departureStation} → ${target.arrivalStation} · ${target.departureLocalDate ?? target.originDate}`);
    await chooseOwned(lobby, "Advance to milestone", label);
    await dialog.getByRole("button", { name: "Advance and pause", exact: true }).click();
    await expect(dialog.getByRole("region", { name: "Run control feedback", exact: true })).toContainText("Run control result");
    await dialog.getByRole("button", { name: "Close dialog", exact: true }).click();
  }
  try {
    const gate = await context.newPage(); record(gate);
    expect((await gate.request.post("/api/auth/sign-in/username", { headers: { Origin: origin }, data: { username: emptyEmployee.username, password: emptyEmployee.password } })).status()).toBe(200);
    const bootstrap = productBootstrapSchema.parse(await (await gate.request.get("/api/v1/app/bootstrap")).json()), actorId = bootstrap.identity.actorId;
    expect(actorId).not.toBe(fixture.actorId);
    expect((await lobby.request.post(`${nativePlatform}/tenants/${fixture.tenant.id}/memberships`, { headers: fixture.headers, data: { actorId, role: "member" } })).status()).toBe(201);
    expect((await lobby.request.post(`${nativePlatform}/workspaces/${fixture.workspace.id}/grants`, { headers: fixture.headers, data: { actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"] } })).status()).toBe(201);
    const invite = await lobby.request.post(`${nativeOperating}/lab/runs/${fixture.run.runId}/invitations`, { headers: fixture.headers, data: { role: "airport-agent" } }); expect(invite.status()).toBe(201);
    expect((await gate.request.post(nativeOperating + "/invitations/redeem", { headers: { Origin: origin, "X-CSRF-Token": bootstrap.csrfToken }, data: { token: (await invite.json()).token } })).status()).toBe(200);
    await gate.goto(`/app/workspaces/${fixture.workspace.id}/gate/flights/${main}/boarding?runId=${fixture.run.runId}`);
    await expect(gate.getByRole("heading", { name: "Gate", exact: true, level: 1 })).toBeVisible();
    const scanner = gate.getByRole("textbox", { name: "Scan virtual boarding token", exact: true });
    await scanner.fill("draft retained during lobby work");
    await lobby.getByRole("button", { name: "Open PNR LAB100", exact: true }).click();
    await lobby.getByRole("button", { name: "Open Passenger Desk", exact: true }).click();
    await seat("Maya Rios", "20A"); await seat("Noah Rios", "20B");
    await lobby.getByRole("tab", { name: "Overview", exact: true }).click();
    await lobby.getByRole("button", { name: "Check in 2 selected travellers", exact: true }).click();
    await expect.poll(async () => (await currentNativeRun(lobby, fixture.run.runId)).state.passengerLegs.filter(row => ["pax-001-leg-102", "pax-002-leg-102"].includes(row.id) && row.accepted).length).toBe(2);
    for (const [name, id] of [["Maya Rios", "pax-001-leg-102"], ["Noah Rios", "pax-002-leg-102"]]) {
      await lobby.getByRole("region", { name: "Passenger roster", exact: true }).getByRole("button", { name, exact: true }).click();
      await lobby.getByRole("button", { name: "Output pass", exact: true }).click();
      await expect.poll(async () => {
        const current = await currentNativeRun(lobby, fixture.run.runId), document = current.state.boardingDocuments.find(row => row.passengerLegId === id)!;
        return current.state.printJobs.filter(row => row.documentId === document.id && row.documentKind === "pass" && row.state === "succeeded").length;
      }).toBe(1);
      await lobby.getByRole("tab", { name: "Bags", exact: true }).click(); await chooseOwned(lobby, "Bag traveller", name);
      await lobby.getByRole("spinbutton", { name: "Bag weight (kg)", exact: true }).fill("18");
      await lobby.getByRole("button", { name: "Accept one bag", exact: true }).click();
      await expect.poll(async () => (await currentNativeRun(lobby, fixture.run.runId)).state.bags.filter(row => row.passengerLegId === id && row.accepted).length).toBe(1);
      await lobby.getByRole("tab", { name: "Overview", exact: true }).click();
    }
    await expect(scanner).toHaveValue("draft retained during lobby work");
    await pnr("LAB101");
    await lobby.getByRole("button", { name: "Check in 2 selected travellers", exact: true }).click();
    await expect(lobby.getByRole("status", { name: "Party check-in results", exact: true })).toContainText("Resolve the review hold");
    await lobby.getByRole("region", { name: "Passenger roster", exact: true }).getByRole("button", { name: "Lina Patel", exact: true }).click();
    await lobby.getByRole("button", { name: "Resolve review hold", exact: true }).click();
    await lobby.getByRole("textbox", { name: "Resolution reason", exact: true }).fill("Synthetic eligibility review completed for this demo.");
    await lobby.getByRole("button", { name: "Resolve hold", exact: true }).click();
    await expect(lobby.getByRole("dialog")).toHaveCount(0);
    const lina = lobby.getByRole("region", { name: "Passenger roster", exact: true }).getByRole("checkbox", { name: "Select Lina Patel", exact: true });
    if (!(await lina.isChecked())) await lina.check();
    await lobby.getByRole("button", { name: "Check in 1 selected traveller", exact: true }).click();
    await expect.poll(async () => (await currentNativeRun(lobby, fixture.run.runId)).state.passengerLegs.find(row => row.id === "pax-003-leg-102")!.accepted).toBe(true);
    await lobby.getByRole("button", { name: "Output pass", exact: true }).click();
    await advance("Boarding opens");
    const flight = (await currentNativeRun(gate, fixture.run.runId)).state.flights.find(row => row.id === main)!;
    for (const label of ["Gate prepared", `Aircraft ${flight.aircraftId} acknowledged`, `Reader at ${flight.gate} acknowledged`]) {
      const box = gate.getByRole("checkbox", { name: label, exact: true }); await box.click(); await expect(box).toBeChecked();
    }
    await gate.getByRole("button", { name: "Start boarding", exact: true }).click(); await expect(gate.getByRole("button", { name: "Stop boarding", exact: true })).toBeEnabled();
    const issued = (await currentNativeRun(gate, fixture.run.runId)).state.boardingDocuments;
    for (const id of ["pax-001-leg-102", "pax-002-leg-102", "pax-003-leg-102"]) {
      await scanner.fill(issued.find(row => row.passengerLegId === id)!.token); await scanner.press("Enter");
      await expect.poll(async () => (await currentNativeRun(gate, fixture.run.runId)).state.passengerLegs.find(row => row.id === id)!.boarded).toBe(true);
    }
    await scanner.fill(issued.find(row => row.passengerLegId === "pax-001-leg-102")!.token); await scanner.press("Enter");
    await expect(gate.getByRole("status", { name: "Latest boarding result", exact: true })).toContainText("Already boarded");
    await openBoardingSetup(gate);
    await gate.getByRole("button", { name: "Load wrong-flight sample", exact: true }).click(); await scanner.press("Enter");
    await expect(gate.getByRole("status", { name: "Latest boarding result", exact: true })).toContainText("Wrong flight");
    await advance("Boarding closes");
    await gate.getByRole("button", { name: "Stop boarding", exact: true }).click();
    await gate.getByRole("tab", { name: "Closeout", exact: true }).click(); await gate.getByRole("button", { name: "Close out flight", exact: true }).click();
    await expect.poll(async () => (await currentNativeRun(gate, fixture.run.runId)).state.flights.find(row => row.id === main)!.mode).toBe("closed");
    const after = await currentNativeRun(gate, fixture.run.runId), legs = after.state.passengerLegs.filter(row => row.flightLegId === main), bags = after.state.bags.filter(row => legs.some(leg => leg.id === row.passengerLegId));
    expect(legs.filter(row => row.accepted && row.boarded)).toHaveLength(96); expect(bags.filter(row => row.accepted && row.loaded)).toHaveLength(50);
    expect(new Set(legs.map(row => row.seat)).size).toBe(96); expect(after.state.coupons.every(row => row.status === "usable")).toBe(true);
    expect(commands.filter(row => row.command === "boardPassenger")).toHaveLength(5);
    for (const envelope of commands) {
      const reply = await originalOwners.get(envelope.operationId)!.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${envelope.operationId}`); expect(reply.status()).toBe(200);
      const original = originalRunResultSchema.parse(await reply.json()); expect(original.envelope).toEqual(envelope);
    }
    expect(errors).toEqual([]);
    await info.attach("native-normal-departure-parity", { body: JSON.stringify({ baselineStoryId: "browser:workstation.spec.ts:38:single", actorIds: [fixture.actorId, actorId], runId: fixture.run.runId, preset: before.run.preset, seed: before.state.seed, commands, outcome: { acceptedAndBoarded: 96, acceptedAndLoaded: 50, uniqueSeats: 96, allCouponsUsable: true }, normalization: "Named identity and generated IDs differ; no normalization of operational outcomes or Original envelopes." }), contentType: "application/json" });
    await gate.screenshot({ path: info.outputPath("native-normal-closeout.png"), fullPage: true });
  } finally { await context.close(); }
});

test("P22-04 Native Core recovery keeps the failed output issuance and explicitly rebinds the scheduled gate change before boarding", async ({ page: lobby, browser }, info) => {
  info.annotations.push({ type: "baseline-story", description: "browser:recovery.spec.ts:51:single" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(lobby, "core-recovery"), origin = new URL(lobby.url()).origin;
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, gate: { enabled: true, available: true }, lab: { enabled: true, available: true } }));
  await openHomeRun(lobby, fixture);
  // This independent Gate API context can reuse an idle HTTP connection after
  // Lobby output completes. Retry only ECONNRESET on this idempotent observation.
  const coreSnapshot = async (page: Page, runId: string) => {
    const response = await page.request.get(`${nativeOperating}/runs/${runId}/snapshot`, { maxRetries: 1 });
    expect(response.status()).toBe(200); return snapshotSchema.parse(await response.json());
  };
  const context = await browser.newContext({ baseURL: origin }), gate = await context.newPage();
  try {
    expect((await gate.request.post("/api/auth/sign-in/username", { headers: { Origin: origin }, data: { username: emptyEmployee.username, password: emptyEmployee.password } })).status()).toBe(200);
    const identity = productBootstrapSchema.parse(await (await gate.request.get("/api/v1/app/bootstrap")).json()), actorId = identity.identity.actorId;
    expect(actorId).not.toBe(fixture.actorId);
    expect((await lobby.request.post(`${nativePlatform}/tenants/${fixture.tenant.id}/memberships`, { headers: fixture.headers, data: { actorId, role: "member" } })).status()).toBe(201);
    expect((await lobby.request.post(`${nativePlatform}/workspaces/${fixture.workspace.id}/grants`, { headers: fixture.headers, data: { actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"] } })).status()).toBe(201);
    const invitation = await lobby.request.post(`${nativeOperating}/lab/runs/${fixture.run.runId}/invitations`, { headers: fixture.headers, data: { role: "airport-agent" } }); expect(invitation.status()).toBe(201);
    expect((await gate.request.post(nativeOperating + "/invitations/redeem", { headers: { Origin: origin, "X-CSRF-Token": identity.csrfToken }, data: { token: (await invitation.json()).token } })).status()).toBe(200);
    await gate.goto(`/app/workspaces/${fixture.workspace.id}/gate/flights/${main}/boarding?runId=${fixture.run.runId}`);
    await expect(gate.getByRole("heading", { name: "Gate", exact: true, level: 1 })).toBeVisible();
    await lobby.getByRole("button", { name: "Open PNR LAB100", exact: true }).click(); await lobby.getByRole("button", { name: "Open Passenger Desk", exact: true }).click();
    await lobby.getByRole("tab", { name: "Seats", exact: true }).click(); await lobby.getByRole("button", { name: "Seat 20A, free", exact: true }).click(); await lobby.getByRole("button", { name: "Assign 20A", exact: true }).click();
    await expect(lobby.getByRole("status", { name: "Seat assignment for Maya Rios", exact: true })).toContainText("Completed");
    await lobby.getByRole("tab", { name: "Overview", exact: true }).click(); await lobby.getByRole("button", { name: "Check in 2 selected travellers", exact: true }).click();
    await expect.poll(async () => (await coreSnapshot(lobby, fixture.run.runId)).state.passengerLegs.find(row => row.id === "pax-001-leg-102")!.accepted).toBe(true);
    const issued = (await coreSnapshot(lobby, fixture.run.runId)).state.boardingDocuments.find(row => row.passengerLegId === "pax-001-leg-102")!;
    await lobby.getByRole("button", { name: "Output pass", exact: true }).click();
    await expect(lobby.getByRole("region", { name: "Active traveller", exact: true })).toContainText("Output failed");
    await lobby.getByRole("button", { name: "Reprint pass", exact: true }).click();
    await expect.poll(async () => (await coreSnapshot(lobby, fixture.run.runId)).state.printJobs.filter(row => row.documentId === issued.id).map(row => row.state)).toEqual(["failed", "succeeded"]);
    expect((await coreSnapshot(lobby, fixture.run.runId)).state.boardingDocuments.find(row => row.id === issued.id)!.token).toBe(issued.token);
    await lobby.goto(`/app/workspaces/${fixture.workspace.id}/lab?runId=${fixture.run.runId}`);
    await chooseOwned(lobby, "Lab workstation station", "JFK · New York John F. Kennedy"); await lobby.getByRole("button", { name: "Use this station", exact: true }).click();
    const controls = lobby.getByRole("dialog", { name: "Run controls", exact: true });
    async function advance() {
      await lobby.getByRole("button", { name: "Run controls", exact: true }).click();
      await chooseOwned(lobby, "Run control flight", "LAB102 · JFK → BOS · 2026-10-04");
      await chooseOwned(lobby, "Advance to milestone", "Boarding opens");
      await controls.getByRole("button", { name: "Advance and pause", exact: true }).click();
      await expect(controls.getByRole("region", { name: "Run control feedback", exact: true })).toContainText("Run control result");
      await controls.getByRole("button", { name: "Close dialog", exact: true }).click();
    }
    async function ready(label: string) {
      const flight = (await coreSnapshot(gate, fixture.run.runId)).state.flights.find(row => row.id === main)!;
      for (const name of ["Gate prepared", `Aircraft ${flight.aircraftId} acknowledged`, `Reader at ${label} acknowledged`]) { const box = gate.getByRole("checkbox", { name, exact: true }); if (!(await box.isChecked())) await box.click(); await expect(box).toBeChecked(); }
      await gate.getByRole("button", { name: "Start boarding", exact: true }).click(); await expect(gate.getByRole("button", { name: "Stop boarding", exact: true })).toBeEnabled();
    }
    await advance(); await ready("B12");
    await lobby.getByRole("button", { name: "Run controls", exact: true }).click();
    for (let index = 0; index < 40; ++index) {
      if ((await coreSnapshot(lobby, fixture.run.runId)).state.flights.find(row => row.id === main)!.gate === "B18") break;
      const step = controls.getByRole("button", { name: "Step next activity", exact: true }); await step.click(); await expect(step).toBeEnabled();
    }
    await controls.getByRole("button", { name: "Close dialog", exact: true }).click();
    const moved = await coreSnapshot(gate, fixture.run.runId), flight = moved.state.flights.find(row => row.id === main)!;
    expect(flight).toMatchObject({ gate: "B18", estimatedDeparture: "2026-10-04T18:15:00.000Z", mode: "paused" });
    const bind = gate.getByRole("button", { name: "Bind reader to B18", exact: true }); await expect(bind).toBeVisible();
    const scanner = gate.getByRole("textbox", { name: "Scan virtual boarding token", exact: true }); await scanner.fill(issued.token); await scanner.press("Enter");
    await expect(gate.getByRole("status", { name: "Latest boarding result", exact: true })).toContainText("Review required");
    expect((await coreSnapshot(gate, fixture.run.runId)).state.passengerLegs.find(row => row.id === "pax-001-leg-102")!.boarded).toBe(false);
    await bind.click(); await expect(bind).toHaveCount(0); await advance(); await ready("B18"); await scanner.fill(issued.token); await scanner.press("Enter");
    await expect.poll(async () => (await coreSnapshot(gate, fixture.run.runId)).state.passengerLegs.find(row => row.id === "pax-001-leg-102")!.boarded).toBe(true);
    const after = await coreSnapshot(gate, fixture.run.runId);
    expect(after.state.boardingDocuments.find(row => row.id === issued.id)!.token).toBe(issued.token); expect(after.state.printJobs.filter(row => row.documentId === issued.id).map(row => row.state)).toEqual(["failed", "succeeded"]);
    const manualBoarding = after.state.audit.filter(row => row.command === "boardPassenger" && row.actorId === actorId && row.outcome.status === "committed");
    expect(manualBoarding).toHaveLength(1);
    const originalBoardingReply = await gate.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${manualBoarding[0]!.operationId}`);
    expect(originalBoardingReply.status()).toBe(200);
    const originalBoarding = originalRunResultSchema.parse(await originalBoardingReply.json());
    expect(originalBoarding.envelope.payload).toMatchObject({ flightLegId: main, token: issued.token });
    expect(originalBoarding.receipt.outcome.status).toBe("committed");
    await info.attach("native-core-recovery-public-results", { body: JSON.stringify({ preset: fixture.run.run.preset, actors: [fixture.actorId, actorId], runId: fixture.run.runId, issuance: issued, movedFlight: flight, finalFlight: after.state.flights.find(row => row.id === main), jobs: after.state.printJobs.filter(row => row.documentId === issued.id), boarding: after.state.audit.filter(row => row.command === "boardPassenger") }), contentType: "application/json" });
  } finally { await context.close(); }
});

test("P22-03 Native Home Passenger and Gate retain keyboard servicing and usable layouts at every baseline viewport", async ({ page }, info) => {
  info.annotations.push({ type: "baseline-story", description: "browser:usability.spec.ts:4:single" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page), errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, gate: { enabled: true, available: true }, lab: { enabled: true, available: true } }));
  await openHomeRun(page, fixture);
  const query = page.getByRole("textbox", { name: "Find a flight, PNR, or passenger", exact: true });
  await query.fill("LAB100"); const result = page.waitForResponse(reply => new URL(reply.url()).pathname.endsWith("/search") && new URL(reply.url()).searchParams.get("q") === "LAB100");
  await query.press("Enter"); expect((await result).status()).toBe(200);
  const open = page.getByRole("button", { name: "Open PNR LAB100", exact: true }); await open.focus(); await open.press("Enter");
  const observedContext = await currentNativeRun(page, fixture.run.runId), contextFlight = observedContext.state.flights.find(row => row.id === main)!;
  const operatingContext = page.getByRole("region", { name: "Operating context", exact: true });
  for (const value of [fixture.workspace.name, observedContext.runId.slice(0, 8), "Facilitator", "Paused", `${observedContext.clock.speed}×`]) await expect(operatingContext).toContainText(value);
  const flightContext = page.getByRole("region", { name: "Flight and reservation context", exact: true });
  await flightContext.getByText("Flight details", { exact: true }).click();
  await expect(flightContext).toContainText(contextFlight.aircraftId);
  await expect(flightContext).toContainText(`${observedContext.state.layouts.find(row => row.id === contextFlight.layoutId)!.capacity} seats`);
  const zone = observedContext.state.stations.find(row => row.code === contextFlight.departureStation)!.timeZone;
  const localTime = (instant: number) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(instant));
  const cutoff = Date.parse(contextFlight.estimatedDeparture) - 30 * 60_000, boardingCloses = Date.parse(contextFlight.estimatedDeparture) - 5 * 60_000;
  await expect(flightContext.getByText("Check-in / bags close", { exact: true }).locator("..")).toContainText(localTime(cutoff));
  await expect(flightContext.getByText("Boarding", { exact: true }).locator("..")).toContainText(`${localTime(cutoff)}–${localTime(boardingCloses)}`);
  await page.getByRole("button", { name: "Open Passenger Desk", exact: true }).click();
  await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText(`${fixture.workspace.name} · ${fixture.workspace.mode}`);
  const seats = page.getByRole("tab", { name: "Seats", exact: true }); await seats.focus(); await seats.press("Enter");
  const target = page.getByRole("button", { name: "Seat 20A, free", exact: true }); await target.focus(); await target.press("Enter");
  const assign = page.getByRole("button", { name: "Assign 20A", exact: true }); await assign.focus(); await assign.press("Enter");
  await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.passengerLegs.find(row => row.id === "pax-001-leg-102")!.seat).toBe("20A");
  await page.getByRole("button", { name: "Back to Home", exact: true }).click();
  await page.getByRole("textbox", { name: "Find a flight, PNR, or passenger", exact: true }).fill("LAB101");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("button", { name: "Open PNR LAB101", exact: true }).click();
  await page.getByRole("button", { name: "Open Passenger Desk", exact: true }).click();
  await page.getByRole("region", { name: "Passenger roster", exact: true }).getByRole("button", { name: "Lina Patel", exact: true }).click();
  const hold = page.getByRole("button", { name: "Resolve review hold", exact: true }); await hold.focus(); await hold.press("Enter");
  const modal = page.getByRole("dialog"), reason = page.getByRole("textbox", { name: "Resolution reason", exact: true });
  await expect(reason).toBeFocused(); await expect(modal.getByRole("button", { name: "Resolve hold", exact: true })).toBeDisabled();
  await reason.fill("Reviewed synthetic eligibility in the lab.");
  for (let index = 0; index < 8; ++index) { await page.keyboard.press("Tab"); expect(await modal.evaluate(element => element.contains(document.activeElement))).toBe(true); }
  await page.keyboard.press("Escape"); await expect(modal).toHaveCount(0); await expect(hold).toBeFocused();
  const passengerUrl = page.url();
  await page.goto(`/app/workspaces/${fixture.workspace.id}/lab?runId=${fixture.run.runId}`);
  await chooseOwned(page, "Lab workstation station", "JFK · New York John F. Kennedy");
  await page.getByRole("button", { name: "Use this station", exact: true }).click();
  const controls = page.getByRole("button", { name: "Run controls", exact: true });
  await controls.focus(); await controls.press("Enter"); const drawer = page.getByRole("dialog", { name: "Run controls", exact: true });
  for (let index = 0; index < 12; ++index) { await page.keyboard.press("Tab"); expect(await drawer.evaluate(element => element.contains(document.activeElement))).toBe(true); }
  await page.keyboard.press("Escape"); await expect(drawer).toHaveCount(0); await expect(controls).toBeFocused();
  await page.goto(passengerUrl); await expect(page.getByRole("heading", { name: "Passenger Desk", exact: true, level: 1 })).toBeVisible();
  const measurements: { screen: string; width: number; height: number; overflow: boolean; visibleRows?: number }[] = [];
  for (const screen of ["Passenger", "Home", "Gate"]) {
    if (screen === "Home") {
      await page.getByRole("button", { name: "Back to Home", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Home", exact: true, level: 1 })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Upcoming departures", exact: true })).toBeVisible();
      await expect(page.getByRole("region", { name: "Dated departures table", exact: true }).getByRole("row")).toHaveCount(fixture.run.state.flights.filter(row => row.departureStation === "JFK" && (row.departureLocalDate ?? row.originDate) === "2026-10-04").length + 1);
    }
    if (screen === "Gate") {
      await expect(page.getByRole("textbox", { name: "Find a flight, PNR, or passenger", exact: true })).toHaveValue("");
      await page.getByRole("row").filter({ hasText: "LAB102" }).getByRole("button", { name: "Gate", exact: true }).click();
      await page.getByRole("tab", { name: "Manifest", exact: true }).click();
    }
    for (const [width, height] of [[1440, 900], [1280, 800], [1024, 800], [390, 844], [320, 600]]) {
      await page.setViewportSize({ width: width!, height: height! });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      let visibleRows: number | undefined;
      if (screen === "Gate") {
        const table = page.getByRole("region", { name: "Gate travellers", exact: true });
        await table.scrollIntoViewIfNeeded();
        visibleRows = await table.evaluate(element => { const box = element.getBoundingClientRect(); return [...element.querySelectorAll("tbody tr")].filter(row => { const bounds = row.getBoundingClientRect(); return bounds.top >= box.top && bounds.bottom <= Math.min(box.bottom, innerHeight); }).length; });
        if (width! >= 1280) expect(visibleRows).toBeGreaterThanOrEqual(12);
        if (width === 320) { await table.focus(); await page.keyboard.press("ArrowRight"); await expect.poll(() => table.evaluate(element => element.scrollLeft)).toBeGreaterThan(0); }
      }
      measurements.push({ screen, width: width!, height: height!, overflow: false, visibleRows });
      await page.screenshot({ path: info.outputPath(`native-${screen.toLowerCase()}-${width}.png`), fullPage: true });
    }
  }
  await page.getByRole("tab", { name: "Boarding", exact: true }).click();
  await openBoardingSetup(page);
  await page.getByRole("button", { name: "Focus scanner", exact: true }).click(); await expect(page.getByRole("textbox", { name: "Scan virtual boarding token", exact: true })).toBeFocused();
  expect(errors).toEqual([]);
  await info.attach("native-responsive-keyboard-public-results", { body: JSON.stringify({ measurements, errors, assignedSeat: (await currentNativeRun(page, fixture.run.runId)).state.passengerLegs.find(row => row.id === "pax-001-leg-102")!.seat, holdResolved: false, viewAdaptation: "Gate manifest has its own accessible task; the original count and viewport assertions remain." }), contentType: "application/json" });
});

test("P22-02 Native Passenger recovers a repeated and missing live transaction without losing its newer seat draft", async ({ page }, info) => {
  info.annotations.push({ type: "baseline-story", description: "browser:transport-recovery.spec.ts:6:single" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  await page.addInitScript(() => {
    const Native = window.EventSource, streams: EventSource[] = [];
    Object.defineProperty(window, "__parityStreams", { value: streams });
    window.EventSource = class extends Native { constructor(url: string | URL, options?: EventSourceInit) { super(url, options); streams.push(this); } };
  });
  const fixture = await nativeHomeFixture(page), origin = new URL(page.url()).origin, root = `${nativeOperating}/runs/${fixture.run.runId}`;
  await openHomeRun(page, fixture);
  await page.getByRole("button", { name: "Open PNR LAB100", exact: true }).click();
  await page.getByRole("button", { name: "Open Passenger Desk", exact: true }).click();
  await page.getByRole("tab", { name: "Seats", exact: true }).click();
  const map = page.getByRole("region", { name: "Seat map", exact: true });
  await map.getByRole("button", { name: "Seat 20A, free", exact: true }).click();
  await map.getByRole("button", { name: "Assign 20A", exact: true }).click();
  await expect(map.getByRole("status", { name: "Seat assignment for Maya Rios", exact: true })).toContainText("Completed");
  await map.getByRole("button", { name: "Seat 20C, free", exact: true }).click();
  const before = await currentNativeRun(page, fixture.run.runId);
  const registration = operatingWorkstationsSchema.parse(await (await page.request.get(root + "/workstations")).json()).workstations.find(row => row.mode === "lobby")!;
  const cookie = (await page.context().cookies()).map(row => `${row.name}=${row.value}`).join("; ");
  const headers = { ...fixture.headers, Cookie: cookie, "Content-Type": "application/json" };
  const read = async () => { const reply = await fetch(origin + root + "/snapshot", { headers }); expect(reply.status).toBe(200); return snapshotSchema.parse(await reply.json()); };
  async function command(envelope: ReturnType<typeof commandEnvelopeSchema.parse>) {
    const reply = await fetch(origin + root + "/commands", { method: "POST", headers, body: JSON.stringify(envelope) }); expect(reply.status).toBe(200);
    const receipt = receiptSchema.parse(await reply.json()); expect(receipt.outcome.status).toBe("committed"); return receipt;
  }
  await page.context().setOffline(true);
  await page.evaluate(() => { for (const stream of (window as unknown as { __parityStreams: EventSource[] }).__parityStreams) if (stream.readyState !== EventSource.CLOSED) stream.dispatchEvent(new Event("error")); });
  await expect(page.getByRole("button", { name: "Assign 20C", exact: true })).toBeDisabled();
  const noah = before.state.passengerLegs.find(row => row.id === "pax-002-leg-102")!, target = before.state.seats.find(row => row.flightLegId === noah.flightLegId && row.label === "20B")!;
  const seatEnvelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: "assignSeat", workstationId: registration.workstationId, expected: { passengerLegRevision: noah.revision, targetSeatRevision: target.revision }, payload: { passengerLegId: noah.id, seat: "20B" } });
  await command(seatEnvelope);
  const seated = (await read()).state.passengerLegs.find(row => row.id === noah.id)!;
  const checkEnvelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: "checkIn", workstationId: registration.workstationId, expected: { passengerLegRevision: seated.revision }, payload: { passengerLegId: noah.id } });
  await command(checkEnvelope);
  const after = await read(); expect(after.cursor.sequence).toBe(before.cursor.sequence + 2);
  const controller = new AbortController(), transactions: JournalEvent[] = [];
  const reply = await fetch(`${origin}${root}/events?after=${before.cursor.sequence - 1}&workstationId=${registration.workstationId}`, { headers, signal: controller.signal }); expect(reply.status).toBe(200);
  const reader = reply.body!.getReader(), decoder = new TextDecoder(); let buffer = "";
  try {
    while (!transactions.some(row => row.sequence === after.cursor.sequence)) {
      const chunk = await reader.read(); expect(chunk.done).toBe(false); buffer += decoder.decode(chunk.value, { stream: true });
      let boundary: number;
      while ((boundary = buffer.indexOf("\n\n")) >= 0) {
        const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
        if (frame.includes("event: transaction")) transactions.push(journalEventSchema.parse(JSON.parse(frame.split("\n").filter(line => line.startsWith("data:")).map(line => line.slice(5).trim()).join("\n"))));
      }
    }
  } finally { controller.abort(); reader.releaseLock(); }
  const repeated = transactions.find(row => row.sequence === before.cursor.sequence)!, withGap = transactions.find(row => row.sequence === after.cursor.sequence)!;
  expect(repeated).toBeTruthy(); expect(withGap.operationId).toBe(checkEnvelope.operationId);
  let injected = false;
  await page.route(`**${root}/events?**`, async route => {
    if (injected) { await route.continue(); return; } injected = true;
    const body = [repeated, withGap].map(event => `id: ${event.runId}:${event.sequence}\nevent: transaction\ndata: ${JSON.stringify(event)}\n\n`).join("");
    await route.fulfill({ status: 200, contentType: "text/event-stream", headers: { "Cache-Control": "no-cache" }, body });
  });
  const fresh = page.waitForResponse(response => new URL(response.url()).pathname === root + "/snapshot" && response.request().method() === "GET");
  await page.context().setOffline(false); expect((await fresh).status()).toBe(200);
  await expect.poll(() => injected).toBe(true);
  await expect(map.getByRole("button", { name: "Seat 20C, free", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(map.getByRole("button", { name: "Assign 20C", exact: true })).toBeEnabled();
  await expect(map.getByRole("heading", { name: "Choose a seat for Maya Rios", exact: true })).toBeVisible();
  await map.getByRole("button", { name: "Assign 20C", exact: true }).click();
  await expect.poll(async () => (await read()).state.passengerLegs.find(row => row.id === "pax-001-leg-102")!.seat).toBe("20C");
  const final = await read(); expect(final.state.passengerLegs.find(row => row.id === noah.id)).toMatchObject({ seat: "20B", accepted: true });
  expect(final.state.audit.filter(row => row.operationId === checkEnvelope.operationId)).toHaveLength(1);
  expect(final.state.seats.filter(row => row.flightLegId === noah.flightLegId && ["20B", "20C"].includes(row.label)).map(row => row.passengerLegId).sort()).toEqual(["pax-001-leg-102", "pax-002-leg-102"]);
  await info.attach("native-repeated-gap-transactions-and-effects", { body: JSON.stringify({ before: before.cursor, after: after.cursor, repeated, withGap, seatEnvelope, checkEnvelope, preservedDraft: "20C", finalSeats: final.state.passengerLegs.filter(row => ["pax-001-leg-102", "pax-002-leg-102"].includes(row.id)) }), contentType: "application/json" });
});
