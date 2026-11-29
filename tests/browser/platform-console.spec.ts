import { test, expect, type Page } from "@playwright/test";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { commandEnvelopeSchema, operatingWorkstationsSchema, originalRunResultSchema, productBootstrapSchema } from "@airline/contracts";
import { administrationEmployee } from "../support/product-platform-fixture";
import { currentNativeRun, nativeOperating } from "./support/product-home";
import { holdNextRequest } from "./helpers";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { scannerStateSchema } from "@airline/contracts/scanner";
import { loadNativeIssuedPass, openNativeReader, openReaderSetup, openBoardingSetup } from "./support/native-reader-ui";

async function boundedDocument(page: Page) {
  const dimensions = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth, documentHeight: document.documentElement.scrollHeight, top: scrollY, left: scrollX }));
  expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.width + 1);
  expect(dimensions.documentHeight).toBeLessThanOrEqual(dimensions.height + 1);
  expect(dimensions.top).toBe(0); expect(dimensions.left).toBe(0);
  return dimensions;
}

async function serveCatalog() {
  const root = path.resolve("packages/ui/storybook-static");
  const server = createServer(async (request, response) => {
    const file = path.resolve(root, "." + decodeURIComponent(new URL(request.url ?? "/", "http://catalog.invalid").pathname));
    if (!file.startsWith(root + path.sep)) { response.writeHead(403).end(); return; }
    try { const content = await readFile(file); const extension = path.extname(file); response.setHeader("Content-Type", extension === ".html" ? "text/html" : extension === ".js" ? "text/javascript" : extension === ".css" ? "text/css" : extension === ".json" ? "application/json" : "application/octet-stream"); response.end(content); } catch { response.writeHead(404).end(); }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); if (!address || typeof address === "string") throw Error("Catalog needs an ephemeral port.");
  return { origin: `http://127.0.0.1:${address.port}`, close: () => new Promise<void>(resolve => server.close(() => resolve())) };
}

test("Console A embedded manifest inspection and responsive panes retain the exact armed reader and one deliberate effect", async ({ page }, info) => {
  // The current named application uses a pre-provisioned agent cohort. Runtime
  // operations still go through the same public controls and command authority.
  const metadata = JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!, "utf8"));
  const fixture = metadata.agent as { workspaceId: string; runId: string };
  expect(fixture).toBeTruthy();
  await page.goto("/app/");
  await page.getByRole("textbox", { name: "Username", exact: true }).fill(administrationEmployee.username);
  await page.getByLabel("Password", { exact: true }).fill(administrationEmployee.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText(administrationEmployee.name, { exact: true })).toBeVisible();
  const bootstrap = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json());
  const root = `${nativeOperating}/runs/${fixture.runId}`;
  await page.goto(`/app/workspaces/${fixture.workspaceId}/home?runId=${fixture.runId}`);
  await expect(page.getByRole("heading", { name: "Find a passenger", exact: true, level: 1 })).toBeVisible();
  await expect.poll(async () => operatingWorkstationsSchema.parse(await (await page.request.get(root + "/workstations")).json()).workstations.some(row => row.mode === "lobby")).toBe(true);
  const lobby = operatingWorkstationsSchema.parse(await (await page.request.get(root + "/workstations")).json()).workstations.find(row => row.mode === "lobby")!;
  const advance = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: "advance", workstationId: lobby.workstationId, expected: {}, payload: { flightLegId: "leg-102-20261004", milestone: "boarding-open" } });
  const advanced = await page.request.post(root + "/commands", { headers: { Origin: new URL(page.url()).origin, "X-CSRF-Token": bootstrap.csrfToken }, data: advance }); expect([200, 202]).toContain(advanced.status());
  await expect.poll(async () => originalRunResultSchema.parse(await (await page.request.get(`${nativeOperating}/originals/runs/${fixture.runId}/operations/${advance.operationId}`)).json()).receipt.outcome.status).toBe("committed");
  await page.goto(`/app/workspaces/${fixture.workspaceId}/gate/flights/leg-102-20261004/boarding?runId=${fixture.runId}`);
  await expect(page.getByRole("heading", { name: "Gate", exact: true, level: 1 })).toBeVisible();
  const flight = (await currentNativeRun(page, fixture.runId)).state.flights.find(row => row.id === "leg-102-20261004")!;
  for (const label of ["Gate prepared", `Aircraft ${flight.aircraftId} acknowledged`, `Reader at ${flight.gate} acknowledged`]) { const checkbox = page.getByRole("checkbox", { name: label, exact: true }); await checkbox.click(); await expect(checkbox).toBeChecked(); }
  await page.getByRole("button", { name: "Start boarding", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pause boarding", exact: true })).toBeEnabled();
  const panel = page.getByRole("region", { name: "Paired boarding pass reader", exact: true }), frames: Parameters<typeof openNativeReader>[4] = [];
  const opened = await openNativeReader(page, panel, root, "Open emulator", frames);
  const setup = { ...opened, root, panel, frames, snapshot: () => currentNativeRun(page, fixture.runId) };
  try {
    const loaded = await loadNativeIssuedPass(setup.reader, setup.root, setup.launch.pairing.id);
    await setup.panel.getByRole("button", { name: "Arm reader", exact: true }).click();
    await expect(setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled();
    async function state() { const reply = await page.request.get(`${setup.root}/scanner/state?pairingId=${setup.launch.pairing.id}`); expect(reply.status()).toBe(200); return scannerStateSchema.parse(await reply.json()); }
    const armed = await state(), before = await setup.snapshot(), requests: string[] = [];
    page.on("request", request => { if (request.method() === "POST") requests.push(new URL(request.url()).pathname); });
    const manifest = page.getByRole("region", { name: "Gate passengers", exact: true, includeHidden: true });
    const filter = page.getByRole("textbox", { name: "Filter passenger, PNR, or seat", exact: true });
    await filter.fill("no synthetic traveller matches"); await expect(page.getByRole("button", { name: "Clear filters", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Clear filters", exact: true }).click();
    const inspectionLeg = before.state.passengerLegs.find(leg => leg.flightLegId === flight.id && leg.accepted && !leg.boarded && !leg.hold && leg.seat && leg.boardingDocumentId && leg.id !== loaded.selected.passengerLegId)!;
    const inspectionPerson = before.state.passengers.find(person => person.id === inspectionLeg.passengerId)!;
    const name = `${inspectionPerson.givenName} ${inspectionPerson.familyName}`;
    await manifest.getByRole("row").filter({ has: page.getByRole("cell", { name: inspectionLeg.seat!, exact: true }) }).getByRole("button", { name, exact: true }).click();
    await expect(page.getByRole("region", { name: "Selected passenger", exact: true })).toContainText(name);
    await expect(page.getByRole("tab", { name: "Passengers", exact: true })).toHaveAttribute("aria-selected", "true");
    await manifest.focus(); await manifest.press("PageDown"); await expect.poll(() => manifest.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    // Wait for the native PageDown animation to settle before recording its offset.
    const offsets = await manifest.evaluate(element => new Promise<{ top: number; left: number }>(resolve => {
      let previous = -1, stableFrames = 0;
      const read = () => { const top = element.scrollTop; stableFrames = top === previous ? stableFrames + 1 : 0; previous = top; if (stableFrames === 3) resolve({ top, left: element.scrollLeft }); else requestAnimationFrame(read); };
      read();
    }));
    const responsiveOffsets = [];
    for (const [width, height] of [[1440, 900], [1280, 800], [1100, 800], [1024, 800], [390, 844], [320, 700], [720, 450]]) {
      await page.setViewportSize({ width: width!, height: height! });
      if (width! <= 1100) {
        await page.getByRole("button", { name: "Passenger list", exact: true }).click();
        await expect(filter).toBeVisible();
        await page.getByRole("button", { name: "Passenger details", exact: true }).click();
        await expect(page.getByRole("region", { name: "Selected passenger", exact: true })).toContainText(name);
        await page.getByRole("button", { name: "Boarding controls", exact: true }).click();
      }
      await expect(page.getByRole("textbox", { name: "Scan virtual boarding token", exact: true })).toBeVisible();
      if (width === 1100) {
        await openReaderSetup(panel);
        const controls = page.getByRole("region", { name: "Boarding controls", exact: true });
        const parent = await controls.evaluate(element => ({ height: element.parentElement!.getBoundingClientRect().height, paneHeight: element.getBoundingClientRect().height }));
        expect(parent.paneHeight).toBeGreaterThan(parent.height * .95);
        await panel.getByText("Reader setup and scan history", { exact: true }).click();
      }
      await boundedDocument(page);
      responsiveOffsets.push({ width, height, top: await manifest.evaluate(element => element.scrollTop) });
      const current = await state(); expect(current.pairing?.id).toBe(armed.pairing?.id); expect(current.armId).toBe(armed.armId); expect(current.armed).toBe(true);
    }
    expect(requests).toEqual([]); expect(setup.frames).toEqual([]);
    const inspectedState = await setup.snapshot(); expect(inspectedState.state.passengerLegs.filter(row => row.boarded)).toHaveLength(before.state.passengerLegs.filter(row => row.boarded).length);
    await page.setViewportSize({ width: 1440, height: 900 });
    await info.attach("responsive-scroll-offsets", { body: JSON.stringify({ offsets, responsiveOffsets, restored: await manifest.evaluate(element => element.scrollTop) }), contentType: "application/json" });
    expect(await manifest.evaluate(element => element.scrollTop)).toBe(offsets.top);
    await setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click();
    await expect(page.getByRole("status", { name: "Latest reader result", exact: true })).toContainText("Boarded");
    await expect(page.getByText(/^Last paired-reader result ·/)).toBeVisible();
    await expect(page.getByRole("region", { name: "Selected passenger", exact: true })).toContainText(name);
    const after = await setup.snapshot(); expect(after.state.passengerLegs.filter(row => row.boarded)).toHaveLength(before.state.passengerLegs.filter(row => row.boarded).length + 1); expect(setup.frames).toHaveLength(1);
    const dock = page.getByRole("region", { name: "Boarding controls", exact: true });
    const essential = [page.getByRole("button", { name: "Pause boarding", exact: true }), page.getByRole("textbox", { name: "Scan virtual boarding token", exact: true }), panel.getByRole("button", { name: "Pause reader", exact: true }), page.getByRole("status", { name: "Latest reader result", exact: true })];
    for (const [width, height] of [[1440, 900], [1280, 800]]) {
      await page.setViewportSize({ width: width!, height: height! });
      const bounds = (await dock.boundingBox())!;
      const listBounds = (await manifest.boundingBox())!, tableBounds = (await manifest.getByRole("table").boundingBox())!;
      expect(tableBounds.width).toBeLessThanOrEqual(listBounds.width + 1);
      const inspector = page.getByRole("region", { name: "Selected passenger details", exact: true });
      const inspectorBounds = (await inspector.boundingBox())!;
      await expect(inspector.locator("dt")).toHaveText(["PNR", "Flight", "Cabin / seat", "Check-in", "Boarding", "Bags"]);
      for (const fact of await inspector.locator("dd").all()) {
        const box = (await fact.boundingBox())!;
        expect(box.y).toBeGreaterThanOrEqual(inspectorBounds.y);
        expect(box.y + box.height).toBeLessThanOrEqual(inspectorBounds.y + inspectorBounds.height + 1);
      }
      await page.screenshot({ path: info.outputPath(`console-a-native-${width}.png`) });
      for (const control of essential) {
        const box = (await control.boundingBox())!;
        expect(box.y).toBeGreaterThanOrEqual(bounds.y);
        expect(box.y + box.height).toBeLessThanOrEqual(bounds.y + bounds.height + 1);
      }
      await openReaderSetup(panel);
      const positions = await Promise.all(essential.map(control => control.boundingBox()));
      await panel.getByText("Current pairing scans · 1", { exact: true }).click();
      const history = page.getByRole("region", { name: "Paired reader scan histories", exact: true });
      await history.focus(); await history.press("PageDown");
      await expect.poll(() => history.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
      expect(await Promise.all(essential.map(control => control.boundingBox()))).toEqual(positions);
      await panel.getByText("Current pairing scans · 1", { exact: true }).click();
      await panel.getByText("Reader setup and scan history", { exact: true }).click();
      await expect.poll(() => inspector.boundingBox()).toEqual(inspectorBounds);
      await boundedDocument(page);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await manifest.focus(); await manifest.press("PageUp"); await manifest.press("PageUp");
    await expect.poll(() => manifest.evaluate(element => element.scrollTop)).toBe(0);
    const manifestBounds = (await manifest.boundingBox())!, dockBounds = (await dock.boundingBox())!;
    const proportion = manifestBounds.width / (manifestBounds.width + dockBounds.width);
    expect(proportion).toBeGreaterThan(0.64); expect(proportion).toBeLessThan(0.70);
    const tableBounds = (await manifest.getByRole("table").boundingBox())!;
    expect(tableBounds.width).toBeLessThanOrEqual(manifestBounds.width + 1);
    const travellerBounds = (await page.getByRole("region", { name: "Selected passenger details", exact: true }).boundingBox())!;
    expect(travellerBounds.height).toBeGreaterThan(230);
    await page.getByRole("textbox", { name: "Scan virtual boarding token", exact: true }).focus();
    await page.screenshot({ path: info.outputPath("console-a-native-gate.png") });
    await page.setViewportSize({ width: 1586, height: 992 });
    await boundedDocument(page);
    await page.screenshot({ path: info.outputPath("console-a-baseline-size.png") });
    await page.setViewportSize({ width: 1440, height: 900 });
    await info.attach("design-a-geometry", { body: JSON.stringify({ manifestBounds, dockBounds, proportion, tableBounds, travellerBounds }), contentType: "application/json" });
    await openBoardingSetup(page);
    await page.getByRole("button", { name: `Load ${name} pass`, exact: true }).click();
    const token = page.getByRole("textbox", { name: "Scan virtual boarding token", exact: true });
    await expect(token).toBeFocused(); await token.press("Enter");
    await expect.poll(async () => (await setup.snapshot()).state.passengerLegs.find(leg => leg.id === inspectionLeg.id)?.boarded).toBe(true);
    const afterManual = await setup.snapshot();
    expect(afterManual.state.passengerLegs.filter(leg => leg.boarded)).toHaveLength(before.state.passengerLegs.filter(leg => leg.boarded).length + 2);
    expect(setup.frames).toHaveLength(1);
    // The unchanged owner pauses paired input during an unresolved manual command.
    // Re-arm deliberately before exercising the search destination's exit fence.
    const armAgain = panel.getByRole("button", { name: "Arm reader", exact: true });
    await expect(armAgain).toBeEnabled(); await armAgain.click();
    await expect.poll(async () => (await state()).armed).toBe(true);
    const pause = await holdNextRequest(page, `**${root}/scanner/pause`);
    await page.getByRole("navigation").getByRole("link", { name: "Lobby", exact: true }).click(); await pause.started;
    await expect(page.getByRole("heading", { name: "Gate", exact: true, level: 1 })).toBeVisible();
    expect((await state()).armed).toBe(true);
    pause.release();
    await expect(page.getByRole("heading", { name: "Find a passenger", exact: true, level: 1 })).toBeVisible();
    // The desk link is a fresh entry. Home reattaches the remembered run.
    await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText(fixture.runId.slice(0, 8));
    expect((await state()).armed).toBe(false);
    await info.attach("manual-board-and-header-pause", { body: JSON.stringify({ afterManual, pairingId: setup.launch.pairing.id, pauseConfirmedBeforeHome: true }), contentType: "application/json" });
    await info.attach("armed-inspection-and-one-effect", { body: JSON.stringify({ armed, before, inspectedState, after, offsets, loaded: loaded.selected, frames: setup.frames, requests }), contentType: "application/json" });
  } finally { await setup.reader.close(); }
});

test("Console A long manifest reaches its last traveller with pinned context and no document scrolling in both themes", async ({ page }, info) => {
  const catalog = await serveCatalog();
  try {
    for (const theme of ["light", "dark"]) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`${catalog.origin}/iframe.html?id=app-gate-tasks--long-manifest&viewMode=story&globals=developerMode:on;theme:${theme}`);
      const region = page.getByRole("region", { name: "Gate passengers", exact: true }); await expect(region.getByRole("row")).toHaveCount(121);
      const heading = page.getByRole("heading", { name: "Gate", exact: true, level: 1 }), toolbar = page.getByRole("textbox", { name: "Filter passenger, PNR, or seat", exact: true });
      const before = await heading.boundingBox(), toolbarBefore = await toolbar.boundingBox();
      await region.focus(); await region.press("PageDown");
      await expect.poll(() => region.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
      await region.getByRole("button", { name: "Traveller 120 Example with a long synthetic family name", exact: true }).click();
      await expect(page.getByRole("region", { name: "Selected passenger", exact: true })).toContainText("Traveller 120");
      expect(await heading.boundingBox()).toEqual(before); expect(await toolbar.boundingBox()).toEqual(toolbarBefore);
      await boundedDocument(page);
      await page.screenshot({ path: info.outputPath(`console-a-${theme}-1440.png`) });
      for (const [width, height] of [[1280, 800], [1024, 800], [390, 844], [320, 700], [720, 450]]) {
        await page.setViewportSize({ width: width!, height: height! });
        if (width! <= 1024) await page.getByRole("button", { name: "Passenger list", exact: true }).click();
        await region.focus(); await region.press("Control+Home"); await region.press("PageDown");
        await expect.poll(() => region.evaluate(element => element.scrollTop)).toBeGreaterThan(0); await boundedDocument(page);
        await page.screenshot({ path: info.outputPath(`console-a-${theme}-${width}.png`) });
      }
    }
  } finally { await catalog.close(); }
});

test("Console A all adopted catalog destinations retain reachable internal content and dark portals", async ({ page }, info) => {
  test.setTimeout(180000);
  const catalog = await serveCatalog();
  const stories = ["app-platform-shell-and-overview--workspace", "app-home-tasks--worklists", "app-passenger-desk-tasks--roster", "app-passenger-desk-tasks--seats", "app-passenger-desk-tasks--bags", "app-passenger-desk-tasks--history", "app-station-board-tasks--movements", "app-sources-tasks--connection", "app-sources-tasks--observations", "app-lab-run-management--facilitator", "app-client-naming-registry-and-setup--named-client", "app-customer-fields-tasks--records-and-schema", "app-administration-tasks--overview", "app-administration-directory--long-content", "app-administration-agent--long-content", "app-agent-work-task-workbench--exact-ordered-plan", "app-platform-original-operations--retained-requests"];
  const observations = [];
  try {
    for (const [width, height] of [[1280, 800], [390, 844], [720, 450]]) {
      await page.setViewportSize({ width: width!, height: height! });
      for (const story of stories) {
        await page.goto(`${catalog.origin}/iframe.html?id=${story}&viewMode=story&globals=developerMode:on;theme:dark`);
        const content = page.getByRole("main", { name: "Workspace content", exact: true }); await expect(content).toBeVisible();
        await expect(content.locator("h1, h2").first()).toBeVisible();
        await content.focus(); await content.press("PageDown");
        observations.push({ story, ...await boundedDocument(page), content: await content.evaluate(element => ({ top: element.scrollTop, height: element.clientHeight, extent: element.scrollHeight })) });
        await content.press("Control+Home");
      }
    }
    await page.goto(`${catalog.origin}/iframe.html?id=app-passenger-desk-tasks--seats&viewMode=story&globals=developerMode:on;theme:dark`);
    const traveller = page.getByRole("combobox", { name: "Seat passenger", exact: true }); await traveller.click(); await expect(page.getByRole("listbox")).toBeVisible(); await page.keyboard.press("Escape"); await expect(traveller).toBeFocused();
    await info.attach("adopted-destinations", { body: JSON.stringify(observations), contentType: "application/json" });
  } finally { await catalog.close(); }
});
