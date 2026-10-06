import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { test, expect } from "@playwright/test";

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
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No catalog address.");
    const catalog = `http://127.0.0.1:${address.port}/iframe.html?viewMode=story&id=controls-foundation--interactive`;
    await page.goto(catalog);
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
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
