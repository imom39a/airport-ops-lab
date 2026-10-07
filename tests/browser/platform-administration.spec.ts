import { expect, request as playwrightRequest, type APIRequestContext, type Page, type Request, type TestInfo } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import type { ProductAdministrationContext, ProductAdministrationWorkspace, ProductBootstrap, ProductTenantAudit, ProductTenantCreated, ProductWorkspaceInvitation } from "@airline/contracts";
import { administrationEmployee, emptyEmployee, platformEmployee } from "../support/product-platform-fixture.js";
import { password } from "./helpers.js";
import { test, fillInvitation, registerIssuedInvitation } from "../support/invitation-diagnostics.js";

const root = "/api/v1/app/operations/platform";
// Trace is a worker-level option. This file includes invitation bearers, so use
// sanitized explicit HTTP evidence and masked screenshots instead of tracing.
test.use({ trace: "off" });
const nativeClients = new Set<APIRequestContext>();
test.afterEach(async () => { for (const client of nativeClients) await client.dispose(); nativeClients.clear(); });
async function fixture() {
  return JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!, "utf8")) as { administrationActorId: string; configurationPath: string; actorId: string; operator: { cookie: string; csrf: string }; workspaces: Record<string, { id: string; tenantId: string }>; station: { runs: Record<string, string> } };
}
async function configureAdministration(enabled: boolean, available = true) {
  const setup = await fixture(), configuration = JSON.parse(await readFile(setup.configurationPath, "utf8"));
  await writeFile(setup.configurationPath, JSON.stringify({ ...configuration, workspaceAdmin: { enabled, available } }));
  return setup;
}
async function login(page: Page, employee = administrationEmployee) {
  await page.goto("/app/");
  await page.getByRole("textbox", { name: "Username", exact: true }).fill(employee.username);
  await page.getByLabel("Password", { exact: true }).fill(employee.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText(employee.name, { exact: true })).toBeVisible();
}
async function select(page: Page, name: string, option: string) {
  await page.getByRole("combobox", { name, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}
async function nativeActor(page: Page, employee = emptyEmployee) {
  const origin = new URL(page.url()).origin, client = await playwrightRequest.newContext({ baseURL: origin, extraHTTPHeaders: { Origin: origin } });
  nativeClients.add(client);
  expect((await client.post("/api/auth/sign-in/username", { data: { username: employee.username, password: employee.password } })).status()).toBe(200);
  const session = await (await client.get("/api/v1/app/session")).json() as { identity: { actorId: string }; csrfToken: string };
  return { client, actorId: session.identity.actorId, headers: { Origin: origin, "X-CSRF-Token": session.csrfToken } };
}
async function nativeSetup(page: Page, name: string, stations = ["JFK", "BOS", "LAX"]) {
  await configureAdministration(true); await login(page);
  const bootstrap: ProductBootstrap = await (await page.request.get("/api/v1/app/bootstrap")).json();
  const headers = { Origin: new URL(page.url()).origin, "X-CSRF-Token": bootstrap.csrfToken };
  const tenantReply = await page.request.post(`${root}/tenants`, { headers, data: { name } }); expect(tenantReply.status()).toBe(201);
  const tenant: ProductTenantCreated = await tenantReply.json();
  const workspaceReply = await page.request.post(`${root}/tenants/${tenant.id}/workspaces`, { headers, data: { name: `${name} station`, mode: "training", airlines: ["LAB"], stations } }); expect(workspaceReply.status()).toBe(201);
  const workspace: ProductAdministrationWorkspace = await workspaceReply.json();
  await page.goto("/app/administration");
  await expect(page.getByRole("combobox", { name: "Administration workspace", exact: true })).toContainText(workspace.name);
  return { tenant, workspace, bootstrap, headers };
}
const controlledDenial = { error: { code: "CONTROLLED_OUTWARD_DENIAL", message: "The reply could not be delivered." } };
async function holdReply<T>(page: Page, url: string, delivery: "reply" | "drop" | "deny" = "reply") {
  let release!: () => void, reached!: (value: { request: Request; status: number; payload: T; body: Buffer }) => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<{ request: Request; status: number; payload: T; body: Buffer }>(resolve => { reached = resolve; });
  await page.route(url, async route => {
    const response = await route.fetch(), body = await response.body(), payload: T = JSON.parse(body.toString());
    await registerIssuedInvitation(test.info(), payload);
    reached({ request: route.request(), status: response.status(), payload, body });
    await hold;
    // The original browser request may already be cancelled by context replacement.
    if (delivery === "drop") await route.abort("failed").catch(() => {});
    else if (delivery === "deny") await route.fulfill({ status: 403, contentType: "application/json", json: controlledDenial }).catch(() => {});
    else await route.fulfill({ response, body }).catch(() => {});
  }, { times: 1 });
  return { started, release };
}
async function holdDispatch(page: Page, url: string) {
  let release!: () => void, reached!: (request: Request) => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<Request>(resolve => { reached = resolve; });
  await page.route(url, async route => {
    reached(route.request()); await hold;
    await route.continue().catch(() => {});
  }, { times: 1 });
  return { started, release };
}

test("a named operator with zero workspaces creates a tenant through global administration", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await configureAdministration(true), legacyOperations: string[] = [];
  page.on("request", request => { if (request.url().includes("/api/v1/platform/")) legacyOperations.push(request.url()); });
  await login(page);
  const bootstrap = await (await page.request.get("/api/v1/app/bootstrap")).json();
  expect(bootstrap.workspaces).toEqual([]);
  expect(bootstrap.identity.actorId).toBe(setup.administrationActorId);
  await expect(page.getByRole("combobox", { name: "Workspace", exact: true })).toBeDisabled();
  await page.getByRole("link", { name: "Administration", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/administration$/);
  await expect(page.getByRole("heading", { name: "Administration", exact: true, level: 1 })).toBeVisible();
  await page.getByRole("textbox", { name: "Tenant name", exact: true }).fill("Coastal Air browser tenant");
  const posted = page.waitForRequest(request => request.url().endsWith(`${root}/tenants`) && request.method() === "POST");
  await page.getByRole("button", { name: "Create tenant", exact: true }).click();
  const request = await posted;
  expect(request.postDataJSON()).toEqual({ name: "Coastal Air browser tenant" });
  expect(request.headers()["x-csrf-token"]).toBe(bootstrap.csrfToken);
  await expect(page.getByRole("heading", { name: "Tenant created", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toContainText("Coastal Air browser tenant");
  const current = await (await page.request.get(`${root}/context`)).json();
  expect(current.workspaces).toEqual([]);
  const tenant = current.tenants.find((value: { name: string }) => value.name === "Coastal Air browser tenant");
  expect(tenant.role).toBe("tenant-admin");
  const audit = await (await page.request.get(`${root}/tenants/${tenant.id}/audit`)).json();
  expect(audit.entries.map((entry: { actorId: string; action: string; subject: string }) => [entry.actorId, entry.action, entry.subject])).toEqual([[setup.administrationActorId, "tenant.created", setup.administrationActorId]]);
  await expect(page.getByRole("region", { name: "Tenant history", exact: true })).toContainText("Tenant created");
  expect(legacyOperations).toEqual([]);
  await page.screenshot({ path: info.outputPath("named-administration-wide.png"), fullPage: true });
  await page.reload();
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toContainText("Coastal Air browser tenant");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("textbox", { name: "Tenant name", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("named-administration-mobile.png"), fullPage: true });
});

test("native Administration exposes workspace setup and bounded Access through the owned forms", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  await configureAdministration(true); await login(page);
  const bootstrap: ProductBootstrap = await (await page.request.get("/api/v1/app/bootstrap")).json();
  const headers = { Origin: new URL(page.url()).origin, "X-CSRF-Token": bootstrap.csrfToken };
  const tenantReply = await page.request.post(`${root}/tenants`, { headers, data: { name: "Native04 form customer" } });
  expect(tenantReply.status()).toBe(201);
  const tenant: ProductTenantCreated = await tenantReply.json();
  const workspaceReply = await page.request.post(`${root}/tenants/${tenant.id}/workspaces`, { headers, data: { name: "Native04 training", mode: "training", airlines: ["LAB"], stations: ["JFK", "LAX"] } });
  expect(workspaceReply.status()).toBe(201);
  await page.goto("/app/administration");
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toContainText(tenant.name);
  await page.getByRole("tab", { name: "Setup", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Workspace name", exact: true })).toBeVisible();
  await page.getByRole("textbox", { name: "Workspace name", exact: true }).fill("Native04 connected");
  await page.getByRole("combobox", { name: "Workspace mode", exact: true }).click();
  await page.getByRole("option", { name: "Connected", exact: true }).click();
  const posted = page.waitForRequest(request => request.url().endsWith(`${root}/tenants/${tenant.id}/workspaces`) && request.method() === "POST");
  await page.getByRole("button", { name: "Create workspace", exact: true }).click();
  expect((await posted).postDataJSON()).toEqual({ name: "Native04 connected", mode: "connected", airlines: ["LAB"], stations: ["JFK"] });
  await expect(page.getByRole("region", { name: "Workspace setup result", exact: true })).toContainText("Native04 connected");
  await page.getByRole("tab", { name: "Access", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Workspace grant role", exact: true })).toContainText("Facilitator");
  await expect(page.getByRole("combobox", { name: "Invitation role", exact: true })).toContainText("Observer");
  const context: ProductAdministrationContext = await (await page.request.get(`${root}/context`)).json();
  expect(context.workspaces.map(value => value.name)).toEqual(["Native04 training", "Native04 connected"]);
  const grants = await page.request.get(`${root}/workspaces/${context.workspaces[1]!.id}/grants`);
  expect((await grants.json()).grants).toEqual([]);
});

test("global administration requires current rollout and role even when a demo staff credential is valid", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  await login(page);
  await expect(page.getByRole("link", { name: "Administration", exact: true })).toHaveCount(0);
  await page.goto("/app/administration");
  await expect(page.getByText("Administration is not enabled.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create tenant", exact: true })).toHaveCount(0);
  await configureAdministration(true); await page.reload();
  await page.getByRole("textbox", { name: "Tenant name", exact: true }).fill("Flag controlled tenant");
  await page.getByRole("button", { name: "Create tenant", exact: true }).click();
  await expect(page.getByRole("region", { name: "Tenant history", exact: true })).toContainText("Tenant created");
  await configureAdministration(false);
  await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Administration", exact: true, level: 1 })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Tenant history", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Create tenant", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Administration", exact: true })).toHaveCount(0);
  expect((await (await page.request.get(`${root}/context`)).json()).tenants.map((tenant: { name: string }) => tenant.name)).toEqual(["Flag controlled tenant"]);
  await configureAdministration(true); await page.reload();
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toContainText("Flag controlled tenant");
  await configureAdministration(true, false);
  await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Administration", exact: true, level: 1 })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toHaveCount(0);
  await configureAdministration(true); await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await login(page, emptyEmployee); await page.goto("/app/administration");
  await expect(page.getByText("Your current access does not include administration.", { exact: true })).toBeVisible();
  const ordinary = await (await page.request.get(`${root}/context`)).json();
  expect(ordinary.operator).toBe(false); expect(ordinary.tenants).toEqual([]); expect(ordinary.workspaces).toEqual([]);
  const demo = await (await page.request.get("/api/v1/session")).json();
  const staff = await page.request.post("/api/v1/session/staff", { data: { password }, headers: { Origin: new URL(page.url()).origin, "X-CSRF-Token": demo.csrfToken } });
  expect(staff.ok()).toBe(true);
  const cookies = await page.context().cookies(), product = cookies.filter(cookie => cookie.name.startsWith("ops_product."));
  expect(product.length).toBeGreaterThan(0);
  await page.context().addCookies(product.map(cookie => ({ ...cookie, value: "invalid-native-cookie" })));
  await page.reload();
  await expect(page.getByRole("heading", { name: "Welcome back", exact: true })).toBeVisible();
  expect((await page.request.get(`${root}/view`)).status()).toBe(401);
  expect((await page.request.get("/api/v1/platform/context")).ok()).toBe(true);
  await expect(page.getByRole("button", { name: "Create tenant", exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("native-credential-required.png"), fullPage: true });
});

test("same-actor native credential replacement cancels old administration replies and clears private drafts", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await configureAdministration(true);
  await login(page); await page.getByRole("link", { name: "Administration", exact: true }).click();
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toContainText("No tenants yet");
  const beforeBody = await (await page.request.get("/api/v1/app/bootstrap")).text(), before: ProductBootstrap = JSON.parse(beforeBody);
  await info.attach("before-canonical-bootstrap", { body: beforeBody, contentType: "application/json" });
  await page.getByRole("textbox", { name: "Tenant name", exact: true }).fill("Original device private draft");
  const held = await holdReply<ProductAdministrationContext>(page, `**${root}/view`);
  const cancelled = page.waitForEvent("requestfailed", { predicate: request => request.url().endsWith(`${root}/view`) });
  await page.getByRole("button", { name: "Refresh tenants", exact: true }).click();
  const original = await held.started;
  expect(original.status).toBe(200); expect(original.payload.tenants).toEqual([]);
  await info.attach("old-view-response", { body: original.body, contentType: "application/json" });
  const replacement = await page.request.post("/api/auth/sign-in/username", {
    data: { username: administrationEmployee.username, password: administrationEmployee.password },
    headers: { Origin: new URL(page.url()).origin },
  });
  expect(replacement.ok()).toBe(true);
  const afterBody = await (await page.request.get("/api/v1/app/bootstrap")).text(), after: ProductBootstrap = JSON.parse(afterBody);
  await info.attach("after-canonical-bootstrap", { body: afterBody, contentType: "application/json" });
  expect(after.identity).toEqual(before.identity); expect(after.identity.actorId).toBe(setup.administrationActorId);
  expect(after.workspaces).toEqual(before.workspaces); expect(after.tenants).toEqual(before.tenants);
  expect(after.globalModules).toEqual(before.globalModules); expect(after.csrfToken).not.toBe(before.csrfToken);
  await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  const oldRequest = await cancelled;
  expect(oldRequest).toBe(original.request); expect(oldRequest.failure()?.errorText).toContain("ERR_ABORTED");
  await info.attach("exact-original-cancellation", { body: JSON.stringify({ url: oldRequest.url(), method: oldRequest.method(), failure: oldRequest.failure() }), contentType: "application/json" });
  await expect(page.getByRole("textbox", { name: "Tenant name", exact: true })).toHaveValue("");
  held.release();
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toContainText("No tenants yet");
  await page.getByRole("textbox", { name: "Tenant name", exact: true }).fill("Replacement device tenant");
  const posted = page.waitForRequest(request => request.url().endsWith(`${root}/tenants`) && request.method() === "POST");
  await page.getByRole("button", { name: "Create tenant", exact: true }).click();
  const fresh = await posted;
  expect(fresh.headers()["x-csrf-token"]).toBe(after.csrfToken);
  await info.attach("fresh-native-tenant-envelope", { body: JSON.stringify({ url: fresh.url(), body: fresh.postDataJSON(), csrfToken: fresh.headers()["x-csrf-token"] }), contentType: "application/json" });
  await expect(page.getByRole("region", { name: "Tenant history", exact: true })).toContainText("Tenant created");
  const current = await (await page.request.get(`${root}/context`)).json();
  expect(current.tenants.map((tenant: { name: string }) => tenant.name)).toEqual(["Replacement device tenant"]);
  await page.screenshot({ path: info.outputPath("same-actor-new-device.png"), fullPage: true });
});

test("a held successful tenant reply and grant refresh preserve a newer same-context draft without repeating the effect", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await configureAdministration(true), submitted: unknown[] = [];
  await login(page); await page.getByRole("link", { name: "Administration", exact: true }).click();
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toContainText("No tenants yet");
  page.on("request", request => { if (request.url().endsWith(`${root}/tenants`) && request.method() === "POST") submitted.push(request.postDataJSON()); });
  const held = await holdReply<ProductTenantCreated>(page, `**${root}/tenants`);
  const name = page.getByRole("textbox", { name: "Tenant name", exact: true });
  await name.fill("First held tenant");
  await page.getByRole("button", { name: "Create tenant", exact: true }).click();
  const original = await held.started;
  expect(original.status).toBe(201); expect(original.request.postDataJSON()).toEqual({ name: "First held tenant" });
  expect(original.payload.name).toBe("First held tenant");
  await info.attach("original-tenant-response", { body: original.body, contentType: "application/json" });
  await name.fill("Newer draft retained");
  await expect(page.getByRole("button", { name: "Creating tenant…", exact: true })).toBeDisabled();
  const beforeRelease = await (await page.request.get(`${root}/context`)).json();
  expect(beforeRelease.tenants.map((tenant: { name: string }) => tenant.name)).toEqual(["First held tenant"]);
  const audit = await (await page.request.get(`${root}/tenants/${original.payload.id}/audit`)).text();
  expect(JSON.parse(audit).entries.map((entry: { actorId: string; action: string }) => [entry.actorId, entry.action])).toEqual([[setup.administrationActorId, "tenant.created"]]);
  await info.attach("original-committed-tenant-audit", { body: audit, contentType: "application/json" });
  const discovery = page.waitForResponse(response => response.url().endsWith("/api/v1/app/bootstrap") && response.status() === 200);
  held.release();
  await expect(page.getByRole("heading", { name: "Tenant created", exact: true })).toBeVisible();
  const discovered = await discovery;
  await info.attach("current-grant-discovery", { body: await discovered.body(), contentType: "application/json" });
  await expect(page.getByRole("button", { name: "Refresh access", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Create tenant", exact: true })).toBeEnabled();
  await expect(name).toHaveValue("Newer draft retained");
  expect(submitted).toEqual([{ name: "First held tenant" }]);
  await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  await expect(page.getByRole("button", { name: "Refresh access", exact: true })).toBeEnabled();
  await expect(name).toHaveValue("Newer draft retained");
  await page.screenshot({ path: info.outputPath("newer-draft-preserved.png"), fullPage: true });
  await page.getByRole("button", { name: "Create tenant", exact: true }).click();
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toContainText("Newer draft retained");
  const current = await (await page.request.get(`${root}/context`)).json();
  expect(current.tenants.map((tenant: { name: string }) => tenant.name).sort()).toEqual(["First held tenant", "Newer draft retained"]);
  expect(submitted).toEqual([{ name: "First held tenant" }, { name: "Newer draft retained" }]);
  await info.attach("deliberate-tenant-envelopes", { body: JSON.stringify(submitted), contentType: "application/json" });
});

test("a dropped committed tenant reply retains the original uncertainty and a newer draft without automatic retry", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await configureAdministration(true), submitted: unknown[] = [];
  await login(page); await page.getByRole("link", { name: "Administration", exact: true }).click();
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toContainText("No tenants yet");
  page.on("request", request => { if (request.url().endsWith(`${root}/tenants`) && request.method() === "POST") submitted.push(request.postDataJSON()); });
  const held = await holdReply<ProductTenantCreated>(page, `**${root}/tenants`, "drop");
  const name = page.getByRole("textbox", { name: "Tenant name", exact: true });
  await name.fill("Unconfirmed original tenant");
  await page.getByRole("button", { name: "Create tenant", exact: true }).click();
  const original = await held.started;
  expect(original.status).toBe(201); expect(original.request.postDataJSON()).toEqual({ name: "Unconfirmed original tenant" });
  expect(original.payload.name).toBe("Unconfirmed original tenant");
  await info.attach("committed-reply-before-delivery-drop", { body: original.body, contentType: "application/json" });
  await name.fill("Separate newer draft");
  const audit = await (await page.request.get(`${root}/tenants/${original.payload.id}/audit`)).text();
  expect(JSON.parse(audit).entries.map((entry: { actorId: string; action: string }) => [entry.actorId, entry.action])).toEqual([[setup.administrationActorId, "tenant.created"]]);
  await info.attach("independent-committed-audit", { body: audit, contentType: "application/json" });
  held.release();
  const uncertainty = page.getByText('Tenant creation could not be confirmed for “Unconfirmed original tenant”. Review your tenant list before creating another tenant.', { exact: true });
  await expect(uncertainty).toBeVisible();
  await expect(name).toHaveValue("Separate newer draft");
  await expect(page.getByRole("heading", { name: "Tenant created", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Refresh tenants", exact: true }).click();
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toContainText("Unconfirmed original tenant");
  await expect(uncertainty).toBeVisible(); await expect(name).toHaveValue("Separate newer draft");
  const current = await (await page.request.get(`${root}/context`)).text();
  expect(JSON.parse(current).tenants.map((tenant: { name: string }) => tenant.name)).toEqual(["Unconfirmed original tenant"]);
  expect(submitted).toEqual([{ name: "Unconfirmed original tenant" }]);
  await info.attach("independent-current-tenants", { body: current, contentType: "application/json" });
  await info.attach("original-only-tenant-envelope", { body: JSON.stringify(submitted), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("unconfirmed-original-and-newer-draft.png"), fullPage: true });
});

test("rollout withdrawal removes projections without forgetting an original committed tenant whose reply was held", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await configureAdministration(true), submitted: unknown[] = [];
  await login(page); await page.getByRole("link", { name: "Administration", exact: true }).click();
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toContainText("No tenants yet");
  page.on("request", request => { if (request.url().endsWith(`${root}/tenants`) && request.method() === "POST") submitted.push(request.postDataJSON()); });
  const held = await holdReply<ProductTenantCreated>(page, `**${root}/tenants`);
  const cancelled = page.waitForEvent("requestfailed", { predicate: request => request.url().endsWith(`${root}/tenants`) && request.method() === "POST" });
  await page.getByRole("textbox", { name: "Tenant name", exact: true }).fill("Original tenant during withdrawal");
  await page.getByRole("button", { name: "Create tenant", exact: true }).click();
  const original = await held.started;
  expect(original.status).toBe(201); expect(original.request.postDataJSON()).toEqual({ name: "Original tenant during withdrawal" });
  await info.attach("committed-reply-before-withdrawal", { body: original.body, contentType: "application/json" });
  await configureAdministration(false); await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  const oldRequest = await cancelled;
  expect(oldRequest).toBe(original.request); expect(oldRequest.failure()?.errorText).toContain("ERR_ABORTED");
  await expect(page.getByRole("heading", { name: "Administration", exact: true, level: 1 })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Tenant history", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Create tenant", exact: true })).toHaveCount(0);
  held.release();
  const retained = await (await page.request.get(`${root}/context`)).text();
  expect(JSON.parse(retained).tenants.map((tenant: { name: string }) => tenant.name)).toEqual(["Original tenant during withdrawal"]);
  expect((await page.request.get(`${root}/view`)).status()).toBe(404);
  await info.attach("independent-tenant-after-withdrawal", { body: retained, contentType: "application/json" });
  await configureAdministration(true); await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toContainText("Original tenant during withdrawal");
  await expect(page.getByText('Tenant creation could not be confirmed for “Original tenant during withdrawal”. Review your tenant list before creating another tenant.', { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Tenant created", exact: true })).toHaveCount(0);
  const audit = await (await page.request.get(`${root}/tenants/${original.payload.id}/audit`)).text();
  expect(JSON.parse(audit).entries.map((entry: { actorId: string; action: string }) => [entry.actorId, entry.action])).toEqual([[setup.administrationActorId, "tenant.created"]]);
  expect(submitted).toEqual([{ name: "Original tenant during withdrawal" }]);
  await info.attach("independent-retained-audit", { body: audit, contentType: "application/json" });
  await info.attach("original-only-tenant-envelope", { body: JSON.stringify(submitted), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("withdrawn-and-retained-uncertainty.png"), fullPage: true });
});

test("confirmed tenant creation remains confirmed when its subsequent view refresh fails", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await configureAdministration(true), submitted: unknown[] = [];
  await login(page); await page.getByRole("link", { name: "Administration", exact: true }).click();
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toContainText("No tenants yet");
  page.on("request", request => { if (request.url().endsWith(`${root}/tenants`) && request.method() === "POST") submitted.push(request.postDataJSON()); });
  await page.route(`**${root}/view`, route => route.abort("failed"), { times: 1 });
  const returned = page.waitForResponse(response => response.url().endsWith(`${root}/tenants`) && response.request().method() === "POST");
  const failedRefresh = page.waitForEvent("requestfailed", { predicate: request => request.url().endsWith(`${root}/view`) });
  await page.getByRole("textbox", { name: "Tenant name", exact: true }).fill("Confirmed before refresh failure");
  await page.getByRole("button", { name: "Create tenant", exact: true }).click();
  const result = await returned, body = await result.body(), tenant: ProductTenantCreated = JSON.parse(body.toString());
  expect(result.status()).toBe(201); expect(tenant.name).toBe("Confirmed before refresh failure");
  await info.attach("delivered-confirmed-tenant", { body, contentType: "application/json" });
  await failedRefresh;
  await expect(page.getByRole("textbox", { name: "Tenant name", exact: true })).toHaveValue("");
  await expect(page.getByText("Administration could not connect. Try again.", { exact: true })).toBeVisible();
  await expect(page.getByText("Tenant creation not confirmed", { exact: true })).toHaveCount(0);
  const audit = await (await page.request.get(`${root}/tenants/${tenant.id}/audit`)).text();
  expect(JSON.parse(audit).entries.map((entry: { actorId: string; action: string }) => [entry.actorId, entry.action])).toEqual([[setup.administrationActorId, "tenant.created"]]);
  await info.attach("independent-confirmed-audit", { body: audit, contentType: "application/json" });
  await page.getByRole("button", { name: "Refresh tenants", exact: true }).click();
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toContainText("Confirmed before refresh failure");
  await expect(page.getByRole("heading", { name: "Tenant created", exact: true })).toBeVisible();
  await expect(page.getByText("Tenant creation not confirmed", { exact: true })).toHaveCount(0);
  expect(submitted).toEqual([{ name: "Confirmed before refresh failure" }]);
  await info.attach("one-confirmed-tenant-envelope", { body: JSON.stringify(submitted), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("confirmed-create-with-failed-refresh.png"), fullPage: true });
});

test("a controlled outward denial after a real tenant commit remains uncertain without repeating the original", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await configureAdministration(true), submitted: unknown[] = [];
  await login(page); await page.getByRole("link", { name: "Administration", exact: true }).click();
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toContainText("No tenants yet");
  page.on("request", request => { if (request.url().endsWith(`${root}/tenants`) && request.method() === "POST") submitted.push(request.postDataJSON()); });
  const held = await holdReply<ProductTenantCreated>(page, `**${root}/tenants`, "deny");
  const name = page.getByRole("textbox", { name: "Tenant name", exact: true });
  await name.fill("Original tenant before outward denial");
  await page.getByRole("button", { name: "Create tenant", exact: true }).click();
  const original = await held.started;
  expect(original.status).toBe(201); expect(original.request.postDataJSON()).toEqual({ name: "Original tenant before outward denial" });
  await info.attach("real-committed-reply-before-controlled-denial", { body: original.body, contentType: "application/json" });
  await name.fill("Newer draft after dispatch");
  const denied = page.waitForResponse(response => response.url().endsWith(`${root}/tenants`) && response.request().method() === "POST" && response.status() === 403);
  held.release();
  const delivery = await denied;
  expect(await delivery.json()).toEqual(controlledDenial);
  await info.attach("controlled-outward-denial-not-server-reply", { body: await delivery.body(), contentType: "application/json" });
  const uncertainty = page.getByText('Tenant creation could not be confirmed for “Original tenant before outward denial”. Review your tenant list before creating another tenant.', { exact: true });
  await expect(uncertainty).toBeVisible(); await expect(name).toHaveValue("Newer draft after dispatch");
  await expect(page.getByRole("heading", { name: "Tenant created", exact: true })).toHaveCount(0);
  const current = await (await page.request.get(`${root}/context`)).text();
  expect(JSON.parse(current).tenants.map((tenant: { name: string }) => tenant.name)).toEqual(["Original tenant before outward denial"]);
  const audit = await (await page.request.get(`${root}/tenants/${original.payload.id}/audit`)).text();
  expect(JSON.parse(audit).entries.map((entry: { actorId: string; action: string }) => [entry.actorId, entry.action])).toEqual([[setup.administrationActorId, "tenant.created"]]);
  await page.getByRole("button", { name: "Refresh tenants", exact: true }).click();
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toContainText("Original tenant before outward denial");
  await expect(uncertainty).toBeVisible(); expect(submitted).toEqual([{ name: "Original tenant before outward denial" }]);
  await info.attach("independent-committed-context", { body: current, contentType: "application/json" });
  await info.attach("independent-committed-audit", { body: audit, contentType: "application/json" });
  await info.attach("original-only-tenant-envelope", { body: JSON.stringify(submitted), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("controlled-denial-retains-original.png"), fullPage: true });
});

test("a returned administration audit cannot install after logout and ordinary identity replacement", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await configureAdministration(true);
  await login(page); await page.getByRole("link", { name: "Administration", exact: true }).click();
  await page.getByRole("textbox", { name: "Tenant name", exact: true }).fill("Original protected tenant");
  await page.getByRole("button", { name: "Create tenant", exact: true }).click();
  await expect(page.getByRole("region", { name: "Tenant history", exact: true })).toContainText("Tenant created");
  await expect(page.getByRole("button", { name: "Refresh access", exact: true })).toBeEnabled();
  const current: ProductAdministrationContext = await (await page.request.get(`${root}/context`)).json();
  const tenant = current.tenants.find(value => value.name === "Original protected tenant")!;
  const held = await holdReply<ProductTenantAudit>(page, `**${root}/tenants/*/audit`);
  const cancelled = page.waitForEvent("requestfailed", { predicate: request => request.url().endsWith(`/tenants/${tenant.id}/audit`) });
  await page.getByRole("button", { name: "Refresh tenants", exact: true }).click();
  const original = await held.started;
  expect(original.status).toBe(200); expect(original.request.url()).toContain(`/tenants/${tenant.id}/audit`);
  expect(original.payload.entries.map(entry => [entry.actorId, entry.action])).toEqual([[setup.administrationActorId, "tenant.created"]]);
  await info.attach("actual-protected-audit-before-identity-change", { body: original.body, contentType: "application/json" });
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Welcome back", exact: true })).toBeVisible();
  const oldRequest = await cancelled;
  expect(oldRequest).toBe(original.request); expect(oldRequest.failure()?.errorText).toContain("ERR_ABORTED");
  await login(page, emptyEmployee); await page.goto("/app/administration"); held.release();
  await expect(page.getByText("Your current access does not include administration.", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Tenant history", exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Create tenant", exact: true })).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("Original protected tenant");
  const ordinary = await (await page.request.get(`${root}/context`)).text();
  expect(JSON.parse(ordinary).operator).toBe(false); expect(JSON.parse(ordinary).tenants).toEqual([]);
  expect((await page.request.get(`${root}/tenants/${tenant.id}/audit`)).status()).toBe(403);
  await info.attach("ordinary-identity-current-context", { body: ordinary, contentType: "application/json" });
  await info.attach("original-audit-cancellation", { body: JSON.stringify({ url: oldRequest.url(), failure: oldRequest.failure() }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("ordinary-identity-has-no-prior-audit.png"), fullPage: true });
  await page.getByRole("button", { name: "Sign out", exact: true }).click(); await login(page);
  const retained = await (await page.request.get(`${root}/context`)).text();
  expect(JSON.parse(retained).tenants.map((value: { name: string }) => value.name)).toEqual(["Original protected tenant"]);
  await info.attach("original-actor-retained-effect-after-new-login", { body: retained, contentType: "application/json" });
});

test("an unsent native tenant original stays absent after logout and a fresh deliberate submission uses current authority", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await configureAdministration(true), submitted: unknown[] = [];
  await login(page); await page.getByRole("link", { name: "Administration", exact: true }).click();
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toContainText("No tenants yet");
  const before: ProductBootstrap = await (await page.request.get("/api/v1/app/bootstrap")).json();
  page.on("request", request => { if (request.url().endsWith(`${root}/tenants`) && request.method() === "POST") submitted.push(request.postDataJSON()); });
  const held = await holdDispatch(page, `**${root}/tenants`);
  const cancelled = page.waitForEvent("requestfailed", { predicate: request => request.url().endsWith(`${root}/tenants`) && request.method() === "POST" });
  await page.getByRole("textbox", { name: "Tenant name", exact: true }).fill("Unsent original tenant");
  await page.getByRole("button", { name: "Create tenant", exact: true }).click();
  const original = await held.started;
  expect(original.postDataJSON()).toEqual({ name: "Unsent original tenant" }); expect(original.headers()["x-csrf-token"]).toBe(before.csrfToken);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Welcome back", exact: true })).toBeVisible();
  const oldRequest = await cancelled;
  expect(oldRequest).toBe(original); expect(oldRequest.failure()?.errorText).toContain("ERR_ABORTED");
  held.release();
  expect((await page.request.get(`${root}/view`)).status()).toBe(401);
  await expect(page.getByRole("region", { name: "Your tenants", exact: true })).toHaveCount(0);
  await login(page);
  const empty = await (await page.request.get(`${root}/context`)).text();
  expect(JSON.parse(empty).tenants).toEqual([]); expect(JSON.parse(empty).workspaces).toEqual([]);
  expect(submitted).toEqual([{ name: "Unsent original tenant" }]);
  const after: ProductBootstrap = await (await page.request.get("/api/v1/app/bootstrap")).json();
  expect(after.identity.actorId).toBe(setup.administrationActorId); expect(after.csrfToken).not.toBe(before.csrfToken);
  await info.attach("independent-zero-unsent-effect", { body: empty, contentType: "application/json" });
  await info.attach("exact-unsent-original-and-cancellation", { body: JSON.stringify({ body: original.postDataJSON(), csrfToken: original.headers()["x-csrf-token"], failure: oldRequest.failure() }), contentType: "application/json" });
  await page.getByRole("link", { name: "Administration", exact: true }).click();
  await page.getByRole("textbox", { name: "Tenant name", exact: true }).fill("Fresh deliberate tenant");
  const posted = page.waitForRequest(request => request.url().endsWith(`${root}/tenants`) && request.method() === "POST");
  await page.getByRole("button", { name: "Create tenant", exact: true }).click();
  expect((await posted).headers()["x-csrf-token"]).toBe(after.csrfToken);
  await expect(page.getByRole("region", { name: "Tenant history", exact: true })).toContainText("Tenant created");
  const current: ProductAdministrationContext = await (await page.request.get(`${root}/context`)).json();
  expect(current.tenants.map(tenant => tenant.name)).toEqual(["Fresh deliberate tenant"]);
  const audit = await (await page.request.get(`${root}/tenants/${current.tenants[0]!.id}/audit`)).text();
  expect(JSON.parse(audit).entries.map((entry: { actorId: string; action: string }) => [entry.actorId, entry.action])).toEqual([[setup.administrationActorId, "tenant.created"]]);
  expect(submitted).toEqual([{ name: "Unsent original tenant" }, { name: "Fresh deliberate tenant" }]);
  await info.attach("fresh-deliberate-tenant-audit", { body: audit, contentType: "application/json" });
  await info.attach("distinct-deliberate-browser-envelopes", { body: JSON.stringify(submitted), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("fresh-authority-after-unsent-original.png"), fullPage: true });
});

test("owned Access saves exact native membership and grants while independent newer drafts survive a held reply and refresh", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const { tenant, workspace, bootstrap } = await nativeSetup(page, "Independent04 customer"), target = await nativeActor(page);
  const sent: unknown[] = [];
  page.on("request", request => { if (request.url().endsWith(`${root}/workspaces/${workspace.id}/grants`) && request.method() === "POST") sent.push(request.postDataJSON()); });
  await page.getByRole("tab", { name: "Access", exact: true }).click();
  await page.getByRole("textbox", { name: "Actor identifier", exact: true }).fill(target.actorId);
  const membershipWire = page.waitForRequest(request => request.url().endsWith(`${root}/tenants/${tenant.id}/memberships`) && request.method() === "POST");
  await page.getByRole("button", { name: "Save tenant membership", exact: true }).click();
  expect((await membershipWire).postDataJSON()).toEqual({ actorId: target.actorId, role: "member" });
  await expect(page.getByRole("region", { name: "Tenant memberships", exact: true })).toContainText(target.actorId);
  await select(page, "Workspace grant role", "Airport agent");
  await page.getByRole("textbox", { name: "Grant stations", exact: true }).fill("BOS");
  await select(page, "Grant capability policy", "Selected capabilities");
  await page.getByRole("group", { name: "Allowed read and action capabilities", exact: true }).getByRole("checkbox", { name: "flight.read", exact: true }).check();
  await page.getByRole("textbox", { name: "Invitation stations", exact: true }).fill("JFK");
  const held = await holdReply<ProductAdministrationWorkspace>(page, `**${root}/workspaces/${workspace.id}/grants`);
  try {
    await page.getByRole("button", { name: "Save workspace grant", exact: true }).click();
    const original = await held.started;
    expect(original.status).toBe(201);
    expect(original.request.postDataJSON()).toEqual({ actorId: target.actorId, role: "airport-agent", airlines: ["LAB"], stations: ["BOS"], capabilities: ["flight.read"] });
    expect(original.request.headers()["x-csrf-token"] === bootstrap.csrfToken).toBe(true);
    await page.getByRole("textbox", { name: "Grant stations", exact: true }).fill("JFK");
    await page.getByRole("textbox", { name: "Invitation stations", exact: true }).fill("LAX");
    await page.getByRole("button", { name: "Refresh tenants", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Grant stations", exact: true })).toHaveValue("JFK");
    await expect(page.getByRole("textbox", { name: "Invitation stations", exact: true })).toHaveValue("LAX");
  } finally { held.release(); }
  await expect(page.getByRole("button", { name: "Save workspace grant", exact: true })).toBeEnabled();
  await expect(page.getByRole("combobox", { name: "Workspace grant role", exact: true })).toContainText("Airport agent");
  await expect(page.getByRole("combobox", { name: "Invitation role", exact: true })).toContainText("Observer");
  await expect(page.getByRole("textbox", { name: "Grant stations", exact: true })).toHaveValue("JFK");
  await expect(page.getByRole("textbox", { name: "Invitation stations", exact: true })).toHaveValue("LAX");
  let grants = (await (await page.request.get(`${root}/workspaces/${workspace.id}/grants`)).json()).grants;
  expect(grants).toHaveLength(1); expect(grants[0].stations).toEqual(["BOS"]); expect(grants[0].version).toBe(1);
  expect(sent).toHaveLength(1);
  await select(page, "Grant capability policy", "Role permissions");
  await select(page, "Grant capability policy", "Selected capabilities");
  await page.getByRole("button", { name: "Save workspace grant", exact: true }).click();
  await expect(page.getByRole("region", { name: "Workspace grants", exact: true })).toContainText("No capabilities");
  expect(sent[1]).toEqual({ actorId: target.actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: [] });
  await select(page, "Workspace grant role", "Facilitator"); await select(page, "Grant capability policy", "Role permissions");
  await page.getByRole("button", { name: "Save workspace grant", exact: true }).click();
  await expect(page.getByRole("region", { name: "Workspace grants", exact: true })).toContainText("Role permissions");
  expect(sent[2]).toEqual({ actorId: target.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"] });
  grants = (await (await page.request.get(`${root}/workspaces/${workspace.id}/grants`)).json()).grants;
  expect(grants[0].version).toBe(3); expect(grants[0].capabilities).toBeUndefined();
  await page.getByRole("tab", { name: "Access", exact: true }).focus(); await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Setup", exact: true })).toBeFocused();
  await expect(page.getByRole("tab", { name: "Access", exact: true })).toHaveAttribute("data-state", "active");
  await page.keyboard.press("Enter"); await expect(page.getByRole("textbox", { name: "Workspace name", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Use dark theme", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 460 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("tab", { name: "Access", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Grant stations", exact: true })).toHaveValue("JFK");
  await page.screenshot({ path: info.outputPath("native-access-dark-short.png"), fullPage: true });
});

async function grantReplyLoss(page: Page, info: TestInfo, delivery: "drop" | "deny") {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const { tenant, workspace, headers } = await nativeSetup(page, "Dropped04 customer"), target = await nativeActor(page);
  expect((await page.request.post(`${root}/tenants/${tenant.id}/memberships`, { headers, data: { actorId: target.actorId, role: "member" } })).status()).toBe(201);
  await page.getByRole("tab", { name: "Access", exact: true }).click();
  await page.getByRole("textbox", { name: "Actor identifier", exact: true }).fill(target.actorId);
  await select(page, "Workspace grant role", "Airport agent"); await page.getByRole("textbox", { name: "Grant stations", exact: true }).fill("BOS");
  const sent: unknown[] = []; page.on("request", request => { if (request.url().endsWith(`${root}/workspaces/${workspace.id}/grants`) && request.method() === "POST") sent.push(request.postDataJSON()); });
  const held = await holdReply<ProductAdministrationWorkspace>(page, `**${root}/workspaces/${workspace.id}/grants`, delivery);
  try {
    await page.getByRole("button", { name: "Save workspace grant", exact: true }).click(); expect((await held.started).status).toBe(201);
    await page.getByRole("textbox", { name: "Grant stations", exact: true }).fill("JFK");
  } finally { held.release(); }
  await expect(page.getByText("Administration save not confirmed", { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Grant stations", exact: true })).toHaveValue("JFK");
  await page.getByRole("button", { name: "Refresh tenants", exact: true }).click();
  await expect(page.getByRole("region", { name: "Workspace grants", exact: true })).toContainText("BOS");
  const grants = (await (await page.request.get(`${root}/workspaces/${workspace.id}/grants`)).json()).grants;
  expect(grants).toHaveLength(1); expect(grants[0].version).toBe(1); expect(grants[0].stations).toEqual(["BOS"]);
  expect(sent).toEqual([{ actorId: target.actorId, role: "airport-agent", airlines: ["LAB"], stations: ["BOS"] }]);
}
test("a dropped committed native grant reply retains the original uncertainty without replacing the newer draft or resending", async ({ page }, info) => { await grantReplyLoss(page, info, "drop"); });
test("a controlled denied committed native grant reply retains the original uncertainty without replacing the newer draft or resending", async ({ page }, info) => { await grantReplyLoss(page, info, "deny"); });

test("an issued native invitation supports secure copying through its owned sharing action without persisting its bearer", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  await nativeSetup(page, "Share04 customer"); await page.getByRole("tab", { name: "Access", exact: true }).click();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(page.url()).origin });
  await page.evaluate(() => navigator.clipboard.writeText("Synthetic browser clipboard fixture"));
  expect(await page.evaluate(async () => await navigator.clipboard.readText() === "Synthetic browser clipboard fixture")).toBe(true);
  await page.getByRole("button", { name: "Create workspace invitation", exact: true }).click();
  const issued = page.getByLabel("Workspace invitation token", { exact: true }); await expect(issued).toBeVisible();
  const token = await issued.inputValue(); expect(token.length > 20).toBe(true);
  try {
    await page.getByRole("button", { name: "Copy invitation token", exact: true }).click();
    await expect(page.getByText("Invitation token copied", { exact: true })).toBeVisible();
    expect(await page.evaluate(async value => await navigator.clipboard.readText() === value, token)).toBe(true);
    expect(await page.evaluate(value => [...Object.values(localStorage), ...Object.values(sessionStorage)].some(item => item.includes(value)), token)).toBe(false);
  } finally { await page.evaluate(() => navigator.clipboard.writeText("")); }
});

test("real clipboard handoffs keep copy feedback bound to the original issued invitation and current workspace", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const { tenant, workspace, headers } = await nativeSetup(page, "Copy lifetime04 customer");
  const otherReply = await page.request.post(`${root}/tenants/${tenant.id}/workspaces`, { headers, data: { name: "Copy lifetime second station", mode: "training", airlines: ["LAB"], stations: ["LAX"] } }); expect(otherReply.status()).toBe(201);
  const other: ProductAdministrationWorkspace = await otherReply.json();
  await page.getByRole("button", { name: "Refresh access", exact: true }).click(); await expect(page.getByRole("button", { name: "Refresh access", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Refresh tenants", exact: true }).click(); await page.getByRole("tab", { name: "Access", exact: true }).click();
  await page.getByRole("textbox", { name: "Grant stations", exact: true }).fill("BOS");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(page.url()).origin });
  await page.evaluate(() => navigator.clipboard.writeText("Synthetic browser clipboard fixture"));
  expect(await page.evaluate(async () => await navigator.clipboard.readText() === "Synthetic browser clipboard fixture")).toBe(true);
  await page.getByRole("button", { name: "Create workspace invitation", exact: true }).click();
  const issued = page.getByLabel("Workspace invitation token", { exact: true }); await expect(issued).toBeVisible();
  expect((await page.request.post(`${root}/tenants/${tenant.id}/workspaces`, { headers, data: { name: "Copy lifetime later context", mode: "training", airlines: ["LAB"], stations: ["JFK"] } })).status()).toBe(201);
  await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  await expect(issued).toHaveCount(0); await expect(page.getByRole("button", { name: "Copy invitation token", exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Grant stations", exact: true })).toHaveValue("BOS");
  expect(await page.evaluate(async () => await navigator.clipboard.readText() === "Synthetic browser clipboard fixture")).toBe(true);
  // The native clipboard operation completes first. Only its returned promise is
  // held behind a real health response, so this does not fake a clipboard effect.
  try {
  await page.evaluate(() => {
    const write = navigator.clipboard.writeText.bind(navigator.clipboard);
    Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: async (value: string) => { await write(value); await fetch("/health/live?clipboard-delivery"); } });
  });
  await page.getByRole("button", { name: "Create workspace invitation", exact: true }).click();
  await expect(issued).toBeVisible(); const originalToken = await issued.inputValue();
  const first = await holdReply(page, "**/health/live?clipboard-delivery");
  try {
    await page.getByRole("button", { name: "Copy invitation token", exact: true }).click(); expect((await first.started).status).toBe(200);
    expect(await page.evaluate(async value => await navigator.clipboard.readText() === value, originalToken)).toBe(true);
    await page.getByRole("textbox", { name: "Invitation stations", exact: true }).fill("JFK");
    await expect(issued).toHaveCount(0); await page.getByRole("button", { name: "Create workspace invitation", exact: true }).click(); await expect(issued).toBeVisible();
    expect(await issued.inputValue() === originalToken).toBe(false);
  } finally { first.release(); }
  await expect(page.getByText("Invitation token copied", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Grant stations", exact: true })).toHaveValue("BOS");
  const currentToken = await issued.inputValue();
  await page.getByRole("button", { name: "Copy invitation token", exact: true }).click();
  await expect(page.getByText("Invitation token copied", { exact: true })).toBeVisible(); expect(await page.evaluate(async value => await navigator.clipboard.readText() === value, currentToken)).toBe(true);
  const second = await holdReply(page, "**/health/live?clipboard-delivery");
  try {
    await page.getByRole("button", { name: "Copy invitation token", exact: true }).click(); expect((await second.started).status).toBe(200);
    expect(await page.evaluate(async value => await navigator.clipboard.readText() === value, currentToken)).toBe(true);
    await select(page, "Administration workspace", other.name);
    await expect(page.getByRole("textbox", { name: "Invitation stations", exact: true })).toHaveValue("LAX");
  } finally { second.release(); }
  await expect(issued).toHaveCount(0); await expect(page.getByText("Invitation token copied", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Grant stations", exact: true })).toHaveValue("LAX");
  expect((await (await page.request.get(`${root}/workspaces/${workspace.id}/grants`)).json()).grants).toEqual([]);
  } finally { await page.evaluate(() => navigator.clipboard.writeText("")).catch(() => {}); }
});

test("a decoded native grant remains confirmed when the following grant projection cannot be delivered", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const { tenant, workspace, headers } = await nativeSetup(page, "Known04 customer"), target = await nativeActor(page);
  expect((await page.request.post(`${root}/tenants/${tenant.id}/memberships`, { headers, data: { actorId: target.actorId, role: "member" } })).status()).toBe(201);
  await page.getByRole("tab", { name: "Access", exact: true }).click();
  await expect(page.getByRole("region", { name: "Workspace grants", exact: true })).toBeVisible();
  await page.getByRole("textbox", { name: "Actor identifier", exact: true }).fill(target.actorId);
  await select(page, "Workspace grant role", "Observer"); await select(page, "Grant capability policy", "Selected capabilities");
  await page.route(`**${root}/workspaces/${workspace.id}/grants`, route => route.request().method() === "GET" ? route.abort("failed") : route.continue());
  const saved = page.waitForResponse(response => response.url().endsWith(`/workspaces/${workspace.id}/grants`) && response.request().method() === "POST");
  await page.getByRole("button", { name: "Save workspace grant", exact: true }).click(); expect((await saved).status()).toBe(201);
  await expect(page.getByText(`Workspace grant for ${target.actorId} saved.`, { exact: true })).toBeVisible();
  await expect(page.getByText("Access could not connect. Refresh this view to try again.", { exact: true })).toBeVisible();
  await expect(page.getByText("Administration save not confirmed", { exact: true })).toHaveCount(0);
  await page.unroute(`**${root}/workspaces/${workspace.id}/grants`);
  await page.getByRole("button", { name: "Refresh tenants", exact: true }).click();
  await expect(page.getByRole("region", { name: "Workspace grants", exact: true })).toContainText("No capabilities");
  const grants = (await (await page.request.get(`${root}/workspaces/${workspace.id}/grants`)).json()).grants;
  expect(grants).toHaveLength(1); expect(grants[0].version).toBe(1); expect(grants[0].capabilities).toEqual([]);
  await expect(page.getByText("Administration save not confirmed", { exact: true })).toHaveCount(0);
});

test("returned workspace and membership saves preserve independently edited names, targets and roles in the same administration context", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const { tenant, workspace } = await nativeSetup(page, "Intent04 customer"), target = await nativeActor(page), other = await nativeActor(page, platformEmployee);
  await page.getByRole("tab", { name: "Setup", exact: true }).click();
  await page.getByRole("textbox", { name: "Workspace name", exact: true }).fill("Original saved workspace");
  const workspaceReply = await holdReply<ProductAdministrationWorkspace>(page, `**${root}/tenants/${tenant.id}/workspaces`);
  try {
    await page.getByRole("button", { name: "Create workspace", exact: true }).click(); const original = await workspaceReply.started;
    expect(original.status).toBe(201); expect(original.request.postDataJSON()).toEqual({ name: "Original saved workspace", mode: "training", airlines: ["LAB"], stations: ["JFK"] });
    await page.getByRole("textbox", { name: "Workspace name", exact: true }).fill("Newer independent workspace name");
  } finally { workspaceReply.release(); }
  await expect(page.getByRole("button", { name: "Create workspace", exact: true })).toBeEnabled();
  await expect(page.getByRole("textbox", { name: "Workspace name", exact: true })).toHaveValue("Newer independent workspace name");
  await page.getByRole("button", { name: "Refresh tenants", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Administration workspace", exact: true })).toContainText(workspace.name);
  await expect(page.getByRole("textbox", { name: "Workspace name", exact: true })).toHaveValue("Newer independent workspace name");
  const current: ProductAdministrationContext = await (await page.request.get(`${root}/context`)).json(); expect(current.workspaces.map(value => value.name)).toEqual([workspace.name, "Original saved workspace"]);
  await page.getByRole("tab", { name: "Access", exact: true }).click(); await page.getByRole("textbox", { name: "Actor identifier", exact: true }).fill(target.actorId);
  const membershipReply = await holdReply<{ actorId: string; role: string }>(page, `**${root}/tenants/${tenant.id}/memberships`);
  try {
    await page.getByRole("button", { name: "Save tenant membership", exact: true }).click(); const original = await membershipReply.started;
    expect(original.status).toBe(201); expect(original.request.postDataJSON()).toEqual({ actorId: target.actorId, role: "member" });
    await page.getByRole("textbox", { name: "Actor identifier", exact: true }).fill(other.actorId); await select(page, "Tenant membership role", "Tenant administrator");
    await page.getByRole("textbox", { name: "Invitation stations", exact: true }).fill("BOS");
  } finally { membershipReply.release(); }
  await expect(page.getByRole("button", { name: "Save tenant membership", exact: true })).toBeEnabled();
  await expect(page.getByRole("textbox", { name: "Actor identifier", exact: true })).toHaveValue(other.actorId);
  await expect(page.getByRole("combobox", { name: "Tenant membership role", exact: true })).toContainText("Tenant administrator");
  await expect(page.getByRole("textbox", { name: "Invitation stations", exact: true })).toHaveValue("BOS");
  const members = (await (await page.request.get(`${root}/tenants/${tenant.id}/memberships`)).json()).memberships;
  expect(members.filter((member: { actorId: string }) => member.actorId === target.actorId)).toEqual([{ actorId: target.actorId, role: "member", revoked: 0 }]);
  expect(members.some((member: { actorId: string }) => member.actorId === other.actorId)).toBe(false);
  expect((await (await page.request.get(`${root}/workspaces/${workspace.id}/grants`)).json()).grants).toEqual([]);
});

// Native invitation values are registered before delivery, then redacted from
// retained step/error/text diagnostics. Trace stays off; PNG masks are additional.
test.describe("native invitation lifetimes", () => {
  test("owned invitation forms grant a zero-grant recipient only their exact observer scope through a fixed authenticated route", async ({ page }, info) => {
    await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
    const { workspace, tenant } = await nativeSetup(page, "Recipient04 customer");
    await page.getByRole("tab", { name: "Access", exact: true }).click();
    await page.getByRole("textbox", { name: "Invitation stations", exact: true }).fill("JFK");
    await select(page, "Invitation capability policy", "Selected capabilities");
    await page.getByRole("group", { name: "Invitation capabilities", exact: true }).getByRole("checkbox", { name: "flight.read", exact: true }).check();
    const invitationWire = page.waitForRequest(request => request.url().endsWith(`${root}/workspaces/${workspace.id}/invitations`) && request.method() === "POST");
    await page.getByRole("button", { name: "Create workspace invitation", exact: true }).click();
    expect((await invitationWire).postDataJSON()).toEqual({ role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] });
    const issued = page.getByLabel("Workspace invitation token", { exact: true });
    await expect(issued).toBeVisible(); const token = await issued.inputValue(); expect(token.length > 20).toBe(true);
    expect((await (await page.request.get(`${root}/workspaces/${workspace.id}/grants`)).json()).grants).toEqual([]);
    const audit = await (await page.request.get(`${root}/tenants/${tenant.id}/audit`)).text(); expect(audit.includes(token)).toBe(false);
    await page.getByRole("button", { name: "Refresh tenants", exact: true }).click();
    await expect(page.getByRole("region", { name: "Tenant history", exact: true })).toContainText("Workspace invitation created");
    await expect(issued).toBeVisible(); expect(await issued.inputValue() === token).toBe(true);
    await page.screenshot({ path: info.outputPath("native-invitation-issued.png"), fullPage: true, mask: [page.locator('[data-private="invitation-token"]')] });
    await page.getByRole("button", { name: "Sign out", exact: true }).click(); await login(page, emptyEmployee);
    const before: ProductBootstrap = await (await page.request.get("/api/v1/app/bootstrap")).json(); expect(before.tenants).toEqual([]); expect(before.workspaces).toEqual([]);
    await expect(page.getByRole("link", { name: "Administration", exact: true })).toHaveCount(0);
    await page.getByRole("link", { name: "Join workspace", exact: true }).click(); await expect(page).toHaveURL(/\/app\/invitations\/redeem$/);
    await expect(page.getByRole("heading", { name: "Join an authorized workspace", exact: true })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Actor identifier", exact: true })).toHaveCount(0);
    await fillInvitation(page.getByLabel("Invitation token", { exact: true }), token);
    const redemptionWire = page.waitForRequest(request => request.url().endsWith(`${root}/invitations/redeem`) && request.method() === "POST");
    await page.getByRole("button", { name: "Redeem invitation", exact: true }).click();
    const request = await redemptionWire; expect(request.postDataJSON().token === token).toBe(true); expect(request.headers()["x-csrf-token"] === before.csrfToken).toBe(true);
    await expect(page.getByText("Workspace invitation redeemed", { exact: true })).toBeVisible(); await expect(page.getByLabel("Invitation token", { exact: true })).toHaveValue("");
    const current: ProductAdministrationContext = await (await page.request.get(`${root}/context`)).json();
    expect(current.operator).toBe(false); expect(current.tenants.map(value => value.role)).toEqual(["member"]);
    expect(current.workspaces.map(value => ({ id: value.id, role: value.role, airlines: value.airlines, stations: value.stations, capabilities: value.capabilities }))).toEqual([{ id: workspace.id, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] }]);
    expect((await page.request.get(`${root}/view`)).status()).toBe(403);
    expect(page.url().includes(token)).toBe(false);
    expect(await page.evaluate(value => [...Object.values(localStorage), ...Object.values(sessionStorage)].some(item => item.includes(value)), token)).toBe(false);
    await page.reload(); await expect(page.getByLabel("Invitation token", { exact: true })).toHaveValue("");
    await expect(page.getByRole("link", { name: "Administration", exact: true })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("native-recipient-bounded-access.png"), fullPage: true, mask: [page.locator('[data-private="invitation-token"]')] });
  });

  test("an already issued invitation reply cannot install its bearer or draft after workspace replacement", async ({ page }, info) => {
    await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
    const { workspace, tenant, headers } = await nativeSetup(page, "Replacement04 customer");
    const otherReply = await page.request.post(`${root}/tenants/${tenant.id}/workspaces`, { headers, data: { name: "Independent second workspace", mode: "training", airlines: ["LAB"], stations: ["LAX"] } }); expect(otherReply.status()).toBe(201);
    const other: ProductAdministrationWorkspace = await otherReply.json();
    await page.getByRole("button", { name: "Refresh tenants", exact: true }).click(); await page.getByRole("tab", { name: "Access", exact: true }).click();
    await page.getByRole("textbox", { name: "Invitation stations", exact: true }).fill("JFK");
    const held = await holdReply<ProductWorkspaceInvitation>(page, `**${root}/workspaces/${workspace.id}/invitations`);
    let originalToken = "";
    try {
      await page.getByRole("button", { name: "Create workspace invitation", exact: true }).click(); const original = await held.started;
      expect(original.status).toBe(201); originalToken = original.payload.token;
      await select(page, "Administration workspace", other.name);
      await expect(page.getByRole("textbox", { name: "Invitation stations", exact: true })).toHaveValue("LAX");
    } finally { held.release(); }
    await expect(page.getByRole("button", { name: "Create workspace invitation", exact: true })).toBeEnabled();
    await expect(page.getByLabel("Workspace invitation token", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Invitation stations", exact: true })).toHaveValue("LAX");
    await expect(page.getByText("Administration save not confirmed", { exact: true })).toBeVisible();
    const audit = await (await page.request.get(`${root}/tenants/${tenant.id}/audit`)).text();
    expect(JSON.parse(audit).entries.filter((entry: { action: string; workspaceId: string }) => entry.action === "workspace.invited").map((entry: { workspaceId: string }) => entry.workspaceId)).toEqual([workspace.id]);
    expect(audit.includes(originalToken)).toBe(false); expect(page.url().includes(originalToken)).toBe(false);
    await page.screenshot({ path: info.outputPath("native-invitation-replaced-context.png"), fullPage: true, mask: [page.locator('[data-private="invitation-token"]')] });
  });

  test("identical grant reissue and narrower current authority discard held invitation bytes and old scoped drafts before withdrawal", async ({ page }, info) => {
    await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
    const { tenant, workspace } = await nativeSetup(page, "Current04 customer"), target = await nativeActor(page), operator = await nativeActor(page, administrationEmployee);
    expect((await operator.client.post(`${root}/tenants/${tenant.id}/memberships`, { headers: operator.headers, data: { actorId: target.actorId, role: "member" } })).status()).toBe(201);
    const originalGrant = { actorId: target.actorId, role: "administrator", airlines: ["LAB"], stations: ["JFK", "BOS"], capabilities: ["flight.read"] };
    expect((await operator.client.post(`${root}/workspaces/${workspace.id}/grants`, { headers: operator.headers, data: originalGrant })).status()).toBe(201);
    await page.getByRole("button", { name: "Sign out", exact: true }).click(); await login(page, emptyEmployee);
    await page.getByRole("link", { name: "Administration", exact: true }).click(); await page.getByRole("tab", { name: "Access", exact: true }).click();
    await expect(page.getByRole("button", { name: "Save tenant membership", exact: true })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "Setup", exact: true })).toHaveCount(0);
    await select(page, "Invitation capability policy", "Selected capabilities");
    await page.getByRole("group", { name: "Invitation capabilities", exact: true }).getByRole("checkbox", { name: "flight.read", exact: true }).check();
    await page.getByRole("textbox", { name: "Invitation stations", exact: true }).fill("BOS");
    await page.getByRole("textbox", { name: "Grant stations", exact: true }).fill("BOS");
    const held = await holdReply<ProductWorkspaceInvitation>(page, `**${root}/workspaces/${workspace.id}/invitations`);
    try {
      await page.getByRole("button", { name: "Create workspace invitation", exact: true }).click(); expect((await held.started).status).toBe(201);
      expect((await operator.client.post(`${root}/workspaces/${workspace.id}/grants`, { headers: operator.headers, data: originalGrant })).status()).toBe(201);
      await page.getByRole("button", { name: "Refresh access", exact: true }).click();
      await expect(page.getByRole("textbox", { name: "Invitation stations", exact: true })).toHaveValue("JFK,BOS");
      await expect(page.getByRole("textbox", { name: "Grant stations", exact: true })).toHaveValue("JFK,BOS");
    } finally { held.release(); }
    await expect(page.getByLabel("Workspace invitation token", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Workspace grants", exact: true })).toContainText("Current · 2");
    expect((await operator.client.post(`${root}/workspaces/${workspace.id}/grants`, { headers: operator.headers, data: { ...originalGrant, stations: ["JFK"], capabilities: [] } })).status()).toBe(201);
    await page.getByRole("button", { name: "Refresh access", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Invitation stations", exact: true })).toHaveValue("JFK");
    await select(page, "Invitation capability policy", "Selected capabilities");
    await expect(page.getByRole("group", { name: "Invitation capabilities", exact: true }).getByRole("checkbox")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Workspace grants", exact: true })).toContainText("No capabilities");
    expect((await operator.client.delete(`${root}/workspaces/${workspace.id}/grants/${target.actorId}`, { headers: operator.headers })).status()).toBe(200);
    await page.getByRole("button", { name: "Refresh access", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Grant stations", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Create workspace invitation", exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Administration", exact: true })).toHaveCount(0);
    expect((await page.request.get(`${root}/view`)).status()).toBe(403);
    await page.screenshot({ path: info.outputPath("native-administration-grant-withdrawn.png"), fullPage: true, mask: [page.locator('[data-private="invitation-token"]')] });
  });
});

test("native administration returns to the original admitted Station run and query, and explains current target withdrawal", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await configureAdministration(true); await page.goto("/app/");
  const origin = new URL(page.url()).origin, north = setup.workspaces.north!;
  // The retained Station fixture has a deliberate legacy tenant owner. This one
  // fixture-only grant establishes named tenant administration; every journey,
  // resource read, later grant and withdrawal below uses canonical named auth.
  const provisioned = await page.request.post(`/api/v1/platform/tenants/${north.tenantId}/memberships`, { headers: { Origin: origin, Cookie: setup.operator.cookie, "X-CSRF-Token": setup.operator.csrf }, data: { actorId: setup.administrationActorId, role: "tenant-admin" } }); expect(provisioned.status()).toBe(201);
  const operator = await nativeActor(page, administrationEmployee);
  expect((await operator.client.post(`${root}/workspaces/${north.id}/grants`, { headers: operator.headers, data: { actorId: setup.actorId, role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] } })).status()).toBe(201);
  const legacyJourneys: string[] = [], newRuns: string[] = [];
  page.on("request", request => { if (request.url().includes("/api/v1/platform/")) legacyJourneys.push(request.url()); if (request.url().endsWith("/api/v1/runs") && request.method() === "POST") newRuns.push(request.url()); });
  await login(page, platformEmployee); await select(page, "Workspace", "North Air · North station desk");
  await page.getByRole("link", { name: "Station Board", exact: true }).click(); await expect(page.getByRole("button", { name: "LAB102", exact: true })).toBeVisible();
  await page.getByLabel("Station date", { exact: true }).fill("2026-11-01"); await page.getByRole("button", { name: "Get flights", exact: true }).click();
  await expect(page.getByRole("button", { name: "LAB621", exact: true })).toBeVisible(); await page.getByLabel("Station date", { exact: true }).fill("2026-12-01");
  const runsBefore = await (await page.request.get(`/api/v1/app/workspaces/${north.id}/station-board/runs`)).json(); expect(runsBefore.runs.map((run: { runId: string }) => run.runId)).toEqual([setup.station.runs.north]);
  await page.getByRole("link", { name: "Administration", exact: true }).click(); await page.getByRole("tab", { name: "Access", exact: true }).click();
  await expect(page.getByRole("link", { name: "Return to Station Board", exact: true })).toBeVisible();
  const returned = page.waitForRequest(request => request.url().includes(`/api/v1/app/workspaces/${north.id}/station-board?`));
  await page.getByRole("link", { name: "Return to Station Board", exact: true }).click();
  const request = await returned; expect(new URL(request.url()).searchParams.get("runId")).toBe(setup.station.runs.north); expect(new URL(request.url()).searchParams.get("date")).toBe("2026-11-01");
  await expect(page).toHaveURL(new RegExp(`/app/workspaces/${north.id}/station-board$`)); await expect(page.getByRole("button", { name: "LAB621", exact: true })).toBeVisible();
  await expect(page.getByLabel("Station date", { exact: true })).toHaveValue("2026-12-01");
  expect(await (await page.request.get(`/api/v1/app/workspaces/${north.id}/station-board/runs`)).json()).toEqual(runsBefore);
  await page.getByRole("link", { name: "Administration", exact: true }).click();
  const configuration = JSON.parse(await readFile(setup.configurationPath, "utf8"));
  await writeFile(setup.configurationPath, JSON.stringify({ ...configuration, stationBoard: { ...configuration.stationBoard, enabled: false } }));
  await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  await expect(page.getByText("Original Station destination unavailable", { exact: true })).toBeVisible(); await expect(page.getByRole("link", { name: "Return to Station Board", exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(/\/app\/administration$/); expect(legacyJourneys).toEqual([]); expect(newRuns).toEqual([]);
  await page.screenshot({ path: info.outputPath("native-administration-station-return-withdrawn.png"), fullPage: true });
});
