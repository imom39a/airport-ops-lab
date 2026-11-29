import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { stationReadContextSchema, stationBoardEnvelopeSchema, stationFlightDetailSchema, agentActionOriginalSchema, demoBootstrapSchema, operatingContextSchema, productModuleAdmissionSchema, commandEnvelopeSchema, originalRunResultSchema, customerProjectionSchema, customerSchemaContextSchema, localEditReceiptSchema, environmentSelectionSchema, productBootstrapSchema, receiptSchema, snapshotSchema } from "@airline/contracts";
import { employee } from "../support/product-identity.js";
import { holdSourceReply } from "./support/product-sources.js";
import { completedLtmTask } from "./support/ltm-task.js";
import { chooseOwned, openSettings } from "./support/product-home.js";
import { serveCatalog } from "./support/catalog-server.js";
import { holdNextRequest } from "./helpers.js";
const root = "/api/v1/app/operations";
async function advanceClock(directory: string, advanceMs: number) {
  const prior = JSON.parse(await readFile(join(directory, "ack.json"), "utf8")), revision = prior.revision + 1;
  await writeFile(join(directory, "command.tmp"), JSON.stringify({ revision, advanceMs }));
  await rename(join(directory, "command.tmp"), join(directory, "command.json"));
  await expect.poll(async () => JSON.parse(await readFile(join(directory, "ack.json"), "utf8")).revision).toBe(revision);
}
async function login(page: Page, username: string) {
  await page.goto("/app/");
  await page.getByRole("textbox", { name: "Username", exact: true }).fill(username);
  await page.getByLabel("Password", { exact: true }).fill(employee.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Username", exact: true })).not.toBeVisible();
  return productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json());
}
test("retired LTM flights remain discoverable in mounted read-only history without restoring live occupancy", async ({ page }, info) => {
  test.setTimeout(150_000);
  const fixture = JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!, "utf8"));
  expect(fixture.ltm.accounts.some((account: { name: string }) => account.name === "desk2")).toBe(true);
  const workspace = fixture.ltm.resources.workspaces.operations;
  const identity = await login(page, "ltm.facilitator"), headers = { Origin: new URL(page.url()).origin, "X-CSRF-Token": identity.csrfToken };
  const selection = environmentSelectionSchema.parse(await (await page.request.post(`${root}/environments/${workspace.environmentId}/select`, { headers, data: {} })).json());
  const path = `${root}/runs/${selection.runId}`;
  const registered = await page.request.post(path + "/workstations", { headers, data: { mode: "lobby", station: "JFK" } });
  expect(registered.status()).toBe(201);
  const workstation = await registered.json();
  async function command(command: string, payload: unknown = {}, expected: unknown = {}) {
    const reply = await page.request.post(path + "/commands", { headers, data: { operationId: randomUUID(), workstationId: workstation.workstationId, command, payload, expected } });
    expect(reply.status()).toBe(200);
    const receipt = receiptSchema.parse(await reply.json()); expect(receipt.outcome.status).toBe("committed"); return receipt;
  }
  await command("pause");
  const before = snapshotSchema.parse(await (await page.request.get(path + "/snapshot")).json()), flight = before.state.flights.find(f => f.departureStation === "JFK")!;
  expect(before.state.versions.residentPolicy).toBeDefined();
  const originalLegs = before.state.passengerLegs.filter(leg => leg.flightLegId === flight.id);
  for (const milestone of ["gate-departure", "takeoff", "landing", "gate-arrival"]) {
    const current = snapshotSchema.parse(await (await page.request.get(path + "/snapshot")).json()), dated = current.state.flights.find(f => f.id === flight.id)!;
    await command("observeFlightMovement", { flightLegId: flight.id, milestone, observedAt: current.clock.simulationTime, ...(milestone === "gate-arrival" ? { station: flight.arrivalStation } : {}) }, { flightRevision: dated.revision });
  }
  await expect.poll(async () => (await page.request.get(path + "/archives/" + flight.id)).status(), { timeout: 60_000 }).toBe(200);
  const archive = await (await page.request.get(path + "/archives/" + flight.id)).json();
  expect(archive.readOnly).toBe(true); expect(archive.state.passengerLegs).toEqual(originalLegs);
  const live = snapshotSchema.parse(await (await page.request.get(path + "/snapshot")).json());
  expect(live.state.flights.some(f => f.id === flight.id)).toBe(false);
  const secondFlight = live.state.flights.find(row => row.id !== flight.id)!;
  for (const milestone of ["gate-departure", "takeoff", "landing", "gate-arrival"]) {
    const current = snapshotSchema.parse(await (await page.request.get(path + "/snapshot")).json()), dated = current.state.flights.find(row => row.id === secondFlight.id)!;
    await command("observeFlightMovement", { flightLegId: dated.id, milestone, observedAt: current.clock.simulationTime, ...(milestone === "gate-arrival" ? { station: dated.arrivalStation } : {}) }, { flightRevision: dated.revision });
  }
  await expect.poll(async () => (await page.request.get(path + "/archives/" + secondFlight.id)).status(), { timeout: 60_000 }).toBe(200);
  await page.goto(`/app/workspaces/${workspace.workspaceId}/home?runId=${selection.runId}`);
  await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText("LTM Operations");
  await page.getByRole("button", { name: "Open retired flight history", exact: true }).click();
  const history = page.getByRole("region", { name: "Retired flight history", exact: true });
  await history.getByRole("button", { name: `Read retired flight ${flight.id}`, exact: true }).click();
  await expect(history).toContainText("Read only"); await expect(history).toContainText(`${flight.operatingCarrier}${flight.flightNumber}`);
  await expect(history).toContainText(`Booked ${originalLegs.length}`);
  await expect(history.getByRole("button", { name: /Check in|Board|Closeout|Accept bag/ })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("region", { name: "Retired flight history", exact: true })).toContainText(flight.id);
  const oldDetail = await holdNextRequest(page, `${path}/archives/${flight.id}`, { response: true });
  const cancelled: string[] = [];
  page.on("requestfailed", request => { if (new URL(request.url()).pathname === path + "/archives/" + flight.id) cancelled.push(request.failure()?.errorText ?? "unknown"); });
  let focusProbe: import("@playwright/test").JSHandle<{ events: unknown[]; observer: MutationObserver; focus: () => void; button: HTMLElement | SVGElement }> | undefined;
  try {
    await history.getByRole("button", { name: "Refresh retired history", exact: true }).click();
    await oldDetail.started;
    const newer = history.getByRole("button", { name: `Read retired flight ${secondFlight.id}`, exact: true });
    await expect(newer).toBeVisible();
    focusProbe = await newer.evaluateHandle(button => {
      const events: unknown[] = [];
      const panel = button.closest('[aria-label="Retired flight history"]'), table = button.closest("table"), query = document.getElementById("home-query");
      const record = (kind: string) => events.push({ kind, at: performance.now(), connected: button.isConnected, panelConnected: panel?.isConnected, tableConnected: table?.isConnected, queryConnected: query?.isConnected, samePanel: document.querySelector('[aria-label="Retired flight history"]') === panel, focused: document.activeElement === button, active: document.activeElement?.outerHTML.slice(0, 400), pending: document.querySelector('[aria-label="Retired flight history"]')?.textContent?.includes("Reading current authorized history") });
      const focus = () => record("focusin"); document.addEventListener("focusin", focus);
      const observer = new MutationObserver(() => record("mutation")); observer.observe(document.body, { childList: true, subtree: true });
      record("installed"); return { events, observer, focus, button };
    });
    await newer.click(); await expect(newer).toBeFocused();
    await expect(history.getByRole("region", { name: "Selected retired flight", exact: true })).toContainText(secondFlight.id);
    await expect(newer).toBeFocused();
    expect(await focusProbe.evaluate(probe => probe.button.isConnected && document.activeElement === probe.button)).toBe(true);
    await expect.poll(() => cancelled).toContain("net::ERR_ABORTED");
    oldDetail.release();
    await expect(history.getByRole("region", { name: "Selected retired flight", exact: true })).toContainText(secondFlight.id);
    await expect(newer).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`retiredFlight=${secondFlight.id}`));
  } finally {
    if (focusProbe) {
      const diagnostic = await focusProbe.evaluate(probe => { probe.observer.disconnect(); document.removeEventListener("focusin", probe.focus); return { events: probe.events, final: { connected: probe.button.isConnected, focused: document.activeElement === probe.button, active: document.activeElement?.outerHTML.slice(0, 400) } }; });
      await info.attach("retired-history-natural-focus-lifetime", { body: JSON.stringify(diagnostic), contentType: "application/json" });
      await focusProbe.dispose();
    }
    oldDetail.release();
  }
  const currentRead = await holdSourceReply(page, `${path}/archives/${secondFlight.id}`, info);
  try {
    await history.getByRole("button", { name: "Refresh retired history", exact: true }).click();
    const admitted = await currentRead.started; expect(admitted.status).toBe(200);
    const find = page.getByRole("textbox", { name: "Find a flight, PNR, or passenger", exact: true });
    await find.fill("LTM"); await find.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
    await expect(find).toBeFocused();
    currentRead.release();
    await expect(history.getByRole("region", { name: "Selected retired flight", exact: true })).toContainText(secondFlight.id);
    await expect(find).toBeFocused();
    expect(await find.evaluate(element => element instanceof HTMLInputElement ? ({ start: element.selectionStart, end: element.selectionEnd }) : null)).toEqual({ start: 0, end: 3 });
    await info.attach("retired-history-newer-search-intent", { body: JSON.stringify({ selected: secondFlight.id, currentOriginal: admitted.payload, focused: await find.evaluate(element => document.activeElement === element), selection: await find.evaluate(element => element instanceof HTMLInputElement ? ({ start: element.selectionStart, end: element.selectionEnd }) : null) }), contentType: "application/json" });
  } finally { currentRead.release(); }
  await history.scrollIntoViewIfNeeded();
  await history.screenshot({ path: info.outputPath("retired-ltm-read-only-panel.png") });
  await page.screenshot({ path: info.outputPath("retired-ltm-read-only.png"), fullPage: true });
  await info.attach("actual-retirement-and-live-partition", { body: JSON.stringify({ flight, originalLegs, archive, live }), contentType: "application/json" });
});

test("both exact delegated LTM action originals remain mounted and recoverable after their passenger graph retires", async ({ page, browser }, info) => {
  test.setTimeout(180_000);
  const fixture = JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!, "utf8")), workspace = fixture.ltm.resources.workspaces.operations;
  const identity = await login(page, "ltm.facilitator"), headers = { Origin: new URL(page.url()).origin, "X-CSRF-Token": identity.csrfToken };
  const selected = environmentSelectionSchema.parse(await (await page.request.post(`${root}/environments/${workspace.environmentId}/select`, { headers, data: {} })).json()), path = `${root}/runs/${selected.runId}`;
  const registered = await page.request.post(path + "/workstations", { headers, data: { mode: "lobby", station: "JFK" } }); expect(registered.status()).toBe(201); const workstation = await registered.json();
  async function command(command: string, payload: unknown = {}, expected: unknown = {}) { const reply = await page.request.post(path + "/commands", { headers, data: { command, payload, expected, operationId: randomUUID(), workstationId: workstation.workstationId } }); expect(reply.status(), await reply.text()).toBe(200); expect(receiptSchema.parse(await reply.json()).outcome.status).toBe("committed"); }
  await command("pause");
  const state = snapshotSchema.parse(await (await page.request.get(path + "/snapshot")).json()).state, leg = state.passengerLegs.find(person => person.id === "pax-003-leg-102")!, flight = state.flights.find(f => f.id === leg.flightLegId)!;
  const adminContext = await browser.newContext();
  try {
    const admin = await adminContext.newPage(), adminIdentity = await login(admin, "ltm.administrator");
    const completed = await completedLtmTask(admin, page, { tenantId: fixture.ltm.resources.tenantId, workspaceId: workspace.workspaceId, runId: selected.runId, actorId: identity.identity.actorId, adminActorId: adminIdentity.identity.actorId, adminCsrf: adminIdentity.csrfToken, ownerCsrf: identity.csrfToken, passengerLegId: leg.id, flightLegId: flight.id });
    const originals = [];
    for (const action of completed.task.actions) { const reply = await page.request.get(`/api/v1/app/agent-tasks/${completed.task.taskId}/actions/${action.id}/outcome`); expect(reply.status()).toBe(200); originals.push(await reply.json()); }
    await page.goto(`/app/workspaces/${workspace.workspaceId}/agent-work/tasks/${completed.task.taskId}`);
    await expect(page.getByRole("region", { name: "Action outcomes", exact: true })).toContainText("gate.assignAssistanceOwner");
    for (const milestone of ["gate-departure", "takeoff", "landing", "gate-arrival"]) { const current = snapshotSchema.parse(await (await page.request.get(path + "/snapshot")).json()), dated = current.state.flights.find(f => f.id === flight.id)!; await command("observeFlightMovement", { flightLegId: flight.id, milestone, observedAt: current.clock.simulationTime, ...(milestone === "gate-arrival" ? { station: flight.arrivalStation } : {}) }, { flightRevision: dated.revision }); }
    await expect.poll(async () => (await page.request.get(path + "/archives/" + flight.id)).status(), { timeout: 60_000 }).toBe(200);
    expect((await page.request.get(`/api/v1/app/agent-tasks/${completed.task.taskId}`)).status()).toBe(403);
    const freshContext = await browser.newContext();
    const fresh = await freshContext.newPage(); await fresh.clock.install({ time: new Date("2026-10-11T12:00:00.000Z") }); await login(fresh, "ltm.facilitator");
    await fresh.goto("/app/originals");
    await chooseOwned(fresh, "Action original workspace", "LTM Operations");
    const history = fresh.getByRole("region", { name: "Delegated action originals", exact: true });
    await expect(history.getByRole("button", { name: `Recover original action ${completed.task.actions[0]!.id}`, exact: true })).toBeVisible();
    await fresh.clock.pauseAt(new Date(await fresh.evaluate(() => Date.now() + 1000)));
    for (const [index, action] of completed.task.actions.entries()) {
      const recovered = fresh.waitForResponse(reply => new URL(reply.url()).pathname === `/api/v1/app/agent-tasks/${completed.task.taskId}/actions/${action.id}/outcome`);
      await history.getByRole("button", { name: `Recover original action ${action.id}`, exact: true }).click();
      const reply = await recovered; expect(reply.status()).toBe(200); expect(await reply.json()).toEqual(originals[index]);
      await expect(history.getByRole("region", { name: `Original action ${action.id}`, exact: true })).toContainText(action.operationId);
    }
    const last = completed.task.actions.at(-1)!;
    const refresh = fresh.waitForResponse(reply => new URL(reply.url()).pathname === `/api/v1/app/agent-tasks/${completed.task.taskId}/actions/${last.id}/outcome`, { timeout: 25_000 });
    await fresh.clock.runFor(15_000);
    await refresh;
    await expect(history.getByRole("region", { name: `Original action ${last.id}`, exact: true })).toContainText(last.operationId);
    await expect(history.getByRole("button", { name: `Recover original action ${last.id}`, exact: true })).toBeFocused();
    const unchangedAccess = fresh.waitForResponse(reply => new URL(reply.url()).pathname === "/api/v1/app/bootstrap");
    await fresh.clock.runFor(15_000);
    expect((await unchangedAccess).status()).toBe(200);
    await expect(history.getByRole("region", { name: `Original action ${last.id}`, exact: true })).toContainText(last.operationId);
    for (const action of completed.task.actions) await expect(history.getByRole("button", { name: `Recover original action ${action.id}`, exact: true })).toBeVisible();
    await expect(history.getByRole("button", { name: `Recover original action ${last.id}`, exact: true })).toBeFocused();
    const keyboardRead = fresh.waitForResponse(reply => new URL(reply.url()).pathname === `/api/v1/app/agent-tasks/${completed.task.taskId}/actions/${last.id}/outcome`);
    await history.getByRole("button", { name: `Recover original action ${last.id}`, exact: true }).press("Enter");
    expect((await keyboardRead).status()).toBe(200);
    await expect(history.getByRole("button", { name: `Recover original action ${last.id}`, exact: true })).toBeFocused();
    const keyboardAccess = fresh.waitForResponse(reply => new URL(reply.url()).pathname === "/api/v1/app/bootstrap");
    await fresh.clock.runFor(30_000);
    expect((await keyboardAccess).status()).toBe(200);
    await expect(history.getByRole("region", { name: `Original action ${last.id}`, exact: true })).toContainText(last.operationId);
    await expect(history.getByRole("button", { name: `Recover original action ${last.id}`, exact: true })).toBeFocused();
    const olderBootstrap = await holdNextRequest(fresh, "**/api/v1/app/bootstrap", { response: true });
    try {
      await fresh.clock.runFor(30_000);
      await olderBootstrap.started;
      await expect(history.getByRole("button", { name: `Recover original action ${last.id}`, exact: true })).toHaveCount(0);
      const newerWorkspace = fresh.getByRole("combobox", { name: "Action original workspace", exact: true });
      await newerWorkspace.click(); await fresh.keyboard.press("Escape");
      // Radix closes its focus scope on a timer; the controlled clock must deliver it.
      await fresh.clock.runFor(100);
      await expect(newerWorkspace).toBeFocused();
      olderBootstrap.release();
      await expect(history.getByRole("region", { name: `Original action ${last.id}`, exact: true })).toContainText(last.operationId);
      await expect(history.getByRole("button", { name: `Recover original action ${last.id}`, exact: true })).toBeVisible();
      await expect(newerWorkspace).toBeFocused();
      await info.attach("newer-focus-during-held-authorized-bootstrap-bytes", { body: JSON.stringify({ selected: last.id, heldBoundary: "actual authorized browser response bytes; no service await", newerControl: "Action original workspace", afterReleaseFocus: "newer workspace combobox" }), contentType: "application/json" });
    } finally { olderBootstrap.release(); }
    const hold = completed.task.actions.find(action => action.toolId === "gate.resolveSyntheticHold")!, assistance = completed.task.actions.find(action => action.toolId === "gate.assignAssistanceOwner")!;
    const outcome = (id: string) => `/api/v1/app/agent-tasks/${completed.task.taskId}/actions/${id}/outcome`;
    // An earlier selected outcome cannot first appear after a later current-authority list await.
    const publicationNativeBefore = snapshotSchema.parse(await (await page.request.get(path + "/snapshot")).json());
    const priorHold = fresh.waitForResponse(reply => new URL(reply.url()).pathname === outcome(hold.id));
    await history.getByRole("button", { name: "Recover original action " + hold.id, exact: true }).click();
    expect(await (await priorHold).json()).toEqual(originals.find(value => value.actionId === hold.id));
    await expect(history.getByRole("region", { name: "Original action " + hold.id, exact: true })).toContainText(hold.operationId);
    const publicationReplies: { method: string; path: string; query: string; status: number; body: unknown }[] = [], publicationReads = new Set<Promise<void>>();
    const collectPublication = (reply: import("@playwright/test").Response) => {
      const url = new URL(reply.url());
      if (url.pathname !== "/api/v1/app/agent-tasks/originals" && url.pathname !== outcome(assistance.id)) return;
      const read = (async () => { publicationReplies.push({ method: reply.request().method(), path: url.pathname, query: url.search, status: reply.status(), body: await reply.json() }); })();
      publicationReads.add(read); void read.finally(() => publicationReads.delete(read));
    };
    fresh.on("response", collectPublication);
    const laterList = await holdNextRequest(fresh, "**/api/v1/app/agent-tasks/originals?**");
    try {
      const admittedAssistance = fresh.waitForResponse(reply => new URL(reply.url()).pathname === outcome(assistance.id));
      await history.getByRole("button", { name: "Recover original action " + assistance.id, exact: true }).click();
      const admitted = await admittedAssistance, admittedBody = await admitted.json(); expect(admitted.status()).toBe(200); expect(admittedBody).toEqual(originals.find(value => value.actionId === assistance.id));
      await laterList.started;
      await expect(history.getByRole("region", { name: "Original action " + assistance.id, exact: true })).toHaveCount(0);
      const cutInput = { actorId: identity.identity.actorId, permissions: completed.permissions.filter(value => value !== "customer.assistance.ai"), airlines: ["LTM"], stations: ["JFK"] };
      const cut = await admin.request.post(completed.schema + "/grants?" + completed.parameters, { headers: { Origin: new URL(admin.url()).origin, "X-CSRF-Token": adminIdentity.csrfToken }, data: cutInput });
      const cutBody = await cut.json(); expect(cut.status()).toBe(201);
      const denied = await fresh.request.get(outcome(assistance.id)), deniedBody = await denied.json(); expect(denied.status()).toBe(403); expect(deniedBody.receipt).toBeUndefined(); expect(JSON.stringify(deniedBody)).not.toContain(assistance.operationId);
      const allowed = await fresh.request.get(outcome(hold.id)), allowedBody = await allowed.json(); expect(allowed.status()).toBe(200); expect(allowedBody).toEqual(originals.find(value => value.actionId === hold.id));
      const newerWorkspace = fresh.getByRole("combobox", { name: "Action original workspace", exact: true }); await newerWorkspace.click(); await fresh.keyboard.press("Escape"); await fresh.clock.runFor(100); await expect(newerWorkspace).toBeFocused();
      const currentList = fresh.waitForResponse(reply => new URL(reply.url()).pathname === "/api/v1/app/agent-tasks/originals"); laterList.release();
      const list = await currentList, listBody = await list.json(); expect(list.status()).toBe(200); expect(listBody.entries.every((entry: { actionId: string }) => entry.actionId !== assistance.id)).toBe(true);
      await expect(history.getByText("Checking current original authority", { exact: true })).toHaveCount(0);
      await expect(history.getByRole("button", { name: "Recover original action " + hold.id, exact: true })).toBeVisible();
      await Promise.all(publicationReads);
      const nativeAfter = snapshotSchema.parse(await (await page.request.get(path + "/snapshot")).json());
      const mounted = { assistanceVisible: await history.getByRole("region", { name: "Original action " + assistance.id, exact: true }).count(), assistanceListed: await history.getByRole("button", { name: "Recover original action " + assistance.id, exact: true }).count(), newerWorkspaceFocused: await newerWorkspace.evaluate(element => element === document.activeElement) };
      await info.attach("actual-selected-original-before-later-current-list-publication", { body: JSON.stringify({ boundary: "Selected assistance200 decoded before later browser list dispatch; no bootstrap refresh or service-await claim", assistance, hold, admitted: { status: admitted.status(), body: admittedBody }, cut: { status: cut.status(), submitted: cutInput, body: cutBody }, denied: { status: denied.status(), body: deniedBody }, allowed: { status: allowed.status(), body: allowedBody }, currentList: { status: list.status(), body: listBody }, publicationReplies, mounted, nativeBefore: publicationNativeBefore, nativeAfter }), contentType: "application/json" });
      await history.screenshot({ path: info.outputPath("current-original-publication-after-assistance-withdrawal.png") });
      expect(mounted.assistanceVisible).toBe(0); expect(mounted.assistanceListed).toBe(0); expect(mounted.newerWorkspaceFocused).toBe(true); expect(nativeAfter).toEqual(publicationNativeBefore);
    } finally {
      laterList.release(); await Promise.all(publicationReads); fresh.off("response", collectPublication);
      const restored = await admin.request.post(completed.schema + "/grants?" + completed.parameters, { headers: { Origin: new URL(admin.url()).origin, "X-CSRF-Token": adminIdentity.csrfToken }, data: { actorId: identity.identity.actorId, permissions: completed.permissions, airlines: ["LTM"], stations: ["JFK"] } }); expect(restored.status()).toBe(201);
    }
    const restoredList = fresh.waitForResponse(reply => new URL(reply.url()).pathname === "/api/v1/app/agent-tasks/originals"); await history.getByRole("button", { name: "Refresh action originals", exact: true }).click(); expect((await restoredList).status()).toBe(200);
    await expect(history.getByRole("button", { name: "Recover original action " + assistance.id, exact: true })).toBeVisible();
    const restoredRead = fresh.waitForResponse(reply => new URL(reply.url()).pathname === outcome(assistance.id)); await history.getByRole("button", { name: "Recover original action " + assistance.id, exact: true }).click();
    const restoredOutcome = await restoredRead, restoredBody = await restoredOutcome.json(); expect(restoredOutcome.status()).toBe(200); expect(restoredBody).toEqual(originals.find(value => value.actionId === assistance.id));
    await expect(history.getByText("Checking current original authority", { exact: true })).toHaveCount(0);
    await expect(history.getByRole("region", { name: "Original action " + assistance.id, exact: true })).toContainText(assistance.operationId);
    const restoredPublicationNative = snapshotSchema.parse(await (await page.request.get(path + "/snapshot")).json()); expect(restoredPublicationNative).toEqual(publicationNativeBefore);
    await info.attach("actual-restored-original-after-later-list-publication-cut", { body: JSON.stringify({ status: restoredOutcome.status(), body: restoredBody, native: restoredPublicationNative }), contentType: "application/json" });
    // An admitted assistance summary must not first publish after a later page await.
    const summaryHoldRead = fresh.waitForResponse(reply => new URL(reply.url()).pathname === outcome(hold.id));
    await history.getByRole("button", { name: "Recover original action " + hold.id, exact: true }).click();
    expect(await (await summaryHoldRead).json()).toEqual(originals.find(value => value.actionId === hold.id));
    await expect(history.getByText("Checking current original authority", { exact: true })).toHaveCount(0);
    await expect(history.getByRole("region", { name: "Original action " + hold.id, exact: true })).toContainText(hold.operationId);
    const summaryNativeBefore = snapshotSchema.parse(await (await page.request.get(path + "/snapshot")).json());
    const summaryPages: { url: string; status: number; body: { entries: { actionId: string; operationId: string }[]; nextCursor: string | null } }[] = [];
    let summaryRequests = 0, releaseSummary!: () => void, reachedSummary!: () => void, releaseSummaryRetry!: () => void, reachedSummaryRetry!: () => void;
    const summaryReleased = new Promise<void>(resolve => { releaseSummary = resolve; }), summaryStarted = new Promise<void>(resolve => { reachedSummary = resolve; });
    const summaryRetryReleased = new Promise<void>(resolve => { releaseSummaryRetry = resolve; }), summaryRetryStarted = new Promise<void>(resolve => { reachedSummaryRetry = resolve; });
    const summaryRouteReads = new Set<Promise<void>>();
    const summaryRoute = (route: import("@playwright/test").Route) => {
      const processing = (async () => {
      summaryRequests++;
      if (summaryRequests === 3) { reachedSummary(); await summaryReleased; }
      if (summaryRequests === 5) { reachedSummaryRetry(); await summaryRetryReleased; }
      const reply = await route.fetch(), body = await reply.json();
      summaryPages.push({ url: route.request().url(), status: reply.status(), body });
      await route.fulfill({ response: reply });
      })();
      summaryRouteReads.add(processing); void processing.then(() => summaryRouteReads.delete(processing), () => summaryRouteReads.delete(processing));
      return processing;
    };
    await fresh.route("**/api/v1/app/agent-tasks/originals?**", summaryRoute);
    try {
      await history.getByRole("button", { name: "Refresh action originals", exact: true }).click(); await summaryStarted;
      expect(summaryPages).toHaveLength(2); expect(summaryPages.every(value => value.status === 200)).toBe(true);
      const admittedSummary = summaryPages.flatMap(value => value.body.entries).find(value => value.actionId === assistance.id);
      expect(admittedSummary?.operationId).toBe(assistance.operationId); expect(summaryPages.at(-1)!.body.nextCursor).not.toBeNull();
      const summaryCutInput = { actorId: identity.identity.actorId, permissions: completed.permissions.filter(value => value !== "customer.assistance.ai"), airlines: ["LTM"], stations: ["JFK"] };
      const summaryCut = await admin.request.post(completed.schema + "/grants?" + completed.parameters, { headers: { Origin: new URL(admin.url()).origin, "X-CSRF-Token": adminIdentity.csrfToken }, data: summaryCutInput });
      const summaryCutBody = await summaryCut.json(); expect(summaryCut.status()).toBe(201);
      const summaryDenied = await fresh.request.get(outcome(assistance.id)), summaryDeniedBody = await summaryDenied.json(); expect(summaryDenied.status()).toBe(403); expect(summaryDeniedBody.receipt).toBeUndefined();
      const summaryAllowed = await fresh.request.get(outcome(hold.id)), summaryAllowedBody = await summaryAllowed.json(); expect(summaryAllowed.status()).toBe(200); expect(summaryAllowedBody).toEqual(originals.find(value => value.actionId === hold.id));
      const summaryFocus = fresh.getByRole("combobox", { name: "Action original workspace", exact: true }); await summaryFocus.click(); await fresh.keyboard.press("Escape"); await fresh.clock.runFor(100); await expect(summaryFocus).toBeFocused();
      const rejectedPublication = fresh.waitForResponse(reply => new URL(reply.url()).pathname === "/api/v1/app/agent-tasks/originals" && new URL(reply.url()).searchParams.has("publication"));
      releaseSummary(); const rejected = await rejectedPublication, rejectedBody = await rejected.json(); expect(rejected.status()).toBe(409); expect(rejectedBody.error.code).toBe("VIEW_REPLACEMENT_REQUIRED"); await summaryRetryStarted;
      const retryMounted = { assistanceRows: await history.getByRole("button", { name: "Recover original action " + assistance.id, exact: true }).count(), assistanceIdentityText: (await history.textContent())?.includes(assistance.operationId), originalPanels: await history.getByRole("region", { name: /^Original action / }).count(), pending: await history.getByText("Checking current original authority", { exact: true }).count(), focus: await summaryFocus.evaluate(element => element === document.activeElement) };
      await info.attach("actual-rejected-publication-before-held-first-retry-list", { body: JSON.stringify({ summaryPages, rejected: { status: rejected.status(), body: rejectedBody }, mounted: retryMounted, hold, assistance, boundary: "Actual signed publication409 delivered, first retry list held before dispatch, no bootstrap refresh" }), contentType: "application/json" });
      await history.screenshot({ path: info.outputPath("rejected-original-publication-pending-retry.png") });
      expect(retryMounted.pending).toBe(1); expect(retryMounted.assistanceRows).toBe(0); expect(retryMounted.assistanceIdentityText).toBe(false); expect(retryMounted.originalPanels).toBe(0); expect(retryMounted.focus).toBe(true);
      releaseSummaryRetry(); await expect(history.getByText("Checking current original authority", { exact: true })).toHaveCount(0);
      await expect(history.getByRole("button", { name: "Recover original action " + hold.id, exact: true })).toBeVisible();
      const summaryNativeAfter = snapshotSchema.parse(await (await page.request.get(path + "/snapshot")).json());
      const summaryMounted = { assistanceRows: await history.getByRole("button", { name: "Recover original action " + assistance.id, exact: true }).count(), assistanceIdentityText: (await history.textContent())?.includes(assistance.operationId), selectedHold: await history.getByRole("region", { name: "Original action " + hold.id, exact: true }).count(), selectedAssistance: await history.getByRole("region", { name: "Original action " + assistance.id, exact: true }).count(), focus: await summaryFocus.evaluate(element => element === document.activeElement) };
      await info.attach("actual-admitted-assistance-summary-before-later-page-authority-cut", { body: JSON.stringify({ boundary: "Actual assistance summary200 admitted before third list dispatch held; selected hold only; assistance AI cut; no bootstrap refresh", assistance, hold, summaryRequests, summaryPages, cut: { submitted: summaryCutInput, status: summaryCut.status(), body: summaryCutBody }, denied: { status: summaryDenied.status(), body: summaryDeniedBody }, allowed: { status: summaryAllowed.status(), body: summaryAllowedBody }, mounted: summaryMounted, nativeBefore: summaryNativeBefore, nativeAfter: summaryNativeAfter }), contentType: "application/json" });
      await history.screenshot({ path: info.outputPath("current-original-summary-after-assistance-withdrawal.png") });
      expect(summaryMounted.assistanceRows).toBe(0); expect(summaryMounted.assistanceIdentityText).toBe(false); expect(summaryMounted.selectedAssistance).toBe(0); expect(summaryMounted.selectedHold).toBe(1); expect(summaryMounted.focus).toBe(true); expect(summaryNativeAfter).toEqual(summaryNativeBefore);
    } finally {
      releaseSummary(); releaseSummaryRetry(); await Promise.all(summaryRouteReads); await fresh.unroute("**/api/v1/app/agent-tasks/originals?**", summaryRoute);
      const restored = await admin.request.post(completed.schema + "/grants?" + completed.parameters, { headers: { Origin: new URL(admin.url()).origin, "X-CSRF-Token": adminIdentity.csrfToken }, data: { actorId: identity.identity.actorId, permissions: completed.permissions, airlines: ["LTM"], stations: ["JFK"] } }); expect(restored.status()).toBe(201);
    }
    const summaryRestoredRead = fresh.waitForResponse(reply => new URL(reply.url()).pathname === outcome(hold.id)); await history.getByRole("button", { name: "Refresh action originals", exact: true }).click(); expect((await summaryRestoredRead).status()).toBe(200);
    await expect(history.getByText("Checking current original authority", { exact: true })).toHaveCount(0);
    await expect(history.getByRole("button", { name: "Recover original action " + assistance.id, exact: true })).toBeVisible();
    const summaryRestoredAssistance = await fresh.request.get(outcome(assistance.id)); expect(summaryRestoredAssistance.status()).toBe(200);
    const summaryRestoredBody = await summaryRestoredAssistance.json(); expect(summaryRestoredBody).toEqual(originals.find(value => value.actionId === assistance.id));
    await info.attach("actual-restored-assistance-summary-after-later-page-cut", { body: JSON.stringify({ status: summaryRestoredAssistance.status(), body: summaryRestoredBody, assistanceListed: await history.getByRole("button", { name: "Recover original action " + assistance.id, exact: true }).count() }), contentType: "application/json" });
    const summaryReturn = fresh.waitForResponse(reply => new URL(reply.url()).pathname === outcome(assistance.id)); await history.getByRole("button", { name: "Recover original action " + assistance.id, exact: true }).click(); expect((await summaryReturn).status()).toBe(200); await expect(history.getByText("Checking current original authority", { exact: true })).toHaveCount(0);
    for (const permission of ["schema.preview", "customer.assistance.read", "customer.assistance.ai"]) {
      const withdrawn = await admin.request.post(`${completed.schema}/grants?${completed.parameters}`, { headers: { Origin: new URL(admin.url()).origin, "X-CSRF-Token": adminIdentity.csrfToken }, data: { actorId: identity.identity.actorId, permissions: completed.permissions.filter(value => value !== permission), airlines: ["LTM"], stations: ["JFK"] } });
      expect(withdrawn.status()).toBe(201);
      const denied = await fresh.request.get(outcome(assistance.id)), denial = await denied.json(); expect([403, 404]).toContain(denied.status()); expect(denial.receipt).toBeUndefined(); expect(JSON.stringify(denial)).not.toContain(assistance.operationId);
      await info.attach(`assistance-only-withdrawal-${permission}`, { body: JSON.stringify({ permission, status: denied.status(), denial }), contentType: "application/json" });
      const allowedHold = await fresh.request.get(outcome(hold.id)); expect(allowedHold.status()).toBe(200); expect(await allowedHold.json()).toEqual(originals.find(value => value.actionId === hold.id));
      const deniedRefresh = fresh.waitForResponse(reply => new URL(reply.url()).pathname === outcome(assistance.id));
      await history.getByRole("button", { name: "Refresh action originals", exact: true }).click(); expect((await deniedRefresh).status()).toBe(denied.status());
      await expect(history.getByRole("region", { name: `Original action ${assistance.id}`, exact: true })).toHaveCount(0);
      await expect(history.getByRole("button", { name: `Recover original action ${assistance.id}`, exact: true })).toHaveCount(0);
      await expect(history.getByRole("button", { name: `Recover original action ${hold.id}`, exact: true })).toBeVisible();
      const heldRead = fresh.waitForResponse(reply => new URL(reply.url()).pathname === outcome(hold.id));
      await history.getByRole("button", { name: `Recover original action ${hold.id}`, exact: true }).click(); expect(await (await heldRead).json()).toEqual(originals.find(value => value.actionId === hold.id));
      const restored = await admin.request.post(`${completed.schema}/grants?${completed.parameters}`, { headers: { Origin: new URL(admin.url()).origin, "X-CSRF-Token": adminIdentity.csrfToken }, data: { actorId: identity.identity.actorId, permissions: completed.permissions, airlines: ["LTM"], stations: ["JFK"] } }); expect(restored.status()).toBe(201);
      await fresh.reload(); await expect(history.getByRole("button", { name: `Recover original action ${assistance.id}`, exact: true })).toBeVisible();
      const assistedRead = fresh.waitForResponse(reply => new URL(reply.url()).pathname === outcome(assistance.id)); await history.getByRole("button", { name: `Recover original action ${assistance.id}`, exact: true }).click(); expect((await assistedRead).status()).toBe(200);
      await expect(history.getByText("Checking current original authority", { exact: true })).toHaveCount(0);
      await expect(history.getByRole("region", { name: `Original action ${assistance.id}`, exact: true })).toContainText(assistance.operationId);
      await expect(history.getByRole("button", { name: `Recover original action ${assistance.id}`, exact: true })).toBeFocused();
    }
    const older = await holdNextRequest(fresh, `**${outcome(assistance.id)}`, { response: true });
    try {
      await history.getByRole("button", { name: "Refresh action originals", exact: true }).click(); await older.started;
      const newer = history.getByRole("button", { name: `Recover original action ${hold.id}`, exact: true }); await expect(newer).toBeEnabled();
      const canceled = fresh.waitForEvent("requestfailed", { predicate: request => new URL(request.url()).pathname === outcome(assistance.id) });
      const current = fresh.waitForResponse(reply => new URL(reply.url()).pathname === outcome(hold.id)); await newer.click(); expect(await (await current).json()).toEqual(originals.find(value => value.actionId === hold.id));
      await expect(history.getByRole("region", { name: `Original action ${hold.id}`, exact: true })).toContainText(hold.operationId);
      const retiredRead = await canceled; expect(retiredRead.failure()?.errorText).toBe("net::ERR_ABORTED");
      await expect(newer).toBeFocused(); older.release();
      await expect(history.getByRole("region", { name: `Original action ${assistance.id}`, exact: true })).toHaveCount(0);
      await expect(history.getByRole("region", { name: `Original action ${hold.id}`, exact: true })).toContainText(hold.operationId);
      await expect(newer).toBeFocused();
      await info.attach("controlled-original-selection-and-aborted-older-authorized-bytes", { body: JSON.stringify({ older: assistance, newer: hold, olderRequest: { method: retiredRead.method(), url: retiredRead.url(), failure: retiredRead.failure() } }), contentType: "application/json" });
    } finally { older.release(); }
    const selectedAssistance = fresh.waitForResponse(reply => new URL(reply.url()).pathname === outcome(assistance.id)); await history.getByRole("button", { name: `Recover original action ${assistance.id}`, exact: true }).click(); expect((await selectedAssistance).status()).toBe(200);
    await expect(history.getByRole("region", { name: `Original action ${assistance.id}`, exact: true })).toContainText(assistance.operationId);
    const admittedBytes = await holdNextRequest(fresh, `**${outcome(assistance.id)}`, { response: true });
    try {
      await history.getByRole("button", { name: "Refresh action originals", exact: true }).click(); await admittedBytes.started;
      const cut = await admin.request.post(`${completed.schema}/grants?${completed.parameters}`, { headers: { Origin: new URL(admin.url()).origin, "X-CSRF-Token": adminIdentity.csrfToken }, data: { actorId: identity.identity.actorId, permissions: completed.permissions.filter(value => value !== "customer.assistance.ai"), airlines: ["LTM"], stations: ["JFK"] } }); expect(cut.status()).toBe(201);
      expect((await fresh.request.get(outcome(assistance.id))).status()).toBe(403); expect((await fresh.request.get(outcome(hold.id))).status()).toBe(200);
      const canceled = fresh.waitForEvent("requestfailed", { predicate: request => new URL(request.url()).pathname === outcome(assistance.id) });
      const currentAccess = fresh.waitForResponse(reply => new URL(reply.url()).pathname === "/api/v1/app/bootstrap"); await fresh.getByRole("button", { name: "Refresh access", exact: true }).click(); expect((await currentAccess).status()).toBe(200);
      await expect(history.getByRole("region", { name: `Original action ${assistance.id}`, exact: true })).toHaveCount(0);
      await expect(history.getByRole("button", { name: `Recover original action ${assistance.id}`, exact: true })).toHaveCount(0);
      await expect(history.getByRole("button", { name: `Recover original action ${hold.id}`, exact: true })).toBeVisible();
      const retiredRead = await canceled; expect(retiredRead.failure()?.errorText).toBe("net::ERR_ABORTED");
      const regrant = await admin.request.post(`${completed.schema}/grants?${completed.parameters}`, { headers: { Origin: new URL(admin.url()).origin, "X-CSRF-Token": adminIdentity.csrfToken }, data: { actorId: identity.identity.actorId, permissions: completed.permissions, airlines: ["LTM"], stations: ["JFK"] } }); expect(regrant.status()).toBe(201);
      const renewedAccess = fresh.waitForResponse(reply => new URL(reply.url()).pathname === "/api/v1/app/bootstrap"); await fresh.getByRole("button", { name: "Refresh access", exact: true }).click(); expect((await renewedAccess).status()).toBe(200);
      const freshRead = fresh.waitForResponse(reply => new URL(reply.url()).pathname === outcome(assistance.id)); await history.getByRole("button", { name: `Recover original action ${assistance.id}`, exact: true }).click(); const renewed = await freshRead; expect(renewed.status()).toBe(200); expect(await renewed.json()).toEqual(originals.find(value => value.actionId === assistance.id));
      admittedBytes.release(); await expect(history.getByRole("region", { name: `Original action ${assistance.id}`, exact: true })).toContainText(assistance.operationId);
      await info.attach("current-access-cut-and-regrant-requires-a-fresh-original-read", { body: JSON.stringify({ retiredRequest: { method: retiredRead.method(), url: retiredRead.url(), failure: retiredRead.failure() }, renewedRead: { method: renewed.request().method(), url: renewed.url(), status: renewed.status() }, assistance, hold }), contentType: "application/json" });
    } finally { admittedBytes.release(); }
    await fresh.reload(); await expect(history).toContainText(completed.task.actions[0]!.id);
    await expect(history.getByRole("button", { name: /Approve|Execute|Renew|Resolve hold|Assign assistance/ })).toHaveCount(0);
    await info.attach("two-separate-exact-retired-action-receipts", { body: JSON.stringify({ completed, originals }), contentType: "application/json" });
    await history.scrollIntoViewIfNeeded(); await history.screenshot({ path: info.outputPath("retired-delegated-originals.png") });
    await freshContext.close();
  } finally { await adminContext.close(); }
});

test("owned retired history delegated originals and ramp dependencies fit settled light dark narrow screens and retain keyboard focus", async ({ page }, info) => {
  const catalog = await serveCatalog(), errors: string[] = [], requests: string[] = [];
  const colors: object[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => { if (new URL(request.url()).pathname.startsWith("/api/")) requests.push(request.url()); });
  try {
    for (const theme of ["light", "dark"]) {
      await page.setViewportSize({ width: 320, height: 900 });
      for (const { story, label, states } of [
        { story: "app-home-retired-flight-history", label: "Retired flight history", states: ["read-only", "empty", "pending", "pending-detail", "unavailable", "earlier"] },
        { story: "app-agent-work-action-originals", label: "Delegated action originals", states: ["read-only", "empty", "pending", "unavailable", "earlier"] },
        { story: "app-home-ramp-dependencies", label: "Ramp dependencies", states: ["known-rejected", "pending-intent", "unknown-intent", "changed-facts", "empty", "pending", "unavailable"] },
      ]) {
        for (const state of states) {
          await page.goto(`${catalog.origin}/iframe.html?id=${story}--${state}&globals=developerMode:on;theme:${theme}`);
          const panel = page.getByRole("region", { name: label, exact: true });
          await expect(panel).toBeVisible();
          await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
          await page.mouse.move(319, 899);
          const firstButton = panel.getByRole("button").first();
          await expect(firstButton).toHaveCSS("background-color", theme === "dark" ? "rgb(27, 30, 39)" : "rgb(255, 255, 255)");
          await expect(firstButton).toHaveCSS("color", theme === "dark" ? "rgb(237, 238, 244)" : "rgb(23, 38, 58)");
          if (story === "app-home-ramp-dependencies" && state === "known-rejected") {
            const reason = panel.getByRole("textbox", { name: "Resolution reason catalog-loading-intent", exact: true });
            const text = "Facilitator reviewed the exact fictional loading rejection, all four actual movements and the current revisions. This explicit resolution keeps the accepted bag unloaded and records why no physical loading was established. Preserve this longer reason as a draft during current-authority refresh.";
            await reason.fill(text); await expect(reason).toHaveValue(text);
            await expect(reason).toHaveCSS("background-color", theme === "dark" ? "rgb(27, 30, 39)" : "rgb(255, 255, 255)");
            await expect(reason).toHaveCSS("color", theme === "dark" ? "rgb(237, 238, 244)" : "rgb(23, 38, 58)");
            await expect(panel.getByRole("button", { name: /Resolve known rejected ramp work/ })).toBeEnabled();
            colors.push({ story, state, theme, reason: await reason.evaluate(element => ({ foreground: getComputedStyle(element).color, background: getComputedStyle(element).backgroundColor, text: (element as HTMLTextAreaElement).value })) });
          }
          colors.push({ story, state, theme, refresh: await firstButton.evaluate(element => ({ foreground: getComputedStyle(element).color, background: getComputedStyle(element).backgroundColor })) });
          await page.screenshot({ path: info.outputPath(`${story}-${state}-${theme}-320.png`), fullPage: true });
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
          if (state !== "pending") {
            const button = state === "pending-detail" ? panel.getByRole("button", { name: /Read retired flight/ }).first() : panel.getByRole("button").first(); await button.focus(); await expect(button).toBeFocused();
            await button.press("Enter"); await expect(button).toBeFocused();
            await page.screenshot({ path: info.outputPath(`${story}-${state}-${theme}-320-keyboard.png`), fullPage: true });
          }
          if (story === "app-home-ramp-dependencies" && ["pending-intent", "unknown-intent", "changed-facts"].includes(state)) await expect(panel.getByRole("button", { name: /Resolve known rejected ramp work/ })).toHaveCount(0);
        }
      }
      await page.goto(`${catalog.origin}/iframe.html?id=app-home-retired-flight-history--scoped-read&globals=developerMode:on;theme:${theme}`);
      const scopedHistory = page.getByRole("region", { name: "Retired flight history", exact: true });
      await expect(scopedHistory.getByRole("region", { name: "Selected retired flight", exact: true })).toBeVisible();
      const reads = scopedHistory.getByRole("button", { name: /Read retired flight/ }); await expect(reads).toHaveCount(2);
      const secondRead = reads.nth(1), secondId = (await secondRead.getAttribute("aria-label"))!.replace("Read retired flight ", ""), sameRead = await secondRead.elementHandle();
      try {
        await secondRead.click();
        await expect(scopedHistory.getByRole("region", { name: "Selected retired flight", exact: true })).toContainText(secondId);
        await expect(secondRead).toBeFocused();
        expect(await sameRead!.evaluate(element => element.isConnected && document.activeElement === element)).toBe(true);
        await secondRead.press("Enter"); await expect(secondRead).toBeFocused();
        await page.mouse.move(319, 899);
        await expect(secondRead).toHaveCSS("background-color", theme === "dark" ? "rgb(27, 30, 39)" : "rgb(255, 255, 255)");
        await expect(secondRead).toHaveCSS("color", theme === "dark" ? "rgb(237, 238, 244)" : "rgb(23, 38, 58)");
        colors.push({ story: "app-home-retired-flight-history", state: "scoped-read", theme, selected: secondId, sameNaturallyFocusedControl: await sameRead!.evaluate(element => element.isConnected && document.activeElement === element) });
        await page.screenshot({ path: info.outputPath(`app-home-retired-flight-history-scoped-read-${theme}-320-keyboard.png`), fullPage: true });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.mouse.move(319, 899);
        await page.screenshot({ path: info.outputPath(`app-home-retired-flight-history-scoped-read-${theme}-320.png`), fullPage: true });
      } finally { await sameRead?.dispose(); }
      await page.goto(`${catalog.origin}/iframe.html?id=app-agent-work-action-originals--scoped-read&globals=developerMode:on;theme:${theme}`);
      const scopedActions=page.getByRole("region",{name:"Delegated action originals",exact:true}),recover=scopedActions.getByRole("button",{name:/Recover original action/});
      await expect(recover).toBeVisible();await expect(scopedActions.getByText("Checking current original authority",{exact:true})).toHaveCount(0);
      await recover.click();await expect(scopedActions.getByRole("region",{name:/Original action /})).toBeVisible();await expect(scopedActions.getByText("Checking current original authority",{exact:true})).toHaveCount(0);await expect(recover).toBeFocused();
      await recover.press("Enter");await expect(scopedActions.getByText("Checking current original authority",{exact:true})).toHaveCount(0);await expect(recover).toBeFocused();
      await page.mouse.move(319,899);await expect(recover).toHaveCSS("background-color",theme==="dark"?"rgb(27, 30, 39)":"rgb(255, 255, 255)");await expect(recover).toHaveCSS("color",theme==="dark"?"rgb(237, 238, 244)":"rgb(23, 38, 58)");
      colors.push({story:"app-agent-work-action-originals",state:"scoped-read",theme,currentOriginal:true,naturallyFocusedControl:await recover.evaluate(element=>document.activeElement===element)});
      await page.screenshot({path:info.outputPath(`app-agent-work-action-originals-scoped-read-${theme}-320-keyboard.png`),fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await page.screenshot({path:info.outputPath(`app-agent-work-action-originals-scoped-read-${theme}-320.png`),fullPage:true});
      await page.goto(`${catalog.origin}/iframe.html?id=app-station-board-tasks--refreshing-selected-detail&globals=developerMode:on;theme:${theme}`);
      const stationDetail=page.getByRole("dialog");await expect(stationDetail).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme",theme);
      await expect(stationDetail).toHaveCSS("background-color",theme==="dark"?"rgb(27, 30, 39)":"rgb(255, 255, 255)");
      await expect(stationDetail).toHaveCSS("color",theme==="dark"?"rgb(237, 238, 244)":"rgb(23, 38, 58)");
      const stationClose=stationDetail.getByRole("button",{name:"Close dialog",exact:true});await expect(stationClose).toBeFocused();
      await page.screenshot({path:info.outputPath(`app-station-board-refreshing-detail-${theme}-320-keyboard.png`),fullPage:true});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await page.keyboard.press("Escape");await expect(stationDetail).toHaveCount(0);
      await page.screenshot({path:info.outputPath(`app-station-board-refreshing-detail-${theme}-320.png`),fullPage:true});
    }
    const gateCatalog = [];
    for (const theme of ["light", "dark"]) {
      await page.setViewportSize({ width: 320, height: 700 });
      for (const state of ["already-boarded", "wrong-flight", "outdated", "malformed", "completed", "unconfirmed"]) {
        await page.goto(`${catalog.origin}/iframe.html?id=app-gate-boarding-results--${state}&globals=developerMode:on;theme:${theme}`);
        const result = page.getByRole("status", { name: "Latest boarding result", exact: true });
        await expect(result).toBeVisible(); await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        const business = await result.locator("strong, p:not([class*=secondary])").evaluateAll(nodes => nodes.map(node => { const box = node.getBoundingClientRect(), style = getComputedStyle(node); return { text: node.textContent, foreground: style.color, top: box.top, bottom: box.bottom, visible: box.height > 0 && box.top >= 0 && box.bottom <= innerHeight && node.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)) }; }));
        expect(business.every(row => row.visible)).toBe(true); expect(business.every(row => row.foreground === (theme === "dark" ? "rgb(237, 238, 244)" : "rgb(23, 38, 58)"))).toBe(true); expect(business.length).toBeGreaterThanOrEqual(state === "unconfirmed" ? 2 : 3);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({ path: info.outputPath(`actual-SIM-${state}-${theme}-320.png`), fullPage: true });
        const control = state === "unconfirmed" ? result.getByRole("button", { name: "Resolve original boarding request", exact: true }) : result.getByText("Original boarding details", { exact: true });
        await control.focus(); await expect(control).toBeFocused(); await control.press("Enter"); await expect(control).toBeFocused();
        if (state !== "unconfirmed") await expect(result.getByText("Original 10000000-0000-4000-8000-000000000009", { exact: true })).toBeVisible();
        await page.screenshot({ path: info.outputPath(`actual-SIM-${state}-${theme}-320-keyboard-original.png`), fullPage: true });
        gateCatalog.push({ theme, state, business, exactOriginalExpanded: state !== "unconfirmed", keyboardFocused: await control.evaluate(element => document.activeElement === element) });
      }
      for (const state of ["embedded-armed", "embedded-review-required", "embedded-unconfirmed", "embedded-disconnected"]) {
        await page.goto(`${catalog.origin}/iframe.html?id=app-gate-reader-controls--${state}&globals=developerMode:on;theme:${theme}`);
        const paired = page.getByRole("region", { name: "Paired boarding pass reader", exact: true }); await expect(paired).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        const pairedInput = paired.getByRole("textbox", { name: "Scan virtual boarding token", exact: true }), pauseReader = paired.getByRole("button", { name: "Pause reader", exact: true });
        await expect(pairedInput).toBeVisible(); await page.mouse.move(319, 699);
        for (const control of [pairedInput, pauseReader]) {
          await expect(control).toHaveCSS("background-color", theme === "dark" ? "rgb(27, 30, 39)" : "rgb(255, 255, 255)");
          await expect(control).toHaveCSS("color", theme === "dark" ? "rgb(237, 238, 244)" : "rgb(23, 38, 58)");
        }
        await page.screenshot({ path: info.outputPath(`actual-reader-${state}-${theme}-320.png`), fullPage: true });
        const setup = paired.getByText("Reader setup and scan history", { exact: true }); await setup.focus(); await setup.press("Enter"); await expect(setup).toBeFocused();
        await expect(paired.getByRole("button", { name: "Open emulator", exact: true })).toBeVisible();
        await page.screenshot({ path: info.outputPath(`actual-reader-${state}-${theme}-320-keyboard-setup.png`), fullPage: true });
        gateCatalog.push({ theme, state, inputColors: await pairedInput.evaluate(element => ({ foreground: getComputedStyle(element).color, background: getComputedStyle(element).backgroundColor })), pauseColors: await pauseReader.evaluate(element => ({ foreground: getComputedStyle(element).color, background: getComputedStyle(element).backgroundColor })), enrollmentInOwnedSetup: true, setupFocused: await setup.evaluate(element => document.activeElement === element) });
      }
      await page.goto(`${catalog.origin}/iframe.html?id=app-gate-tasks--read-only-preparing&globals=developerMode:on;theme:${theme}`);
      await page.getByRole("button", { name: "Boarding controls", exact: true }).click();
      const controls = page.getByRole("region", { name: "Boarding controls", exact: true });
      for (const name of ["Start boarding", "Pause boarding", "Board"]) await expect(controls.getByRole("button", { name, exact: true })).toHaveCount(0);
      await expect(controls.getByRole("checkbox")).toHaveCount(3); await expect(controls.getByRole("textbox")).toHaveCount(0);
      await controls.evaluate(element => { element.scrollTop = element.scrollHeight; });
      await expect(controls.getByText("Read only Gate", { exact: true })).toBeVisible();
      const readiness = controls.getByText("Boarding readiness", { exact: true }); await readiness.focus(); await readiness.press("Enter"); await expect(readiness).toBeFocused();
      await page.screenshot({ path: info.outputPath(`actual-observer-preparing-${theme}-320-keyboard.png`), fullPage: true });
      await page.getByRole("tab", { name: "Closeout", exact: true }).click(); await expect(page.getByRole("button", { name: "Closeout", exact: true })).toHaveCount(0);
      await page.screenshot({ path: info.outputPath(`actual-observer-closeout-${theme}-320.png`), fullPage: true });
      await page.goto(`${catalog.origin}/iframe.html?id=app-gate-tasks--long-manifest&globals=developerMode:on;theme:${theme}`);
      await page.getByRole("tab", { name: "Passenger list", exact: true }).click();
      const manifest = page.getByRole("region", { name: "Gate passengers", exact: true });
      for (const width of [1440, 1280]) {
        await page.setViewportSize({ width, height: width === 1440 ? 900 : 800 });
        const rows = await manifest.evaluate(element => { const pane = element.getBoundingClientRect(); return [...element.querySelectorAll("tbody tr")].filter(row => { const box = row.getBoundingClientRect(); return box.top >= pane.top && box.bottom <= pane.bottom; }).length; });
        expect(rows).toBeGreaterThanOrEqual(12); gateCatalog.push({ theme, state: "long-manifest", width, rows });
        await page.screenshot({ path: info.outputPath(`actual-manifest-${theme}-${width}.png`), fullPage: true });
      }
      await page.setViewportSize({ width: 320, height: 700 }); await manifest.focus(); await manifest.press("ArrowRight"); await expect.poll(() => manifest.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
      await expect(manifest).toBeFocused(); await page.screenshot({ path: info.outputPath(`actual-manifest-${theme}-320-keyboard.png`), fullPage: true });
    }
    await info.attach("actual-Gate-result-readonly-density-keyboard", { body: JSON.stringify(gateCatalog), contentType: "application/json" });
    expect(errors).toEqual([]); expect(requests).toEqual([]);
    await info.attach("settled-owned-control-colors-and-filled-reasons", { body: JSON.stringify(colors), contentType: "application/json" });
  } finally { await catalog.close(); }
});

test("facilitator resolves the exact known rejected ramp intent through Home and preserves its unloaded bag", async ({ page, browser }, info) => {
  test.setTimeout(420_000);
  const fixture = JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!, "utf8")), workspace = fixture.ltm.resources.workspaces.operations;
  const identity = await login(page, "ltm.facilitator"), headers = { Origin: new URL(page.url()).origin, "X-CSRF-Token": identity.csrfToken };
  const selected = environmentSelectionSchema.parse(await (await page.request.post(`${root}/environments/${workspace.environmentId}/select`, { headers, data: {} })).json()), path = `${root}/runs/${selected.runId}`;
  const observe = async () => snapshotSchema.parse(await (await page.request.get(path + "/snapshot")).json());
  const reply = await page.request.post(path + "/workstations", { headers, data: { mode: "gate", station: "JFK" } }); expect(reply.status()).toBe(201); const workstation = await reply.json();
  await advanceClock(fixture.clock.directory, 15 * 60_000);
  try {
    await expect.poll(async () => Date.parse((await observe()).clock.simulationTime), { timeout: 90_000 }).toBeGreaterThanOrEqual(Date.parse("2026-10-04T12:15:00.000Z"));
  } catch (failure) {
    await info.attach("actual-unsettled-rolling-clock", { body: JSON.stringify({ snapshot: await observe(), health: await (await page.request.get(`${root}/environments/${workspace.environmentId}/health?runId=${selected.runId}`)).json() }), contentType: "application/json" });
    throw failure;
  }
  async function command(command: string, payload: unknown = {}, expected: unknown = {}) {
    const reply = await page.request.post(path + "/commands", { timeout: 90_000, headers, data: { command, payload, expected, operationId: randomUUID(), workstationId: workstation.workstationId } });
    expect(reply.status(), await reply.text()).toBe(200); const receipt = receiptSchema.parse(await reply.json()); expect(receipt.outcome.status).toBe("committed"); return receipt;
  }
  await command("pause");
  const flightId = "leg-102-20261004";
  let current = await observe(), flight = current.state.flights.find(row => row.id === flightId)!, reader = current.state.devices.find(row => row.id === workstation.readerId)!;
  await command("bindReader", { flightLegId: flightId, readerId: reader.id }, { flightRevision: flight.revision, readerBindingRevision: reader.bindingRevision ?? 1 });
  for (const task of ["gatePrepared", "aircraftAcknowledged", "readerAcknowledged"]) {
    current = await observe(); flight = current.state.flights.find(row => row.id === flightId)!; reader = current.state.devices.find(row => row.id === reader.id)!;
    await command("acknowledgeReadiness", { flightLegId: flightId, readerId: reader.id, task }, { flightRevision: flight.revision, readerBindingRevision: reader.bindingRevision ?? 1 });
  }
  flight = (await observe()).state.flights.find(row => row.id === flightId)!;
  await command("startBoarding", { flightLegId: flightId, readerId: reader.id }, { flightRevision: flight.revision });
  current = await observe();
  const bag = current.state.bags.find(row => row.accepted && !row.loaded && current.state.passengerLegs.some(leg => leg.id === row.passengerLegId && leg.flightLegId === flightId && !leg.boarded && !leg.hold))!;
  expect(bag).toBeDefined(); const leg = current.state.passengerLegs.find(row => row.id === bag.passengerLegId)!, document = current.state.boardingDocuments.find(row => row.id === leg.boardingDocumentId)!;
  reader = current.state.devices.find(row => row.id === reader.id)!;
  const boarded = await command("boardPassenger", { flightLegId: flightId, readerId: reader.id, token: document.token }, { passengerLegRevision: leg.revision, documentRevision: document.revision, readerBindingRevision: reader.bindingRevision ?? 1 });
  const pending = await (await page.request.get(path + `/ramp-work?flightLegId=${flightId}`)).json();
  const pendingWork = pending.entries.find((entry: { work: { payload: { bagId?: string } } }) => entry.work.payload.bagId === bag.id); expect(pendingWork.work.status).toBe("pending"); expect(pendingWork.rejection).toBeNull();
  for (const milestone of ["gate-departure", "takeoff", "landing", "gate-arrival"]) {
    current = await observe(); flight = current.state.flights.find(row => row.id === flightId)!;
    await command("observeFlightMovement", { flightLegId: flightId, milestone, observedAt: current.clock.simulationTime, ...(milestone === "gate-arrival" ? { station: flight.arrivalStation } : {}) }, { flightRevision: flight.revision });
  }
  expect((await page.request.get(path + `/archives/${flightId}`)).status()).toBe(404);
  await command("resume"); await advanceClock(fixture.clock.directory, 30_000);
  let dependency: typeof pendingWork;
  await expect.poll(async () => { const diagnostics = await (await page.request.get(path + `/ramp-work?flightLegId=${flightId}`)).json(); dependency = diagnostics.entries.find((entry: { work: { payload: { bagId?: string } } }) => entry.work.payload.bagId === bag.id); return dependency?.work.status; }, { timeout: 60_000 }).toBe("blocked");
  expect(dependency.rejection.receipt.outcome).toMatchObject({ status: "rejected", code: "MOVEMENT_COMPLETE" });
  await command("pause");
  await expect.poll(async()=>(await observe()).state.printJobs.filter(row=>row.state==="pending").length).toBe(0);
  await page.goto("/app/workspaces/"+workspace.workspaceId+"/home?runId="+selected.runId);await expect(page.getByRole("region",{name:"Operating context",exact:true}).getByText("Current",{exact:true})).toBeVisible();const mountedWorkstationReply=await page.request.get(path+"/workstations");expect(mountedWorkstationReply.status()).toBe(200);const mountedWorkstations=await mountedWorkstationReply.json();expect(mountedWorkstations.workstations.some((row:{mode:string})=>row.mode==="lobby")).toBe(true);await info.attach("actual-mounted-status-lobby-workstation-setup",{body:JSON.stringify(mountedWorkstations),contentType:"application/json"});
  const before = await observe(), beforeBag = before.state.bags.find(row => row.id === bag.id)!, beforeFlight = before.state.flights.find(row => row.id === flightId)!;
  expect(beforeBag.loaded).toBe(false);
  const adminContext=await browser.newContext();
  try {
    const admin=await adminContext.newPage(),administrator=await login(admin,"ltm.administrator"),adminHeaders={Origin:new URL(admin.url()).origin,"X-CSRF-Token":administrator.csrfToken};
    const fieldsRoot=root+"/platform/workspaces/"+workspace.workspaceId+"/customer-schema",namespace="synthetic:"+selected.runId,tenantId=fixture.ltm.resources.tenantId,params=new URLSearchParams({namespace,runId:selected.runId}),queryUrl=fieldsRoot+"/query?"+params;
    const granted=await admin.request.post(fieldsRoot+"/grants?namespace=synthetic:catalog",{headers:adminHeaders,data:{actorId:identity.identity.actorId,permissions:["schema.preview"],airlines:["LTM"],stations:["JFK","BOS","ORD","ATL"]}});expect(granted.status()).toBe(201);const grant=await granted.json();
    const qualified=(kind:string,externalId:string)=>createHash("sha256").update(JSON.stringify([tenantId,namespace,kind,externalId])).digest("hex").slice(0,32);
    async function statusCollection(kind:"acceptance"|"boarding",native:ReturnType<typeof snapshotSchema.parse>) {
      const pages:ReturnType<typeof customerProjectionSchema.parse>[]=[],seen=new Set<string>();let cursor:string|undefined;
      do {
        if(pages.length>=64)throw Error("Bounded status collection exceeded 64 pages.");
        const reply=await page.request.post(queryUrl,{headers,data:{contractVersion:1,kind,fields:{required:[],optional:[]},filters:[],sorts:[],limit:100,reader:{versions:[1],features:[]},...(cursor?{cursor}:{})}});expect(reply.status()).toBe(200);const projection=customerProjectionSchema.parse(await reply.json());pages.push(projection);cursor=projection.nextCursor??undefined;if(cursor){expect(seen.has(cursor)).toBe(false);seen.add(cursor);}
      } while(cursor);
      const records=pages.flatMap(page=>page.records),legs=native.state.passengerLegs;
      expect(new Set(records.map(row=>row.record.id)).size).toBe(records.length);expect(records.map(row=>row.record.id).sort()).toEqual(legs.map(leg=>qualified(kind,kind+":"+leg.id)).sort());
      for(const row of records) {
        const record=row.record;if(record.kind!=="acceptance"&&record.kind!=="boarding")throw Error("Unexpected actual status record type.");expect(record.kind).toBe(kind);const leg=legs.find(leg=>leg.id===record.data.passengerLegId)!;expect(leg).toBeDefined();const flight=native.state.flights.find(flight=>flight.id===leg.flightLegId)!;expect(flight).toBeDefined();const timestamp=kind==="acceptance"?leg.acceptedAt:leg.boardedAt,timeKey=kind==="acceptance"?"acceptedAt":"boardedAt",status=kind==="acceptance"?(leg.accepted?"accepted":"not-accepted"):(leg.boarded?"boarded":"not-boarded");
        expect(record).toMatchObject({contractVersion:1,tenantId,namespace,id:qualified(kind,kind+":"+leg.id),revision:leg.revision,scope:{airline:flight.operatingCarrier,station:flight.departureStation}});expect(record.data).toEqual({passengerLegId:leg.id,status,...(timestamp?{[timeKey]:new Date(timestamp).toISOString()}:{})});expect(record.relationships).toEqual({passengerLegId:{tenantId,namespace,kind:"passengerLeg",id:qualified("passengerLeg",leg.id)}});
      }
      return {pages,records};
    }
    const acceptance=await statusCollection("acceptance",before),boarding=await statusCollection("boarding",before),targetLeg=before.state.passengerLegs.find(row=>row.id===leg.id)!;expect(targetLeg.accepted).toBe(true);expect(targetLeg.boarded).toBe(true);expect(targetLeg.boardedAt).toBeTruthy();expect(before.state.passengerLegs.some(row=>!row.accepted)).toBe(true);expect(before.state.passengerLegs.some(row=>!row.boarded)).toBe(true);
    const statusStable=await observe();expect(statusStable.cursor).toEqual(before.cursor);expect(statusStable.state.passengerLegs).toEqual(before.state.passengerLegs);
    await info.attach("actual-rolling-native-to-typed-mixed-acceptance-and-boarding",{body:JSON.stringify({before,statusStable,grant,acceptance,boarding,targetLeg,boarded}),contentType:"application/json"});
    // Governed local review tags make the two independently selected status facts discoverable.
    // They do not replace or mutate the operational acceptance/boarding data.
    const rights=["read","write","search"].map(right=>"customer.ltm-status."+right),customNamespace="custom."+tenantId;
    const reviewFields=(['acceptance','boarding'] as const).map(kind=>({fieldId:customNamespace+"."+kind+".review-cohort",namespace:customNamespace,tenantId,entityKind:kind,definitionRevision:1,label:kind==="acceptance"?"Acceptance review cohort":"Boarding review cohort",meaning:"Synthetic review tags identify independently verified operational facts.",owner:"local",localScope:"tenant",type:{kind:"text",minLength:0,maxLength:64},nullable:true,applicability:{airlines:["LTM"],stations:["JFK","BOS","ORD","ATL"],workspaceIds:[]},permissions:{read:[rights[0]],write:[rights[1]],search:[rights[2]],export:[],ai:[]},dependencies:[],lifecycle:"active"}));
    for(const id of rights)expect((await admin.request.post(fieldsRoot+"/registry?namespace=synthetic:catalog",{headers:adminHeaders,data:{id,label:id}})).status()).toBe(201);
    expect((await admin.request.post(fieldsRoot+"/publish?namespace=synthetic:catalog",{headers:adminHeaders,data:{expectedActiveRevision:0,bundle:{contractVersion:1,tenantId,bundleId:"ltm-status-review",revision:1,fields:reviewFields,forms:[],layouts:[],packs:[],mappings:[]}}})).status()).toBe(201);
    const reviewGrantReply=await admin.request.post(fieldsRoot+"/grants?namespace=synthetic:catalog",{headers:adminHeaders,data:{actorId:identity.identity.actorId,permissions:["schema.preview",...rights],airlines:["LTM"],stations:["JFK","BOS","ORD","ATL"]}});expect(reviewGrantReply.status()).toBe(201);const reviewGrant=await reviewGrantReply.json();
    const reviewContext=customerSchemaContextSchema.parse(await(await page.request.get(fieldsRoot+"/context?"+params)).json()),negativeLeg=before.state.passengerLegs.find(row=>!row.accepted&&!row.boarded)!;expect(negativeLeg).toBeDefined();const reviewEffects:unknown[]=[];
    for(const kind of ["acceptance","boarding"] as const)for(const [nativeLeg,value] of [[targetLeg,"STATUS-PROBE-POSITIVE"],[negativeLeg,"STATUS-PROBE-NEGATIVE"]] as const){
      const fieldId=reviewFields.find(field=>field.entityKind===kind)!.fieldId,request={operationId:randomUUID(),entity:{tenantId,namespace,kind,id:qualified(kind,kind+":"+nativeLeg.id)},scope:{tenantId,installationId:reviewContext.installation.id,environment:reviewContext.installation.environment,...reviewContext.synthetic},schemaRevision:1,expectedContributionRevision:0,changes:[{fieldId,definitionRevision:1,op:"set",value:{state:"known",value:{type:"text",value}}}]};
      const reply=await page.request.post(fieldsRoot+"/edits?"+params,{headers,data:request});expect(reply.status(),await reply.text()).toBe(201);const receipt=localEditReceiptSchema.parse(await reply.json());const originalReply=await page.request.get(root+"/originals/customer-fields/workspaces/"+workspace.workspaceId+"/operations/"+receipt.operationId+"?"+params);expect(originalReply.status()).toBe(200);const original=await originalReply.json();expect(original.receipt).toEqual(receipt);reviewEffects.push({request,receipt,original});
    }
    const reviewNative=await observe();expect(reviewNative.cursor).toEqual(before.cursor);expect(reviewNative.state.passengerLegs).toEqual(before.state.passengerLegs);await info.attach("actual-governed-status-review-effects-and-originals",{body:JSON.stringify({reviewFields,reviewGrant,reviewContext,reviewEffects,negativeLeg,reviewNative}),contentType:"application/json"});
    await page.goto("/app/workspaces/"+workspace.workspaceId+"/customer-fields");const preset=before.run.preset.split("-").map(word=>word[0]!.toUpperCase()+word.slice(1)).join(" ");await chooseOwned(page,"Fields operating run",preset+" · "+selected.runId.slice(0,8)+" · Active");await chooseOwned(page,"Operational source installation",namespace+" · synthetic");const records=page.getByRole("region",{name:"Operational records",exact:true}),mounted:unknown[]=[];
    async function openStatus(kind:"acceptance"|"boarding",row:ReturnType<typeof customerProjectionSchema.parse>["records"][number]) {
      const record=row.record;if(record.kind!=="acceptance"&&record.kind!=="boarding")throw Error("Unexpected selected status record type.");const nativeLeg=before.state.passengerLegs.find(leg=>leg.id===record.data.passengerLegId)!;
      await records.getByRole("button",{name:"Open record "+record.id,exact:true}).click();const details=records.getByRole("region",{name:"Operational record details",exact:true}),fact=(label:string)=>details.locator("dl > div").filter({has:page.getByText(label,{exact:true})}).locator("dd");
      await expect(fact("Record ID")).toHaveText(record.id);await expect(fact("Record revision")).toHaveText(String(nativeLeg.revision));await expect(fact("Status")).toHaveText(kind==="acceptance"?(nativeLeg.accepted?"accepted":"not-accepted"):(nativeLeg.boarded?"boarded":"not-boarded"));await expect(fact("Passenger Leg Id")).toHaveText([nativeLeg.id,tenantId+" / "+namespace+" / passengerLeg / "+qualified("passengerLeg",nativeLeg.id)]);const stamp=kind==="acceptance"?nativeLeg.acceptedAt:nativeLeg.boardedAt,label=kind==="acceptance"?"Accepted At":"Boarded At";if(stamp)await expect(fact(label)).toHaveText(new Date(stamp).toISOString());else await expect(details.getByText(label,{exact:true})).toHaveCount(0);mounted.push({kind,record,nativeLeg,text:await details.innerText()});
    }
    for(const kind of ["acceptance","boarding"] as const) {
      await chooseOwned(page,"Operational record type",kind==="acceptance"?"Acceptance":"Boarding");await chooseOwned(page,"Search customer field",kind==="acceptance"?"Acceptance review cohort":"Boarding review cohort");
      const fieldId=reviewFields.find(field=>field.entityKind===kind)!.fieldId,filteredReply=page.waitForResponse(reply=>new URL(reply.url()).pathname===fieldsRoot+"/query"&&reply.request().method()==="POST"&&reply.request().postDataJSON().kind===kind&&!reply.request().postDataJSON().cursor&&reply.request().postDataJSON().filters.some((filter:{fieldId:string;value?:{value?:string}})=>filter.fieldId===fieldId&&filter.value?.value==="STATUS-PROBE-")&&reply.status()===200);
      await records.getByLabel("Starts with",{exact:true}).fill("STATUS-PROBE-");const actualReply=await filteredReply,projection=customerProjectionSchema.parse(await actualReply.json()),targetId=qualified(kind,kind+":"+targetLeg.id),negativeId=qualified(kind,kind+":"+negativeLeg.id),mountedPages=[projection];
      expect(projection.records.map(row=>row.record.id).sort()).toEqual([targetId,negativeId].sort());expect(projection.nextCursor).toBeNull();await expect(records.getByRole("button",{name:/^Open record /})).toHaveCount(2);const negative=projection.records.find(row=>row.record.id===negativeId)!;await openStatus(kind,negative);
      await openStatus(kind,projection.records.find(row=>row.record.id===targetId)!);await info.attach("actual-mounted-"+kind+"-pages-and-positive-detail",{body:JSON.stringify({kind,targetId,mountedPages,mounted}),contentType:"application/json"});await records.getByRole("region",{name:"Operational record details",exact:true}).screenshot({path:info.outputPath("rolling-current-"+kind+"-detail.png")});
    }
    expect((await observe()).cursor).toEqual(before.cursor);

  await page.goto(`/app/workspaces/${workspace.workspaceId}/home?runId=${selected.runId}`);
  await page.getByRole("button", { name: "Inspect ramp dependencies", exact: true }).click();
  await chooseOwned(page, "Ramp dated flight", `${beforeFlight.displayFlight} · ${beforeFlight.departureStation} → ${beforeFlight.arrivalStation} · ${beforeFlight.departureLocalDate ?? beforeFlight.originDate}`);
  const panel = page.getByRole("region", { name: "Ramp dependencies", exact: true });
  await expect(panel).toContainText(dependency.work.id); await expect(panel).toContainText("MOVEMENT_COMPLETE");
  const reasonInput=panel.getByRole("textbox",{name:`Resolution reason ${dependency.work.id}`,exact:true}),reason="Retain the exact known rejected loading; the accepted boarded bag stays unloaded. This newer explicit reason belongs to the current work attempt after refresh.";await reasonInput.fill("Earlier resolution draft");
  const heldRamp=await holdSourceReply(page,path+"/ramp-work?flightLegId="+encodeURIComponent(flightId),info);
  try {
    await expect(panel.getByRole("button",{name:"Refresh ramp dependencies",exact:true})).toBeEnabled();await panel.getByRole("button",{name:"Refresh ramp dependencies",exact:true}).click();const admitted=await heldRamp.started;expect(admitted.status).toBe(200);expect(admitted.payload).toMatchObject({flightLegId:flightId});await reasonInput.fill(reason);await reasonInput.press("ControlOrMeta+A");await expect(reasonInput).toBeFocused();const beforeIntent=await reasonInput.evaluate((input:HTMLTextAreaElement)=>({value:input.value,start:input.selectionStart,end:input.selectionEnd,focused:input===globalThis.document.activeElement}));expect(beforeIntent).toEqual({value:reason,start:0,end:reason.length,focused:true});heldRamp.release();await expect(panel.getByRole("button",{name:"Refresh ramp dependencies",exact:true})).toBeEnabled();await expect(panel.getByRole("button",{name:`Resolve known rejected ramp work ${dependency.work.id}`,exact:true})).toBeEnabled();await expect(reasonInput).toHaveValue(reason);await expect(reasonInput).toBeFocused();expect(await reasonInput.evaluate((input:HTMLTextAreaElement)=>({start:input.selectionStart,end:input.selectionEnd}))).toEqual({start:0,end:reason.length});
    await info.attach("actual-held-ramp-dependencies-refresh-preserves-newer-resolution-reason",{body:JSON.stringify({admitted:{url:admitted.request.url(),status:admitted.status,payload:admitted.payload},dependency,beforeIntent,afterIntent:await reasonInput.evaluate((input:HTMLTextAreaElement)=>({value:input.value,start:input.selectionStart,end:input.selectionEnd,focused:input===globalThis.document.activeElement}))}),contentType:"application/json"});
  }finally{heldRamp.release();}
  await panel.scrollIntoViewIfNeeded(); await panel.screenshot({ path: info.outputPath("known-rejected-ramp-explicit-resolution.png") });
  const resolved = page.waitForResponse(reply => new URL(reply.url()).pathname === path + "/commands" && reply.request().postDataJSON().command === "resolveRampWork");
  await panel.getByRole("button", { name: `Resolve known rejected ramp work ${dependency.work.id}`, exact: true }).click();
  const resolutionReply = await resolved; expect(resolutionReply.status()).toBe(200); const envelope = resolutionReply.request().postDataJSON(), receipt = receiptSchema.parse(await resolutionReply.json());
  expect(envelope.expected).toEqual({ bagRevision: beforeBag.revision, flightRevision: beforeFlight.revision });
  expect(envelope.payload).toMatchObject({ flightLegId: flightId, bagId: bag.id, workId: dependency.work.id, attempt: dependency.work.attempt, workOperationId: dependency.work.operationId, rejectedOperationId: dependency.rejection.receipt.operationId });
  expect(envelope.payload.reason).toBe(reason);expect(receipt.outcome).toMatchObject({ status: "committed", code: "RAMP_FAILURE_RESOLVED" });
  await expect.poll(async () => (await page.request.get(path + `/archives/${flightId}`)).status()).toBe(200);
  const archive = await (await page.request.get(path + `/archives/${flightId}`)).json();
  expect(archive.state.bags.find((row: { id: string }) => row.id === bag.id)).toEqual(beforeBag);
  const terminal = archive.work.find((row: { id: string }) => row.id === dependency.work.id); expect(terminal).toMatchObject({ status: "failed", terminalReason: "RAMP_LOADING_REJECTED", resolution: { operationId: receipt.operationId, rejectedOperationId: dependency.rejection.receipt.operationId } });
  expect(archive.state.audit.filter((row: { operationId: string }) => row.operationId === receipt.operationId)).toHaveLength(1);
  const original = await page.request.get(`${root}/originals/runs/${selected.runId}/operations/${receipt.operationId}`); expect(original.status()).toBe(200); expect((await original.json()).receipt).toEqual(receipt);
  expect((await page.request.get(`${root}/originals/runs/${selected.runId}/operations/${boarded.operationId}`)).status()).toBe(200);
  await info.attach("known-rejected-ramp-resolution-preserves-physical-facts", { body: JSON.stringify({ pendingWork, dependency, beforeBag, beforeFlight, envelope, receipt, terminal, archive }), contentType: "application/json" });
    const after=await observe(),currentAcceptance=await statusCollection("acceptance",after),currentBoarding=await statusCollection("boarding",after),afterStable=await observe();expect(afterStable.cursor).toEqual(after.cursor);expect(afterStable.state.passengerLegs).toEqual(after.state.passengerLegs);const retiredLegs=before.state.passengerLegs.filter(row=>row.flightLegId===flightId);for(const kind of ["acceptance","boarding"] as const){const collection=kind==="acceptance"?currentAcceptance:currentBoarding;for(const retired of retiredLegs)expect(collection.records.some(row=>row.record.id===qualified(kind,kind+":"+retired.id))).toBe(false);}
    const boardOriginalReply=await page.request.get(root+"/originals/runs/"+selected.runId+"/operations/"+boarded.operationId);expect(boardOriginalReply.status()).toBe(200);const boardOriginal=originalRunResultSchema.parse(await boardOriginalReply.json());expect(boardOriginal.receipt).toEqual(boarded);expect(archive.state.passengerLegs.find((row:{id:string})=>row.id===targetLeg.id)).toEqual(targetLeg);
    await info.attach("actual-status-retirement-partition-and-retained-board-original",{body:JSON.stringify({before,after,afterStable,acceptance,boarding,currentAcceptance,currentBoarding,retiredLegs,archive,boardOriginal,mounted}),contentType:"application/json"});
  } finally {await adminContext.close();}

});

test("two named rolling LTM desks recover a real journal gap and retirement tombstones without replacing newer Home intent", async ({ page, browser }, info) => {
  test.setTimeout(180_000);
  const fixture = JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!, "utf8")), workspace = fixture.ltm.resources.workspaces.operations;
  const secondContext = await browser.newContext(), facilitatorContext = await browser.newContext();
  try {
    const second = await secondContext.newPage(), facilitator = await facilitatorContext.newPage();
    const identities = [await login(page, "ltm.desk"), await login(second, "ltm.desk2")], control = await login(facilitator, "ltm.facilitator");
    expect(identities[0]!.identity.actorId).not.toBe(identities[1]!.identity.actorId);
    const controlHeaders = { Origin: new URL(facilitator.url()).origin, "X-CSRF-Token": control.csrfToken };
    const selected = environmentSelectionSchema.parse(await (await facilitator.request.post(`${root}/environments/${workspace.environmentId}/select`, { headers: controlHeaders, data: {} })).json()), path = `${root}/runs/${selected.runId}`;
    const registered = await facilitator.request.post(path + "/workstations", { headers: controlHeaders, data: { mode: "lobby", station: "JFK" } }); expect(registered.status()).toBe(201); const controlWorkstation = await registered.json();
    const receipts: ReturnType<typeof receiptSchema.parse>[] = [];
    async function command(command: string, payload: unknown = {}, expected: unknown = {}) {
      const response = await facilitator.request.post(path + "/commands", { headers: controlHeaders, data: { command, payload, expected, operationId: randomUUID(), workstationId: controlWorkstation.workstationId } });
      expect(response.status(), await response.text()).toBe(200); const receipt = receiptSchema.parse(await response.json()); expect(receipt.outcome.status).toBe("committed"); receipts.push(receipt); return receipt;
    }
    await command("pause");
    const observe = async () => snapshotSchema.parse(await (await facilitator.request.get(path + "/snapshot")).json());
    const initial = await observe(), flight = initial.state.flights.find(row => row.departureStation === "JFK")!, retiredLegs = initial.state.passengerLegs.filter(row => row.flightLegId === flight.id);
    expect(initial.state.versions.residentPolicy).toBeDefined();
    const networkFailures:{desk:number;url:string;failure:{errorText:string}|null}[]=[];
    const viewers = [page, second], workstations: string[] = [], browserMethods: { desk: number; method: string; path: string }[] = [];
    for (const [index, viewer] of viewers.entries()) {
      const identity = identities[index]!, headers = { Origin: new URL(viewer.url()).origin, "X-CSRF-Token": identity.csrfToken };
      expect((await viewer.request.post(`${root}/environments/${workspace.environmentId}/select`, { headers, data: {} })).status()).toBe(200);
      await viewer.addInitScript(() => {
        const NativeSource = window.EventSource, facts: { type: string; url: string; data?: string }[] = [];
        Object.defineProperty(window, "ltmDeliveryFacts", { value: facts });
        window.EventSource = class extends NativeSource {
          constructor(url: string | URL, options?: EventSourceInit) {
            super(url, options); facts.push({ type: "created", url: this.url });
            for (const type of ["transaction", "delivery.status", "resync.required", "error"]) super.addEventListener(type, event => { facts.push({ type, url: this.url, ...("data" in event && typeof event.data === "string" ? { data: event.data } : {}) }); });
          }
          override close() { facts.push({ type: "closed", url: this.url }); super.close(); }
        };
      });
      viewer.on("request", request => { const url = new URL(request.url()); if (url.pathname.startsWith(path)) browserMethods.push({ desk: index, method: request.method(), path: url.pathname }); });
      viewer.on("requestfailed",request=>{if(new URL(request.url()).pathname===path+"/events")networkFailures.push({desk:index,url:request.url(),failure:request.failure()});});
      await viewer.goto(`/app/workspaces/${workspace.workspaceId}/home?runId=${selected.runId}`);
      await expect(viewer.getByRole("region", { name: "Operating context", exact: true }).getByText("Current", { exact: true })).toBeVisible();
      const ownedReply = await viewer.request.get(path + "/workstations"); expect(ownedReply.status()).toBe(200);
      const owned = await ownedReply.json(); expect(owned.workstations).toHaveLength(1); workstations.push(owned.workstations[0].workstationId);
      const query = viewer.getByRole("textbox", { name: "Find a flight, PNR, or passenger", exact: true }); await query.fill(`preserve-newer-desk-${index}-intent`); await expect(query).toBeFocused();
    }
    expect(workstations[0]).not.toBe(workstations[1]);
    const delivery = (viewer: Page) => viewer.evaluate(() => Reflect.get(window, "ltmDeliveryFacts") as { type: string; url: string; data?: string }[]);
    const created = await Promise.all(viewers.map(delivery)), recoveryOffset = browserMethods.length;
    for (const index of [0,1]) expect(browserMethods.filter(row => row.desk === index && row.method === "POST" && row.path.endsWith("/workstations"))).toHaveLength(1);
    for (const [index, facts] of created.entries()) { const stream = facts.find(value => value.type === "created" && new URL(value.url).pathname === path + "/events"); expect(stream).toBeDefined(); expect(new URL(stream!.url).searchParams.get("workstationId")).toBe(workstations[index]); }
    for (const workstationId of workstations) await command("delayLiveDelivery", { workstationId, delayMs: 5000 });
    for (const viewer of viewers) await expect(viewer.getByRole("region", { name: "Operating context", exact: true })).toContainText("Catching up");
    const gate = await command("changeGate", { flightLegId: flight.id, gate: "N08" }, { flightRevision: flight.revision });
    const changed = await observe(); expect(changed.state.flights.find(row => row.id === flight.id)!.gate).toBe("N08");
    await command("expireHistory");
    const checkpoint = await observe();
    for (const [index, viewer] of viewers.entries()) {
      await expect.poll(async () => (await delivery(viewer)).some(value => value.type === "resync.required"), { timeout: 30_000 }).toBe(true);
      await expect(viewer.getByRole("region", { name: "Operating context", exact: true }).getByText("Current", { exact: true })).toBeVisible();
      await expect(viewer.getByRole("row").filter({ hasText: `${flight.operatingCarrier}${flight.flightNumber}` }).first()).toContainText("N08");
      const query = viewer.getByRole("textbox", { name: "Find a flight, PNR, or passenger", exact: true }); await expect(query).toHaveValue(`preserve-newer-desk-${index}-intent`); await expect(query).toBeFocused();
      const facts = await delivery(viewer), original = created[index]!.find(value => value.type === "created" && new URL(value.url).pathname === path + "/events")!, streams = facts.filter(value => value.type === "created" && new URL(value.url).pathname === path + "/events");
      expect(streams.length).toBeGreaterThanOrEqual(2); expect(facts.some(value => value.type === "closed" && value.url === original.url)).toBe(true);
      const replacement = new URL(streams.at(-1)!.url); expect(replacement.searchParams.get("workstationId")).toBe(workstations[index]); expect(Number(replacement.searchParams.get("after"))).toBeGreaterThanOrEqual(checkpoint.cursor.sequence);
      const current = snapshotSchema.parse(await (await viewer.request.get(path + "/snapshot")).json()); expect(current.state.flights.find(row => row.id === flight.id)).toEqual(checkpoint.state.flights.find(row => row.id === flight.id));
    }
    for (const workstationId of workstations) await command("delayLiveDelivery", { workstationId, delayMs: 0 });
    const offlineFacts=await Promise.all(viewers.map(delivery)),offlineIntent:{value:string;start:number|null;end:number|null;scrollTop:number}[]=[];
    for(const [index,viewer]of viewers.entries()){
      const query=viewer.getByRole("textbox",{name:"Find a flight, PNR, or passenger",exact:true}),value="preserve-newer-offline-desk-"+index+"-intent";await query.fill(value);await query.press("ControlOrMeta+A");await expect(query).toBeFocused();const content=viewer.getByRole("main",{name:"Workspace content",exact:true}),prior=await content.evaluate(element=>element.scrollTop),box=await content.boundingBox();expect(box).not.toBeNull();await viewer.mouse.move(box!.x+8,box!.y+80);await viewer.mouse.wheel(0,700);await expect.poll(()=>content.evaluate(element=>element.scrollTop)).toBeGreaterThan(prior);
      const range=await query.evaluate((input:HTMLInputElement)=>({start:input.selectionStart,end:input.selectionEnd}));expect(range).toEqual({start:0,end:value.length});offlineIntent.push({value,...range,scrollTop:await content.evaluate(element=>element.scrollTop)});await expect(query).toBeFocused();
    }
    await info.attach("actual-newer-two-desk-intent-before-authenticated-connection-loss",{body:JSON.stringify({offlineIntent,workstations}),contentType:"application/json"});
    for(const viewer of viewers)await viewer.context().setOffline(true);
    expect(fixture.transport?.directory).toBeTruthy();const transportPrior=JSON.parse(await readFile(join(fixture.transport.directory,"transport-ack.json"),"utf8")),transportRevision=transportPrior.revision+1;await writeFile(join(fixture.transport.directory,"transport-command.tmp"),JSON.stringify({revision:transportRevision,runId:selected.runId,workstationIds:workstations}),{mode:0o600});await rename(join(fixture.transport.directory,"transport-command.tmp"),join(fixture.transport.directory,"transport-command.json"));await expect.poll(async()=>JSON.parse(await readFile(join(fixture.transport.directory,"transport-ack.json"),"utf8")).revision).toBe(transportRevision);const transportAck=JSON.parse(await readFile(join(fixture.transport.directory,"transport-ack.json"),"utf8"));expect(transportAck.matched).toHaveLength(2);expect(transportAck.matched.map((row:{workstationId:string})=>row.workstationId).sort()).toEqual([...workstations].sort());expect(transportAck.closed.sort()).toEqual(transportAck.matched.map((row:{responseId:number})=>row.responseId).sort());await info.attach("actual-invocation-owned-two-authenticated-native-response-socket-cut",{body:JSON.stringify({transportAck,offlineFacts}),contentType:"application/json"});
    for(const [index,viewer]of viewers.entries())await expect.poll(async()=>(await delivery(viewer)).filter(fact=>fact.type==="error").length,{timeout:30_000}).toBeGreaterThan(offlineFacts[index]!.filter(fact=>fact.type==="error").length);
    for(const index of [0,1])await expect.poll(()=>networkFailures.filter(row=>row.desk===index&&row.failure!==null).length).toBeGreaterThan(0);
    const offlineBefore=await observe(),offlineFlight=offlineBefore.state.flights.find(row=>row.id===flight.id)!;const offlineGate=await command("changeGate",{flightLegId:flight.id,gate:"N11"},{flightRevision:offlineFlight.revision});await command("expireHistory");const offlineCheckpoint=await observe();expect(offlineCheckpoint.state.flights.find(row=>row.id===flight.id)?.gate).toBe("N11");
    const recoveredSnapshots=viewers.map(viewer=>viewer.waitForResponse(async reply=>new URL(reply.url()).pathname===path+"/snapshot"&&reply.request().method()==="GET"&&reply.status()===200&&snapshotSchema.parse(await reply.json()).state.flights.some(row=>row.id===flight.id&&row.gate==="N11")));
    for(const viewer of viewers)await viewer.context().setOffline(false);
    const mountedRecoveredSnapshots=await Promise.all(recoveredSnapshots.map(async response=>snapshotSchema.parse(await(await response).json())));
    for(const [index,viewer]of viewers.entries()){
      await expect(viewer.getByRole("region",{name:"Operating context",exact:true}).getByText("Current",{exact:true})).toBeVisible({timeout:30_000});await expect(viewer.getByRole("row").filter({hasText:flight.operatingCarrier+flight.flightNumber}).first()).toContainText("N11");
      const query=viewer.getByRole("textbox",{name:"Find a flight, PNR, or passenger",exact:true}),intent=offlineIntent[index]!;await info.attach("actual-renewed-desk-"+index+"-current-data-and-intent-before-assertion",{body:JSON.stringify({transportAck,networkFailures,offlineIntent,offlineCheckpoint,delivery:await delivery(viewer),mounted:await query.evaluate((input:HTMLInputElement)=>({value:input.value,start:input.selectionStart,end:input.selectionEnd,focused:input===document.activeElement})),scrollTop:await viewer.getByRole("main",{name:"Workspace content",exact:true}).evaluate(element=>element.scrollTop)}),contentType:"application/json"});await expect(query).toHaveValue(intent.value);await expect(query).toBeFocused();expect(await query.evaluate((input:HTMLInputElement)=>({start:input.selectionStart,end:input.selectionEnd}))).toEqual({start:intent.start,end:intent.end});expect(await viewer.getByRole("main",{name:"Workspace content",exact:true}).evaluate(element=>element.scrollTop)).toBe(intent.scrollTop);
      const current=snapshotSchema.parse(await(await viewer.request.get(path+"/snapshot")).json());expect(current.state.flights.find(row=>row.id===flight.id)).toEqual(offlineCheckpoint.state.flights.find(row=>row.id===flight.id));const facts=await delivery(viewer);expect(mountedRecoveredSnapshots[index]!.run.id).toBe(selected.runId);expect(mountedRecoveredSnapshots[index]!.state.flights.find(row=>row.id===flight.id)).toEqual(offlineCheckpoint.state.flights.find(row=>row.id===flight.id));const reconnected=facts.filter(fact=>fact.type==="created"&&new URL(fact.url).pathname===path+"/events");expect(reconnected.length).toBeGreaterThan(offlineFacts[index]!.filter(fact=>fact.type==="created"&&new URL(fact.url).pathname===path+"/events").length);const renewed=new URL(reconnected.at(-1)!.url);expect(renewed.searchParams.get("workstationId")).toBe(workstations[index]);expect(Number(renewed.searchParams.get("after"))).toBeGreaterThanOrEqual(offlineCheckpoint.cursor.sequence);
    }
    await info.attach("actual-two-desk-offline-reconnect-and-newer-user-scroll-selection",{body:JSON.stringify({offlineFacts,offlineBefore,offlineGate,offlineCheckpoint,mountedRecoveredSnapshots,offlineIntent,networkFailures,transportAck,delivery:await Promise.all(viewers.map(delivery)),mounted:await Promise.all(viewers.map(async viewer=>({find:await viewer.getByRole("textbox",{name:"Find a flight, PNR, or passenger",exact:true}).evaluate((input:HTMLInputElement)=>({value:input.value,start:input.selectionStart,end:input.selectionEnd,focused:input===document.activeElement})),scrollTop:await viewer.getByRole("main",{name:"Workspace content",exact:true}).evaluate(element=>element.scrollTop)})))}),contentType:"application/json"});

    // A later physical user action owns focus and scroll while actual reconnect
    // context bytes are pending. This is separate from unchanged-intent recovery.
    const heldReconnects=await Promise.all(viewers.map(viewer=>holdSourceReply(viewer,path+"/context",info))),laterUserIntent:{scrollTop:number;theme:string|null;focused:boolean}[]=[],laterSnapshots:ReturnType<typeof snapshotSchema.parse>[]=[];
    try {
      const priorAck=JSON.parse(await readFile(join(fixture.transport.directory,"transport-ack.json"),"utf8")),revision=priorAck.revision+1;await writeFile(join(fixture.transport.directory,"transport-command.tmp"),JSON.stringify({revision,runId:selected.runId,workstationIds:workstations}),{mode:0o600});await rename(join(fixture.transport.directory,"transport-command.tmp"),join(fixture.transport.directory,"transport-command.json"));await expect.poll(async()=>JSON.parse(await readFile(join(fixture.transport.directory,"transport-ack.json"),"utf8")).revision).toBe(revision);const ack=JSON.parse(await readFile(join(fixture.transport.directory,"transport-ack.json"),"utf8"));expect(ack.matched).toHaveLength(2);expect(ack.closed.sort()).toEqual(ack.matched.map((row:{responseId:number})=>row.responseId).sort());expect(ack.matched.map((row:{workstationId:string})=>row.workstationId).sort()).toEqual([...workstations].sort());
      const admissions=await Promise.all(heldReconnects.map(held=>held.started));for(const admission of admissions){expect(admission.status).toBe(200);expect(new URL(admission.request.url()).pathname).toBe(path+"/context");expect(operatingContextSchema.parse(admission.payload).workspaceId).toBe(workspace.workspaceId);expect(operatingContextSchema.parse(admission.payload).environment?.id).toBe(workspace.environmentId);}
      for(const viewer of viewers){
        const content=viewer.getByRole("main",{name:"Workspace content",exact:true}),before=await content.evaluate(element=>element.scrollTop),box=await content.boundingBox();expect(box).not.toBeNull();await viewer.mouse.move(box!.x+8,box!.y+80);await viewer.mouse.wheel(0,-450);await expect.poll(()=>content.evaluate(element=>element.scrollTop)).toBeLessThan(before);
        const theme=viewer.getByRole("button",{name:"Settings",exact:true}),next=await viewer.locator("html").getAttribute("data-theme")==="dark"?"Light":"Dark";await openSettings(viewer);await viewer.getByRole("dialog",{name:"Settings",exact:true}).getByRole("radio",{name:next,exact:true}).click();await viewer.keyboard.press("Escape");await expect(theme).toBeFocused();laterUserIntent.push({scrollTop:await content.evaluate(element=>element.scrollTop),theme:await viewer.locator("html").getAttribute("data-theme"),focused:await theme.evaluate(element=>element===document.activeElement)});
      }
      await info.attach("actual-later-two-desk-pointer-key-wheel-before-held-context-release",{body:JSON.stringify({ack,admissions:admissions.map(admission=>({url:admission.request.url(),status:admission.status,payload:admission.payload})),laterUserIntent}),contentType:"application/json"});
      for(const viewer of viewers)await viewer.context().setOffline(true);for(const held of heldReconnects)held.release();
      for(const viewer of viewers)await expect(viewer.getByText("Operating access unavailable",{exact:true})).toBeVisible();
      const before=await observe(),currentFlight=before.state.flights.find(row=>row.id===flight.id)!;const receipt=await command("changeGate",{flightLegId:flight.id,gate:"N12"},{flightRevision:currentFlight.revision});await command("expireHistory");const checkpoint=await observe();
      const snapshots=viewers.map(viewer=>viewer.waitForResponse(async reply=>new URL(reply.url()).pathname===path+"/snapshot"&&reply.request().method()==="GET"&&reply.status()===200&&snapshotSchema.parse(await reply.json()).state.flights.some(row=>row.id===flight.id&&row.gate==="N12")));for(const viewer of viewers)await viewer.context().setOffline(false);laterSnapshots.push(...await Promise.all(snapshots.map(async response=>snapshotSchema.parse(await(await response).json()))));
      for(const [index,viewer]of viewers.entries()){
        await expect(viewer.getByRole("region",{name:"Operating context",exact:true}).getByText("Current",{exact:true})).toBeVisible({timeout:30_000});await expect(viewer.getByRole("row").filter({hasText:flight.operatingCarrier+flight.flightNumber}).first()).toContainText("N12");const theme=viewer.getByRole("button",{name:"Settings",exact:true});await expect(theme).toBeFocused();expect(await viewer.getByRole("main",{name:"Workspace content",exact:true}).evaluate(element=>element.scrollTop)).toBe(laterUserIntent[index]!.scrollTop);await expect(viewer.getByRole("textbox",{name:"Find a flight, PNR, or passenger",exact:true})).not.toBeFocused();expect(laterSnapshots[index]!.runId).toBe(selected.runId);expect(laterSnapshots[index]!.state.flights.find(row=>row.id===flight.id)).toEqual(checkpoint.state.flights.find(row=>row.id===flight.id));
      }
      await info.attach("actual-later-two-desk-user-intent-survives-authorized-reconnect",{body:JSON.stringify({before,receipt,checkpoint,laterSnapshots,laterUserIntent,delivery:await Promise.all(viewers.map(delivery)),mounted:await Promise.all(viewers.map(async viewer=>({scrollTop:await viewer.getByRole("main",{name:"Workspace content",exact:true}).evaluate(element=>element.scrollTop),theme:await viewer.locator("html").getAttribute("data-theme"),themeFocused:await viewer.getByRole("button",{name:"Settings",exact:true}).evaluate(element=>element===document.activeElement),findFocused:await viewer.getByRole("textbox",{name:"Find a flight, PNR, or passenger",exact:true}).evaluate(element=>element===document.activeElement)})))}),contentType:"application/json"});
      // A fresh deliberate search becomes the next owner for retirement updates.
      for(const viewer of viewers){const query=viewer.getByRole("textbox",{name:"Find a flight, PNR, or passenger",exact:true});await query.click();await query.press("ControlOrMeta+A");await expect(query).toBeFocused();}
    } finally {for(const held of heldReconnects)held.release();for(const viewer of viewers)await viewer.context().setOffline(false);}

    for (const milestone of ["gate-departure", "takeoff", "landing", "gate-arrival"]) { const current = await observe(), dated = current.state.flights.find(row => row.id === flight.id)!; await command("observeFlightMovement", { flightLegId: flight.id, milestone, observedAt: current.clock.simulationTime, ...(milestone === "gate-arrival" ? { station: dated.arrivalStation } : {}) }, { flightRevision: dated.revision }); }
    await expect.poll(async () => (await facilitator.request.get(path + "/archives/" + flight.id)).status(), { timeout: 60_000 }).toBe(200);
    const archive = await (await facilitator.request.get(path + "/archives/" + flight.id)).json(); expect(archive.state.passengerLegs).toEqual(retiredLegs); expect(archive.state.audit.filter((row: { operationId: string }) => row.operationId === gate.operationId)).toHaveLength(1);
    const retiredMountedSnapshots:ReturnType<typeof snapshotSchema.parse>[]=[];
    for (const [index, viewer] of viewers.entries()) {
      await expect.poll(async () => (await delivery(viewer)).some(value => value.type === "transaction" && JSON.parse(value.data!).changes?.tombstones?.some((row: { collection: string; id: string }) => row.collection === "flights" && row.id === flight.id)), { timeout: 30_000 }).toBe(true);
      const facts = await delivery(viewer), tombstone = JSON.parse(facts.find(value => value.type === "transaction" && JSON.parse(value.data!).changes?.tombstones?.some((row: { collection: string; id: string }) => row.collection === "flights" && row.id === flight.id))!.data!);
      expect(tombstone.changes.tombstones.filter((row: { collection: string; id: string }) => row.collection === "passengerLegs").map((row: { id: string }) => row.id).sort()).toEqual(retiredLegs.map(row => row.id).sort());
      await expect(viewer.getByRole("table",{name:"Dated departures table",exact:true}).getByRole("row").filter({hasText:flight.operatingCarrier+flight.flightNumber}).filter({hasText:flight.originDate})).toHaveCount(0);
      const query = viewer.getByRole("textbox", { name: "Find a flight, PNR, or passenger", exact: true }); await expect(query).toHaveValue(offlineIntent[index]!.value); await expect(query).toBeFocused();
      const current = snapshotSchema.parse(await (await viewer.request.get(path + "/snapshot")).json()); expect(current.state.flights.some(row => row.id === flight.id)).toBe(false); expect(current.state.passengerLegs.some(row => row.flightLegId === flight.id)).toBe(false);retiredMountedSnapshots.push(current);
      expect(current.state.audit.filter(row => row.operationId === gate.operationId)).toHaveLength(0);
      await viewer.screenshot({ path: info.outputPath(`rolling-desk-${index}-real-gap-and-retirement.png`), fullPage: true });
    }
    expect(browserMethods.slice(recoveryOffset).filter(row => row.method === "POST")).toEqual([]);
    const originals:ReturnType<typeof originalRunResultSchema.parse>[]=[];for (const receipt of receipts) { const original = await facilitator.request.get(`${root}/originals/runs/${selected.runId}/operations/${receipt.operationId}`); expect(original.status()).toBe(200);const body=originalRunResultSchema.parse(await original.json());expect(body.receipt).toEqual(receipt);originals.push(body); }
    await info.attach("real-two-desk-gap-retirement-and-independent-originals", { body: JSON.stringify({ initial, checkpoint, archive, receipts, originals,retiredMountedSnapshots,workstations, delivery: await Promise.all(viewers.map(delivery)), browserMethods }), contentType: "application/json" });

    // Each recovered employee independently reads the same current Native,
    // qualified Fields graph and calendar Station collection after retirement.
    const adminReadContext=await browser.newContext();
    try {
      const admin=await adminReadContext.newPage(),administrator=await login(admin,"ltm.administrator"),adminHeaders={Origin:new URL(admin.url()).origin,"X-CSRF-Token":administrator.csrfToken},fieldsRoot=root+"/platform/workspaces/"+workspace.workspaceId+"/customer-schema",namespace="synthetic:"+selected.runId,tenantId=fixture.ltm.resources.tenantId,params=new URLSearchParams({namespace,runId:selected.runId}),qualified=(kind:string,id:string)=>({tenantId,namespace,kind,id:createHash("sha256").update(JSON.stringify([tenantId,namespace,kind,id])).digest("hex").slice(0,32)}),grants:unknown[]=[],coherent:unknown[]=[];
      for(const identity of identities){const granted=await admin.request.post(fieldsRoot+"/grants?namespace=synthetic:catalog",{headers:adminHeaders,data:{actorId:identity.identity.actorId,permissions:["schema.preview"],airlines:["LTM"],stations:["JFK","BOS","ORD","ATL"]}});expect(granted.status()).toBe(201);grants.push(await granted.json());}
      const native=await observe(),nativeFlightsById=new Map(native.state.flights.map(flight=>[qualified("flightLeg",flight.id).id,flight])),nativeLegsById=new Map(native.state.passengerLegs.map(leg=>[qualified("passengerLeg",leg.id).id,leg])),localDate=(instant:string)=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(instant));
      for(const [index,viewer]of viewers.entries()){
        const headers={Origin:new URL(viewer.url()).origin,"X-CSRF-Token":identities[index]!.csrfToken},ownNativeReply=await viewer.request.get(path+"/snapshot");expect(ownNativeReply.status()).toBe(200);const ownNative=snapshotSchema.parse(await ownNativeReply.json());expect(ownNative).toEqual(native);const contextReply=await viewer.request.get(fieldsRoot+"/context?"+params);expect(contextReply.status()).toBe(200);const fieldsContext=customerSchemaContextSchema.parse(await contextReply.json());
        async function typed(kind:"flightLeg"|"passengerLeg"){
          const pages:ReturnType<typeof customerProjectionSchema.parse>[]=[],seen=new Set<string>();let cursor:string|undefined;
          do{if(pages.length>=64)throw Error("Two-desk current Fields collection exceeded64pages.");const reply=await viewer.request.post(fieldsRoot+"/query?"+params,{headers,data:{contractVersion:1,kind,fields:{required:[],optional:[]},filters:[],sorts:[],limit:100,reader:{versions:[1],features:[]},...(cursor?{cursor}:{})}});expect(reply.status()).toBe(200);const projection=customerProjectionSchema.parse(await reply.json());pages.push(projection);cursor=projection.nextCursor??undefined;if(cursor){if(seen.has(cursor))throw Error("Two-desk current Fields cursor repeated.");seen.add(cursor);}}while(cursor);
          return{pages,records:pages.flatMap(page=>page.records)};
        }
        const flights=await typed("flightLeg"),legs=await typed("passengerLeg");expect(flights.records.map(row=>row.record.id).sort()).toEqual(native.state.flights.map(row=>qualified("flightLeg",row.id).id).sort());expect(legs.records.map(row=>row.record.id).sort()).toEqual(native.state.passengerLegs.map(row=>qualified("passengerLeg",row.id).id).sort());expect(flights.records.some(row=>row.record.id===qualified("flightLeg",flight.id).id)).toBe(false);for(const retired of retiredLegs)expect(legs.records.some(row=>row.record.id===qualified("passengerLeg",retired.id).id)).toBe(false);
        await info.attach("actual-recovered-desk-"+index+"-bounded-qualified-Fields-before-reconciliation",{body:JSON.stringify({index,actorId:identities[index]!.identity.actorId,native,ownNative,fieldsContext,flights,legs}),contentType:"application/json"});
        for(const row of flights.records){expect(row.record.kind).toBe("flightLeg");if(row.record.kind!=="flightLeg")throw Error("Recovered Flight query changed kind.");const current=nativeFlightsById.get(row.record.id)!;expect(current).toBeDefined();expect(row.record.data).toMatchObject({operatingCarrier:current.operatingCarrier,operatingFlightNumber:current.flightNumber,originDate:current.originDate,departureStation:current.departureStation,arrivalStation:current.arrivalStation,scheduledDeparture:current.scheduledDeparture,scheduledArrival:current.scheduledArrival,estimatedDeparture:current.estimatedDeparture,estimatedArrival:current.estimatedArrival,gate:current.gate,...(current.arrivalGate===undefined?{}:{arrivalGate:current.arrivalGate}),aircraftId:current.aircraftId,layoutId:current.layoutId});if(current.arrivalGate===undefined)expect(Object.hasOwn(row.record.data,"arrivalGate")).toBe(false);}
        for(const row of legs.records){expect(row.record.kind).toBe("passengerLeg");const current=nativeLegsById.get(row.record.id)!;expect(current).toBeDefined();const passenger=native.state.passengers.find(person=>person.id===current.passengerId)!;expect(row.record.relationships).toEqual({passengerId:qualified("passenger",current.passengerId),operatingLegId:qualified("flightLeg",current.flightLegId),reservationId:qualified("reservation",passenger.reservationId),itinerarySegmentId:qualified("itinerarySegment",current.segmentId),entitlementId:qualified("entitlement",current.couponId)});}
        const boards:ReturnType<typeof stationBoardEnvelopeSchema.parse>[]=[];
        for(const station of ["JFK","BOS"])for(const date of ["2026-10-04","2026-10-05","2026-10-06"]){const reply=await viewer.request.get("/api/v1/app/workspaces/"+workspace.workspaceId+"/station-board?"+new URLSearchParams({runId:selected.runId,station,date,direction:"both",limit:"100"}));expect(reply.status()).toBe(200);const board=stationBoardEnvelopeSchema.parse(await reply.json());boards.push(board);expect(board.runId).toBe(selected.runId);expect(board.station.timeZone).toBe("America/New_York");expect(board.collection.complete).toBe(true);const expected=native.state.flights.flatMap(flight=>[...(flight.departureStation===station&&localDate(flight.scheduledDeparture)===date?[flight.id+"|departures"]:[]),...(flight.arrivalStation===station&&localDate(flight.scheduledArrival)===date?[flight.id+"|arrivals"]:[])]).sort();expect(board.rows.map(row=>row.reference.externalId+"|"+row.direction).sort()).toEqual(expected);expect(board.rows.some(row=>row.reference.externalId===flight.id)).toBe(false);
          for(const row of board.rows){const current=native.state.flights.find(flight=>flight.id===row.reference.externalId)!,departing=row.direction==="departures",scheduled=departing?current.scheduledDeparture:current.scheduledArrival,estimated=departing?current.estimatedDeparture:current.estimatedArrival;expect(row.reference).toEqual({workspaceId:workspace.workspaceId,namespace,recordId:qualified("flightLeg",current.id).id,externalId:current.id,contextId:board.contextId,runId:selected.runId});expect(row.flight).toEqual({operatingCarrier:current.operatingCarrier,operatingFlightNumber:current.flightNumber,displayFlight:current.displayFlight??null,originDate:current.originDate,departureStation:current.departureStation,arrivalStation:current.arrivalStation,aircraftId:current.aircraftId});expect(row.source.revision).toBe(current.revision);expect(row.movement.scheduled).toBe(scheduled);expect(row.movement.estimated).toBe(estimated);expect(row.movement.scheduleDate).toBe(date);expect(row.movement.gate).toBe((departing?current.gate:current.arrivalGate)??null);expect(row.movement.local).toEqual({date,time:new Intl.DateTimeFormat("en-GB",{timeZone:"America/New_York",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(scheduled)),offset:new Intl.DateTimeFormat("en",{timeZone:"America/New_York",timeZoneName:"shortOffset"}).formatToParts(new Date(scheduled)).find(part=>part.type==="timeZoneName")!.value});}
        }
        expect(snapshotSchema.parse(await(await viewer.request.get(path+"/snapshot")).json())).toEqual(native);const query=viewer.getByRole("textbox",{name:"Find a flight, PNR, or passenger",exact:true});await expect(query).toHaveValue(offlineIntent[index]!.value);await expect(query).toBeFocused();coherent.push({index,actorId:identities[index]!.identity.actorId,ownNative,fieldsContext,flights,legs,boards});
      }
      await info.attach("actual-both-recovered-desks-Native-Fields-Station-current-cold-partition",{body:JSON.stringify({native,archive,retiredLegs,grants,coherent}),contentType:"application/json"});
    }finally{await adminReadContext.close();}

    // Actual workspace replacement retires the old Home lease, including an
    // already-admitted context reply. The independently authorized new run wins.
    const scenarios=fixture.ltm.resources.workspaces.scenarios,createdScenarioReply=await facilitator.request.post(root+"/runs",{headers:controlHeaders,data:{workspaceId:scenarios.workspaceId,kind:"staff",preset:"normal"}});expect(createdScenarioReply.status()).toBe(201);const createdScenario=snapshotSchema.parse(await createdScenarioReply.json()),oldWorkspaceNative=await observe(),workspaceFailures:string[]=[];page.on("requestfailed",request=>{if(new URL(request.url()).pathname===path+"/context")workspaceFailures.push(request.failure()?.errorText??"unknown");});
    const oldContext=await holdSourceReply(page,path+"/context",info);
    try {
      const prior=JSON.parse(await readFile(join(fixture.transport.directory,"transport-ack.json"),"utf8")),revision=prior.revision+1;await writeFile(join(fixture.transport.directory,"transport-command.tmp"),JSON.stringify({revision,runId:selected.runId,workstationIds:workstations}),{mode:0o600});await rename(join(fixture.transport.directory,"transport-command.tmp"),join(fixture.transport.directory,"transport-command.json"));await expect.poll(async()=>JSON.parse(await readFile(join(fixture.transport.directory,"transport-ack.json"),"utf8")).revision).toBe(revision);const ack=JSON.parse(await readFile(join(fixture.transport.directory,"transport-ack.json"),"utf8"));expect(ack.matched).toHaveLength(2);expect(ack.closed.sort()).toEqual(ack.matched.map((row:{responseId:number})=>row.responseId).sort());const admitted=await oldContext.started;expect(admitted.status).toBe(200);expect(operatingContextSchema.parse(admitted.payload).workspaceId).toBe(workspace.workspaceId);
      await chooseOwned(page,"Workspace","LTM Airlines · LTM Scenarios");await page.getByRole("link",{name:"Lobby",exact:true}).click();await chooseOwned(page,"Scenario execution","Generation 1 · "+createdScenario.runId.slice(0,8));await page.getByRole("button",{name:"Open selected Scenario",exact:true}).click();await expect(page).toHaveURL(new RegExp("runId="+createdScenario.runId));await expect(page.getByRole("region",{name:"Operating context",exact:true}).getByText("Current",{exact:true})).toBeVisible();
      const query=page.getByRole("textbox",{name:"Find a flight, PNR, or passenger",exact:true}),value="newer-scenario-task-intent";await query.fill(value);await query.press("ControlOrMeta+A");await expect(query).toBeFocused();const content=page.getByRole("main",{name:"Workspace content",exact:true}),before=await content.evaluate(element=>element.scrollTop),box=await content.boundingBox();expect(box).not.toBeNull();await page.mouse.move(box!.x+8,box!.y+80);await page.mouse.wheel(0,450);await expect.poll(()=>content.evaluate(element=>element.scrollTop)).toBeGreaterThan(before);const intent={value,start:0,end:value.length,scrollTop:await content.evaluate(element=>element.scrollTop)},newContextReply=await page.request.get(root+"/runs/"+createdScenario.runId+"/context"),newSnapshotReply=await page.request.get(root+"/runs/"+createdScenario.runId+"/snapshot");expect(newContextReply.status()).toBe(200);expect(newSnapshotReply.status()).toBe(200);const newContext=operatingContextSchema.parse(await newContextReply.json()),newSnapshot=snapshotSchema.parse(await newSnapshotReply.json());expect(newContext.workspaceId).toBe(scenarios.workspaceId);expect(newContext.environment?.id).toBe(scenarios.environmentId);expect(newSnapshot.runId).toBe(createdScenario.runId);expect(newSnapshot.state.flights).toEqual(createdScenario.state.flights);await expect.poll(()=>workspaceFailures).toContain("net::ERR_ABORTED");
      oldContext.release();await expect(query).toHaveValue(value);await expect(query).toBeFocused();expect(await query.evaluate((input:HTMLInputElement)=>({start:input.selectionStart,end:input.selectionEnd}))).toEqual({start:0,end:value.length});expect(await content.evaluate(element=>element.scrollTop)).toBe(intent.scrollTop);await expect(page).toHaveURL(new RegExp("runId="+createdScenario.runId));const finalNewSnapshot=snapshotSchema.parse(await(await page.request.get(root+"/runs/"+createdScenario.runId+"/snapshot")).json()),finalOldSnapshot=await observe();expect(finalNewSnapshot).toEqual(newSnapshot);expect(finalOldSnapshot).toEqual(oldWorkspaceNative);
      await info.attach("actual-Home-workspace-context-cut-and-independently-permitted-newer-intent",{body:JSON.stringify({ack,admitted:{url:admitted.request.url(),status:admitted.status,payload:admitted.payload},createdScenario,oldWorkspaceNative,newContext,newSnapshot,finalNewSnapshot,finalOldSnapshot,workspaceFailures,intent,mounted:await query.evaluate((input:HTMLInputElement)=>({value:input.value,start:input.selectionStart,end:input.selectionEnd,focused:input===document.activeElement})),scrollTop:await content.evaluate(element=>element.scrollTop)}),contentType:"application/json"});
    }finally{oldContext.release();}

  } finally { await secondContext.close(); await facilitatorContext.close(); }
});

test("rolling LTM Fields replaces an actual invalid continuation and preserves a newer page query through real live retirement", async ({ page, browser }, info) => {
  test.setTimeout(150_000);
  const fixture = JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!, "utf8")), workspace = fixture.ltm.resources.workspaces.operations;
  const identity = await login(page, "ltm.facilitator"), headers = { Origin: new URL(page.url()).origin, "X-CSRF-Token": identity.csrfToken };
  const selected = environmentSelectionSchema.parse(await (await page.request.post(`${root}/environments/${workspace.environmentId}/select`, { headers, data: {} })).json()), path = `${root}/runs/${selected.runId}`;
  const registered = await page.request.post(path + "/workstations", { headers, data: { mode: "lobby", station: "JFK" } }); expect(registered.status()).toBe(201); const workstation = await registered.json();
  const receipts: ReturnType<typeof receiptSchema.parse>[] = [];
  async function command(command: string, payload: unknown = {}, expected: unknown = {}) {
    const reply = await page.request.post(path + "/commands", { headers, data: { command, payload, expected, operationId: randomUUID(), workstationId: workstation.workstationId } });
    expect(reply.status(), await reply.text()).toBe(200); const receipt = receiptSchema.parse(await reply.json()); expect(receipt.outcome.status).toBe("committed"); receipts.push(receipt); return receipt;
  }
  await command("pause");
  const before = snapshotSchema.parse(await (await page.request.get(path + "/snapshot")).json()), flight = before.state.flights.find(row => row.departureStation === "JFK")!;
  expect(before.state.flights.length).toBeGreaterThan(25);
  const fieldsRoot = `${root}/platform/workspaces/${workspace.workspaceId}/customer-schema`, params = new URLSearchParams({ namespace: `synthetic:${selected.runId}`, runId: selected.runId }), queryUrl = `${fieldsRoot}/query?${params}`;
  const adminContext = await browser.newContext();
  try {
    const admin = await adminContext.newPage(), adminIdentity = await login(admin, "ltm.administrator");
    expect((await page.request.post(queryUrl, { headers, data: { contractVersion: 1, kind: "flightLeg", fields: { required: [], optional: [] }, filters: [], sorts: [], limit: 100, reader: { versions: [1], features: [] } } })).status()).toBe(403);
    const granted = await admin.request.post(`${fieldsRoot}/grants?namespace=synthetic:catalog`, { headers: { Origin: new URL(admin.url()).origin, "X-CSRF-Token": adminIdentity.csrfToken }, data: { actorId: identity.identity.actorId, permissions: ["schema.preview"], airlines: ["LTM"], stations: ["JFK", "BOS", "ORD", "ATL"] } }); expect(granted.status()).toBe(201);
    const queryAll = async (kind: "flightLeg" | "passengerLeg") => {
      const pages: ReturnType<typeof customerProjectionSchema.parse>[] = [], seen = new Set<string>(); let cursor: string | undefined;
      do {
        if (pages.length >= 64) throw Error("Independent bounded Fields collection exceeded64pages.");
        const reply = await page.request.post(queryUrl, { headers, data: { contractVersion: 1, kind, fields: { required: [], optional: [] }, filters: [], sorts: [], limit: 100, reader: { versions: [1], features: [] }, ...(cursor ? { cursor } : {}) } });
        expect(reply.status()).toBe(200); const projection = customerProjectionSchema.parse(await reply.json()); pages.push(projection); cursor = projection.nextCursor ?? undefined;
        if (cursor) { if (seen.has(cursor)) throw Error("Independent Fields cursor repeated."); seen.add(cursor); }
      } while (cursor);
      return { pages, records: pages.flatMap(projection => projection.records) };
    };
    const initialFlights = await queryAll("flightLeg"), initialLegs = await queryAll("passengerLeg");
    const typedRetired = initialFlights.records.find(row => row.record.kind === "flightLeg" && row.record.data.operatingCarrier === flight.operatingCarrier && row.record.data.operatingFlightNumber === flight.flightNumber && row.record.data.originDate === flight.originDate && row.record.data.departureStation === flight.departureStation)!;
    expect(typedRetired).toBeTruthy();
    const retiredLegIds = initialLegs.records.filter(row => row.record.relationships.operatingLegId?.id === typedRetired.record.id).map(row => row.record.id);
    expect(retiredLegIds).toHaveLength(before.state.passengerLegs.filter(row => row.flightLegId === flight.id).length);
    await page.addInitScript(() => {
      const Original = window.EventSource;
      let held = false;
      const created: string[] = [], closed: string[] = [], frames: { url: string; event: string; id: string; data: string; bytes: number; queued: boolean }[] = [];
      const queue: { source: EventSource; event: MessageEvent }[] = [];
      const publish = () => { document.documentElement.dataset.ltmFieldsDelivery = JSON.stringify({ held, created, closed, frames, queued: queue.length }); };
      document.addEventListener("ltm-fields-hold", () => { held = true; publish(); });
      document.addEventListener("ltm-fields-release", () => { held = false; const pending = queue.splice(0); for (const item of pending) item.source.dispatchEvent(item.event); publish(); });
      window.EventSource = class extends Original {
        constructor(url: string | URL, options?: EventSourceInit) {
          super(url, options);
          if (new URL(String(url), location.href).pathname.endsWith("/customer-schema/events")) {
            created.push(String(url)); publish();
            super.addEventListener("snapshot", event => {
              if (event instanceof MessageEvent) { frames.push({ url: String(url), event: "snapshot", id: event.lastEventId, data: String(event.data), bytes: new TextEncoder().encode(String(event.data)).byteLength, queued: false }); publish(); }
            });
            super.addEventListener("error", () => { frames.push({ url: String(url), event: "error", id: "", data: "", bytes: 0, queued: false }); publish(); });
            super.addEventListener("replacement", event => {
              if (!(event instanceof MessageEvent)) return;
              frames.push({ url: String(url), event: "replacement", id: event.lastEventId, data: String(event.data), bytes: new TextEncoder().encode(String(event.data)).byteLength, queued: held });
              if (held) { event.stopImmediatePropagation(); queue.push({ source: this, event }); }
              publish();
            });
          }
        }
        override close() { if (new URL(this.url).pathname.endsWith("/customer-schema/events")) { closed.push(this.url); publish(); } super.close(); }
      };
    });
    const queries: unknown[] = [];
    page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === `${fieldsRoot}/query`) queries.push(request.postDataJSON()); });
    await page.goto(`/app/workspaces/${workspace.workspaceId}/customer-fields`);
    const preset = before.run.preset.split("-").map(word => word[0]!.toUpperCase() + word.slice(1)).join(" ");
    await chooseOwned(page, "Fields operating run", `${preset} · ${selected.runId.slice(0, 8)} · Active`);
    await chooseOwned(page, "Operational source installation", `synthetic:${selected.runId} · synthetic`);
    const firstPage = page.waitForResponse(reply => new URL(reply.url()).pathname === `${fieldsRoot}/query` && reply.request().postDataJSON().kind === "flightLeg");
    await chooseOwned(page, "Operational record type", "Flight leg");
    const firstReply = await firstPage; expect(firstReply.status()).toBe(200); const originalPage = customerProjectionSchema.parse(await firstReply.json()); expect(originalPage.records).toHaveLength(25); expect(originalPage.nextCursor).not.toBeNull();
    const records = page.getByRole("region", { name: "Operational records", exact: true });
    await expect(records.getByRole("button", { name: /^Open record / })).toHaveCount(25);
    try { await expect(records).toContainText("Selected records current"); }
    finally { await info.attach("initial-actual-fields-stream-lifecycle", { body: JSON.stringify(await page.evaluate(() => JSON.parse(document.documentElement.dataset.ltmFieldsDelivery ?? "{}"))), contentType: "application/json" }); }
    const keeper = originalPage.records.find(row => row.record.id !== typedRetired.record.id)!;
    const find = records.getByRole("textbox", { name: "Find record on current page", exact: true }); await find.fill(keeper.record.id);
    await page.evaluate(() => document.dispatchEvent(new Event("ltm-fields-hold")));
    try {
      for (const milestone of ["gate-departure", "takeoff", "landing", "gate-arrival"]) { const current = snapshotSchema.parse(await (await page.request.get(path + "/snapshot")).json()), dated = current.state.flights.find(row => row.id === flight.id)!; await command("observeFlightMovement", { flightLegId: flight.id, milestone, observedAt: current.clock.simulationTime, ...(milestone === "gate-arrival" ? { station: flight.arrivalStation } : {}) }, { flightRevision: dated.revision }); }
      await expect.poll(async () => (await page.request.get(path + "/archives/" + flight.id)).status(), { timeout: 60_000 }).toBe(200);
      await expect.poll(() => page.evaluate(() => JSON.parse(document.documentElement.dataset.ltmFieldsDelivery ?? "{}").queued ?? 0)).toBeGreaterThan(0);
      let invalidObserved = false;
      const observeInvalid = (reply: import("@playwright/test").Response) => { if (new URL(reply.url()).pathname === `${fieldsRoot}/query` && reply.request().postDataJSON().cursor === originalPage.nextCursor && reply.status() === 409) invalidObserved = true; };
      page.on("response", observeInvalid);
      const invalidPage = page.waitForResponse(reply => new URL(reply.url()).pathname === `${fieldsRoot}/query` && reply.request().postDataJSON().cursor === originalPage.nextCursor);
      const renewedPage = page.waitForResponse(reply => invalidObserved && new URL(reply.url()).pathname === `${fieldsRoot}/query` && !reply.request().postDataJSON().cursor && reply.request().postDataJSON().kind === "flightLeg");
      await records.getByRole("button", { name: "Next records", exact: true }).click();
      const invalidReply = await invalidPage; expect(invalidReply.status()).toBe(409); expect(await invalidReply.json()).toMatchObject({ error: { code: "VIEW_REPLACEMENT_REQUIRED" } });
      // This must be a distinct mounted cursorless200 after409, before callback release.
      const renewedReply = await renewedPage; page.off("response", observeInvalid); expect(renewedReply.status()).toBe(200);
      const renewedProjection = customerProjectionSchema.parse(await renewedReply.json());
      expect(renewedProjection.cursor).not.toBe(originalPage.cursor); expect(renewedProjection.records.some(row => row.record.id === typedRetired.record.id)).toBe(false);
      expect(renewedReply.request().postDataJSON()).toEqual(firstReply.request().postDataJSON());
      await info.attach("mounted-cursorless-query-after-409-before-callback-release", { body: JSON.stringify({ invalid: { status: invalidReply.status(), request: invalidReply.request().postDataJSON() }, renewed: { status: renewedReply.status(), request: renewedReply.request().postDataJSON(), projection: renewedProjection } }), contentType: "application/json" });
      await expect(records).toContainText("Flight leg · 25 records · page 1");
      await expect(find).toHaveValue(keeper.record.id); await expect(records.getByRole("button", { name: `Open record ${keeper.record.id}`, exact: true })).toBeVisible();
      const delivery = await page.evaluate(() => JSON.parse(document.documentElement.dataset.ltmFieldsDelivery ?? "{}"));
      await info.attach("actual-field-replacement-callbacks-held-after-server-delivery", { body: JSON.stringify(delivery), contentType: "application/json" });
    } finally { await page.evaluate(() => document.dispatchEvent(new Event("ltm-fields-release"))); }
    await expect(records).toContainText("Selected records current");
    const after = snapshotSchema.parse(await (await page.request.get(path + "/snapshot")).json()), currentFlights = await queryAll("flightLeg"), currentLegs = await queryAll("passengerLeg");
    expect(currentFlights.records.some(row => row.record.id === typedRetired.record.id)).toBe(false); expect(currentLegs.records.some(row => retiredLegIds.includes(row.record.id))).toBe(false);
    const typedIdentities = currentFlights.records.map(row => { expect(row.record.kind).toBe("flightLeg"); if (row.record.kind !== "flightLeg") throw Error("Flight query changed record kind."); return [row.record.data.operatingCarrier, row.record.data.operatingFlightNumber, row.record.data.originDate, row.record.data.departureStation].join("|"); }).sort();
    expect(typedIdentities).toEqual(after.state.flights.map(row => [row.operatingCarrier, row.flightNumber, row.originDate, row.departureStation].join("|")).sort());
    expect(new Set(currentFlights.records.map(row => row.record.id)).size).toBe(currentFlights.records.length);
    // Independently derive wire identities; never import the production projector as an oracle.
    const qualified = (kind: string, nativeId: string) => ({ tenantId: fixture.ltm.resources.tenantId, namespace: `synthetic:${selected.runId}`, kind, id: createHash("sha256").update(JSON.stringify([fixture.ltm.resources.tenantId, `synthetic:${selected.runId}`, kind, nativeId])).digest("hex").slice(0, 32) });
    const nativeLegs = new Map(after.state.passengerLegs.map(leg => [qualified("passengerLeg", leg.id).id, leg]));
    expect(currentLegs.records).toHaveLength(nativeLegs.size); expect(new Set(currentLegs.records.map(row => row.record.id)).size).toBe(nativeLegs.size);
    for (const row of currentLegs.records) {
      expect(row.record.kind).toBe("passengerLeg"); const native = nativeLegs.get(row.record.id); expect(native).toBeTruthy(); if (!native) throw Error("Typed leg lacks exact native dated identity.");
      const person = after.state.passengers.find(person => person.id === native.passengerId)!;
      expect(row.record.relationships).toEqual({ passengerId: qualified("passenger", native.passengerId), operatingLegId: qualified("flightLeg", native.flightLegId), reservationId: qualified("reservation", person.reservationId), itinerarySegmentId: qualified("itinerarySegment", native.segmentId), entitlementId: qualified("entitlement", native.couponId) });
    }
    for (const receipt of receipts) { const original = await page.request.get(`${root}/originals/runs/${selected.runId}/operations/${receipt.operationId}`); expect(original.status()).toBe(200); expect((await original.json()).receipt).toEqual(receipt); }
    const archive = await (await page.request.get(path + "/archives/" + flight.id)).json();
    for (const receipt of receipts.slice(1)) expect(archive.state.audit.filter((row: { operationId: string }) => row.operationId === receipt.operationId)).toHaveLength(1);
    expect(archive.state.passengerLegs).toEqual(before.state.passengerLegs.filter(row => row.flightLegId === flight.id));
    await info.attach("real-continuation-query-and-independent-resident-joins", { body: JSON.stringify({ flight, typedRetired, retiredLegIds, originalPage, queries, receipts, after, currentFlights, currentLegs }), contentType: "application/json" });
  } finally { await adminContext.close(); }
});

test("rolling LTM Fields keeps a newer local draft through actual committed reply and native refresh with a nonempty mask, search, sort and export", async ({ page, browser }, info) => {
  test.setTimeout(300_000);
  await page.addInitScript(()=>{const events:object[]=[];Reflect.set(window,"ltmFieldsKindEvents",events);const Original=window.EventSource;class Observed extends Original{constructor(url:string|URL,options?:EventSourceInit){super(url,options);if(!new URL(String(url),location.href).pathname.endsWith("/customer-schema/events"))return;for(const event of ["open","snapshot","replacement","context","error"])this.addEventListener(event,(message:Event)=>{let data:unknown;if(message instanceof MessageEvent){try{const value=JSON.parse(String(message.data));data={cursor:value.cursor,viewId:value.viewId,sourceGeneration:value.sourceGeneration,fields:value.fields?.map((field:{fieldId:string})=>field.fieldId),recordFieldCounts:value.records?.map((row:{fields:unknown[]})=>row.fields.length),records:value.records?.length,kinds:[...new Set(value.records?.map((row:{record:{kind:string}})=>row.record.kind))]};}catch{data="unparsed";}}events.push({at:performance.now(),event,url:String(url),data});});}}window.EventSource=Observed;});
  const fixture = JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!, "utf8")), workspace = fixture.ltm.resources.workspaces.operations, tenantId = fixture.ltm.resources.tenantId;
  const identity = await login(page, "ltm.facilitator"), headers = { Origin: new URL(page.url()).origin, "X-CSRF-Token": identity.csrfToken };
  const selected = environmentSelectionSchema.parse(await (await page.request.post(`${root}/environments/${workspace.environmentId}/select`, { headers, data: {} })).json()), path = `${root}/runs/${selected.runId}`;
  const registered = await page.request.post(path + "/workstations", { headers, data: { mode: "lobby", station: "JFK" } }); expect(registered.status()).toBe(201); const workstation = await registered.json();
  async function command(command: string, payload: unknown = {}, expected: unknown = {}) {
    const reply = await page.request.post(path + "/commands", { headers, data: { command, payload, expected, operationId: randomUUID(), workstationId: workstation.workstationId } });
    expect(reply.status()).toBe(200); const receipt = receiptSchema.parse(await reply.json()); expect(receipt.outcome.status).toBe("committed"); return receipt;
  }
  async function nativeSnapshot(phase: string) {
    const attempts: { attempt: number; status?: number; failure?: string }[] = [];
    for (const attempt of [1, 2]) {
      try {
        const response = await page.request.get(path + "/snapshot", { maxRetries: 0 });
        attempts.push({ attempt, status: response.status() });
        expect(response.status()).toBe(200);
        const snapshot = snapshotSchema.parse(await response.json());
        await info.attach("actual-native-snapshot-read-" + phase, { body: JSON.stringify({ method: "GET", path: path + "/snapshot", phase, attempts, snapshotDigest: createHash("sha256").update(JSON.stringify(snapshot)).digest("hex"), cursor: snapshot.cursor, runId: snapshot.runId }), contentType: "application/json" });
        return snapshot;
      } catch (failure) {
        const message = failure instanceof Error ? failure.message.split("\n")[0]! : "Unknown read transport failure";
        if (!attempts.some(row => row.attempt === attempt)) attempts.push({ attempt, failure: message });
        await info.attach("actual-native-snapshot-read-failure-" + phase + "-" + attempt, { body: JSON.stringify({ method: "GET", path: path + "/snapshot", phase, attempts }), contentType: "application/json" });
        if (attempt === 2 || attempts.at(-1)?.status !== undefined || !message.includes("ECONNRESET")) throw failure;
      }
    }
    throw new Error("Bounded native snapshot read did not complete.");
  }
  await command("pause");
  const before = await nativeSnapshot("baseline"); expect(before.state.flights.length).toBeGreaterThan(25);
  const fieldsRoot = `${root}/platform/workspaces/${workspace.workspaceId}/customer-schema`, params = new URLSearchParams({ namespace: `synthetic:${selected.runId}`, runId: selected.runId }), schema = (route: string) => `${fieldsRoot}/${route}?${params}`;
  const namespace = `custom.${tenantId}`, fieldId = `${namespace}.flightLeg.native-memo`, rights = ["read", "write", "search", "export"].map(right => `customer.ltm-memo.${right}`);
  const adminContext = await browser.newContext(); let held: Awaited<ReturnType<typeof holdSourceReply>> | undefined;
  try {
    const admin = await adminContext.newPage(), administrator = await login(admin, "ltm.administrator"), adminHeaders = { Origin: new URL(admin.url()).origin, "X-CSRF-Token": administrator.csrfToken };
    for (const id of rights) expect((await admin.request.post(`${fieldsRoot}/registry?namespace=synthetic:catalog`, { headers: adminHeaders, data: { id, label: id } })).status()).toBe(201);
    const field = { fieldId, namespace, tenantId, entityKind: "flightLeg", definitionRevision: 1, label: "Native memo", meaning: "Synthetic local desk notes do not establish movement or readiness.", owner: "local", localScope: "tenant", type: { kind: "text", minLength: 0, maxLength: 256 }, nullable: true, applicability: { airlines: ["LTM"], stations: ["JFK", "BOS", "ORD", "ATL"], workspaceIds: [] }, permissions: { read: [rights[0]], write: [rights[1]], search: [rights[2]], export: [rights[3]], ai: [] }, dependencies: [], lifecycle: "active" };
    expect((await admin.request.post(`${fieldsRoot}/publish?namespace=synthetic:catalog`, { headers: adminHeaders, data: { expectedActiveRevision: 0, bundle: { contractVersion: 1, tenantId, bundleId: "ltm-native-memo", revision: 1, fields: [field], forms: [], layouts: [], packs: [], mappings: [] } } })).status()).toBe(201);
    expect((await admin.request.post(`${fieldsRoot}/grants?namespace=synthetic:catalog`, { headers: adminHeaders, data: { actorId: identity.identity.actorId, permissions: ["schema.preview", ...rights], airlines: ["LTM"], stations: ["JFK", "BOS", "ORD", "ATL"] } })).status()).toBe(201);
    const context = customerSchemaContextSchema.parse(await (await page.request.get(schema("context"))).json()); expect(context.synthetic?.runId).toBe(selected.runId);
    const query = { contractVersion: 1, kind: "flightLeg", fields: { required: [fieldId], optional: [] }, filters: [{ fieldId, op: "startsWith", value: { type: "text", value: "ROLLING-" } }], sorts: [{ fieldId, direction: "asc" }], limit: 25, reader: { versions: [1], features: ["typed-fields-v1", "local-capture-v1", "references-v1"] } };
    const all = await page.request.post(schema("query"), { headers, data: { ...query, filters: [], sorts: [], limit: 100 } }); expect(all.status()).toBe(200); const flights = customerProjectionSchema.parse(await all.json()); expect(flights.records).toHaveLength(before.state.flights.length);
    const contributions: unknown[] = [];
    for (const [index, row] of flights.records.entries()) {
      const request = { operationId: randomUUID(), entity: { tenantId, namespace: row.record.namespace, kind: "flightLeg", id: row.record.id }, scope: { tenantId, installationId: context.installation.id, environment: context.installation.environment, ...context.synthetic }, schemaRevision: 1, expectedContributionRevision: 0, changes: [{ fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "text", value: `ROLLING-${String(index + 10).padStart(3, "0")}` } } }] };
      const reply = await page.request.post(schema("edits"), { headers, data: request }); expect(reply.status()).toBe(201); contributions.push({ request, receipt: localEditReceiptSchema.parse(await reply.json()) });
    }
    const queries: unknown[] = [], edits: unknown[] = [];
    page.on("request", request => { const pathname = new URL(request.url()).pathname; if (request.method() === "POST" && pathname === `${fieldsRoot}/query`) queries.push(request.postDataJSON()); if (request.method() === "POST" && pathname === `${fieldsRoot}/edits`) edits.push(request.postDataJSON()); });
    await page.goto(`/app/workspaces/${workspace.workspaceId}/customer-fields`);
    const preset = before.run.preset.split("-").map(word => word[0]!.toUpperCase() + word.slice(1)).join(" ");
    await chooseOwned(page, "Fields operating run", `${preset} · ${selected.runId.slice(0, 8)} · Active`); await chooseOwned(page, "Operational source installation", `synthetic:${selected.runId} · synthetic`); await chooseOwned(page, "Operational record type", "Flight leg");
    const records = page.getByRole("region", { name: "Operational records", exact: true }); await expect(records).toContainText("Selected records current");
    await chooseOwned(page, "Search customer field", "Native memo"); await records.getByLabel("Starts with", { exact: true }).fill("ROLLING-"); await chooseOwned(page, "Sort customer field", "Native memo");
    const independentReply = await page.request.post(schema("query"), { headers, data: query }); expect(independentReply.status()).toBe(200); const independent = customerProjectionSchema.parse(await independentReply.json()); expect(independent.records).toHaveLength(25); expect(independent.nextCursor).not.toBeNull();
    await expect(records.getByRole("button", { name: /^Open record / })).toHaveCount(25); const target = independent.records[0]!;
    await records.getByRole("button", { name: `Open record ${target.record.id}`, exact: true }).click(); const capture = records.getByRole("region", { name: "Local capture", exact: true });
    await chooseOwned(page, "Local contribution scope", "Tenant"); await chooseOwned(page, "Native memo value state", "Known value"); const memo = capture.getByLabel("Native memo value", { exact: true }); await memo.fill("ROLLING-000 committed current local contribution");
    held = await holdSourceReply(page, schema("edits"), info); await capture.getByRole("button", { name: "Save local capture", exact: true }).click(); const admitted = await held.started; expect(admitted.status).toBe(201); const saved = localEditReceiptSchema.parse(admitted.payload); expect(saved.contributionRevision).toBe(2);
    const newer = "ROLLING-000 newer unsaved employee intent retains exact text and selection"; await memo.fill(newer); await memo.press("ControlOrMeta+A"); await expect(memo).toBeFocused();
    const selection = await memo.evaluate((input: HTMLInputElement) => ({ start: input.selectionStart, end: input.selectionEnd })); expect(selection).toEqual({ start: 0, end: newer.length });
    const native = before.state.flights.find(row => createHash("sha256").update(JSON.stringify([tenantId, `synthetic:${selected.runId}`, "flightLeg", row.id])).digest("hex").slice(0, 32) === target.record.id)!; expect(native).toBeTruthy();
    const liveQuery = page.waitForResponse(async reply => {
      if (new URL(reply.url()).pathname !== `${fieldsRoot}/query` || reply.request().method() !== "POST" || reply.request().postDataJSON().filters.length !== 1 || reply.status() !== 200) return false;
      return customerProjectionSchema.parse(await reply.json()).records.some(row => row.record.id === target.record.id && row.record.kind === "flightLeg" && row.record.data.gate === "L09");
    });
    const gate = await command("changeGate", { flightLegId: native.id, gate: "L09" }, { flightRevision: native.revision }); const currentReply = await liveQuery; const current = customerProjectionSchema.parse(await currentReply.json());
    expect(currentReply.request().postDataJSON()).toEqual(query); expect(current.cursor).not.toBe(independent.cursor); expect(current.records.find(row => row.record.id === target.record.id)?.contributionRevisions?.tenant).toBe(2);
    await expect(memo).toHaveValue(newer); await expect(memo).toBeFocused(); expect(await memo.evaluate((input: HTMLInputElement) => ({ start: input.selectionStart, end: input.selectionEnd }))).toEqual(selection);
    held.release(); await expect(capture).toContainText("Local capture confirmed · contribution 2"); await expect(memo).toHaveValue(newer); await expect(memo).toBeFocused(); expect(await memo.evaluate((input: HTMLInputElement) => ({ start: input.selectionStart, end: input.selectionEnd }))).toEqual(selection); expect(edits).toHaveLength(1);
    const localOriginalPath=`${root}/originals/customer-fields/workspaces/${workspace.workspaceId}/operations/${saved.operationId}?${params}`,localReadAttempts:{attempt:number;status?:number;failure?:string}[]=[];
    let localOriginal:import("@playwright/test").APIResponse|undefined;
    for(const attempt of [1,2]){try{localOriginal=await page.request.get(localOriginalPath,{maxRetries:0});localReadAttempts.push({attempt,status:localOriginal.status()});break;}catch(failure){const message=failure instanceof Error?failure.message.split("\n")[0]!:"Unknown read transport failure";localReadAttempts.push({attempt,failure:message});await info.attach("actual-read-only-original-transport-attempt-"+attempt,{body:JSON.stringify({method:"GET",path:localOriginalPath,attempt,failure:message}),contentType:"application/json"});if(attempt===2||!message.includes("ECONNRESET"))throw failure;}}
    expect(localOriginal).toBeDefined();expect(localOriginal!.status()).toBe(200);const localOriginalBody=await localOriginal!.json();expect(localOriginalBody.receipt).toEqual(saved);await info.attach("actual-local-original-current-read-and-attempts",{body:JSON.stringify({method:"GET",path:localOriginalPath,localReadAttempts,body:localOriginalBody}),contentType:"application/json"});
    await expect(capture.getByRole("button", { name: "Save local capture", exact: true })).not.toHaveAttribute("aria-busy", "true", { timeout: 30_000 });
    const exportButton = records.getByRole("button", { name: "Export selected field page", exact: true }); await expect(exportButton).toBeEnabled();
    await records.scrollIntoViewIfNeeded(); await records.screenshot({ path: info.outputPath("actual-newer-local-intent-and-current-page.png") });
    const downloading = page.waitForEvent("download", { timeout: 30_000 }); await exportButton.click(); const download = await downloading; const exportPath = await download.path(); expect(exportPath).not.toBeNull(); const exported = customerProjectionSchema.parse(JSON.parse(await readFile(exportPath!, "utf8")));
    const authorized = await page.request.post(schema("export"), { headers, data: query }); expect(authorized.status()).toBe(200); const authorizedPage = customerProjectionSchema.parse(await authorized.json()); expect(exported.records).toEqual(authorizedPage.records); expect(exported.records).toHaveLength(25); expect(exported.fields.map(field => field.fieldId)).toEqual([fieldId]);
    expect(exported.records[0]!.fields[0]!.value).toEqual({ state: "known", value: { type: "text", value: "ROLLING-000 committed current local contribution" } }); expect(JSON.stringify(exported)).not.toContain(newer);
    const after = await nativeSnapshot("local-current"); expect(after.state.flights.find(row => row.id === native.id)?.gate).toBe("L09"); expect(after.state.audit.filter(row => row.operationId === gate.operationId)).toHaveLength(1); expect(after.state.passengerLegs).toEqual(before.state.passengerLegs);
    const original = await page.request.get(`${root}/originals/runs/${selected.runId}/operations/${gate.operationId}`); expect(original.status()).toBe(200); expect((await original.json()).receipt).toEqual(gate);
    await info.attach("actual-ltm-local-capture-mask-query-current-export-and-newer-intent", { body: JSON.stringify({ context, query, contributions, independent, saved, newer, selection, queries, edits, current, exported, authorizedPage, before, after, gate }), contentType: "application/json" });

    // An older admitted page cannot replace a newer submitted server query.
    const refreshedReply=page.waitForResponse(reply=>new URL(reply.url()).pathname===fieldsRoot+"/query"&&reply.request().method()==="POST"&&!reply.request().postDataJSON().cursor&&reply.request().postDataJSON().filters[0]?.value.value==="ROLLING-"&&reply.status()===200);await records.getByRole("button",{name:"Refresh records",exact:true}).click();const refreshed=customerProjectionSchema.parse(await(await refreshedReply).json());await expect(records.getByRole("button",{name:"Next records",exact:true})).toBeEnabled();expect(refreshed.nextCursor).toBeTruthy();
    held=await holdSourceReply(page,schema("query"),info);await records.getByRole("button",{name:"Next records",exact:true}).click();const olderPage=await held.started;expect(olderPage.status).toBe(200);expect(olderPage.request.postDataJSON()).toEqual({...query,cursor:refreshed.nextCursor});const olderProjection=customerProjectionSchema.parse(olderPage.payload);expect(olderProjection.records).toHaveLength(1);
    const serverIntent={...query,filters:[{fieldId,op:"startsWith",value:{type:"text",value:"ROLLING-03"}}],sorts:[{fieldId,direction:"desc"}]},ledger=flights.records.map((row,index)=>({id:row.record.id,value:row.record.id===target.record.id?"ROLLING-000 committed current local contribution":"ROLLING-"+String(index+10).padStart(3,"0")})),expected=ledger.filter(row=>row.value.startsWith("ROLLING-03")).sort((left,right)=>right.value.localeCompare(left.value));expect(expected).toHaveLength(6);
    const submittedReply=page.waitForResponse(reply=>new URL(reply.url()).pathname===fieldsRoot+"/query"&&reply.request().method()==="POST"&&!reply.request().postDataJSON().cursor&&reply.request().postDataJSON().filters[0]?.value.value==="ROLLING-03"&&reply.request().postDataJSON().sorts[0]?.direction==="desc"&&reply.status()===200);await records.getByLabel("Starts with",{exact:true}).fill("ROLLING-03");await chooseOwned(page,"Sort direction","Descending");await expect(records.getByRole("combobox",{name:"Sort direction",exact:true})).toBeFocused();const find=records.getByRole("textbox",{name:"Find record on current page",exact:true}),newerFind="LTM";await find.fill(newerFind);await find.press("ControlOrMeta+A");await expect(find).toBeFocused();const findSelection=await find.evaluate((input:HTMLInputElement)=>({start:input.selectionStart,end:input.selectionEnd}));expect(findSelection).toEqual({start:0,end:newerFind.length});const submittedResponse=await submittedReply;expect(submittedResponse.request().postDataJSON()).toEqual(serverIntent);const submitted=customerProjectionSchema.parse(await submittedResponse.json());expect(submitted.records.map(row=>row.record.id)).toEqual(expected.map(row=>row.id));expect(submitted.nextCursor).toBeNull();
    const top=after.state.flights.find(flight=>createHash("sha256").update(JSON.stringify([tenantId,"synthetic:"+selected.runId,"flightLeg",flight.id])).digest("hex").slice(0,32)===expected[0]!.id)!;expect(top).toBeDefined();const newerNativeReply=page.waitForResponse(async reply=>{if(new URL(reply.url()).pathname!==fieldsRoot+"/query"||reply.request().method()!=="POST"||reply.status()!==200||reply.request().postDataJSON().filters[0]?.value.value!=="ROLLING-03"||reply.request().postDataJSON().sorts[0]?.direction!=="desc")return false;return customerProjectionSchema.parse(await reply.json()).records.some(row=>row.record.id===expected[0]!.id&&row.record.kind==="flightLeg"&&row.record.data.gate==="L10");});const newerGate=await command("changeGate",{flightLegId:top.id,gate:"L10"},{flightRevision:top.revision}),newerNativeResponse=await newerNativeReply,newerProjection=customerProjectionSchema.parse(await newerNativeResponse.json());expect(newerNativeResponse.request().postDataJSON()).toEqual(serverIntent);expect(newerProjection.records.map(row=>row.record.id)).toEqual(expected.map(row=>row.id));for(const [index,row]of newerProjection.records.entries())expect(row.fields.map(({fieldId,definitionRevision,value})=>({fieldId,definitionRevision,value}))).toEqual([{fieldId,definitionRevision:1,value:{state:"known",value:{type:"text",value:expected[index]!.value}}}]);
    await expect(find).toHaveValue(newerFind);await expect(find).toBeFocused();expect(await find.evaluate((input:HTMLInputElement)=>({start:input.selectionStart,end:input.selectionEnd}))).toEqual(findSelection);held.release();const deliveredOlder=await olderPage.request.response();expect(deliveredOlder?.status()).toBe(200);expect(customerProjectionSchema.parse(await deliveredOlder!.json())).toEqual(olderProjection);await expect.poll(()=>records.getByRole("button",{name:/^Open record /}).evaluateAll(buttons=>buttons.map(button=>button.getAttribute("data-entity-id")))).toEqual(expected.map(row=>row.id));await expect(records).toContainText("Flight leg · 6 records · page 1");await expect(find).toHaveValue(newerFind);await expect(find).toBeFocused();expect(await find.evaluate((input:HTMLInputElement)=>({start:input.selectionStart,end:input.selectionEnd}))).toEqual(findSelection);expect(edits).toHaveLength(1);
    const serverAfter=await nativeSnapshot("server-query-current");expect(serverAfter.state.passengerLegs).toEqual(before.state.passengerLegs);expect(serverAfter.state.flights.find(row=>row.id===top.id)?.gate).toBe("L10");expect(serverAfter.state.audit.filter(row=>row.operationId===newerGate.operationId)).toHaveLength(1);const newerOriginalReply=await page.request.get(root+"/originals/runs/"+selected.runId+"/operations/"+newerGate.operationId);expect(newerOriginalReply.status()).toBe(200);const newerOriginal=originalRunResultSchema.parse(await newerOriginalReply.json());expect(newerOriginal.receipt).toEqual(newerGate);await info.attach("actual-newer-submitted-server-query-over-older-page-and-native-refresh",{body:JSON.stringify({refreshed,olderRequest:olderPage.request.postDataJSON(),olderProjection,olderDeliveredStatus:deliveredOlder?.status(),olderFailure:olderPage.request.failure(),serverIntent,ledger,expected,submitted,newerProjection,newerGate,newerOriginal,after,serverAfter,newerFind,findSelection,finalDomIds:await records.getByRole("button",{name:/^Open record /}).evaluateAll(buttons=>buttons.map(button=>button.getAttribute("data-entity-id"))),finalFind:await find.evaluate((input:HTMLInputElement)=>({value:input.value,start:input.selectionStart,end:input.selectionEnd})),focused:await find.evaluate(element=>element===document.activeElement),queries,edits}),contentType:"application/json"});await records.screenshot({path:info.outputPath("rolling-fields-newer-server-query-current-page.png")});

    await records.getByRole("button",{name:"Open record "+expected[0]!.id,exact:true}).click();const currentDetails=records.getByRole("region",{name:"Operational record details",exact:true});await expect(currentDetails.locator("dl > div").filter({has:page.getByText("Gate",{exact:true})}).locator("dd")).toHaveText("L10");await info.attach("actual-mounted-newer-server-query-native-gate-detail",{body:JSON.stringify({recordId:expected[0]!.id,gate:"L10",text:await currentDetails.innerText()}),contentType:"application/json"});
    await expect(records.getByRole("button",{name:"Refresh records",exact:true})).toBeEnabled();held=await holdSourceReply(page,schema("query"),info);await records.getByRole("button",{name:"Refresh records",exact:true}).click();const olderMask=await held.started;expect(olderMask.status).toBe(200);expect(olderMask.request.postDataJSON()).toEqual(serverIntent);
    const maskIntent={...query,fields:{required:[],optional:[]},filters:[],sorts:[]},maskReply=page.waitForResponse(reply=>new URL(reply.url()).pathname===fieldsRoot+"/query"&&reply.request().method()==="POST"&&reply.request().postDataJSON().kind==="flightLeg"&&!reply.request().postDataJSON().cursor&&reply.request().postDataJSON().fields.required.length===0&&reply.request().postDataJSON().filters.length===0&&reply.request().postDataJSON().sorts.length===0&&reply.status()===200);
    await chooseOwned(page,"Search customer field","No filter");await chooseOwned(page,"Sort customer field","No sort");await expect(records.getByRole("combobox",{name:"Sort customer field",exact:true})).toBeFocused();await records.getByText("Choose columns · 1 / 20",{exact:true}).click();await records.getByRole("checkbox",{name:"Native memo",exact:true}).uncheck();await find.fill(newerFind);await find.press("ControlOrMeta+A");await expect(find).toBeFocused();
    const maskResponse=await maskReply;expect(maskResponse.request().postDataJSON()).toEqual(maskIntent);const maskProjection=customerProjectionSchema.parse(await maskResponse.json());expect(maskProjection.fields).toEqual([]);expect(maskProjection.records).toHaveLength(25);for(const row of maskProjection.records){expect(row.fields).toEqual([]);expect(row.record.kind).toBe("flightLeg");const nativeFlight=serverAfter.state.flights.find(flight=>createHash("sha256").update(JSON.stringify([tenantId,"synthetic:"+selected.runId,"flightLeg",flight.id])).digest("hex").slice(0,32)===row.record.id)!;expect(nativeFlight).toBeDefined();if(row.record.kind!=="flightLeg")throw Error("Mask replacement changed kind.");expect(row.record.data.gate).toBe(nativeFlight.gate);}
    await expect.poll(()=>page.evaluate(()=>{const events:{event:string;url:string;data?:{fields?:string[];cursor?:string;recordFieldCounts?:number[]}}[]=Reflect.get(window,"ltmFieldsKindEvents");const event=events.filter(event=>event.event==="snapshot"&&!new URL(event.url,location.href).searchParams.get("fields")).at(-1);return event&&{fields:event.data?.fields,requestedFields:new URL(event.url,location.href).searchParams.get("fields"),cursor:event.data?.cursor,maxRecordFields:Math.max(...(event.data?.recordFieldCounts??[-1]))};})).toEqual({fields:[],requestedFields:"",cursor:maskProjection.cursor,maxRecordFields:0});
    const authorizedMaskReply=await page.request.post(schema("query"),{headers,data:maskIntent});expect(authorizedMaskReply.status()).toBe(200);const authorizedMask=customerProjectionSchema.parse(await authorizedMaskReply.json());expect(authorizedMask.records).toEqual(maskProjection.records);held.release();const deliveredMask=await olderMask.request.response();expect(deliveredMask?.status()).toBe(200);expect(customerProjectionSchema.parse(await deliveredMask!.json())).toEqual(customerProjectionSchema.parse(olderMask.payload));await expect.poll(()=>records.getByRole("button",{name:/^Open record /}).evaluateAll(buttons=>buttons.map(button=>button.getAttribute("data-entity-id")))).toEqual(maskProjection.records.map(row=>row.record.id));await expect(records).toContainText("Flight leg · 25 records · page 1");await expect(records.getByRole("checkbox",{name:"Native memo",exact:true})).not.toBeChecked();await expect(find).toHaveValue(newerFind);await expect(find).toBeFocused();expect(await find.evaluate((input:HTMLInputElement)=>({start:input.selectionStart,end:input.selectionEnd}))).toEqual(findSelection);expect(edits).toHaveLength(1);const maskNative=await nativeSnapshot("mask-current");expect(maskNative).toEqual(serverAfter);
    await info.attach("actual-newer-empty-column-mask-over-held-nonempty-query",{body:JSON.stringify({olderRequest:olderMask.request.postDataJSON(),olderProjection:olderMask.payload,olderDeliveredStatus:deliveredMask?.status(),olderFailure:olderMask.request.failure(),maskIntent,maskProjection,authorizedMask,maskNative,serverAfter,newerFind,findSelection,finalDomIds:await records.getByRole("button",{name:/^Open record /}).evaluateAll(buttons=>buttons.map(button=>button.getAttribute("data-entity-id"))),finalFind:await find.evaluate((input:HTMLInputElement)=>({value:input.value,start:input.selectionStart,end:input.selectionEnd})),focused:await find.evaluate(element=>element===document.activeElement),queries,edits}),contentType:"application/json"});await records.screenshot({path:info.outputPath("rolling-fields-newer-mask-current-page.png")});
    // Deliberate kind replacement has its own newer intent, after the owned
    // chooser has returned focus. Earlier kind drafts are intentionally reset.
    await expect(records.getByRole("button",{name:"Refresh records",exact:true})).toBeEnabled();
    held=await holdSourceReply(page,schema("query"),info);await records.getByRole("button",{name:"Refresh records",exact:true}).click();const olderKind=await held.started;expect(olderKind.status).toBe(200);expect(olderKind.request.postDataJSON()).toEqual(maskIntent);
    const kindIntent={...maskIntent,kind:"acceptance"},kindReply=page.waitForResponse(reply=>new URL(reply.url()).pathname===fieldsRoot+"/query"&&reply.request().method()==="POST"&&reply.request().postDataJSON().kind==="acceptance"&&!reply.request().postDataJSON().cursor&&reply.status()===200);
    await chooseOwned(page,"Operational record type","Acceptance");await expect(records.getByRole("combobox",{name:"Operational record type",exact:true})).toBeFocused();const kindFind="Acceptance";await find.fill(kindFind);await find.press("ControlOrMeta+A");await expect(find).toBeFocused();const kindSelection=await find.evaluate((input:HTMLInputElement)=>({start:input.selectionStart,end:input.selectionEnd}));expect(kindSelection).toEqual({start:0,end:kindFind.length});
    const kindResponse=await kindReply;expect(kindResponse.request().postDataJSON()).toEqual(kindIntent);const kindProjection=customerProjectionSchema.parse(await kindResponse.json());expect(kindProjection.fields).toEqual([]);expect(kindProjection.records).toHaveLength(25);
    const qualified=(kind:string,id:string)=>({tenantId,namespace:"synthetic:"+selected.runId,kind,id:createHash("sha256").update(JSON.stringify([tenantId,"synthetic:"+selected.runId,kind,id])).digest("hex").slice(0,32)});
    for(const row of kindProjection.records){const record=row.record;expect(record.kind).toBe("acceptance");expect(row.fields).toEqual([]);if(record.kind!=="acceptance")throw Error("Kind replacement returned an older flight record.");const leg=maskNative.state.passengerLegs.find(leg=>leg.id===record.data.passengerLegId)!;expect(leg).toBeDefined();const flight=maskNative.state.flights.find(flight=>flight.id===leg.flightLegId)!;expect(flight).toBeDefined();expect(record).toMatchObject({contractVersion:1,...qualified("acceptance","acceptance:"+leg.id),revision:leg.revision,scope:{airline:flight.operatingCarrier,station:flight.departureStation}});expect(record.data).toEqual({passengerLegId:leg.id,status:leg.accepted?"accepted":"not-accepted",...(leg.acceptedAt?{acceptedAt:new Date(leg.acceptedAt).toISOString()}:{})});expect(record.relationships).toEqual({passengerLegId:qualified("passengerLeg",leg.id)});}
    const authorizedKindReply=await page.request.post(schema("query"),{headers,data:kindIntent});expect(authorizedKindReply.status()).toBe(200);const authorizedKind=customerProjectionSchema.parse(await authorizedKindReply.json());expect(authorizedKind.records).toEqual(kindProjection.records);
    // A server response still awaits current-authority validation. Establish the
    // newer mounted page before testing persistence across older delivery.
    await expect.poll(()=>records.getByRole("button",{name:/^Open record /}).evaluateAll(buttons=>buttons.map(button=>button.getAttribute("data-entity-id"))),{timeout:30_000}).toEqual(kindProjection.records.map(row=>row.record.id));await expect(find).toHaveValue(kindFind);await expect(find).toBeFocused();expect(await find.evaluate((input:HTMLInputElement)=>({start:input.selectionStart,end:input.selectionEnd}))).toEqual(kindSelection);
    const beforeKindRelease={ids:await records.getByRole("button",{name:/^Open record /}).evaluateAll(buttons=>buttons.map(button=>button.getAttribute("data-entity-id"))),find:await find.evaluate((input:HTMLInputElement)=>({value:input.value,start:input.selectionStart,end:input.selectionEnd,focused:input===document.activeElement})),text:await records.innerText()};
    held.release();const deliveredKind=await olderKind.request.response();expect(deliveredKind?.status()).toBe(200);expect(customerProjectionSchema.parse(await deliveredKind!.json())).toEqual(customerProjectionSchema.parse(olderKind.payload));await expect.poll(()=>records.getByRole("button",{name:/^Open record /}).evaluateAll(buttons=>buttons.map(button=>button.getAttribute("data-entity-id")))).toEqual(kindProjection.records.map(row=>row.record.id));await expect(records).toContainText("Acceptance · 25 records · page 1");await expect(records.getByRole("combobox",{name:"Operational record type",exact:true})).toContainText("Acceptance");await expect(find).toHaveValue(kindFind);await expect(find).toBeFocused();expect(await find.evaluate((input:HTMLInputElement)=>({start:input.selectionStart,end:input.selectionEnd}))).toEqual(kindSelection);expect(edits).toHaveLength(1);const kindNative=await nativeSnapshot("kind-current");expect(kindNative).toEqual(maskNative);
    await info.attach("actual-newer-acceptance-kind-over-held-flight-page",{body:JSON.stringify({olderRequest:olderKind.request.postDataJSON(),olderProjection:olderKind.payload,olderDeliveredStatus:deliveredKind?.status(),olderFailure:olderKind.request.failure(),kindIntent,kindProjection,authorizedKind,maskNative,kindNative,kindFind,kindSelection,beforeKindRelease,finalDomIds:await records.getByRole("button",{name:/^Open record /}).evaluateAll(buttons=>buttons.map(button=>button.getAttribute("data-entity-id"))),finalFind:await find.evaluate((input:HTMLInputElement)=>({value:input.value,start:input.selectionStart,end:input.selectionEnd})),focused:await find.evaluate(element=>element===document.activeElement),queries,edits}),contentType:"application/json"});await records.screenshot({path:info.outputPath("rolling-fields-newer-kind-current-page.png")});

  } finally { await info.attach("actual-fields-stream-mask-and-kind-delivery",{body:JSON.stringify({stream:await page.evaluate(()=>Reflect.get(window,"ltmFieldsKindEvents"))}),contentType:"application/json"}); held?.release(); await adminContext.close(); }
});


test("LTM Scenarios recovers actual lost mounted native submissions without overwriting newer drafts or a newer binding and remains readable after module withdrawal", async ({ page }, info) => {
  test.setTimeout(240_000);
  const fixture=JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!,"utf8")),workspace=fixture.ltm.resources.workspaces.scenarios;
  await page.addInitScript(()=>{const events:object[]=[];Object.defineProperty(window,"ltmNativeFocusEvents",{value:events});document.addEventListener("focusin",event=>{const target=event.target;if(target instanceof HTMLElement)events.push({at:performance.now(),type:"focusin",tag:target.tagName,id:target.id,text:target.textContent?.slice(0,120),label:target.getAttribute("aria-label")});});});
  const identity=await login(page,"ltm.facilitator"),headers={Origin:new URL(page.url()).origin,"X-CSRF-Token":identity.csrfToken};
  async function create(){const response=await page.request.post(root+"/runs",{headers,data:{workspaceId:workspace.workspaceId,kind:"staff",preset:"normal"}});expect(response.status()).toBe(201);return snapshotSchema.parse(await response.json());}
  const earlier=await create(),newer=await create();expect(earlier.runId).not.toBe(newer.runId);expect(earlier.clock.state).toBe("paused");expect(newer.clock.state).toBe("paused");
  const selected=await page.request.post(`${root}/environments/${workspace.environmentId}/select`,{headers,data:{runId:earlier.runId}});expect(selected.status()).toBe(200);const selection=environmentSelectionSchema.parse(await selected.json());
  const admittedModuleResponse=await page.request.get(`/api/v1/app/workspaces/${workspace.workspaceId}/modules/lab`);expect(admittedModuleResponse.status()).toBe(200);const admittedModule=productModuleAdmissionSchema.parse(await admittedModuleResponse.json());
  async function context(runId:string){const response=await page.request.get(`${root}/lab/runs/${runId}/context`);expect(response.status()).toBe(200);return operatingContextSchema.parse(await response.json());}
  const earlierContext=await context(earlier.runId),newerContext=await context(newer.runId);expect(earlierContext.environment?.bindingGeneration).toBe(selection.bindingGeneration);expect(newerContext.environment?.bindingGeneration).toBeGreaterThan(selection.bindingGeneration);expect(earlierContext.environment?.id).toBe(workspace.environmentId);expect(newerContext.environment?.id).toBe(workspace.environmentId);
  const submissions:{runId:string;envelope:ReturnType<typeof commandEnvelopeSchema.parse>}[]=[],recoveryMethods:{method:string;path:string}[]=[],nativeReadEvents:object[]=[];
  page.on("request",request=>{const path=new URL(request.url()).pathname;if(path.startsWith(root+"/lab/runs/")&&/context|snapshot/.test(path))nativeReadEvents.push({at:Date.now(),type:"request",path});});
  page.on("response",response=>{const path=new URL(response.url()).pathname;if(path.startsWith(root+"/lab/runs/")&&/context|snapshot/.test(path))nativeReadEvents.push({at:Date.now(),type:"response",path,status:response.status()});});
  page.on("requestfailed",request=>{const path=new URL(request.url()).pathname;if(path.startsWith(root+"/lab/runs/"))nativeReadEvents.push({at:Date.now(),type:"requestfailed",path,error:request.failure()?.errorText});});
  page.on("request",request=>{const pathname=new URL(request.url()).pathname;if(request.method()==="POST"&&pathname.endsWith("/commands")){const runId=pathname.split("/").at(-2)!;submissions.push({runId,envelope:commandEnvelopeSchema.parse(request.postDataJSON())});}if(pathname.startsWith(root+"/originals/runs/"))recoveryMethods.push({method:request.method(),path:pathname});});
  const read=async(runId:string)=>{const response=await page.request.get(`${root}/runs/${runId}/snapshot`);expect(response.status()).toBe(200);return snapshotSchema.parse(await response.json());};
  async function station(run:ReturnType<typeof snapshotSchema.parse>){
    const jfk=run.state.stations.find(row=>row.code==="JFK")!;
    await chooseOwned(page,"Lab workstation station",`${jfk.code} · ${jfk.name}`);await page.getByRole("button",{name:"Use this station",exact:true}).click();
    await expect(page.getByRole("region",{name:"Lab operating context",exact:true})).toContainText("JFK · lobby");
  }
  const dialog=page.getByRole("dialog",{name:"Run controls",exact:true}),form=dialog.getByRole("form",{name:"Change flight gate and delay",exact:true}),gateInput=form.getByLabel("New gate",{exact:true});
  const observed:ReturnType<typeof originalRunResultSchema.parse>[]=[];
  let held:Awaited<ReturnType<typeof holdSourceReply>>|undefined;
  async function lose(runId:string,gate:string){
    await expect(dialog.getByRole("button",{name:"Lose next successful reply",exact:true})).toBeEnabled({timeout:90_000});await dialog.getByRole("button",{name:"Lose next successful reply",exact:true}).click();await expect(dialog.getByRole("button",{name:"Lose next successful reply",exact:true})).toBeEnabled({timeout:90_000});
    held=await holdSourceReply(page,`${root}/originals/runs/${runId}/operations/*`,info);
    await gateInput.fill(gate);await form.getByLabel("Delay (minutes)",{exact:true}).fill("1");await form.getByRole("button",{name:"Change gate and delay",exact:true}).click();
    const admitted=await held.started;expect(admitted.status).toBe(200);const original=originalRunResultSchema.parse(admitted.payload);expect(original.receipt.outcome.status).toBe("committed");expect(original.envelope.command).toBe("changeGateAndDelay");if(original.envelope.command!=="changeGateAndDelay")throw Error("Actual lost control must retain its exact gate-and-delay envelope.");expect(original.envelope.payload.gate).toBe(gate);
    expect(submissions.filter(row=>row.envelope.operationId===original.envelope.operationId)).toEqual([{runId,envelope:original.envelope}]);observed.push(original);
    await expect(dialog.getByRole("region",{name:"Run control feedback",exact:true})).toContainText("Result not confirmed");
    return {held,admitted,original};
  }
  try {
    await page.goto(`/app/workspaces/${workspace.workspaceId}/lab?runId=${earlier.runId}`);await station(earlier);await page.getByRole("button",{name:"Run controls",exact:true}).click();
    const flight=earlier.state.flights.find(row=>row.departureStation==="JFK")!;await chooseOwned(page,"Run control flight",`${flight.displayFlight} · JFK → ${flight.arrivalStation} · ${flight.departureLocalDate??flight.originDate}`);await expect(dialog.getByRole("combobox",{name:"Run control flight",exact:true})).toBeFocused();
    const first=await lose(earlier.runId,"N12"),firstDraft="N13";await gateInput.fill(firstDraft);await gateInput.press("ControlOrMeta+A");await expect(gateInput).toBeFocused();
    const firstSelection=await gateInput.evaluate((input:HTMLInputElement)=>({start:input.selectionStart,end:input.selectionEnd}));
    const firstDelivered=page.waitForResponse(reply=>reply.request()===first.admitted.request);first.held.release();expect((await firstDelivered).status()).toBe(200);await expect(dialog.getByRole("region",{name:"Run control feedback",exact:true})).toContainText(first.original.receipt.outcome.message);
    await expect(gateInput).toHaveValue(firstDraft);await expect(gateInput).toBeFocused();expect(await gateInput.evaluate((input:HTMLInputElement)=>({start:input.selectionStart,end:input.selectionEnd}))).toEqual(firstSelection);
    const second=await lose(earlier.runId,"N14");await dialog.getByRole("button",{name:"Close dialog",exact:true}).click();await chooseOwned(page,"Operating run",`Normal · ${newer.runId.slice(0,8)} · Active`);
    await expect(page).toHaveURL(new RegExp(`runId=${newer.runId}`));await station(newer);await page.getByRole("button",{name:"Run controls",exact:true}).click();
    const newerFlight=newer.state.flights.find(row=>row.departureStation==="JFK")!;await chooseOwned(page,"Run control flight",`${newerFlight.displayFlight} · JFK → ${newerFlight.arrivalStation} · ${newerFlight.departureLocalDate??newerFlight.originDate}`);await expect(dialog.getByRole("combobox",{name:"Run control flight",exact:true})).toBeFocused();
    const bindingDraft="N15";await gateInput.fill(bindingDraft);await gateInput.press("ControlOrMeta+A");await expect(gateInput).toBeFocused();const bindingSelection=await gateInput.evaluate((input:HTMLInputElement)=>({start:input.selectionStart,end:input.selectionEnd}));
    const secondEnded=second.admitted.request.response();second.held.release();const secondReply=await secondEnded;if(secondReply)expect(secondReply.status()).toBe(200);const bindingRecoveryTermination={responseStatus:secondReply?.status()??null,failure:second.admitted.request.failure()};
    await expect(gateInput).toHaveValue(bindingDraft);await expect(gateInput).toBeFocused();expect(await gateInput.evaluate((input:HTMLInputElement)=>({start:input.selectionStart,end:input.selectionEnd}))).toEqual(bindingSelection);
    await expect(dialog.getByRole("region",{name:"Run control feedback",exact:true})).toHaveCount(0);
    const unchanged=await read(newer.runId);expect(unchanged.state.flights).toEqual(newer.state.flights);expect(unchanged.state.passengerLegs).toEqual(newer.state.passengerLegs);expect(unchanged.state.bags).toEqual(newer.state.bags);expect(unchanged.state.audit).toEqual(newer.state.audit);
    const third=await lose(newer.runId,"N16"),configuration=JSON.parse(await readFile(fixture.configurationPath,"utf8"));
    await writeFile(fixture.configurationPath,JSON.stringify({...configuration,home:{...configuration.home,enabled:false},passengerDesk:{...configuration.passengerDesk,enabled:false},lab:{...configuration.lab,enabled:false}}));
    const withdrawnLab=await page.request.get(`${root}/lab/runs/${newer.runId}/snapshot`);expect(withdrawnLab.status()).toBe(404);const withdrawnLabBody=await withdrawnLab.json();
    const remainingOperatingRead=await read(newer.runId);expect(remainingOperatingRead.runId).toBe(newer.runId);
    const recoveryOffset=submissions.length;await page.goto("/app/originals");await expect(page.getByRole("heading",{name:"Original operations",level:1,exact:true})).toBeVisible();
    const originalPanel=page.getByRole("region",{name:`Original ${third.original.envelope.operationId}`,exact:true});await expect(originalPanel).toContainText("Result not confirmed");
    const freshResponse=page.waitForResponse(reply=>new URL(reply.url()).pathname===`${root}/originals/runs/${newer.runId}/operations/${third.original.envelope.operationId}`);
    await originalPanel.getByRole("button",{name:"Resolve original",exact:true}).click();const current=await freshResponse;expect(current.status()).toBe(200);expect(originalRunResultSchema.parse(await current.json())).toEqual(third.original);await expect(originalPanel).toContainText("Completed");
    third.held.release();await expect(originalPanel).toContainText("Completed");expect(submissions.slice(recoveryOffset)).toEqual([]);await expect(page.getByRole("link",{name:"Lab",exact:true})).toHaveCount(0);
    const independentlyRead=[];for(const original of observed){const response=await page.request.get(`${root}/originals/runs/${original.runId}/operations/${original.envelope.operationId}`);expect(response.status()).toBe(200);const body=originalRunResultSchema.parse(await response.json());expect(body).toEqual(original);independentlyRead.push(body);}
    await writeFile(fixture.configurationPath,JSON.stringify(configuration));
    const oldFinal=await read(earlier.runId),newFinal=await read(newer.runId);expect(oldFinal.state.flights.find(row=>row.id===flight.id)?.gate).toBe("N14");expect(newFinal.state.flights.find(row=>row.id===newerFlight.id)?.gate).toBe("N16");
    expect(oldFinal.state.passengerLegs).toEqual(earlier.state.passengerLegs);expect(newFinal.state.passengerLegs).toEqual(newer.state.passengerLegs);
    for(const original of observed){const final=original.runId===earlier.runId?oldFinal:newFinal;expect(final.state.audit.filter(row=>row.operationId===original.envelope.operationId)).toHaveLength(1);}
    expect(submissions.filter(row=>row.envelope.command==="changeGateAndDelay")).toHaveLength(3);await originalPanel.screenshot({path:info.outputPath("actual-withdrawn-modules-lost-native-original.png")});
    await info.attach("actual-ltm-scenario-lost-mounted-submit-and-original-recovery",{body:JSON.stringify({earlier,newer,selection,admittedModule,earlierContext,newerContext,withdrawnLab:{status:withdrawnLab.status(),body:withdrawnLabBody},remainingOperatingRead,firstSelection,bindingSelection,bindingRecoveryTermination,observed,independentlyRead,unchanged,oldFinal,newFinal,submissions,recoveryMethods}),contentType:"application/json"});
  }finally{await info.attach("actual-native-context-and-snapshot-request-lifecycle",{body:JSON.stringify(nativeReadEvents),contentType:"application/json"});await info.attach("actual-native-dialog-focus-events",{body:JSON.stringify(await page.evaluate(()=>Reflect.get(window,"ltmNativeFocusEvents"))),contentType:"application/json"});held?.release();}
});


test("retired delegated LTM originals follow the current workspace credential realm and actor beside independently owned positives", async ({page,browser},info)=>{
  test.setTimeout(240_000);
  const fixture=JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!,"utf8")),workspace=fixture.ltm.resources.workspaces.operations,scenarios=fixture.ltm.resources.workspaces.scenarios;
  const owner=await login(page,"ltm.facilitator"),headers={Origin:new URL(page.url()).origin,"X-CSRF-Token":owner.csrfToken};
  const selected=environmentSelectionSchema.parse(await(await page.request.post(root+"/environments/"+workspace.environmentId+"/select",{headers,data:{}})).json()),path=root+"/runs/"+selected.runId;
  const register=await page.request.post(path+"/workstations",{headers,data:{mode:"lobby",station:"JFK"}});expect(register.status()).toBe(201);const workstation=await register.json();
  const envelopes:object[]=[],receipts:ReturnType<typeof receiptSchema.parse>[]=[];
  async function command(command:string,payload:unknown={},expected:unknown={}){const envelope={command,payload,expected,operationId:randomUUID(),workstationId:workstation.workstationId};const response=await page.request.post(path+"/commands",{headers,data:envelope});expect(response.status(),await response.text()).toBe(200);const receipt=receiptSchema.parse(await response.json());expect(receipt.outcome.status).toBe("committed");envelopes.push(envelope);receipts.push(receipt);}
  await command("pause");const initial=snapshotSchema.parse(await(await page.request.get(path+"/snapshot")).json()),person=initial.state.passengerLegs.find(row=>row.id==="pax-003-leg-102")!;
  const otherPerson=initial.state.passengerLegs.find(row=>row.flightLegId!==person.flightLegId&&row.hold?.code==="REVIEW_REQUIRED"&&initial.state.flights.find(flight=>flight.id===row.flightLegId)?.departureStation==="JFK")!;expect(otherPerson).toBeDefined();
  const adminContext=await browser.newContext(),otherContext=await browser.newContext();let held:Awaited<ReturnType<typeof holdSourceReply>>|undefined;
  try{
    const admin=await adminContext.newPage(),other=await otherContext.newPage(),adminIdentity=await login(admin,"ltm.administrator"),otherIdentity=await login(other,"ltm.desk2");expect(otherIdentity.identity.actorId).not.toBe(owner.identity.actorId);
    const common={tenantId:fixture.ltm.resources.tenantId,workspaceId:workspace.workspaceId,runId:selected.runId,adminActorId:adminIdentity.identity.actorId,adminCsrf:adminIdentity.csrfToken};
    const first=await completedLtmTask(admin,page,{...common,actorId:owner.identity.actorId,ownerCsrf:owner.csrfToken,passengerLegId:person.id,flightLegId:person.flightLegId});
    const second=await completedLtmTask(admin,other,{...common,actorId:otherIdentity.identity.actorId,ownerCsrf:otherIdentity.csrfToken,passengerLegId:otherPerson.id,flightLegId:otherPerson.flightLegId,assistance:false,installationId:first.installationId});
    const outcome=(taskId:string,actionId:string)=>"/api/v1/app/agent-tasks/"+taskId+"/actions/"+actionId+"/outcome";
    const originals:ReturnType<typeof agentActionOriginalSchema.parse>[]=[];for(const action of first.task.actions){const response=await page.request.get(outcome(first.task.taskId,action.id));expect(response.status()).toBe(200);originals.push(agentActionOriginalSchema.parse(await response.json()));}
    const secondAction=second.task.actions[0]!,otherOriginalResponse=await other.request.get(outcome(second.task.taskId,secondAction.id));expect(otherOriginalResponse.status()).toBe(200);const otherOriginal=await otherOriginalResponse.json();
    for(const flightId of [person.flightLegId,otherPerson.flightLegId])for(const milestone of ["gate-departure","takeoff","landing","gate-arrival"]){const current=snapshotSchema.parse(await(await page.request.get(path+"/snapshot")).json()),flight=current.state.flights.find(row=>row.id===flightId)!;await command("observeFlightMovement",{flightLegId:flightId,milestone,observedAt:current.clock.simulationTime,...(milestone==="gate-arrival"?{station:flight.arrivalStation}:{})},{flightRevision:flight.revision});}
    const archives=[];for(const flightId of [person.flightLegId,otherPerson.flightLegId]){await expect.poll(async()=>(await page.request.get(path+"/archives/"+flightId)).status(),{timeout:60_000}).toBe(200);archives.push(await(await page.request.get(path+"/archives/"+flightId)).json());}
    for(const action of first.task.actions)expect((await other.request.get(outcome(first.task.taskId,action.id))).status()).toBe(403);expect((await page.request.get(outcome(second.task.taskId,secondAction.id))).status()).toBe(403);
    const history=page.getByRole("region",{name:"Delegated action originals",exact:true}),assistance=first.task.actions.find(action=>action.toolId==="gate.assignAssistanceOwner")!,cuts:object[]=[];
    async function open(){await page.goto("/app/originals");await chooseOwned(page,"Action original workspace","LTM Operations");for(const action of first.task.actions)await expect(history.getByRole("button",{name:"Recover original action "+action.id,exact:true})).toBeVisible();const response=page.waitForResponse(reply=>new URL(reply.url()).pathname===outcome(first.task.taskId,assistance.id));await history.getByRole("button",{name:"Recover original action "+assistance.id,exact:true}).click();expect(await(await response).json()).toEqual(originals.find(row=>row.actionId===assistance.id));await expect(history.getByText("Checking current original authority",{exact:true})).toHaveCount(0);await expect(history.getByRole("region",{name:"Original action "+assistance.id,exact:true})).toContainText(assistance.operationId);await expect(history.getByRole("button",{name:"Refresh action originals",exact:true})).toBeEnabled();}
    async function pending(){held=await holdSourceReply(page,outcome(first.task.taskId,assistance.id),info);await history.getByRole("button",{name:"Refresh action originals",exact:true}).click();const admitted=await held.started;expect(admitted.status).toBe(200);return{held,admitted};}
    await open();
    const workspaceCut=await pending();await chooseOwned(page,"Action original workspace","LTM Scenarios");await expect(history.getByRole("button",{name:/Recover original action/})).toHaveCount(0);await expect(history.getByRole("region",{name:/Original action/})).toHaveCount(0);
    const scenario=await page.request.post(root+"/runs",{headers,data:{workspaceId:scenarios.workspaceId,kind:"staff",preset:"normal"}});expect(scenario.status()).toBe(201);const scenarioSnapshot=snapshotSchema.parse(await scenario.json());const currentScenario=await page.request.get(root+"/runs/"+scenarioSnapshot.runId+"/snapshot");expect(currentScenario.status()).toBe(200);expect(snapshotSchema.parse(await currentScenario.json()).runId).toBe(scenarioSnapshot.runId);
    workspaceCut.held.release();await expect(history.getByRole("region",{name:/Original action/})).toHaveCount(0);for(const action of first.task.actions)expect((await page.request.get(outcome(first.task.taskId,action.id))).status()).toBe(200);cuts.push({cut:"workspace",currentScenario:scenarioSnapshot,oldRequestFailure:workspaceCut.admitted.request.failure()});
    await open();const realmCut=await pending();await page.getByRole("link",{name:"Explicit demo access",exact:true}).click();await expect(page.getByRole("heading",{name:"Demo access",exact:true})).toBeVisible();await chooseOwned(page,"Demo scenario","Normal departure");const demoCreated=page.waitForResponse(response=>new URL(response.url()).pathname==="/api/v1/demo/operations/runs"&&response.request().method()==="POST");await page.getByRole("button",{name:"Start private demo",exact:true}).click();const demoReply=await demoCreated;expect(demoReply.status()).toBe(201);const demoRun=snapshotSchema.parse(await demoReply.json()),demoIdentity=demoBootstrapSchema.parse(await(await page.request.get("/api/v1/demo/bootstrap")).json());expect(demoIdentity.identity.actorId).not.toBe(owner.identity.actorId);
    const ownDemo=await page.request.get("/api/v1/demo/operations/runs/"+demoRun.runId+"/snapshot");expect(ownDemo.status()).toBe(200);expect(snapshotSchema.parse(await ownDemo.json()).runId).toBe(demoRun.runId);await page.goto("/app/demo/originals");await expect(history).toHaveCount(0);for(const action of first.task.actions)await expect(page.getByText(action.operationId,{exact:true})).toHaveCount(0);
    realmCut.held.release();await expect(history).toHaveCount(0);for(const action of first.task.actions)expect((await page.request.get(outcome(first.task.taskId,action.id))).status()).toBe(200);cuts.push({cut:"realm",demoIdentity,demoRun,oldRequestFailure:realmCut.admitted.request.failure(),namedCredentialRetained:true});
    await page.getByRole("link",{name:"Named employee workspace",exact:true}).click();await open();const actorCut=await pending();await page.getByRole("button",{name:"Sign out",exact:true}).click();const changed=await login(page,"ltm.desk2");expect(changed.identity.actorId).toBe(otherIdentity.identity.actorId);await page.goto("/app/originals");await chooseOwned(page,"Action original workspace","LTM Operations");
    for(const action of first.task.actions){const denied=await page.request.get(outcome(first.task.taskId,action.id));expect(denied.status()).toBe(403);expect(JSON.stringify(await denied.json())).not.toContain(action.operationId);await expect(history.getByRole("button",{name:"Recover original action "+action.id,exact:true})).toHaveCount(0);}
    const ownOther=page.waitForResponse(response=>new URL(response.url()).pathname===outcome(second.task.taskId,secondAction.id));await history.getByRole("button",{name:"Recover original action "+secondAction.id,exact:true}).click();expect(await(await ownOther).json()).toEqual(otherOriginal);await expect(history.getByRole("region",{name:"Original action "+secondAction.id,exact:true})).toContainText(secondAction.operationId);
    actorCut.held.release();await expect(history.getByRole("region",{name:"Original action "+secondAction.id,exact:true})).toContainText(secondAction.operationId);for(const action of first.task.actions)await expect(history.getByRole("region",{name:"Original action "+action.id,exact:true})).toHaveCount(0);cuts.push({cut:"actor",currentActor:changed.identity,otherOriginal,oldRequestFailure:actorCut.admitted.request.failure()});
    await page.getByRole("button",{name:"Sign out",exact:true}).click();const returned=await login(page,"ltm.facilitator");expect(returned.identity.actorId).toBe(owner.identity.actorId);await open();for(const action of first.task.actions){const reply=await page.request.get(outcome(first.task.taskId,action.id));expect(reply.status()).toBe(200);expect(await reply.json()).toEqual(originals.find(row=>row.actionId===action.id));}
    for(const archive of archives){const current=await page.request.get(path+"/archives/"+archive.flightLegId);expect(current.status()).toBe(200);expect(await current.json()).toEqual(archive);}for(const receipt of receipts){const reply=await page.request.get(root+"/originals/runs/"+selected.runId+"/operations/"+receipt.operationId);expect(reply.status()).toBe(200);expect((await reply.json()).receipt).toEqual(receipt);}
    await info.attach("actual-delegated-workspace-realm-actor-cuts-and-own-positives",{body:JSON.stringify({initial,first,second,originals,otherOriginal,archives,envelopes,receipts,cuts}),contentType:"application/json"});await history.screenshot({path:info.outputPath("actual-returned-owner-retired-delegated-original.png")});
  }finally{held?.release();await adminContext.close();await otherContext.close();}
});


test("rolling LTM Station retains current detail, replaces older boards and retires pending openings for newer drafts", async ({page,browser},info) => {
  test.setTimeout(180_000);
  const fixture=JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!,"utf8")), workspace=fixture.ltm.resources.workspaces.operations;
  const sourceContext=await browser.newContext(), source=await sourceContext.newPage();
  try {
    const identity=await login(source,"ltm.facilitator"), headers={Origin:new URL(source.url()).origin,"X-CSRF-Token":identity.csrfToken};
    const selected=environmentSelectionSchema.parse(await (await source.request.post(root+"/environments/"+workspace.environmentId+"/select",{headers,data:{}})).json()), nativeRoot=root+"/runs/"+selected.runId;
    const registered=await source.request.post(nativeRoot+"/workstations",{headers,data:{mode:"lobby",station:"JFK"}});expect(registered.status()).toBe(201);const workstation=await registered.json();
    const pause=receiptSchema.parse(await (await source.request.post(nativeRoot+"/commands",{headers,data:{operationId:randomUUID(),workstationId:workstation.workstationId,command:"pause",payload:{},expected:{}}})).json());expect(pause.outcome.status).toBe("committed");
    const observe=async()=>snapshotSchema.parse(await (await source.request.get(nativeRoot+"/snapshot")).json());
    await expect.poll(async()=>(await observe()).state.printJobs.filter(row=>row.state==="pending").length).toBe(0);
    const before=await observe(), native=before.state.flights.find(row=>row.flightNumber==="102"&&row.originDate==="2026-10-04")!;expect(native).toBeDefined();
    // Only the separate late-detail phase gates the actual Station timer callback.
    // The initial ordinary polling phase remains real wall time and unmodified.
    await page.addInitScript(() => {
      const barrier={held:false,suppressed:0,delivered:0}, interval=window.setInterval.bind(window);
      Reflect.set(window,"__ltmStationPoll",barrier);
      Reflect.set(window,"setInterval",(handler:TimerHandler,timeout?:number,...args:unknown[])=> {
        if(timeout!==4000||typeof handler!=="function")return interval(handler,timeout,...args);
        return interval(()=>{if(barrier.held){barrier.suppressed++;return;}barrier.delivered++;handler(...args);},timeout);
      });
    });
    await login(page,"ltm.observer");const stationRoot="/api/v1/app/workspaces/"+workspace.workspaceId+"/station-board";
    let boardDispatches=0;page.on("request",request=>{if(new URL(request.url()).pathname===stationRoot)boardDispatches++;});
    const boards:unknown[]=[];page.on("response",reply=>{if(new URL(reply.url()).pathname===stationRoot)void reply.json().then(body=>boards.push({status:reply.status(),url:reply.url(),body})).catch(()=>{});});
    await page.goto("/app/workspaces/"+workspace.workspaceId+"/station-board?runId="+selected.runId);
    await chooseOwned(page,"Station","BOS");await chooseOwned(page,"Direction","Arrivals");await page.getByLabel("Station date",{exact:true}).fill("2026-10-04");
    const loaded=page.waitForResponse(reply=>new URL(reply.url()).pathname===stationRoot&&new URL(reply.url()).searchParams.get("date")==="2026-10-04"&&new URL(reply.url()).searchParams.get("direction")==="arrivals");
    await page.getByRole("button",{name:"Get flights",exact:true}).click();const board=stationBoardEnvelopeSchema.parse(await (await loaded).json());
    const row=board.rows.find(row=>row.reference.externalId===native.id)!;expect(row).toBeDefined();
    expect(row.reference).toEqual({workspaceId:workspace.workspaceId,namespace:"synthetic:"+selected.runId,recordId:createHash("sha256").update(JSON.stringify([fixture.ltm.resources.tenantId,"synthetic:"+selected.runId,"flightLeg",native.id])).digest("hex").slice(0,32),externalId:native.id,contextId:board.contextId,runId:selected.runId});
    expect(row.flight).toMatchObject({operatingCarrier:native.operatingCarrier,operatingFlightNumber:native.flightNumber,originDate:native.originDate,departureStation:native.departureStation,arrivalStation:native.arrivalStation});
    expect(row.movement).toMatchObject({scheduled:native.scheduledArrival,estimated:native.estimatedArrival,actual:native.actualArrival??null,gate:native.arrivalGate??null});
    await expect(page.getByRole("button",{name:"Refresh board",exact:true})).toBeEnabled();
    const opened=page.waitForResponse(reply=>new URL(reply.url()).pathname===stationRoot+"/flights/"+row.reference.recordId);
    await page.getByRole("table",{name:"Arrivals",exact:true}).getByRole("button",{name:"LTM102",exact:true}).click();const detail=stationFlightDetailSchema.parse(await (await opened).json());
    const dialog=page.getByRole("dialog",{name:"LTM102 · Flight details",exact:true});await expect(dialog).toBeVisible();await expect(dialog).toContainText(native.id);
    await info.attach("actual-station-before-ordinary-poll",{body:JSON.stringify({before,pause,board,detail}),contentType:"application/json"});
    const close=dialog.getByRole("button",{name:"Close dialog",exact:true});await expect(close).toBeFocused();
    const validated=page.waitForResponse(reply=>new URL(reply.url()).pathname===stationRoot+"/context"&&reply.status()===200,{timeout:15_000});
    const next=page.waitForResponse(reply=>new URL(reply.url()).pathname===stationRoot&&reply.status()===200,{timeout:15_000});
    const polled=stationBoardEnvelopeSchema.parse(await (await next).json());await info.attach("actual-station-ordinary-timer-reply",{body:JSON.stringify(polled),contentType:"application/json"});expect(polled.contextId).toBe(board.contextId);expect(polled.query).toEqual(board.query);
    const currentContext=stationReadContextSchema.parse(await (await validated).json());expect(currentContext.contextId).toBe(polled.contextId);
    await expect(dialog).toBeVisible();await expect(dialog).toContainText(native.id);await expect(close).toBeFocused();
    const after=await observe();expect(after.cursor).toEqual(before.cursor);
    await info.attach("actual-rolling-station-ordinary-poll-detail",{body:JSON.stringify({before,after,pause,board,detail,polled,currentContext,boards}),contentType:"application/json"});
    await dialog.screenshot({path:info.outputPath("rolling-station-retained-detail.png")});
    await page.keyboard.press("Escape");
    await page.evaluate(()=>{Reflect.get(window,"__ltmStationPoll").held=true;});
    const oldBoard=await holdSourceReply(page,stationRoot+"?*",info);
    try {
      await page.getByRole("button",{name:"Refresh board",exact:true}).click();const captured=await oldBoard.started;expect(captured.status).toBe(200);
      const date=page.getByLabel("Station date",{exact:true});await date.fill("2026-10-05");
      const newerReply=page.waitForResponse(reply=>new URL(reply.url()).pathname===stationRoot&&new URL(reply.url()).searchParams.get("date")==="2026-10-05");
      await page.getByRole("button",{name:"Get flights",exact:true}).click();const newerResponse=await newerReply;expect(newerResponse.status()).toBe(200);const newerBoard=stationBoardEnvelopeSchema.parse(await newerResponse.json());
      const localDate=(instant:string)=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(instant));
      const expected=after.state.flights.filter(flight=>flight.arrivalStation==="BOS"&&localDate(flight.scheduledArrival)==="2026-10-05");expect(expected.length).toBeGreaterThan(0);expect(newerBoard.collection.complete).toBe(true);
      expect(newerBoard.rows.map(row=>row.reference.externalId).sort()).toEqual(expected.map(row=>row.id).sort());
      await expect.poll(()=>captured.request.failure()?.errorText??null).toBe("net::ERR_ABORTED");
      await expect(page.getByRole("region",{name:"Station source context",exact:true})).toContainText("Scheduled station date 2026-10-05");
      await date.fill("2026-10-06");await expect(date).toBeFocused();oldBoard.release();
      await expect(date).toHaveValue("2026-10-06");await expect(date).toBeFocused();await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByRole("region",{name:"Station source context",exact:true})).toContainText("Scheduled station date 2026-10-05");
      await info.attach("actual-station-newer-submitted-query-and-retired-old-board",{body:JSON.stringify({captured:{status:captured.status,body:captured.payload,failure:captured.request.failure()},newerBoard,expected}),contentType:"application/json"});
      await expect(page.getByRole("button",{name:"Refresh board",exact:true})).toBeEnabled();
      const exact=newerBoard.rows[0]!, nativeFlight=after.state.flights.find(flight=>flight.id===exact.reference.externalId)!;
      const label=exact.flight.displayFlight??String(exact.flight.operatingCarrier)+String(exact.flight.operatingFlightNumber);
      const button=page.getByRole("table",{name:"Arrivals",exact:true}).getByRole("row").filter({has:page.getByRole("button",{name:label,exact:true})}).filter({hasText:nativeFlight.originDate}).getByRole("button",{name:label,exact:true});
      const heldDetail=await holdSourceReply(page,stationRoot+"/flights/"+exact.reference.recordId+"?*",info);
      try {
        await button.click();const admitted=await heldDetail.started;expect(admitted.status).toBe(200);const oldDetail=stationFlightDetailSchema.parse(admitted.payload);expect(oldDetail.movement.reference).toEqual(exact.reference);
        const dispatchCut=boardDispatches;
        const current=await observe(), flight=current.state.flights.find(row=>row.id===nativeFlight.id)!;
        const envelope=commandEnvelopeSchema.parse({operationId:randomUUID(),workstationId:workstation.workstationId,command:"delayFlight",payload:{flightLegId:flight.id,delayMinutes:15},expected:{flightRevision:flight.revision}});
        const changedReply=await source.request.post(nativeRoot+"/commands",{headers,data:envelope});expect(changedReply.status()).toBe(200);const receipt=receiptSchema.parse(await changedReply.json());expect(receipt.outcome.status).toBe("committed");
        const changed=await observe(), updated=changed.state.flights.find(row=>row.id===flight.id)!;expect(updated.scheduledArrival).toBe(flight.scheduledArrival);expect(Date.parse(updated.estimatedArrival)-Date.parse(flight.estimatedArrival)).toBe(15*60_000);
        await expect.poll(async()=>await page.evaluate(()=>Reflect.get(window,"__ltmStationPoll").suppressed)).toBeGreaterThan(0);
        const validatedDetail=page.waitForResponse(reply=>new URL(reply.url()).pathname===stationRoot+"/context"&&reply.status()===200);heldDetail.release();const sameContext=stationReadContextSchema.parse(await (await validatedDetail).json());expect(sameContext.contextId).toBe(oldDetail.contextId);
        expect(boardDispatches).toBe(dispatchCut);const selectedDetail=page.getByRole("dialog",{name:label+" · Flight details",exact:true});await expect(selectedDetail).toBeVisible();await expect(selectedDetail.getByRole("button",{name:"Close dialog",exact:true})).toBeFocused();await expect(date).toHaveValue("2026-10-06");
        const freshReply=await page.request.get(stationRoot+"/flights/"+exact.reference.recordId+"?"+new URLSearchParams({station:"BOS",namespace:exact.reference.namespace,contextId:oldDetail.contextId,runId:selected.runId}));expect(freshReply.status()).toBe(200);const currentDetail=stationFlightDetailSchema.parse(await freshReply.json());expect(currentDetail.movement.movement.estimated).toBe(updated.estimatedArrival);
        const resumedContext=page.waitForResponse(reply=>new URL(reply.url()).pathname===stationRoot+"/context"&&reply.status()===200);
        const changedBoard=page.waitForResponse(async reply=>new URL(reply.url()).pathname===stationRoot&&reply.status()===200&&stationBoardEnvelopeSchema.parse(await reply.json()).rows.some(row=>row.reference.externalId===updated.id&&row.movement.estimated===updated.estimatedArrival));
        await page.evaluate(()=>{Reflect.get(window,"__ltmStationPoll").held=false;});const recovered=stationBoardEnvelopeSchema.parse(await (await changedBoard).json());await resumedContext;expect(recovered.contextId).toBe(oldDetail.contextId);expect(recovered.query.date).toBe("2026-10-05");
        const currentRow=recovered.rows.find(row=>row.reference.externalId===flight.id)!;expect(currentRow.movement).toMatchObject({scheduled:updated.scheduledArrival,estimated:updated.estimatedArrival,gate:updated.arrivalGate??null});
        const estimated=selectedDetail.getByText("Estimated gate",{exact:true}).locator("..").locator("dd"), expectedTime=new Intl.DateTimeFormat("en-GB",{timeZone:"America/New_York",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(updated.estimatedArrival));
        await info.attach("actual-station-same-binding-movement-change-before-mounted-detail-reconciliation",{body:JSON.stringify({oldDetail,sameContext,envelope,receipt,changed,updated,dispatchCut,boardDispatches,recovered,currentDetail,mountedEstimated:await estimated.innerText(),expectedTime,timer:await page.evaluate(()=>Reflect.get(window,"__ltmStationPoll"))}),contentType:"application/json"});
        await expect(estimated).toContainText(expectedTime);await expect(selectedDetail.getByRole("button",{name:"Close dialog",exact:true})).toBeFocused();expect(currentDetail.movement).toEqual(currentRow);expect(currentDetail.movement.workflows).toEqual({gate:false,lobby:false});
        const originalReply=await source.request.get(root+"/originals/runs/"+selected.runId+"/operations/"+receipt.operationId);expect(originalReply.status()).toBe(200);const original=originalRunResultSchema.parse(await originalReply.json());expect(original.envelope).toEqual(envelope);expect(original.receipt).toEqual(receipt);expect(changed.state.audit.filter(row=>row.operationId===receipt.operationId)).toHaveLength(1);
        await info.attach("actual-station-held-dated-detail-current-movement-reconciliation",{body:JSON.stringify({oldDetail,envelope,receipt,changed,updated,sameContext,dispatchCut,boardDispatches,recovered,currentDetail,original,mountedEstimated:await estimated.innerText(),selectedCloseFocused:await selectedDetail.getByRole("button",{name:"Close dialog",exact:true}).evaluate(element=>element===document.activeElement),timer:await page.evaluate(()=>Reflect.get(window,"__ltmStationPoll"))}),contentType:"application/json"});
        await page.getByRole("dialog").screenshot({path:info.outputPath("rolling-station-current-dated-recovery.png")});
        await page.keyboard.press("Escape");await expect(page.getByRole("dialog")).toHaveCount(0);await expect(page.getByRole("button",{name:"Refresh board",exact:true})).toBeEnabled();
        await page.evaluate(()=>{Reflect.get(window,"__ltmStationPoll").held=true;});
        const pendingOpening=await holdSourceReply(page,stationRoot+"/flights/"+exact.reference.recordId+"?*",info);
        try {
          await button.click();const pending=await pendingOpening.started;expect(pending.status).toBe(200);expect(stationFlightDetailSchema.parse(pending.payload)).toEqual(currentDetail);
          await date.fill("2026-10-08");await expect(date).toBeFocused();pendingOpening.release();
          // Wait for actual cancellation or an actual stale opening, rather
          // than asserting absence before the released callback can settle.
          await expect.poll(async()=>pending.request.failure()?.errorText==="net::ERR_ABORTED"||await page.getByRole("dialog").count()>0).toBe(true);
          await info.attach("actual-station-pending-opening-after-newer-date-edit",{body:JSON.stringify({admitted:pending.payload,status:pending.status,requestFailure:pending.request.failure(),draft:await date.inputValue(),dateFocused:await date.evaluate(element=>element===document.activeElement),dialogs:await page.getByRole("dialog").allTextContents()}),contentType:"application/json"});
          await expect(page.getByRole("dialog")).toHaveCount(0);await expect(date).toHaveValue("2026-10-08");await expect(date).toBeFocused();expect(pending.request.failure()?.errorText).toBe("net::ERR_ABORTED");
          const deliberate=page.waitForResponse(reply=>new URL(reply.url()).pathname===stationRoot+"/flights/"+exact.reference.recordId&&reply.status()===200);await button.click();const reopened=stationFlightDetailSchema.parse(await(await deliberate).json());expect(reopened).toEqual(currentDetail);await expect(selectedDetail).toBeVisible();await expect(selectedDetail.getByRole("button",{name:"Close dialog",exact:true})).toBeFocused();await expect(date).toHaveValue("2026-10-08");
          await info.attach("actual-station-deliberate-current-opening-after-draft-retires-old-intent",{body:JSON.stringify({old:pending.payload,requestFailure:pending.request.failure(),reopened,draft:await date.inputValue(),selectedCloseFocused:await selectedDetail.getByRole("button",{name:"Close dialog",exact:true}).evaluate(element=>element===document.activeElement)}),contentType:"application/json"});
        } finally {pendingOpening.release();await page.evaluate(()=>{Reflect.get(window,"__ltmStationPoll").held=false;});}

      } finally {heldDetail.release();}
    } finally {oldBoard.release();await page.evaluate(()=>{Reflect.get(window,"__ltmStationPoll").held=false;});}

  } finally {await sourceContext.close();}
});


test("rolling LTM Station keeps an authorized later-page selection through an ordinary first-page poll", async ({page},info) => {
  test.setTimeout(90_000);
  const fixture=JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!,"utf8")),workspace=fixture.ltm.resources.workspaces.operations;
  const identity=await login(page,"ltm.facilitator"),headers={Origin:new URL(page.url()).origin,"X-CSRF-Token":identity.csrfToken};
  const selected=environmentSelectionSchema.parse(await(await page.request.post(root+"/environments/"+workspace.environmentId+"/select",{headers,data:{}})).json()),nativeRoot=root+"/runs/"+selected.runId;
  const registered=await page.request.post(nativeRoot+"/workstations",{headers,data:{mode:"lobby",station:"JFK"}});expect(registered.status()).toBe(201);const workstation=await registered.json();
  const paused=await page.request.post(nativeRoot+"/commands",{headers,data:{operationId:randomUUID(),workstationId:workstation.workstationId,command:"pause",payload:{},expected:{}}});expect(paused.status()).toBe(200);const pause=receiptSchema.parse(await paused.json());expect(pause.outcome.status).toBe("committed");
  const native=snapshotSchema.parse(await(await page.request.get(nativeRoot+"/snapshot")).json()),stationRoot="/api/v1/app/workspaces/"+workspace.workspaceId+"/station-board";
  const localDate=(instant:string)=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(instant));
  const expected=native.state.flights.flatMap(flight=>[...(flight.departureStation==="JFK"&&localDate(flight.scheduledDeparture)==="2026-10-05"?[{id:flight.id,direction:"departures"}]:[]),...(flight.arrivalStation==="JFK"&&localDate(flight.scheduledArrival)==="2026-10-05"?[{id:flight.id,direction:"arrivals"}]:[])]);expect(expected.length).toBeGreaterThan(5);
  await page.goto("/app/workspaces/"+workspace.workspaceId+"/station-board?runId="+selected.runId);await chooseOwned(page,"Station","JFK");await chooseOwned(page,"Direction","Both");await chooseOwned(page,"Page size","5 flights");await page.getByLabel("Station date",{exact:true}).fill("2026-10-05");
  const firstReply=page.waitForResponse(reply=>new URL(reply.url()).pathname===stationRoot&&new URL(reply.url()).searchParams.get("limit")==="5"&&new URL(reply.url()).searchParams.get("date")==="2026-10-05"&&!new URL(reply.url()).searchParams.has("cursor"));await page.getByRole("button",{name:"Get flights",exact:true}).click();const first=stationBoardEnvelopeSchema.parse(await(await firstReply).json());expect(first.collection.complete).toBe(false);expect(first.rows).toHaveLength(5);expect(first.collection.total).toBe(expected.length);
  await expect(page.getByRole("button",{name:"Load more flights",exact:true})).toBeEnabled();const nextReply=page.waitForResponse(reply=>new URL(reply.url()).pathname===stationRoot&&new URL(reply.url()).searchParams.has("cursor"));await page.getByRole("button",{name:"Load more flights",exact:true}).click();const next=stationBoardEnvelopeSchema.parse(await(await nextReply).json());expect(next.contextId).toBe(first.contextId);expect(next.rows.length).toBeGreaterThan(0);
  const qualified=(id:string)=>createHash("sha256").update(JSON.stringify([fixture.ltm.resources.tenantId,"synthetic:"+selected.runId,"flightLeg",id])).digest("hex").slice(0,32),allRows=[...first.rows,...next.rows];expect(next.collection.complete).toBe(true);expect(allRows.map(row=>({id:row.reference.externalId,direction:row.direction})).sort((a,b)=>(a.id+a.direction).localeCompare(b.id+b.direction))).toEqual([...expected].sort((a,b)=>(a.id+a.direction).localeCompare(b.id+b.direction)));
  for(const movement of allRows){const current=native.state.flights.find(flight=>flight.id===movement.reference.externalId)!;expect(movement.reference.recordId).toBe(qualified(current.id));expect(movement.reference.namespace).toBe("synthetic:"+selected.runId);expect(movement.reference.runId).toBe(selected.runId);expect(movement.reference.workspaceId).toBe(workspace.workspaceId);expect(movement.source.revision).toBe(current.revision);expect(movement.flight).toEqual({operatingCarrier:current.operatingCarrier,operatingFlightNumber:current.flightNumber,displayFlight:current.displayFlight??null,originDate:current.originDate,departureStation:current.departureStation,arrivalStation:current.arrivalStation,aircraftId:current.aircraftId});const departing=movement.direction==="departures",scheduled=departing?current.scheduledDeparture:current.scheduledArrival,estimated=departing?current.estimatedDeparture:current.estimatedArrival;expect(movement.movement.scheduled).toBe(scheduled);expect(movement.movement.estimated).toBe(estimated);expect(movement.movement.scheduleDate).toBe("2026-10-05");expect(movement.movement.local).toEqual({date:localDate(scheduled),time:new Intl.DateTimeFormat("en-GB",{timeZone:"America/New_York",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(scheduled)),offset:new Intl.DateTimeFormat("en",{timeZone:"America/New_York",timeZoneName:"shortOffset"}).formatToParts(new Date(scheduled)).find(part=>part.type==="timeZoneName")!.value});expect(movement.movement.gate).toBe((departing?current.gate:current.arrivalGate)??null);}
  const row=next.rows[0]!,flight=native.state.flights.find(flight=>flight.id===row.reference.externalId)!;expect(first.rows.some(prior=>prior.reference.externalId===flight.id&&prior.direction===row.direction)).toBe(false);expect(expected).toContainEqual({id:flight.id,direction:row.direction});
  const label=row.flight.displayFlight??String(row.flight.operatingCarrier)+String(row.flight.operatingFlightNumber),table=page.getByRole("table",{name:row.direction==="arrivals"?"Arrivals":"Departures",exact:true});
  const detailReply=page.waitForResponse(reply=>new URL(reply.url()).pathname===stationRoot+"/flights/"+row.reference.recordId);await table.getByRole("row").filter({has:page.getByRole("button",{name:label,exact:true})}).filter({hasText:flight.originDate}).getByRole("button",{name:label,exact:true}).click();const detail=stationFlightDetailSchema.parse(await(await detailReply).json()),dialog=page.getByRole("dialog",{name:label+" · Flight details",exact:true}),close=dialog.getByRole("button",{name:"Close dialog",exact:true});await expect(dialog).toContainText(flight.id);await expect(close).toBeFocused();
  await info.attach("actual-station-later-page-before-ordinary-poll",{body:JSON.stringify({native,pause,expected,first,next,row,detail}),contentType:"application/json"});
  const contextReply=page.waitForResponse(reply=>new URL(reply.url()).pathname===stationRoot+"/context"&&reply.status()===200,{timeout:15_000}),pollReply=page.waitForResponse(reply=>new URL(reply.url()).pathname===stationRoot&&!new URL(reply.url()).searchParams.has("cursor")&&reply.status()===200,{timeout:15_000});const polled=stationBoardEnvelopeSchema.parse(await(await pollReply).json()),context=stationReadContextSchema.parse(await(await contextReply).json());expect(polled.query).toEqual(first.query);expect(polled.contextId).toBe(first.contextId);expect(polled.collection.complete).toBe(false);expect(polled.rows.some(prior=>prior.reference.externalId===flight.id&&prior.direction===row.direction)).toBe(false);expect(context.contextId).toBe(first.contextId);
  const currentReply=await page.request.get(stationRoot+"/flights/"+row.reference.recordId+"?"+new URLSearchParams({station:"JFK",namespace:row.reference.namespace,contextId:first.contextId,runId:selected.runId}));expect(currentReply.status()).toBe(200);const current=stationFlightDetailSchema.parse(await currentReply.json());expect(current).toEqual(detail);
  await info.attach("actual-station-first-page-poll-omits-authorized-selection",{body:JSON.stringify({polled,context,row,detail,current}),contentType:"application/json"});await expect(dialog).toBeVisible();await expect(dialog).toContainText(flight.id);await expect(close).toBeFocused();
  await info.attach("actual-station-later-page-selection-retained",{body:JSON.stringify({native,pause,expected,first,next,polled,context,row,detail,current,selectedCloseFocused:await close.evaluate(element=>element===document.activeElement)}),contentType:"application/json"});await dialog.screenshot({path:info.outputPath("rolling-station-later-page-retained-detail.png")});
  await close.click();await expect(dialog).toHaveCount(0);
  const overnight=native.state.flights.find(flight=>flight.flightNumber==="611"&&flight.originDate==="2026-10-04")!;expect(overnight).toBeDefined();expect(localDate(overnight.scheduledDeparture)).toBe("2026-10-04");expect(localDate(overnight.scheduledArrival)).toBe("2026-10-05");
  async function calendar(station:string,date:string,direction:"departures"|"arrivals") {const response=await page.request.get(stationRoot+"?"+new URLSearchParams({runId:selected.runId,station,date,direction,limit:"100"}));expect(response.status()).toBe(200);const board=stationBoardEnvelopeSchema.parse(await response.json());expect(board.collection.complete).toBe(true);return board;}
  const originBefore=await calendar("ATL","2026-10-04","departures"),destinationBefore=await calendar("JFK","2026-10-05","arrivals"),originRow=originBefore.rows.find(row=>row.reference.externalId===overnight.id)!,destinationRow=destinationBefore.rows.find(row=>row.reference.externalId===overnight.id)!;expect(originRow.reference.recordId).toBe(qualified(overnight.id));expect(destinationRow.reference.recordId).toBe(qualified(overnight.id));expect(originRow.movement.scheduleDate).toBe("2026-10-04");expect(destinationRow.movement.scheduleDate).toBe("2026-10-05");
  const rampStation=await page.request.post(nativeRoot+"/workstations",{headers,data:{mode:"lobby",station:"ATL"}});expect(rampStation.status()).toBe(201);const exactEnvelope={operationId:randomUUID(),workstationId:(await rampStation.json()).workstationId,command:"delayFlight",payload:{flightLegId:overnight.id,delayMinutes:60},expected:{flightRevision:overnight.revision}};const delayed=await page.request.post(nativeRoot+"/commands",{headers,data:exactEnvelope});expect(delayed.status()).toBe(200);const receipt=receiptSchema.parse(await delayed.json());expect(receipt.outcome.status).toBe("committed");const after=snapshotSchema.parse(await(await page.request.get(nativeRoot+"/snapshot")).json()),updated=after.state.flights.find(flight=>flight.id===overnight.id)!;expect(updated.scheduledDeparture).toBe(overnight.scheduledDeparture);expect(updated.scheduledArrival).toBe(overnight.scheduledArrival);expect(Date.parse(updated.estimatedDeparture)-Date.parse(overnight.estimatedDeparture)).toBe(3600000);expect(Date.parse(updated.estimatedArrival)-Date.parse(overnight.estimatedArrival)).toBe(3600000);expect(localDate(updated.estimatedDeparture)).toBe("2026-10-05");expect(after.state.passengerLegs).toEqual(native.state.passengerLegs);expect(after.state.bags).toEqual(native.state.bags);
  const originAfter=await calendar("ATL","2026-10-04","departures"),originNext=await calendar("ATL","2026-10-05","departures"),destinationAfter=await calendar("JFK","2026-10-05","arrivals"),actualOrigin=originAfter.rows.find(row=>row.reference.externalId===overnight.id)!,actualDestination=destinationAfter.rows.find(row=>row.reference.externalId===overnight.id)!;expect(actualOrigin.movement.scheduleDate).toBe("2026-10-04");expect(actualOrigin.movement.scheduled).toBe(overnight.scheduledDeparture);expect(actualOrigin.movement.estimated).toBe(updated.estimatedDeparture);expect(originNext.rows.some(row=>row.reference.externalId===overnight.id)).toBe(false);expect(actualDestination.movement.scheduleDate).toBe("2026-10-05");expect(actualDestination.movement.scheduled).toBe(overnight.scheduledArrival);expect(actualDestination.movement.estimated).toBe(updated.estimatedArrival);expect(actualOrigin.reference.recordId).toBe(actualDestination.reference.recordId);expect(actualOrigin.source.revision).toBe(updated.revision);expect(actualDestination.source.revision).toBe(updated.revision);
  const freshBoard=page.waitForResponse(async reply=>new URL(reply.url()).pathname===stationRoot&&reply.status()===200&&!new URL(reply.url()).searchParams.has("cursor")&&stationBoardEnvelopeSchema.parse(await reply.json()).rows.some(row=>row.reference.externalId===overnight.id&&row.movement.estimated===updated.estimatedArrival),{timeout:15_000});const actualPolled=stationBoardEnvelopeSchema.parse(await(await freshBoard).json());const label611=overnight.displayFlight!,arrivals=page.getByRole("table",{name:"Arrivals",exact:true}),opening=page.waitForResponse(reply=>new URL(reply.url()).pathname===stationRoot+"/flights/"+qualified(overnight.id)&&reply.status()===200);await arrivals.getByRole("button",{name:label611,exact:true}).click();const mountedOriginal=stationFlightDetailSchema.parse(await(await opening).json()),overnightDialog=page.getByRole("dialog",{name:label611+" · Flight details",exact:true}),estimatedText=overnightDialog.getByText("Estimated gate",{exact:true}).locator("..").locator("dd"),expectedEstimate=new Intl.DateTimeFormat("en-GB",{timeZone:"America/New_York",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(updated.estimatedArrival));await expect(overnightDialog).toContainText(overnight.id);await expect(estimatedText).toContainText(expectedEstimate);await expect(overnightDialog.getByRole("button",{name:"Close dialog",exact:true})).toBeFocused();expect(mountedOriginal.movement).toEqual(actualDestination);const originalReply=await page.request.get(root+"/originals/runs/"+selected.runId+"/operations/"+receipt.operationId);expect(originalReply.status()).toBe(200);const original=originalRunResultSchema.parse(await originalReply.json());expect(original.receipt).toEqual(receipt);expect(original.envelope).toEqual(exactEnvelope);expect(after.state.audit.filter(row=>row.operationId===receipt.operationId)).toHaveLength(1);
  await info.attach("actual-LTM611-local-midnight-delay-keeps-origin-and-destination-calendar-placement",{body:JSON.stringify({native,allRows,expected,overnight,originBefore,destinationBefore,exactEnvelope,receipt,after,updated,originAfter,originNext,destinationAfter,actualPolled,mountedOriginal,original,expectedEstimate,mountedEstimated:await estimatedText.innerText(),selectedCloseFocused:await overnightDialog.getByRole("button",{name:"Close dialog",exact:true}).evaluate(element=>element===document.activeElement)}),contentType:"application/json"});await overnightDialog.screenshot({path:info.outputPath("rolling-LTM611-local-midnight-current-arrival-detail.png")});
});


test("rolling LTM Station rejects held exact detail after a public grant ABA while independently permitted current views recover", async ({page,browser},info) => {
  test.setTimeout(120_000);
  const fixture=JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!,"utf8")),workspace=fixture.ltm.resources.workspaces.operations,control=fixture.administrationAgent;
  const sourceContext=await browser.newContext(),adminContext=await browser.newContext();let held:Awaited<ReturnType<typeof holdSourceReply>>|undefined;
  try {
    const source=await sourceContext.newPage(),sourceIdentity=await login(source,"ltm.facilitator"),sourceHeaders={Origin:new URL(source.url()).origin,"X-CSRF-Token":sourceIdentity.csrfToken};
    const selected=environmentSelectionSchema.parse(await(await source.request.post(root+"/environments/"+workspace.environmentId+"/select",{headers:sourceHeaders,data:{}})).json()),nativeRoot=root+"/runs/"+selected.runId;
    const registered=await source.request.post(nativeRoot+"/workstations",{headers:sourceHeaders,data:{mode:"lobby",station:"JFK"}});expect(registered.status()).toBe(201);const workstation=await registered.json();
    const pauseReply=await source.request.post(nativeRoot+"/commands",{headers:sourceHeaders,data:{operationId:randomUUID(),workstationId:workstation.workstationId,command:"pause",payload:{},expected:{}}});expect(pauseReply.status()).toBe(200);const pause=receiptSchema.parse(await pauseReply.json());expect(pause.outcome.status).toBe("committed");
    const before=snapshotSchema.parse(await(await source.request.get(nativeRoot+"/snapshot")).json()),flight=before.state.flights.find(row=>row.flightNumber==="102"&&row.originDate==="2026-10-04")!;expect(flight).toBeDefined();
    await page.addInitScript(()=>{const barrier={held:true,suppressed:0},interval=window.setInterval.bind(window);Reflect.set(window,"__ltmStationAuthorityPoll",barrier);Reflect.set(window,"setInterval",(handler:TimerHandler,timeout?:number,...args:unknown[])=>timeout===4000&&typeof handler==="function"?interval(()=>{if(barrier.held){barrier.suppressed++;return;}handler(...args);},timeout):interval(handler,timeout,...args));});
    const observer=await login(page,"ltm.observer"),stationRoot="/api/v1/app/workspaces/"+workspace.workspaceId+"/station-board";let boardDispatches=0;page.on("request",request=>{if(new URL(request.url()).pathname===stationRoot)boardDispatches++;});
    await page.goto("/app/workspaces/"+workspace.workspaceId+"/station-board?runId="+selected.runId);await chooseOwned(page,"Station","BOS");await chooseOwned(page,"Direction","Arrivals");await page.getByLabel("Station date",{exact:true}).fill("2026-10-04");
    const loaded=page.waitForResponse(reply=>new URL(reply.url()).pathname===stationRoot&&new URL(reply.url()).searchParams.get("date")==="2026-10-04"&&new URL(reply.url()).searchParams.get("direction")==="arrivals");await page.getByRole("button",{name:"Get flights",exact:true}).click();const boardReply=await loaded,board=stationBoardEnvelopeSchema.parse(await boardReply.json()),row=board.rows.find(row=>row.reference.externalId===flight.id)!;expect(row).toBeDefined();await expect(page.getByRole("button",{name:"Refresh board",exact:true})).toBeEnabled();
    held=await holdSourceReply(page,stationRoot+"/flights/"+row.reference.recordId+"?*",info);await page.getByRole("table",{name:"Arrivals",exact:true}).getByRole("button",{name:"LTM102",exact:true}).click();const admitted=await held.started;expect(admitted.status).toBe(200);const oldDetail=stationFlightDetailSchema.parse(admitted.payload);expect(oldDetail.movement.reference).toEqual(row.reference);const dispatchCut=boardDispatches;
    const admin=await adminContext.newPage(),administrator=await login(admin,"ltm.administrator"),adminHeaders={Origin:new URL(admin.url()).origin,"X-CSRF-Token":administrator.csrfToken},administration:unknown[]=[];
    async function approvedGrant(intent:unknown) {
      expect((await admin.request.post(control.controlOrigin+"/proposal",{headers:{Authorization:"Bearer "+control.controlToken},data:{intents:[intent]}})).status()).toBe(204);
      const planned=await admin.request.post(root+"/platform/agent-tasks",{headers:adminHeaders,data:{requestId:randomUUID(),installationId:control.installationId,goal:"Apply this exact invocation-owned Station observer grant transition."}});expect(planned.status(),await planned.text()).toBe(201);const task=await planned.json();expect(task.status).toBe("awaiting-approval");
      const approval=await admin.request.post(root+"/platform/agent-tasks/"+task.id+"/approve",{headers:adminHeaders,data:{requestId:randomUUID(),expectedRevision:task.revision,planDigest:task.planDigest}});expect(approval.status()).toBe(200);const approved=await approval.json();
      const execution=await admin.request.post(root+"/platform/agent-tasks/"+task.id+"/execute",{headers:adminHeaders,data:{expectedRevision:approved.revision,planDigest:task.planDigest,secrets:[]}});expect(execution.status()).toBe(200);const executed=await execution.json();let final:typeof task;
      await expect.poll(async()=>{const read=await admin.request.get(root+"/platform/agent-tasks/"+task.id);expect(read.status()).toBe(200);final=await read.json();return final.status;},{timeout:30_000}).toBe("completed");administration.push({intent,task,approved,executed,final});
    }
    await approvedGrant({kind:"withdraw-grant",workspace:workspace.workspaceId,account:"ltm.observer"});const denied=await page.request.get(boardReply.url());expect(denied.status()).toBe(403);const denial=await denied.json();expect(denial).not.toHaveProperty("rows");
    const independentlyAllowed=await source.request.get(boardReply.url());expect(independentlyAllowed.status()).toBe(200);const ownBoard=stationBoardEnvelopeSchema.parse(await independentlyAllowed.json());expect(ownBoard.rows.find(row=>row.reference.externalId===flight.id)?.movement).toMatchObject({scheduled:flight.scheduledArrival,estimated:flight.estimatedArrival,actual:flight.actualArrival??null,gate:flight.arrivalGate??null});
    await approvedGrant({kind:"assign-grant",workspace:workspace.workspaceId,account:"ltm.observer",role:"observer",airlines:["LTM"],stations:["BOS"]});const restoredReply=await page.request.get(boardReply.url());expect(restoredReply.status()).toBe(200);const restored=stationBoardEnvelopeSchema.parse(await restoredReply.json());expect(restored.contextId).not.toBe(board.contextId);expect(restored.runId).toBe(selected.runId);expect(restored.rows.find(row=>row.reference.externalId===flight.id)?.flight).toEqual(row.flight);
    await expect.poll(async()=>await page.evaluate(()=>Reflect.get(window,"__ltmStationAuthorityPoll").suppressed)).toBeGreaterThan(0);expect(boardDispatches).toBe(dispatchCut);
    const lateContext=page.waitForResponse(reply=>new URL(reply.url()).pathname===stationRoot+"/context"&&reply.status()===409);held.release();const late=await lateContext,lateBody=await late.json();expect(new URL(late.url()).searchParams.get("contextId")).toBe(oldDetail.contextId);expect(lateBody.error.code).toBe("VIEW_SCOPE_CHANGED");expect(boardDispatches).toBe(dispatchCut);await expect(page.getByRole("dialog")).toHaveCount(0);await expect(page.getByText(flight.id,{exact:true})).toHaveCount(0);
    await info.attach("actual-station-current-grant-cut-before-deliberate-recovery",{body:JSON.stringify({observer:observer.identity,selected,before,pause,board,oldDetail,administration,deniedStatus:denied.status(),denial,ownBoard,restored,dispatchCut,actualBoardDispatches:boardDispatches,late:{status:late.status(),url:late.url(),body:lateBody}}),contentType:"application/json"});
    const recoveredReply=page.waitForResponse(reply=>new URL(reply.url()).pathname===stationRoot&&reply.status()===200);await page.getByRole("button",{name:"Refresh board",exact:true}).click();const recovered=stationBoardEnvelopeSchema.parse(await(await recoveredReply).json());expect(recovered.contextId).toBe(restored.contextId);expect(recovered.query).toEqual(board.query);await expect(page.getByRole("button",{name:"Refresh board",exact:true})).toBeEnabled();const date=page.getByLabel("Station date",{exact:true});await date.fill("2026-10-06");await expect(date).toHaveValue("2026-10-06");await expect(date).toBeFocused();
    const ownRow=recovered.rows.find(row=>row.reference.externalId===flight.id)!;const ownDetailReply=page.waitForResponse(reply=>new URL(reply.url()).pathname===stationRoot+"/flights/"+ownRow.reference.recordId&&reply.status()===200);await page.getByRole("table",{name:"Arrivals",exact:true}).getByRole("button",{name:"LTM102",exact:true}).click();const ownDetail=stationFlightDetailSchema.parse(await(await ownDetailReply).json());expect(ownDetail.contextId).toBe(restored.contextId);expect(ownDetail.movement.movement).toEqual(oldDetail.movement.movement);const dialog=page.getByRole("dialog",{name:"LTM102 · Flight details",exact:true});await expect(dialog).toContainText(flight.id);await expect(dialog.getByRole("button",{name:"Close dialog",exact:true})).toBeFocused();
    const after=snapshotSchema.parse(await(await source.request.get(nativeRoot+"/snapshot")).json());expect(after.cursor).toEqual(before.cursor);expect(after.state.passengerLegs).toEqual(before.state.passengerLegs);
    await info.attach("actual-station-grant-ABA-held-detail-following-context-cut-and-own-positives",{body:JSON.stringify({observer:observer.identity,selected,before,after,pause,board,oldDetail,administration,deniedStatus:denied.status(),denial,ownBoard,restored,dispatchCut,boardDispatchesAtCut:dispatchCut,late:{status:late.status(),url:late.url(),body:lateBody},recovered,ownDetail,timer:await page.evaluate(()=>Reflect.get(window,"__ltmStationAuthorityPoll"))}),contentType:"application/json"});await dialog.screenshot({path:info.outputPath("rolling-station-current-grant-after-ABA.png")});
  } finally {held?.release();if(!page.isClosed())await page.evaluate(()=>{const barrier=Reflect.get(window,"__ltmStationAuthorityPoll");if(barrier)barrier.held=false;});await sourceContext.close();await adminContext.close();}
});


test("rolling LTM Fields recovers an actual expired continuation without overwriting a newer current-page draft",async({page,browser},info)=>{
  test.setTimeout(120_000);
  const fixture=JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!,"utf8")),workspace=fixture.ltm.resources.workspaces.operations,identity=await login(page,"ltm.facilitator"),headers={Origin:new URL(page.url()).origin,"X-CSRF-Token":identity.csrfToken};
  const selected=environmentSelectionSchema.parse(await(await page.request.post(root+"/environments/"+workspace.environmentId+"/select",{headers,data:{}})).json()),nativeRoot=root+"/runs/"+selected.runId;
  const registered=await page.request.post(nativeRoot+"/workstations",{headers,data:{mode:"lobby",station:"JFK"}});expect(registered.status()).toBe(201);const workstation=await registered.json();
  const pausedReply=await page.request.post(nativeRoot+"/commands",{headers,data:{operationId:randomUUID(),workstationId:workstation.workstationId,command:"pause",payload:{},expected:{}}});expect(pausedReply.status()).toBe(200);const pause=receiptSchema.parse(await pausedReply.json());expect(pause.outcome.status).toBe("committed");
  const fieldsRoot=root+"/platform/workspaces/"+workspace.workspaceId+"/customer-schema",namespace="synthetic:"+selected.runId,params=new URLSearchParams({namespace,runId:selected.runId}),adminContext=await browser.newContext();let held:Awaited<ReturnType<typeof holdSourceReply>>|undefined;
  try{
    const admin=await adminContext.newPage(),administrator=await login(admin,"ltm.administrator"),adminHeaders={Origin:new URL(admin.url()).origin,"X-CSRF-Token":administrator.csrfToken};const grantReply=await admin.request.post(fieldsRoot+"/grants?namespace=synthetic:catalog",{headers:adminHeaders,data:{actorId:identity.identity.actorId,permissions:["schema.preview"],airlines:["LTM"],stations:["JFK","BOS","ORD","ATL"]}});expect(grantReply.status()).toBe(201);const grant=await grantReply.json();
    const initial=snapshotSchema.parse(await(await page.request.get(nativeRoot+"/snapshot")).json()),preset=initial.run.preset.split("-").map(word=>word[0]!.toUpperCase()+word.slice(1)).join(" ");await page.goto("/app/workspaces/"+workspace.workspaceId+"/customer-fields");await chooseOwned(page,"Fields operating run",preset+" · "+selected.runId.slice(0,8)+" · Active");await chooseOwned(page,"Operational source installation",namespace+" · synthetic");
    const firstReply=page.waitForResponse(reply=>new URL(reply.url()).pathname===fieldsRoot+"/query"&&reply.request().method()==="POST"&&reply.request().postDataJSON().kind==="flightLeg"&&!reply.request().postDataJSON().cursor&&reply.status()===200);await chooseOwned(page,"Operational record type","Flight leg");const firstResponse=await firstReply,first=customerProjectionSchema.parse(await firstResponse.json()),intent=firstResponse.request().postDataJSON();expect(first.records).toHaveLength(25);expect(first.nextCursor).toBeTruthy();
    const records=page.getByRole("region",{name:"Operational records",exact:true});await expect(records).toContainText("Selected records current");await expect(records.getByRole("button",{name:/^Open record /})).toHaveCount(25);const before=snapshotSchema.parse(await(await page.request.get(nativeRoot+"/snapshot")).json());
    await advanceClock(fixture.clock.directory,61_000);const afterClock=snapshotSchema.parse(await(await page.request.get(nativeRoot+"/snapshot")).json());expect(afterClock).toEqual(before);
    held=await holdSourceReply(page,fieldsRoot+"/query?"+params,info);await records.getByRole("button",{name:"Next records",exact:true}).click();const expired=await held.started;expect(expired.status).toBe(410);expect(expired.payload).toEqual({error:{code:"CURSOR_EXPIRED",message:"The bounded page snapshot expired. Start a fresh query."}});expect(expired.request.postDataJSON()).toEqual({...intent,cursor:first.nextCursor});
    const find=records.getByRole("textbox",{name:"Find record on current page",exact:true}),draft="LTM";await find.fill(draft);await find.press("ControlOrMeta+A");await expect(find).toBeFocused();const selection=await find.evaluate((input:HTMLInputElement)=>({start:input.selectionStart,end:input.selectionEnd}));expect(selection).toEqual({start:0,end:draft.length});
    let expiredObserved=false;const observe=(reply:import("@playwright/test").Response)=>{if(new URL(reply.url()).pathname===fieldsRoot+"/query"&&reply.request().postDataJSON().cursor===first.nextCursor&&reply.status()===410)expiredObserved=true;};page.on("response",observe);
    const renewedReply=page.waitForResponse(reply=>expiredObserved&&new URL(reply.url()).pathname===fieldsRoot+"/query"&&reply.request().method()==="POST"&&!reply.request().postDataJSON().cursor&&reply.status()===200);
    await info.attach("actual-expired-continuation-before-mounted-recovery",{body:JSON.stringify({pause,grant,before,afterClock,first,intent,expired:{status:expired.status,request:expired.request.postDataJSON(),body:expired.payload},draft,selection}),contentType:"application/json"});held.release();const renewedResponse=await renewedReply;page.off("response",observe);expect(renewedResponse.request().postDataJSON()).toEqual(intent);const renewed=customerProjectionSchema.parse(await renewedResponse.json());expect(renewed.cursor).toBe(first.cursor);expect(renewed.nextCursor).not.toBe(first.nextCursor);expect(renewed.nextCursor).toMatch(/:25$/);expect(renewed.records).toEqual(first.records);
    const qualified=(id:string)=>createHash("sha256").update(JSON.stringify([fixture.ltm.resources.tenantId,namespace,"flightLeg",id])).digest("hex").slice(0,32);for(const row of renewed.records){expect(row.record.kind).toBe("flightLeg");expect(before.state.flights.some(flight=>qualified(flight.id)===row.record.id)).toBe(true);}
    await expect(records).toContainText("Flight leg · 25 records · page 1");await expect(find).toHaveValue(draft);await expect(find).toBeFocused();expect(await find.evaluate((input:HTMLInputElement)=>({start:input.selectionStart,end:input.selectionEnd}))).toEqual(selection);const after=snapshotSchema.parse(await(await page.request.get(nativeRoot+"/snapshot")).json());expect(after).toEqual(before);await info.attach("actual-410-followed-by-current-cursorless-200-and-preserved-intent",{body:JSON.stringify({first,intent,renewed,renewedRequest:renewedResponse.request().postDataJSON(),before,after,draft,selection,focused:await find.evaluate(element=>element===document.activeElement)}),contentType:"application/json"});await records.screenshot({path:info.outputPath("rolling-fields-expired-page-current-recovery.png")});
  }finally{held?.release();await adminContext.close();}
});
