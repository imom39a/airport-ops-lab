import { expect, type Browser, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { commandEnvelopeSchema, FULL_RUN_READ_CAPABILITIES, operatingWorkstationsSchema, originalRunResultSchema, productBootstrapSchema, receiptSchema, type Preset } from "@airline/contracts";
import { issuedPassSchema, scannerPairingReplySchema, scannerRosterSchema, scannerScanFrameSchema, type ScannerScanFrame } from "@airline/contracts/scanner";
import { nativeHomeFixture, openHomeRun, currentNativeRun, nativeOperating, nativePlatform, chooseOwned } from "./product-home";
import { platformEmployee } from "../../support/product-platform-fixture";

export type NativeReaderRun = { fixture: Awaited<ReturnType<typeof nativeHomeFixture>>; root: string; snapshot: () => ReturnType<typeof currentNativeRun> };

/** The same Native readiness sequence as Gate's public story, with real UI controls. */
export async function nativePairedReader(page: Page, preset: Preset = "normal", beforeBoarding?: (run: NativeReaderRun) => Promise<void>, afterAdvance?: (run: NativeReaderRun) => Promise<void>) {
  const fixture = await nativeHomeFixture(page, preset, ["JFK", "ATL", "BOS", "ORD"]), flightId = "leg-102-20261004", root = `${nativeOperating}/runs/${fixture.run.runId}`;
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, gate: { available: true, enabled: true }, lab: { available: true, enabled: true } }));
  await openHomeRun(page, fixture);
  await beforeBoarding?.({ fixture, root, snapshot: () => currentNativeRun(page, fixture.run.runId) });
  const lobbyReply = await page.request.get(root + "/workstations"); expect(lobbyReply.status()).toBe(200);
  const lobby = operatingWorkstationsSchema.parse(await lobbyReply.json()).workstations.find(row => row.mode === "lobby")!; expect(lobby).toBeTruthy();
  const advance = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: "advance", workstationId: lobby.workstationId, expected: {}, payload: { flightLegId: flightId, milestone: "boarding-open" } });
  const advanced = await page.request.post(root + "/commands", { headers: fixture.headers, data: advance }); expect([200, 202]).toContain(advanced.status());
  await expect.poll(async () => {
    const reply = await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${advance.operationId}`); expect(reply.status()).toBe(200);
    return originalRunResultSchema.parse(await reply.json()).receipt.outcome.status;
  }).toBe("committed");
  await afterAdvance?.({ fixture, root, snapshot: () => currentNativeRun(page, fixture.run.runId) });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/gate/flights/${flightId}/boarding?runId=${fixture.run.runId}`);
  await expect(page.getByRole("heading", { name: "Gate", exact: true, level: 1 })).toBeVisible();
  const flight = (await currentNativeRun(page, fixture.run.runId)).state.flights.find(row => row.id === flightId)!;
  for (const label of ["Gate prepared", `Aircraft ${flight.aircraftId} acknowledged`, `Reader at ${flight.gate} acknowledged`]) {
    const checkbox = page.getByRole("checkbox", { name: label, exact: true }); await checkbox.click(); await expect(checkbox).toBeChecked(); await expect(checkbox).toBeDisabled();
  }
  await page.getByRole("button", { name: "Start boarding", exact: true }).click(); await expect(page.getByRole("button", { name: "Stop boarding", exact: true })).toBeEnabled();
  const panel = page.getByRole("region", { name: "Paired boarding pass reader", exact: true }), frames: ScannerScanFrame[] = [];
  const opened = await openNativeReader(page, panel, root, "Open emulator", frames);
  return { fixture, flight, root, panel, frames, ...opened, snapshot: () => currentNativeRun(page, fixture.run.runId) };
}

/** Opens a named owned native disclosure without toggling an already open section. */
async function openSupportingDetails(root: Locator, name: string) {
  const details = root.locator(`details[aria-label="${name}"]`);
  if (!(await details.evaluate(element => element.hasAttribute("open")))) await details.locator(":scope > summary").click();
}
export async function openReaderSetup(panel: Locator) { await openSupportingDetails(panel, "Reader setup and scan history"); }
export async function openBoardingSetup(page: Page) { await openSupportingDetails(page.getByRole("region", { name: "Boarding control", exact: true }), "Boarding setup and token samples"); }
export async function openGateRegistration(page: Page) { await openSupportingDetails(page.getByRole("region", { name: "Gate registration", exact: true }), "Gate registration details"); }

export async function openNativeReader(page: Page, panel: Locator, root: string, action: "Open emulator" | "Replace emulator", frames: ScannerScanFrame[]) {
  if (!(await panel.getByRole("button", { name: action, exact: true }).isVisible())) await openReaderSetup(panel);
  const popped = page.waitForEvent("popup"), paired = page.waitForResponse(reply => new URL(reply.url()).pathname === root + "/scanner/pairings" && reply.request().method() === "POST");
  await panel.getByRole("button", { name: action, exact: true }).click(); const reader = await popped, response = await paired; expect(response.status()).toBe(201);
  const launch = scannerPairingReplySchema.parse(await response.json());
  reader.on("websocket", socket => socket.on("framesent", event => { const frame = JSON.parse(String(event.payload)); if (frame.type === "scan") frames.push(scannerScanFrameSchema.parse(frame)); }));
  await expect(reader.getByRole("heading", { name: "Gate reader emulator", exact: true, level: 1 })).toBeVisible();
  await expect(reader.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Connected");
  await expect(panel).toContainText("Emulator connected"); await expect(panel).toContainText("Paused");
  return { reader, launch };
}

export async function loadNativeIssuedPass(reader: Page, root: string, pairingId: string, passengerLegId?: string) {
  const rosterReply = await reader.request.get(`${root}/scanner/pairings/${pairingId}/roster`); expect(rosterReply.status()).toBe(200);
  const roster = scannerRosterSchema.parse(await rosterReply.json()), selected = passengerLegId ? roster.passengers.find(row => row.passengerLegId === passengerLegId) : roster.passengers.find(row => row.currentIssuedReference && !row.boarded && !row.holdReason);
  expect(selected?.currentIssuedReference).toBeTruthy(); if (!selected) throw Error("An existing issuance is required before deliberate reader input.");
  const loading = reader.waitForResponse(reply => new URL(reply.url()).pathname === `${root}/scanner/pairings/${pairingId}/passes/${selected.passengerLegId}`);
  await reader.getByRole("button", { name: `Load pass for ${selected.passengerName}, seat ${selected.seat ?? "unassigned"}`, exact: true }).click(); const response = await loading; expect(response.status()).toBe(200);
  const pass = issuedPassSchema.parse(await response.json()); await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(pass.issuedReference);
  return { selected, pass };
}

/** An invited named employee owns a distinct Native Gate registration/reader. */
export async function joinNativeReader(owner: Page, browser: Browser, setup: Awaited<ReturnType<typeof nativePairedReader>>) {
  const origin = new URL(owner.url()).origin, context = await browser.newContext({ baseURL: origin });
  try {
    const gate = await context.newPage();
    expect((await gate.request.post("/api/auth/sign-in/username", { headers: { Origin: origin }, data: { username: platformEmployee.username, password: platformEmployee.password } })).status()).toBe(200);
    const identity = productBootstrapSchema.parse(await (await gate.request.get("/api/v1/app/bootstrap")).json()), actorId = identity.identity.actorId;
    expect((await owner.request.post(`${nativePlatform}/tenants/${setup.fixture.tenant.id}/memberships`, { headers: setup.fixture.headers, data: { actorId, role: "member" } })).status()).toBe(201);
    expect((await owner.request.post(`${nativePlatform}/workspaces/${setup.fixture.workspace.id}/grants`, { headers: setup.fixture.headers, data: { actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: [...FULL_RUN_READ_CAPABILITIES, "boarding.board", "operation.lookup"] } })).status()).toBe(201);
    const invitation = await owner.request.post(`${nativeOperating}/lab/runs/${setup.fixture.run.runId}/invitations`, { headers: setup.fixture.headers, data: { role: "airport-agent" } }); expect(invitation.status()).toBe(201);
    expect((await gate.request.post(nativeOperating + "/invitations/redeem", { headers: { Origin: origin, "X-CSRF-Token": identity.csrfToken }, data: { token: (await invitation.json()).token } })).status()).toBe(200);
    await gate.goto(`/app/workspaces/${setup.fixture.workspace.id}/gate/flights/${setup.flight.id}/boarding?runId=${setup.fixture.run.runId}`);
    await expect(gate.getByRole("heading", { name: "Gate", exact: true, level: 1 })).toBeVisible();
    await openGateRegistration(gate);
    const registration = gate.getByRole("region", { name: "Gate registration", exact: true }); await expect(registration).toBeVisible();
    const bind = gate.getByRole("button", { name: `Bind reader to ${setup.flight.gate}`, exact: true });
    await expect(bind).toBeEnabled(); await bind.click(); await expect(bind).toHaveCount(0);
    await expect(registration).toContainText(`${setup.flight.id} · Gate ${setup.flight.gate}`);
    await openBoardingSetup(gate);
    for (const label of ["Gate prepared", `Aircraft ${setup.flight.aircraftId} acknowledged`, `Reader at ${setup.flight.gate} acknowledged`]) {
      const checkbox = gate.getByRole("checkbox", { name: label, exact: true }); if (!(await checkbox.isChecked())) await checkbox.click(); await expect(checkbox).toBeChecked();
    }
    await gate.getByText("Boarding setup and token samples", { exact: true }).click();
    await expect(gate.getByRole("button", { name: "Stop boarding", exact: true })).toBeEnabled();
    const panel = gate.getByRole("region", { name: "Paired boarding pass reader", exact: true }), frames: ScannerScanFrame[] = [];
    const opened = await openNativeReader(gate, panel, setup.root, "Open emulator", frames);
    expect(opened.launch.pairing.actorId).toBe(actorId); expect(opened.launch.pairing.workstationId).not.toBe(setup.launch.pairing.workstationId); expect(opened.launch.pairing.readerId).not.toBe(setup.launch.pairing.readerId);
    return { context, gate, actorId, panel, frames, ...opened };
  } catch (failure) { await context.close(); throw failure; }
}


/** The employee issues this traveller's pass through the actual Native Lobby. */
export async function nativeReaderLobby(owner: Page, setup: NativeReaderRun) {
  const lobby = await owner.context().newPage(), before = await setup.snapshot();
  const leg = before.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!, person = before.state.passengers.find(row => row.id === leg.passengerId)!, reservation = before.state.reservations.find(row => row.id === person.reservationId)!;
  expect(leg).toMatchObject({ accepted: false, boarded: false, seat: null, hold: null });
  const name = `${person.givenName} ${person.familyName}`;
  await lobby.goto(`/app/workspaces/${setup.fixture.workspace.id}/passenger-desk/reservations/${reservation.id}/seats?runId=${setup.fixture.run.runId}`);
  await expect(lobby.getByRole("region", { name: "Operating context", exact: true })).toContainText("Current");
  await chooseOwned(lobby, "Seat traveller", name);
  const map = lobby.getByRole("region", { name: "Seat map", exact: true }); await map.getByRole("button", { name: "Seat 20A, free", exact: true }).click();
  const assigning = lobby.waitForResponse(reply => new URL(reply.url()).pathname === setup.root + "/commands" && reply.request().postDataJSON().command === "assignSeat");
  await map.getByRole("button", { name: "Assign 20A", exact: true }).click(); expect(receiptSchema.parse(await (await assigning).json()).outcome.status).toBe("committed");
  await expect(map.getByRole("status", { name: `Seat assignment for ${name}`, exact: true })).toContainText("Completed");
  await lobby.getByRole("tab", { name: "Overview", exact: true }).click();
  const roster = lobby.getByRole("region", { name: "Passenger roster", exact: true });
  for (const siblingId of reservation.passengerIds.filter(id => id !== person.id)) {
    const sibling = before.state.passengers.find(row => row.id === siblingId)!;
    await roster.getByRole("checkbox", { name: `Select ${sibling.givenName} ${sibling.familyName}`, exact: true }).uncheck();
  }
  await roster.getByRole("button", { name, exact: true }).click();
  const accepting = lobby.waitForResponse(reply => new URL(reply.url()).pathname === setup.root + "/commands" && reply.request().postDataJSON().command === "checkIn");
  await lobby.getByRole("button", { name: "Check in 1 selected traveller", exact: true }).click(); expect(receiptSchema.parse(await (await accepting).json()).outcome.status).toBe("committed");
  await expect(lobby.getByRole("status", { name: "Party check-in results", exact: true })).toContainText("Completed");
  const issued = await setup.snapshot(), document = issued.state.boardingDocuments.find(row => row.passengerLegId === leg.id)!;
  expect(document).toMatchObject({ seat: "20A", revision: 1, outputState: "issued" }); expect(issued.state.passengerLegs.find(row => row.id === leg.id)).toMatchObject({ accepted: true, boarded: false });
  return { lobby, name, leg, reservation, document };
}

export async function openNativeLab(owner: Page, setup: Awaited<ReturnType<typeof nativePairedReader>>) {
  const lab = await owner.context().newPage();
  await lab.goto(`/app/workspaces/${setup.fixture.workspace.id}/lab?runId=${setup.fixture.run.runId}`);
  await expect(lab.getByRole("heading", { name: "Lab", exact: true, level: 1 })).toBeVisible();
  await chooseOwned(lab, "Lab workstation station", "JFK · New York John F. Kennedy");
  await lab.getByRole("button", { name: "Use this station", exact: true }).click();
  await expect(lab.getByRole("region", { name: "Lab operating context", exact: true })).toContainText("Current");
  return lab;
}

/** Fresh exact Gate registration/readiness, never an implicit replacement join. */
export async function readyNativeGate(page: Page, setup: Awaited<ReturnType<typeof nativePairedReader>>, runId = setup.fixture.run.runId, flightId = setup.flight.id) {
  await page.goto(`/app/workspaces/${setup.fixture.workspace.id}/gate/flights/${flightId}/boarding?runId=${runId}`);
  await expect(page.getByRole("heading", { name: "Gate", exact: true, level: 1 })).toBeVisible();
  const current = await currentNativeRun(page, runId), flight = current.state.flights.find(row => row.id === flightId)!; expect(flight).toBeTruthy();
  await openGateRegistration(page);await expect(page.getByRole("region",{name:"Gate registration",exact:true}).getByText("Reader",{exact:true})).toBeVisible();
  const bind = page.getByRole("button", { name: `Bind reader to ${flight.gate}`, exact: true });
  if (await bind.count()) { await expect(bind).toBeEnabled(); await bind.click(); await expect(bind).toHaveCount(0); }
  await openBoardingSetup(page);
  for (const label of ["Gate prepared", `Aircraft ${flight.aircraftId} acknowledged`, `Reader at ${flight.gate} acknowledged`]) {
    const box = page.getByRole("checkbox", { name: label, exact: true }); if (!(await box.isChecked())) { await expect(box).toBeEnabled(); await box.click(); } await expect(box).toBeChecked();
  }
  await page.getByText("Boarding setup and token samples", { exact: true }).click();
  return page.getByRole("region", { name: "Paired boarding pass reader", exact: true });
}

/** Actual rendered business text, independently of hidden Original metadata. */
export async function visibleBoardingFeedback(result: Locator) {
  return result.evaluate(element => {
    const pane = element.closest('[role="region"][aria-label="Boarding controls"]')?.getBoundingClientRect();
    return [...element.querySelectorAll("strong, p")].map(node => {
      const box = node.getBoundingClientRect(), style = getComputedStyle(node);
      const range = document.createRange(); range.selectNodeContents(node);
      const lines = [...range.getClientRects()].filter(line => line.width > 0 && line.height > 0);
      const visible = !!pane && style.display !== "none" && style.visibility !== "hidden" && lines.length > 0 && lines.every(line => line.top >= pane.top && line.bottom <= pane.bottom && node.contains(document.elementFromPoint(line.left + line.width / 2, line.top + line.height / 2)));
      return { text: node.textContent, visible, bounds: { top: box.top, bottom: box.bottom }, pane: pane ? { top: pane.top, bottom: pane.bottom } : null };
    });
  });
}
