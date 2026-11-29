import { openSettings } from "./support/product-home.js";
import { test, expect, type Page } from "@playwright/test";
import { platformEmployee, emptyEmployee } from "../support/product-platform-fixture.js";
import { readFile } from "node:fs/promises";

async function selectWorkspace(page: Page, label: string) {
  await page.getByRole("combobox", { name: "Workspace", exact: true }).click();
  await page.getByRole("option", { name: label, exact: true }).click();
}
async function holdReply(page: Page, url: string) {
  let release!: () => void, reached!: (payload: any) => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<any>(resolve => { reached = resolve; });
  await page.route(url, async route => {
    const response = await route.fetch(), payload = await response.json();
    reached({ url: route.request().url(), status: response.status(), payload });
    await hold;
    // Context replacement deliberately aborts the original browser request.
    await route.fulfill({ response, json: payload }).catch(() => {});
  }, { times: 1 });
  return { started, release };
}

async function login(page: Page, employee = platformEmployee) {
  await page.goto("/app/");
  await page.getByRole("textbox", { name: "Username", exact: true }).fill(employee.username);
  await page.getByLabel("Password", { exact: true }).fill(employee.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText(employee.name, { exact: true })).toBeVisible();
}
test("named login restores authorized workspace choices and logout removes protected content", async ({ page }, info) => {
  await page.goto(process.env.OPS_LEGACY_UI === "1" ? "/app/" : "/");
  await expect(page).toHaveURL(/\/app\/$/);
  await expect(page.getByRole("heading", { name: "Welcome back", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /legacy workstation/i })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("platform-login.png"), fullPage: true });
  await login(page);
  await expect(page.getByText("Alex Morgan", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /legacy workstation/i })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Choose a workspace", exact: true })).toBeVisible();
  const select = page.getByRole("combobox", { name: "Workspace", exact: true });
  await select.click();
  await expect(page.getByRole("option", { name: "North Air · North station desk", exact: true })).toBeVisible();
  await expect(page.getByRole("option", { name: /Public demo/ })).toHaveCount(0);
  await page.getByRole("option", { name: "North Air · North station desk", exact: true }).click();
  await page.getByRole("link", { name: "Station Board", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Station Board", exact: true, level: 1 })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Station Board", exact: true, level: 1 })).toBeVisible();
  await expect(select).toContainText("North station desk");
  await page.screenshot({ path: info.outputPath("platform-shell.png"), fullPage: true });
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Welcome back", exact: true })).toBeVisible();
  await expect(page.getByText("Alex Morgan", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Station Board", exact: true, level: 1 })).toHaveCount(0);
});

test("loading, bad login, empty access and bootstrap failures remain distinct without a privileged flash", async ({ page }) => {
  const held = await holdReply(page, "**/api/v1/app/bootstrap");
  await page.goto("/app/");
  const response = await held.started; expect(response.status).toBe(401);
  await expect(page.getByRole("status")).toContainText("Restoring your workspace");
  await expect(page.getByRole("heading", { name: "Station Board", exact: true, level: 1 })).toHaveCount(0);
  held.release();
  await expect(page.getByRole("heading", { name: "Welcome back", exact: true })).toBeVisible();
  await page.getByRole("textbox", { name: "Username", exact: true }).fill("unknown.employee");
  await page.getByLabel("Password", { exact: true }).fill(platformEmployee.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("The username or password did not match.");
  await page.getByRole("textbox", { name: "Username", exact: true }).fill(emptyEmployee.username);
  await page.getByLabel("Password", { exact: true }).fill(emptyEmployee.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "No workspace access yet", exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Workspace", exact: true })).toBeDisabled();
  await expect(page.getByRole("link", { name: "Station Board", exact: true })).toHaveCount(0);
  await page.route("**/api/v1/app/bootstrap", route => route.fulfill({ status: 503, contentType: "application/json", json: { error: { code: "PLATFORM_CONFIGURATION_UNAVAILABLE", message: "Application availability cannot be confirmed." } } }), { times: 1 });
  await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Application unavailable", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByRole("heading", { name: "No workspace access yet", exact: true })).toBeVisible();
  await page.route("**/api/v1/app/bootstrap", route => route.fulfill({ status: 503, contentType: "application/json", json: { error: { code: "PRODUCT_IDENTITY_DISABLED", message: "Application sign-in is not configured." } } }), { times: 1 });
  await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Open the demo", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Demo access", exact: true })).toHaveAttribute("href", "/app/demo");
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByRole("heading", { name: "No workspace access yet", exact: true })).toBeVisible();
  await page.route("**/api/v1/app/bootstrap", route => route.abort("failed"), { times: 1 });
  await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Unable to open the workspace", exact: true })).toBeVisible();
});

test("permission, tenant availability and rollout govern direct routes as well as navigation", async ({ page }) => {
  await login(page);
  const bootstrap = await (await page.request.get("/api/v1/app/bootstrap")).json();
  for (const [name, expected] of [["Restricted desk", "Application access denied"], ["Unavailable desk", "Application unavailable"], ["Pilot desk", "Application unavailable"]]) {
    const workspace = bootstrap.workspaces.find((value: any) => value.name === name);
    await page.goto(`/app/workspaces/${workspace.id}/station-board`);
    await expect(page.getByRole(expected === "Application access denied" ? "alert" : "status")).toContainText(expected);
    await expect(page.getByRole("heading", { name: "Station Board", exact: true, level: 1 })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Station Board", exact: true })).toHaveCount(0);
    const admitted = await page.request.get(`/api/v1/app/workspaces/${workspace.id}/modules/station-board`);
    expect(admitted.status()).toBe(name === "Restricted desk" ? 403 : 404);
  }
  await page.goto("/app/workspaces/demo-workspace/station-board");
  await expect(page.getByRole("alert")).toContainText("Your current access does not include this workspace.");
  await expect(page.getByRole("heading", { name: "Station Board", exact: true, level: 1 })).toHaveCount(0);
});

test("a returned old-workspace admission cannot install after workspace replacement", async ({ page }) => {
  await login(page);
  await selectWorkspace(page, "North Air · North station desk");
  const held = await holdReply(page, "**/api/v1/app/workspaces/*/modules/station-board");
  await page.getByRole("link", { name: "Station Board", exact: true }).click();
  const response = await held.started;
  expect(response.status).toBe(200); expect(response.payload.workspace.name).toBe("North station desk");
  expect(response.url).toContain(response.payload.workspace.id);
  await selectWorkspace(page, "South Air · South station desk");
  await expect(page.getByRole("heading", { name: "South station desk", exact: true })).toBeVisible();
  held.release();
  await expect(page.getByRole("heading", { name: "Station Board", exact: true, level: 1 })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Workspace", exact: true })).toContainText("South station desk");
  await page.getByRole("link", { name: "Station Board", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Station Board", exact: true, level: 1 })).toBeVisible();
  await expect(page.locator("main")).toContainText("South station desk");
  await expect(page.locator("main")).not.toContainText("North station desk");
});

test("logout discards a previously returned protected bootstrap", async ({ page }) => {
  await login(page); await selectWorkspace(page, "North Air · North station desk");
  await page.getByRole("link", { name: "Station Board", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Station Board", exact: true, level: 1 })).toBeVisible();
  const held = await holdReply(page, "**/api/v1/app/bootstrap");
  await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  expect((await held.started).payload.identity.name).toBe("Alex Morgan");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Welcome back", exact: true })).toBeVisible();
  held.release();
  expect((await page.request.get("/api/v1/app/bootstrap")).status()).toBe(401);
  await expect(page.getByRole("heading", { name: "Station Board", exact: true, level: 1 })).toHaveCount(0);
  await expect(page.getByText("Alex Morgan", { exact: true })).toHaveCount(0);
});

test("withdrawn grants and canonical identity remove protected views and direct access", async ({ page }) => {
  await login(page); await selectWorkspace(page, "North Air · North station desk");
  await page.getByRole("link", { name: "Station Board", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Station Board", exact: true, level: 1 })).toBeVisible();
  const path = process.env.OPS_E2E_PRODUCT_FIXTURE;
  if (!path) throw new Error("Run through pnpm test:e2e to use the isolated public setup fixture.");
  const fixture = JSON.parse(await readFile(path, "utf8"));
  const revoked = await page.request.delete(`/api/v1/platform/workspaces/${fixture.workspaces.north.id}/grants/${fixture.actorId}`, { headers: { Cookie: fixture.operator.cookie, "X-CSRF-Token": fixture.operator.csrf, Origin: new URL(page.url()).origin } });
  expect(revoked.status()).toBe(200);
  await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Station Board", exact: true, level: 1 })).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Your workspace access changed." })).toBeVisible();
  expect((await page.request.get(`/api/v1/app/workspaces/${fixture.workspaces.north.id}/modules/station-board`)).status()).toBe(403);
  await page.goto(`/app/workspaces/${fixture.workspaces.north.id}/station-board`);
  await expect(page.getByRole("alert")).toContainText("Your current access does not include this workspace.");
  await selectWorkspace(page, "South Air · South station desk");
  await page.getByRole("link", { name: "Station Board", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Station Board", exact: true, level: 1 })).toBeVisible();
  const signedOut = await page.request.post("/api/auth/sign-out", { headers: { Origin: new URL(page.url()).origin }, data: {} });
  expect(signedOut.status()).toBe(200);
  await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Welcome back", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Station Board", exact: true, level: 1 })).toHaveCount(0);
});

test("a failed compiled module asset is contained and reload restores the authorized shell", async ({ page }) => {
  await login(page); await selectWorkspace(page, "North Air · North station desk");
  let failedAsset = "";
  await page.route("**/app/assets/*.js", async route => { failedAsset = route.request().url(); await route.abort("failed"); }, { times: 1 });
  await page.getByRole("link", { name: "Station Board", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Station Board could not be opened", exact: true })).toBeVisible();
  expect(failedAsset).toMatch(/\/app\/assets\/.+\.js$/);
  await expect(page.getByText("Alex Morgan", { exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Workspace", exact: true })).toContainText("North station desk");
  await expect(page.getByRole("button", { name: "Sign out", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Retry application", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Station Board", exact: true, level: 1 })).toBeVisible();
});

test("a same-context access refresh does not invalidate an admitted module load", async ({ page }) => {
  await login(page); await selectWorkspace(page, "North Air · North station desk");
  const held = await holdReply(page, "**/api/v1/app/workspaces/*/modules/station-board");
  await page.getByRole("link", { name: "Station Board", exact: true }).click();
  expect((await held.started).payload.workspace.name).toBe("North station desk");
  const refreshed = page.waitForResponse(response => response.url().endsWith("/api/v1/app/bootstrap") && response.status() === 200);
  await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  await refreshed;
  await expect(page.getByRole("button", { name: "Refresh access", exact: true })).toBeEnabled();
  held.release();
  await expect(page.getByRole("heading", { name: "Station Board", exact: true, level: 1 })).toBeVisible();
  await expect(page.locator("main")).toContainText("North station desk");
});

async function exerciseDeniedThemeStorage(page: Page, method: "getItem" | "setItem") {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(({ method, key }) => {
    const original = Storage.prototype[method];
    Object.defineProperty(Storage.prototype, method, {
      configurable: true,
      value: function (...args: string[]) {
        if (args[0] === key) throw new DOMException("Theme storage is unavailable.", "SecurityError");
        return Reflect.apply(original, this, args);
      },
    });
  }, { method, key: "airline-platform-theme" });
  await page.goto("/app/");
  await expect(page.getByRole("heading", { name: "Welcome back", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Use dark theme", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("textbox", { name: "Username", exact: true }).fill(platformEmployee.username);
  await page.getByLabel("Password", { exact: true }).fill(platformEmployee.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("Alex Morgan", { exact: true })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await openSettings(page); await page.getByRole("radio", { name: "Light", exact: true }).click(); await page.keyboard.press("Escape");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await selectWorkspace(page, "North Air · North station desk");
  await page.getByRole("link", { name: "Station Board", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Station Board", exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(errors).toEqual([]);
}

test("denied optional theme storage getItem preserves login and in-memory toggling", async ({ page }) => {
  await exerciseDeniedThemeStorage(page, "getItem");
});
test("denied optional theme storage setItem preserves login and in-memory toggling", async ({ page }) => {
  await exerciseDeniedThemeStorage(page, "setItem");
});
