import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { test, expect, type Page } from "@playwright/test";

async function serveCatalog() {
  const root = resolve("packages/ui/storybook-static");
  const server = createServer(async (req, res) => {
    const path = resolve(root, "." + new URL(req.url ?? "/", "http://catalog.invalid").pathname);
    try {
      if (!path.startsWith(root + "/")) throw new Error("Outside catalog.");
      const bytes = await readFile(path);
      res.writeHead(200, { "Content-Type": ({ ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" } as Record<string, string>)[extname(path)] ?? "application/octet-stream" });
      res.end(bytes);
    } catch { res.writeHead(404); res.end("Catalog resource not found."); }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const close = async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); };
  const address = server.address();
  if (!address || typeof address === "string") { await close(); throw new Error("No catalog address."); }
  return { origin: `http://127.0.0.1:${address.port}`, close };
}

async function openCatalog(page: Page, story: string) {
  const { origin, close } = await serveCatalog();
  try {
    await page.goto(`${origin}/iframe.html?viewMode=story&id=${story}&globals=developerMode:on`);
    return close;
  } catch (error) { await close(); throw error; }
}

test("dedicated control and real app stories render from the built index without operational traffic", async ({ page }) => {
  const { origin, close } = await serveCatalog();
  const errors: string[] = [], requests: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => { if (/\/api(?:\/|$)/.test(new URL(request.url()).pathname)) requests.push(request.url()); });
  page.on("websocket", socket => requests.push(socket.url()));
  try {
    const index = JSON.parse(await readFile(resolve("packages/ui/storybook-static/index.json"), "utf8")) as { entries: Record<string, { id: string; title: string; type: string }> };
    const stories = Object.values(index.entries).filter(entry => entry.type === "story" && (entry.title.startsWith("App/") || entry.title.startsWith("Controls/") && !["Controls/Foundation", "Controls/Workflows"].includes(entry.title)));
    expect(stories.map(entry => entry.title)).toEqual(expect.arrayContaining(["Controls/Button", "Controls/Tabs", "Controls/Dialog", "Controls/Disclosure", "App/Home/ReservationPicker", "App/Gate/GateTraveller", "App/Station/Movements", "App/Customer fields/RecordDetails", "App/Scanner/ScannerHistory", "App/Platform/Shell and overview", "App/Passenger Desk/Tasks", "App/Sources/Tasks", "App/Scanner/Reader", "App/Platform/Original operations"]));
    expect(Object.values(index.entries).filter(entry => entry.type === "docs").map(entry => entry.title)).toEqual(expect.arrayContaining(["Controls/Button", "Controls/Tabs", "App/Home/FlightContext"]));
    for (const story of stories) {
      await page.goto(`${origin}/iframe.html?viewMode=story&id=${story.id}&globals=developerMode:on`);
      await expect(page.locator("#storybook-root > div"), story.id).toBeVisible();
      await expect(page.locator("body"), story.id).not.toHaveClass(/sb-show-errordisplay/);
    }
    await page.goto(`${origin}/iframe.html?viewMode=story&id=app-home-reservationpicker--populated&globals=developerMode:on`);
    await page.getByRole("button", { name: "Open PNR K7MQ2P", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("Selected synthetic PNR: K7MQ2P");
    await page.goto(`${origin}/iframe.html?viewMode=story&id=app-station-movements--arrivals-and-departures&globals=developerMode:on`);
    await page.getByRole("button", { name: "LAB123", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("Selected synthetic flight: LAB123");
    expect(errors).toEqual([]);
    expect(requests).toEqual([]);
  } finally { await close(); }
});

test("shared disclosures preserve native keyboard toggling, refs and responsive shell navigation", async ({ page }, testInfo) => {
  const { origin, close } = await serveCatalog();
  try {
    await page.goto(`${origin}/iframe.html?viewMode=story&id=controls-disclosure--controlled&globals=developerMode:on`);
    await page.getByRole("button", { name: "Open and focus details", exact: true }).click();
    const summary = page.locator("summary").filter({ hasText: "Controlled details" });
    await expect(summary).toBeFocused();
    await expect(page.getByRole("status")).toHaveText("Expanded");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("status")).toHaveText("Collapsed");
    await page.keyboard.press("Space");
    await expect(page.getByRole("status")).toHaveText("Expanded");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${origin}/iframe.html?viewMode=story&id=app-platform-shell-and-overview--workspace&globals=developerMode:on;theme:dark`);
    const menu = page.locator("summary").filter({ hasText: "Workspace and account" });
    await menu.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("combobox", { name: "Workspace", exact: true })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("combobox", { name: "Workspace", exact: true })).not.toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("catalog-shell-narrow-dark.png"), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await close(); }
});

test("Station catalog uses shared filters and tables while restoring flight-dialog focus", async ({ page }, testInfo) => {
  const { origin, close } = await serveCatalog();
  try {
    await page.goto(`${origin}/iframe.html?viewMode=story&id=app-station-board-tasks--movements&globals=developerMode:on`);
    const checkbox = page.getByRole("checkbox", { name: "Time range", exact: true });
    await checkbox.focus();
    await page.keyboard.press("Space");
    await expect(checkbox).toBeChecked();
    await expect(page.getByLabel("From", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Get flights", exact: true }).click();
    const flight = page.getByRole("button", { name: "LAB123", exact: true });
    await flight.click();
    const dialog = page.getByRole("dialog", { name: /LAB123.*Flight details/ });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("catalog-movement-0");
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await expect(flight).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath("catalog-station-tasks.png"), fullPage: true });
  } finally { await close(); }
});

test("complete app previews keep scanner actions and customer capture local", async ({ page }, testInfo) => {
  const { origin, close } = await serveCatalog(), traffic: string[] = [];
  page.on("request", request => { if (/\/api(?:\/|$)/.test(new URL(request.url()).pathname)) traffic.push(request.url()); });
  page.on("websocket", socket => traffic.push(socket.url()));
  try {
    await page.goto(`${origin}/iframe.html?viewMode=story&id=app-scanner-reader--armed&globals=developerMode:on`);
    await expect(page.getByRole("img", { name: "PDF417 for loaded boarding pass", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Scan loaded pass", exact: true }).click();
    await expect(page.getByText("Storybook action recorded locally. No operational request was sent.", { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("catalog-scanner.png"), fullPage: true });
    await page.goto(`${origin}/iframe.html?viewMode=story&id=app-gate-reader-controls--paused&globals=developerMode:on`);
    await page.getByRole("button", { name: "Arm reader", exact: true }).click();
    await expect(page.getByRole("button", { name: "Arm reader", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Pause reader", exact: true }).click();
    await expect(page.getByRole("button", { name: "Arm reader", exact: true })).toBeEnabled();
    await page.goto(`${origin}/iframe.html?viewMode=story&id=app-customer-fields-tasks--records-and-schema&globals=developerMode:on`);
    await page.getByRole("button", { name: "Open record catalog-passenger", exact: true }).click();
    await expect(page.getByRole("region", { name: "Local capture", exact: true })).toBeVisible();
    await page.getByRole("combobox", { name: "Local contribution scope", exact: true }).click();
    await page.getByRole("option", { name: "Workspace", exact: true }).click();
    await page.getByRole("combobox", { name: "Assistance note value state", exact: true }).click();
    await page.getByRole("option", { name: "Known value", exact: true }).click();
    await page.getByLabel("Assistance note value", { exact: true }).fill("Synthetic local assistance.");
    await page.getByRole("button", { name: "Save local capture", exact: true }).click();
    await expect(page.getByRole("region", { name: "Local capture", exact: true })).toContainText("No operational request was sent");
    await page.goto(`${origin}/iframe.html?viewMode=story&id=app-customer-fields-tasks--read-only&globals=developerMode:on`);
    await page.getByRole("button", { name: "Open record catalog-passenger", exact: true }).click();
    await page.getByRole("combobox", { name: "Local contribution scope", exact: true }).click();
    await page.getByRole("option", { name: "Workspace", exact: true }).click();
    await expect(page.getByRole("button", { name: "Save local capture", exact: true })).toBeDisabled();
    await page.goto(`${origin}/iframe.html?viewMode=story&id=app-customer-fields-tasks--controlled-passenger-actions&globals=developerMode:on`);
    await page.getByRole("checkbox", { name: "Select passenger leg catalog-leg-1", exact: true }).check();
    await page.getByRole("button", { name: "Check in selected", exact: true }).click();
    await expect(page.getByRole("region", { name: "Passenger request", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Check in selected", exact: true })).toBeDisabled();
    expect(traffic).toEqual([]);
  } finally { await close(); }
});

test("catalog component documentation exposes usage and public props", async ({ page }, testInfo) => {
  const { origin, close } = await serveCatalog();
  try {
    await page.goto(`${origin}/iframe.html?viewMode=docs&id=controls-button--docs&globals=developerMode:on`);
    await expect(page.getByRole("heading", { name: "Button", exact: true }).first()).toBeVisible();
    await expect(page.getByText("Import Button from @airline/ui.", { exact: false })).toBeVisible();
    await expect(page.getByRole("table").first()).toContainText("variant");
    await expect(page.getByRole("table").first()).toContainText("loading");
    await page.screenshot({ path: testInfo.outputPath("catalog-button-docs.png"), fullPage: true });
    await page.setViewportSize({ width: 1200, height: 8000 });
    await page.goto(`${origin}/iframe.html?viewMode=docs&id=controls-input--docs&globals=developerMode:on`);
    const labels = page.locator("label").filter({ hasText: /^Flight or PNR$/ });
    await expect.poll(() => labels.count()).toBeGreaterThan(1);
    const targets = await labels.evaluateAll(nodes => nodes.map(node => (node as HTMLLabelElement).htmlFor));
    expect(new Set(targets).size).toBe(targets.length);
  } finally { await close(); }
});

test("app documentation isolates real forms and their native IDs in preview frames", async ({ page }) => {
  const { origin, close } = await serveCatalog();
  try {
    await page.goto(`${origin}/iframe.html?viewMode=docs&id=app-platform-sign-in--docs&globals=developerMode:on`);
    await expect.poll(() => page.locator("iframe").count()).toBeGreaterThan(1);
    const preview = page.frameLocator("iframe").first();
    await expect(preview.getByLabel("Username", { exact: true })).toBeVisible();
    await expect(preview.getByLabel("Password", { exact: true })).toBeVisible();
    await expect(page.locator('input[id="username"]')).toHaveCount(0);
  } finally { await close(); }
});

test("catalog globals theme real app stories and preserve narrow table scrolling", async ({ page }, testInfo) => {
  const { origin, close } = await serveCatalog();
  try {
    await page.goto(`${origin}/iframe.html?viewMode=story&id=app-gate-gatetraveller--accepted&globals=developerMode:on`);
    const panel = page.getByRole("region", { name: "Selected passenger", exact: true });
    await expect(panel).toBeVisible();
    const light = await panel.evaluate(node => getComputedStyle(node).backgroundColor);
    await page.goto(`${origin}/iframe.html?viewMode=story&id=app-gate-gatetraveller--accepted&globals=developerMode:on;theme:dark`);
    await expect.poll(() => panel.evaluate(node => getComputedStyle(node).backgroundColor)).not.toBe(light);
    await page.screenshot({ path: testInfo.outputPath("catalog-app-gate-dark.png"), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${origin}/iframe.html?viewMode=story&id=app-station-movements--arrivals-and-departures&globals=developerMode:on;theme:dark`);
    const region = page.getByRole("region", { name: "Departures table scroll", exact: true });
    await expect(region).toBeVisible();
    expect(await region.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("catalog-app-station-narrow.png"), fullPage: true });
  } finally { await close(); }
});

test("the built platform entry applies shared styles to its visible labeled controls", async ({ page }, testInfo) => {
  await page.goto("/app/");
  const button = page.getByRole("button", { name: /\S/ }).first();
  await expect(button).toBeVisible();
  const appearance = () => button.evaluate(node => {
    const style = getComputedStyle(node);
    return { display: style.display, minHeight: parseFloat(style.minHeight), radius: parseFloat(style.borderTopLeftRadius), fontSize: parseFloat(style.fontSize) };
  });
  await expect.poll(async () => (await appearance()).display).toMatch(/^(inline-)?flex$/);
  const style = await appearance();
  expect(style.minHeight).toBeGreaterThanOrEqual(32);
  expect(style.radius).toBeGreaterThanOrEqual(4);
  expect(style.fontSize).toBeGreaterThanOrEqual(12);
  const inputs = page.locator("input:visible");
  for (const input of await inputs.all()) {
    const inputStyle = await input.evaluate(node => {
      const style = getComputedStyle(node);
      return { minHeight: parseFloat(style.minHeight), radius: parseFloat(style.borderTopLeftRadius), padding: parseFloat(style.paddingLeft) };
    });
    expect(inputStyle.minHeight).toBeGreaterThanOrEqual(32);
    expect(inputStyle.radius).toBeGreaterThanOrEqual(4);
    expect(inputStyle.padding).toBeGreaterThanOrEqual(8);
  }
  await page.screenshot({ path: testInfo.outputPath("platform-shared-controls.png"), fullPage: true });
});

test("shared catalog controls support keyboard selection, trapped dialog focus and documented themes", async ({ page }, testInfo) => {
  const close = await openCatalog(page, "controls-foundation--interactive");
  try {
    const username = page.getByRole("textbox", { name: "Username", exact: true });
    await expect(username).toBeVisible();
    await username.fill("airport.reader");
    await username.press("Tab");
    await expect(page.getByRole("combobox", { name: "Workspace", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("listbox")).toBeVisible();
    await expect(page.getByRole("option", { name: "Demo workspace", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("option", { name: "Training workspace", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("combobox", { name: "Workspace", exact: true })).toContainText("Training workspace");
    await page.getByRole("button", { name: "Review workspace", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Workspace details", exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Close dialog", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: "Close dialog", exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Review workspace", exact: true })).toBeFocused();
    await expect(page.getByRole("button", { name: "Signing in", exact: true })).toBeDisabled();
    await expect(page.getByRole("alert")).toContainText("Unable to load this workspace");
    await page.screenshot({ path: testInfo.outputPath("catalog-light.png"), fullPage: true });
    const light = await username.evaluate(node => getComputedStyle(node).backgroundColor);
    await page.getByRole("button", { name: "Use dark theme", exact: true }).click();
    await expect.poll(() => username.evaluate(node => getComputedStyle(node).backgroundColor)).not.toBe(light);
    await page.getByRole("button", { name: "Review workspace", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect.poll(() => page.getByRole("dialog").evaluate(node => getComputedStyle(node).backgroundColor)).not.toBe("rgb(255, 255, 255)");
    await page.screenshot({ path: testInfo.outputPath("catalog-dark-dialog.png"), fullPage: true });
  } finally { await close(); }
});

test("owned catalog form controls retain validation, native submission, reset, refs and keyboard task choices", async ({ page }, testInfo) => {
  const close = await openCatalog(page, "controls-workflows--form");
  try {
    await expect(page.getByRole("heading", { name: "Shared workflow controls", exact: true })).toBeVisible();
    const remarks = page.getByRole("textbox", { name: "Remarks", exact: true });
    await expect(remarks).toBeVisible();
    await page.getByRole("button", { name: "Submit sample", exact: true }).click();
    await expect(remarks).toBeFocused();
    await expect(page.getByLabel("Submitted form", { exact: true })).toHaveCount(0);
    await remarks.fill("Gate change\nUse the north desk");
    const reviewed = page.getByRole("checkbox", { name: "Reviewed note", exact: true });
    await reviewed.focus(); await reviewed.press("Space"); await expect(reviewed).toBeChecked();
    const compact = page.getByRole("radio", { name: "Compact", exact: true });
    await page.getByRole("radio", { name: "Comfortable", exact: true }).focus();
    // The pinned primitive defers roving focus. Retain the actual arrow-key
    // gesture until focus moves, then release it instead of racing keyup.
    await page.keyboard.down("ArrowDown"); await expect(compact).toBeFocused(); await expect(compact).toBeChecked(); await page.keyboard.up("ArrowDown");
    await expect(page.getByRole("radio", { name: "Unavailable density", exact: true })).toBeDisabled();
    const gate = page.getByRole("checkbox", { name: "Gate desk", exact: true });
    await gate.focus(); await gate.press("Space"); await expect(gate).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Unavailable desk", exact: true })).toBeDisabled();
    await page.getByRole("combobox", { name: "Workspace", exact: true }).click();
    await page.getByRole("option", { name: "Training workspace", exact: true }).click();
    await page.getByRole("button", { name: "Submit sample", exact: true }).click();
    await expect(page.getByLabel("Submitted form", { exact: true })).toHaveText(JSON.stringify({ username: "airport.reader", workspace: "training", remarks: "Gate change\nUse the north desk", reviewed: "yes", density: "compact", desks: ["passenger", "gate"] }));
    await page.getByRole("button", { name: "Reset sample", exact: true }).click();
    await expect(remarks).toHaveValue("");
    await expect(reviewed).not.toBeChecked();
    await expect(page.getByRole("radio", { name: "Comfortable", exact: true })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Passenger desk", exact: true })).toBeChecked();
    await expect(gate).not.toBeChecked();
    await expect(page.getByRole("combobox", { name: "Workspace", exact: true })).toContainText("Demo workspace");
    await page.getByRole("button", { name: "Focus remarks", exact: true }).click(); await expect(remarks).toBeFocused();
    await page.getByRole("button", { name: "Focus reviewed note", exact: true }).click(); await expect(reviewed).toBeFocused();
    await page.getByRole("button", { name: "Show invalid state", exact: true }).click();
    await expect(remarks).toHaveAttribute("aria-invalid", "true");
    await expect(remarks).toHaveAccessibleDescription("Only synthetic notes are submitted. Enter a review note.");
    const overview = page.getByRole("tab", { name: "Overview", exact: true });
    const history = page.getByRole("tab", { name: "History", exact: true });
    await overview.focus(); await overview.press("ArrowRight"); await expect(history).toBeFocused();
    await expect(overview).toHaveAttribute("aria-selected", "true");
    await history.press("Enter"); await expect(history).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel", { name: "History", exact: true })).toContainText("No airline effect is produced.");
    await history.press("ArrowRight"); await expect(overview).toBeFocused();
    await overview.press("Enter");
    await expect(page.getByRole("tab", { name: "Unavailable task", exact: true })).toBeDisabled();
    const mixed = page.getByRole("checkbox", { name: "Select visible rows", exact: true });
    await expect(mixed).toHaveAttribute("aria-checked", "mixed");
    await mixed.focus(); await mixed.press("Space"); await expect(mixed).toBeChecked();
    await mixed.press("Space"); await expect(mixed).not.toBeChecked();
    await page.screenshot({ path: testInfo.outputPath("workflow-controls-light.png"), fullPage: true });
    await page.getByRole("button", { name: "Use dark theme", exact: true }).click();
    await page.getByRole("combobox", { name: "Workspace", exact: true }).click();
    await expect.poll(() => page.getByRole("listbox").evaluate(node => getComputedStyle(node).backgroundColor)).not.toBe("rgb(255, 255, 255)");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 320, height: 420 });
    const table = page.getByRole("region", { name: "Synthetic worklist", exact: true });
    await table.scrollIntoViewIfNeeded(); await table.focus();
    expect(await table.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
    await table.press("ArrowRight"); await expect.poll(() => table.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole("button", { name: "Submit sample", exact: true }).scrollIntoViewIfNeeded();
    await expect(page.getByRole("button", { name: "Submit sample", exact: true })).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath("workflow-controls-dark-narrow.png"), fullPage: true });
  } finally { await close(); }
});

test("owned dialogs support explicit async focus, held pending input and short dark layouts", async ({ page }, testInfo) => {
  const close = await openCatalog(page, "controls-workflows--async-focus");
  try {
    const trigger = page.getByRole("button", { name: "Open async review", exact: true });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "Async review", exact: true });
    const note = dialog.getByRole("textbox", { name: "Review note", exact: true });
    await expect(dialog).toBeVisible(); await expect(note).toBeFocused();
    await note.press("Enter");
    await expect(dialog.getByRole("button", { name: "Save sample", exact: true })).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "Save sample", exact: true })).toHaveAttribute("aria-busy", "true");
    await expect(dialog.getByRole("status")).toContainText("Sample save held");
    await expect(note).toBeFocused();
    await dialog.getByRole("button", { name: "Complete sample save", exact: true }).click();
    await expect(dialog).toHaveCount(0); await expect(trigger).toBeFocused();
    await expect(page.getByRole("status")).toContainText("Sample saved once");
    await page.getByRole("button", { name: "Use dark theme", exact: true }).click();
    await page.setViewportSize({ width: 640, height: 260 });
    await trigger.click(); await expect(note).toBeFocused();
    await expect.poll(() => dialog.evaluate(node => getComputedStyle(node).backgroundColor)).not.toBe("rgb(255, 255, 255)");
    const overflow = dialog.getByRole("region", { name: "Async review content", exact: true });
    expect(await overflow.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
    await overflow.evaluate(node => { node.scrollTop = node.scrollHeight; });
    const dismiss = dialog.getByRole("button", { name: "Close dialog", exact: true });
    await expect(dismiss).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath("workflow-dialog-dark-short.png") });
    await page.keyboard.press("Escape"); await expect(dialog).toHaveCount(0); await expect(trigger).toBeFocused();
  } finally { await close(); }
});

// Durable public control regression. Append under the parent's final check reservation; no RED claim.
test("the owned Table region restores both scroll axes after its actual catalog consumer returns", async ({ page }, testInfo) => {
  const close = await openCatalog(page, "controls-workflows--scroll-restoration");
  try {
    await page.setViewportSize({ width: 320, height: 400 });
    const region = page.getByRole("region", { name: "Retained synthetic worklist", exact: true });
    await expect(region).toBeVisible(); await expect(region.getByRole("row")).toHaveCount(21);
    await region.focus(); await page.keyboard.press("ArrowRight");
    await expect.poll(() => region.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
    await region.evaluate(element => { element.scrollTop = element.scrollHeight - element.clientHeight; element.scrollLeft = element.scrollWidth - element.clientWidth; });
    await expect.poll(() => region.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    const position = await region.evaluate(element => ({ top: element.scrollTop, left: element.scrollLeft }));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole("button", { name: "Leave worklist", exact: true }).click(); await expect(region).toHaveCount(0);
    await page.getByRole("button", { name: "Return to worklist", exact: true }).click();
    await expect.poll(() => region.evaluate(element => ({ top: element.scrollTop, left: element.scrollLeft }))).toEqual(position);
    await page.screenshot({ path: testInfo.outputPath("catalog-table-return-light.png"), fullPage: true });
    await page.getByRole("button", { name: "Use dark theme", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.getByRole("button", { name: "Leave worklist", exact: true }).click();
    await page.getByRole("button", { name: "Return to worklist", exact: true }).click();
    await expect.poll(() => region.evaluate(element => ({ top: element.scrollTop, left: element.scrollLeft }))).toEqual(position);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await region.focus(); await expect(region).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath("catalog-table-return-dark.png"), fullPage: true });
  } finally { await close(); }
});

test("owned panels retain explicit native names and their visible headings", async ({ page }, testInfo) => {
  const close = await openCatalog(page, "controls-workflows--panel-names");
  try {
    const examples = [
      { name: "Heading named panel", heading: "Heading named panel" },
      { name: "Explicit panel name", heading: "Visible panel heading" },
      { name: "Linked panel name", heading: "Visible linked panel heading" },
      { name: "Preferred linked panel name", heading: "Visible dual named panel heading" },
    ];
    for (const example of examples) {
      const panel = page.getByRole("region", { name: example.name, exact: true });
      await expect(panel).toBeVisible();
      await expect(panel.getByRole("heading", { name: example.heading, exact: true })).toBeVisible();
    }
    await page.screenshot({ path: testInfo.outputPath("catalog-panel-names.png"), fullPage: true });
  } finally { await close(); }
});


test("Administration agent and read-only directory support keyboard tasks, long content and narrow themes", async ({ page }, info) => {
  const { origin, close } = await serveCatalog();
  try {
    await page.setViewportSize({ width: 320, height: 900 });
    for (const theme of ["light", "dark"]) {
      for (const story of ["app-administration-agent--long-content", "app-administration-directory--long-content"]) {
        await page.goto(`${origin}/iframe.html?viewMode=story&id=${story}&globals=developerMode:on;theme:${theme}`);
        await expect(page.locator("#storybook-root > div")).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({ path: info.outputPath(`${story}-${theme}-320.png`), fullPage: true });
      }
    }
    await page.goto(`${origin}/iframe.html?viewMode=story&id=app-administration-agent--ambiguity&globals=developerMode:on;theme:dark`);
    const choice = page.getByRole("combobox", { name: "Which Example Air tenant should this task use?", exact: true });
    await choice.press("Enter");
    await page.getByRole("option", { name: "Example Air · first synthetic tenant", exact: true }).press("ArrowDown");
    await page.getByRole("option", { name: "Example Air · second synthetic tenant", exact: true }).press("Enter");
    await expect(choice).toContainText("second synthetic tenant"); await expect(page.getByRole("button", { name: "Reply to agent", exact: true })).toBeEnabled();
    await page.goto(`${origin}/iframe.html?viewMode=story&id=app-administration-agent--plan-review&globals=developerMode:on`);
    const summary = page.locator("summary").filter({ hasText: "Exact approved targets and values" });
    await summary.press("Enter"); await expect(page.locator("details[open] pre")).toContainText("admin.account.create");
    await page.getByRole("button", { name: "Approve 1 action", exact: true }).click();
    const secret = page.getByLabel("Initial password for Avery", { exact: true }); await expect(secret).toHaveAttribute("type", "password"); await expect(secret).toHaveValue("");
    await page.screenshot({ path: info.outputPath("agent-secure-input-empty-320.png"), fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${origin}/iframe.html?viewMode=story&id=app-administration-tasks--overview&globals=developerMode:on`);
    await expect(page.getByRole("tab", { name: "Agent", exact: true })).toHaveAttribute("aria-selected", "true");
    await page.getByRole("tab", { name: "Inspect", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Employee directory", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Create tenant", exact: true })).toHaveCount(0);
  } finally { await close(); }
});
