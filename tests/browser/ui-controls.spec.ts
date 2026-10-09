import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { test, expect, type Page } from "@playwright/test";

async function openCatalog(page: Page, story: string) {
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
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No catalog address.");
    await page.goto(`http://127.0.0.1:${address.port}/iframe.html?viewMode=story&id=${story}`);
    return close;
  } catch (error) { await close(); throw error; }
}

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
