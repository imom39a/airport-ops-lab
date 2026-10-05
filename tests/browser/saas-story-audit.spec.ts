import { test, expect, type Page } from "@playwright/test";
import { password } from "./helpers";

const providerOrigin = "http://127.0.0.1:4372";
const controlHeaders = { Authorization: "Bearer Synthetic-browser-control-only-2026" };
async function staff(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Staff lab", exact: true }).click();
  await page.getByLabel("Staff password").fill(password);
  await page.getByRole("button", { name: "Sign in to staff lab", exact: true }).click();
  await expect(page.getByRole("button", { name: "Create staff run", exact: true })).toBeVisible();
}
async function provision(page: Page, name: string, mode = "connected", profileId = "browser-source") {
  return page.evaluate(async ({ name, mode, profileId }) => {
    const session = await (await fetch("/api/v1/session")).json();
    const post = async (path: string, body: unknown) => {
      const response = await fetch("/api/v1" + path, { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrfToken }, body: JSON.stringify(body) });
      if (!response.ok) throw Error(await response.text());
      return response.json();
    };
    const tenant = await post("/platform/tenants", { name });
    const workspace = await post(`/platform/tenants/${tenant.id}/workspaces`, { name: `${name} desk`, mode, airlines: ["LAB"], stations: ["JFK"] });
    const root = `/platform/workspaces/${workspace.id}`;
    await post(`${root}/grants`, { actorId: session.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"] });
    const connection = await post(`${root}/connections`, { profileId });
    await post(`${root}/connections/${connection.id}/sync`, {});
    await post(`${root}/connections/${connection.id}/activate`, {});
    return { tenant, workspace, connection, root };
  }, { name, mode, profileId });
}
async function openWorkspace(page: Page, tenantId: string) {
  await page.getByRole("button", { name: "Workspaces", exact: true }).click();
  await page.getByRole("combobox", { name: "Tenant", exact: true }).selectOption(tenantId);
  await expect(page.getByText("Source view ready", { exact: true })).toBeVisible();
}

test("training compares pinned current and synthetic times aircraft gates and counts without provider effects", async ({ page }) => {
  await staff(page);
  const context = await provision(page, "Comparison training", "training");
  await openWorkspace(page, context.tenant.id);
  await page.getByRole("button", { name: "Import snapshot and start training", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
  const inspection = await (await page.request.get(providerOrigin + "/inspection", { headers: controlHeaders })).json();
  const record = inspection.records[0];
  await page.request.post(providerOrigin + "/control", { headers: controlHeaders, data: { record: { ...record, revision: record.revision + 1, data: { ...record.data, gate: "T49", aircraftId: "N-SOURCE-149", scheduledDeparture: "2026-10-04T14:10:00.000Z", scheduledArrival: "2026-10-04T20:10:00.000Z", estimatedDeparture: "2026-10-04T14:20:00.000Z", estimatedArrival: "2026-10-04T20:20:00.000Z", bookedCount: 149, acceptedCount: 120, boardedCount: 80 } } } });
  await page.getByRole("button", { name: "Workspaces", exact: true }).click();
  await page.getByRole("button", { name: "Synchronize source", exact: true }).click();
  await page.getByRole("button", { name: "Return to current desk", exact: true }).click();
  const comparison = page.getByRole("table", { name: "Training flight comparison" });
  await expect(comparison).toBeVisible();
  await expect(comparison.getByRole("row", { name: /Booked passengers/ }).getByRole("cell")).toHaveText(["Unavailable", "149", "96"]);
  await expect(comparison.getByRole("row", { name: /Aircraft/ })).toContainText("N-SOURCE-149");
  await expect(comparison.getByRole("row", { name: /Gate/ })).toContainText("T49");
  await expect(comparison.getByRole("row", { name: /Estimated departure/ })).toContainText("14:20");
  await expect(comparison.getByRole("row", { name: /Scheduled departure/ }).getByRole("cell").nth(1)).toContainText("14:10");
  await expect(comparison.getByRole("row", { name: /Scheduled arrival/ }).getByRole("cell").nth(1)).toContainText("20:10");
  await expect(comparison.getByRole("row", { name: /Estimated arrival/ }).getByRole("cell").nth(1)).toContainText("20:20");
  await expect(page.getByText("All passengers, documents, and devices stay synthetic.", { exact: true })).toBeVisible();
  expect((await (await page.request.get(providerOrigin + "/inspection", { headers: controlHeaders })).json()).effects).toEqual([]);
});

test("switching customers clears the old form and preserves its original uncertain request", async ({ page }) => {
  await staff(page);
  const first = await provision(page, "Customer Alpha");
  const second = await provision(page, "Customer Beta");
  await openWorkspace(page, first.tenant.id);
  await page.request.post(providerOrigin + "/control", { headers: controlHeaders, data: { behavior: "lose-reply" } });
  await page.getByLabel("New source gate").fill("A77");
  await page.getByRole("button", { name: "Request gate change", exact: true }).click();
  const original = page.getByRole("region", { name: "Original external request" });
  await expect(original).toBeVisible();
  const operationId = await original.locator("code").first().textContent();
  await page.getByRole("combobox", { name: "Tenant", exact: true }).selectOption(second.tenant.id);
  await expect(page.locator(".context-detail strong")).toHaveText("Customer Beta desk");
  await expect(page.getByRole("region", { name: "Original external request" })).toHaveCount(0);
  await expect(page.getByLabel("New source gate")).not.toHaveValue("A77");
  await expect(page.getByRole("button", { name: "Resolve original external request", exact: true })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Connected operating flight" })).toContainText("LAB 102");
  await page.getByRole("combobox", { name: "Tenant", exact: true }).selectOption(first.tenant.id);
  await expect(page.getByRole("region", { name: "Original external request" }).locator("code").first()).toHaveText(operationId!);
  await page.getByRole("button", { name: "Resolve original external request", exact: true }).click();
  await expect(page.getByRole("region", { name: "Original external request" })).toContainText("Confirmed");
  await expect(page.getByRole("region", { name: "Original external request" })).toContainText("Attempts: 1");
  await page.getByText("Request transition history", { exact: true }).click();
  await expect(page.getByRole("table", { name: "Request transition history" })).toContainText("confirmed");
  const inspection = await (await page.request.get(providerOrigin + "/inspection", { headers: controlHeaders })).json();
  expect(inspection.effects.map((effect: { gate: string }) => effect.gate)).toEqual(["A77"]);
});

test("reviewed scoped owners coexist and rollback creates a fresh generation with attributable retention", async ({ page }) => {
  await staff(page);
  const context = await provision(page, "Reviewed owners");
  await openWorkspace(page, context.tenant.id);
  await page.getByRole("combobox", { name: "Provider profile", exact: true }).selectOption("browser-passengers");
  await page.getByRole("button", { name: "Create source connection", exact: true }).click();
  const passenger = page.locator(".connection-card").filter({ has: page.getByRole("heading", { name: "Independent passenger observations", exact: true }) });
  await passenger.getByRole("button", { name: "Synchronize source", exact: true }).click();
  await passenger.getByRole("button", { name: "Review source comparison", exact: true }).click();
  await expect(passenger.getByRole("table", { name: "Source candidate comparison" })).toContainText("passengerLeg: 1");
  await passenger.getByRole("button", { name: "Activate reviewed capabilities", exact: true }).click();
  await expect(page.locator(".context-detail")).toContainText("Source generation 2");
  await page.getByLabel("New source gate").fill("A88");
  await expect(page.getByRole("button", { name: "Request gate change", exact: true })).toBeEnabled();
  await expect(page.locator(".connection-card").filter({ hasText: "Active source" })).toHaveCount(2);
  await page.getByRole("combobox", { name: "Provider profile", exact: true }).selectOption("browser-source");
  await page.getByRole("button", { name: "Create source connection", exact: true }).click();
  const candidate = page.locator(".connection-card").last();
  await candidate.getByText("Edit prepared source", { exact: true }).click();
  await candidate.getByRole("combobox", { name: "Reviewed provider profile", exact: true }).selectOption("browser-mapping-two");
  await candidate.getByRole("button", { name: "Save prepared source", exact: true }).click();
  await expect(candidate.getByRole("heading", { name: "Controlled mapping two", exact: true })).toBeVisible();
  await candidate.getByRole("button", { name: "Synchronize source", exact: true }).click();
  await candidate.getByRole("button", { name: "Review source comparison", exact: true }).click();
  await expect(candidate.getByRole("row", { name: /Mapping version/ })).toContainText("2");
  await candidate.getByRole("checkbox", { name: "Transfer selected capabilities from current owners", exact: true }).check();
  await candidate.getByRole("button", { name: "Activate reviewed capabilities", exact: true }).click();
  const original = page.locator(".connection-card").filter({ has: page.getByRole("heading", { name: "Controlled browser source", exact: true }) });
  await expect(original).toContainText("Prepared replacement");
  await original.getByRole("button", { name: "Synchronize source", exact: true }).click();
  await original.getByRole("button", { name: "Review source comparison", exact: true }).click();
  await original.getByRole("checkbox", { name: "Transfer selected capabilities from current owners", exact: true }).check();
  await original.getByRole("button", { name: "Rollback selected capabilities", exact: true }).click();
  await expect(page.locator(".context-detail")).toContainText("Source generation 4");
  await expect(passenger).toContainText("Active source");
  await page.getByRole("button", { name: "Inspect source administration", exact: true }).click();
  await expect(page.getByRole("table", { name: "Attributable source audit" })).toContainText("source.activated");
  await page.getByLabel("Completed request details", { exact: true }).fill("25");
  await page.getByRole("button", { name: "Save retention classes", exact: true }).click();
  await expect(page.getByLabel("Completed request details", { exact: true })).toHaveValue("25");
  await page.setViewportSize({ width: 390, height: 844 });
  const review = original.getByRole("button", { name: "Review source comparison", exact: true });
  await expect(review).toBeEnabled();
  await review.focus();
  await review.press("Enter");
  await expect(original.getByRole("table", { name: "Source candidate comparison" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});
