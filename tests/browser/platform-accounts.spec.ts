import { test, expect, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { productAccountSchema, productAccountListSchema, productAccountAuditSchema, productBootstrapSchema, snapshotSchema } from "@airline/contracts";
import { administrationEmployee } from "../support/product-platform-fixture.js";
import { fillInvitation as fillPassword } from "../support/invitation-diagnostics.js";
import { chooseOwned } from "./support/product-home.js";

const root = "/api/v1/app/operations/platform", operating = "/api/v1/app/operations";
const employee = { username: "browser.employee", name: "Synthetic Browser Employee", email: "browser.employee@example.invalid", password: "Synthetic-browser-employee-password-2026" };
// Credential mutations use sanitized explicit evidence. Never retain network traces.
test.use({ trace: "off" });

async function configuration() {
  const setup = JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!, "utf8")) as { configurationPath: string };
  const previous = JSON.parse(await readFile(setup.configurationPath, "utf8"));
  await writeFile(setup.configurationPath, JSON.stringify({ ...previous, workspaceAdmin: { available: true, enabled: true }, home: { available: true, enabled: true }, passengerDesk: { available: true, enabled: true } }));
  return setup;
}
async function login(page: Page, account = administrationEmployee) {
  await page.goto("/app/");
  await page.getByRole("textbox", { name: "Username", exact: true }).fill(account.username);
  await fillPassword(page.getByLabel("Password", { exact: true }), account.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText(account.name, { exact: true })).toBeVisible();
}
async function openAdministration(page: Page) {
  await configuration(); await login(page); await page.goto("/app/administration");
  await expect(page.getByRole("heading", { name: "Administration", exact: true, level: 1 })).toBeVisible();
}
async function users(page: Page) {
  await page.getByRole("tab", { name: "Users", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Employee accounts", exact: true })).toBeVisible();
}
async function createDraft(page: Page, account = employee) {
  await page.getByRole("textbox", { name: "Employee name", exact: true }).fill(account.name);
  await page.getByRole("textbox", { name: "Employee username", exact: true }).fill(account.username);
  await page.getByRole("textbox", { name: "Work email", exact: true }).fill(account.email);
  await fillPassword(page.getByLabel("Initial password", { exact: true }), account.password);
}
async function createAccount(page: Page, account = employee) {
  await createDraft(page, account);
  const posted = page.waitForResponse(reply => new URL(reply.url()).pathname === `${root}/accounts` && reply.request().method() === "POST");
  await page.getByRole("button", { name: "Create employee account", exact: true }).click();
  const response = await posted; expect(response.status()).toBe(201);
  const created = productAccountSchema.parse(await response.json());
  await expect(page.getByRole("status").filter({ hasText: "Account change confirmed" })).toContainText(account.username);
  await expect(page.getByLabel("Initial password", { exact: true })).toHaveValue("");
  return created;
}
async function findAccount(page: Page, username = employee.username) {
  await page.getByRole("textbox", { name: "Find an employee", exact: true }).fill(username);
  await page.getByRole("button", { name: "Search accounts", exact: true }).click();
  const row = page.getByRole("region", { name: "Employee directory", exact: true }).getByRole("row").filter({ hasText: username });
  await expect(row).toBeVisible(); return row;
}
async function lifecycle(page: Page, action: string, password?: string) {
  const row = await findAccount(page);
  await row.getByRole("button", { name: action, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: action, exact: true });
  await expect(dialog).toContainText(action === "Enable account" ? "fresh sign-in" : "every tenant");
  if (password) await fillPassword(dialog.getByLabel("Replacement password", { exact: true }), password);
  await dialog.getByRole("button", { name: action, exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Account change confirmed" })).toBeVisible();
}
async function storedCredentialsAbsent(page: Page, passwords = [employee.password]) {
  const persisted = await page.evaluate(() => JSON.stringify({ local: Object.entries(localStorage), session: Object.entries(sessionStorage), url: location.href }));
  for (const value of passwords) expect(persisted.includes(value)).toBe(false);
}
async function holdCreation(page: Page, delivery: "reply" | "drop" = "reply") {
  let release!: () => void, reached!: (value: { username: string; name: string; actorId: string }) => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<{ username: string; name: string; actorId: string }>(resolve => { reached = resolve; });
  await page.route(`**${root}/accounts`, async route => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch(), body = await response.body();
    const account = productAccountSchema.parse(JSON.parse(body.toString()));
    reached({ username: account.username, name: account.name, actorId: account.actorId });
    await hold;
    if (delivery === "drop") await route.abort("failed").catch(() => {});
    else await route.fulfill({ response, body }).catch(() => {});
  }, { times: 1 });
  return { started, release };
}

test("Administration creates a live employee, assigns explicit access and attributes an authorized browser check-in before access withdrawal", async ({ page, browser }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  await openAdministration(page);
  await page.getByRole("textbox", { name: "Tenant name", exact: true }).fill("Live Account Air");
  await page.getByRole("button", { name: "Create tenant", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Tenant created", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Setup", exact: true }).click();
  await chooseOwned(page, "Workspace mode", "Demo");
  await page.getByRole("textbox", { name: "Workspace name", exact: true }).fill("Live employee training");
  await page.getByRole("textbox", { name: "Workspace stations", exact: true }).fill("JFK,BOS,ATL,ORD,LAX");
  await page.getByRole("button", { name: "Create workspace", exact: true }).click();
  await expect(page.getByRole("region", { name: "Workspace setup result", exact: true })).toContainText("Live employee training");
  const context = await (await page.request.get(`${root}/context`)).json(), workspace = context.workspaces.find((item: { name: string }) => item.name === "Live employee training");
  await users(page); const account = await createAccount(page);
  const recipientContext = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const recipient = await recipientContext.newPage(); await login(recipient, employee);
    await expect(recipient.getByRole("combobox", { name: "Workspace", exact: true })).toBeDisabled();
    expect((await recipient.request.get(`${root}/accounts`)).status()).toBe(403);
    const ungranted = productBootstrapSchema.parse(await (await recipient.request.get("/api/v1/app/bootstrap")).json());
    expect(ungranted.tenants).toEqual([]); expect(ungranted.workspaces).toEqual([]);
    await recipient.getByRole("button", { name: "Sign out", exact: true }).click();
    await (await findAccount(page)).getByRole("button", { name: "Use for access", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Actor identifier", exact: true })).toHaveValue(account.actorId);
    await page.getByRole("button", { name: "Save tenant membership", exact: true }).click();
    await expect(page.getByRole("region", { name: "Tenant memberships", exact: true }).getByRole("row").filter({ hasText: account.actorId })).toContainText("member");
    await chooseOwned(page, "Workspace grant role", "Facilitator");
    await page.getByRole("button", { name: "Save workspace grant", exact: true }).click();
    await expect(page.getByRole("region", { name: "Workspace grants", exact: true }).getByRole("row").filter({ hasText: account.actorId })).toContainText("facilitator");
    await login(recipient, employee);
    const bootstrap = productBootstrapSchema.parse(await (await recipient.request.get("/api/v1/app/bootstrap")).json());
    expect(bootstrap.identity.actorId).toBe(account.actorId);
    const headers = { Origin: new URL(recipient.url()).origin, "X-CSRF-Token": bootstrap.csrfToken };
    expect((await recipient.request.get(`${operating}/runs?workspaceId=${workspace.id}`)).ok()).toBe(true);
    const createdRun = await recipient.request.post(`${operating}/runs`, { headers, data: { workspaceId: workspace.id, kind: "staff", preset: "normal" } }); expect(createdRun.status()).toBe(201);
    const run = snapshotSchema.parse(await createdRun.json());
    const workstation = await recipient.request.post(`${operating}/runs/${run.runId}/workstations`, { headers, data: { mode: "lobby", station: "JFK" } }); expect(workstation.status()).toBe(201);
    const desk = await workstation.json(), leg = run.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!, seat = run.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === "20A")!;
    const assigned = await recipient.request.post(`${operating}/runs/${run.runId}/commands`, { headers, data: { operationId: randomUUID(), command: "assignSeat", workstationId: desk.workstationId, expected: { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision }, payload: { passengerLegId: leg.id, seat: seat.label } } }); expect(assigned.status()).toBe(200);
    const passenger = run.state.passengers.find(row => row.id === leg.passengerId)!;
    await recipient.goto(`/app/workspaces/${workspace.id}/passenger-desk/reservations/${passenger.reservationId}/overview?runId=${run.runId}`);
    await expect(recipient.getByRole("heading", { name: "Passenger Desk", exact: true, level: 1 })).toBeVisible();
    const sibling = run.state.passengers.find(row => row.id === "pax-002")!;
    await recipient.getByRole("region", { name: "Passenger roster", exact: true }).getByRole("checkbox", { name: `Select ${sibling.givenName} ${sibling.familyName}`, exact: true }).uncheck();
    await recipient.getByRole("button", { name: "Check in 1 selected traveller", exact: true }).click();
    await expect(recipient.getByRole("status", { name: "Party check-in results", exact: true })).toContainText("Completed");
    const updated = snapshotSchema.parse(await (await recipient.request.get(`${operating}/runs/${run.runId}/snapshot`)).json());
    expect(updated.state.passengerLegs.find(row => row.id === leg.id)!.accepted).toBe(true);
    expect(updated.state.audit.filter(row => row.command === "checkIn").map(row => row.actorId)).toEqual([account.actorId]);
    await storedCredentialsAbsent(page); await storedCredentialsAbsent(recipient);
    await page.getByRole("region", { name: "Workspace grants", exact: true }).getByRole("row").filter({ hasText: account.actorId }).getByRole("button", { name: "Withdraw workspace access", exact: true }).click();
    await expect(page.getByRole("region", { name: "Workspace grants", exact: true }).getByRole("row").filter({ hasText: account.actorId })).toContainText("Withdrawn");
    expect((await recipient.request.get(`${operating}/runs/${run.runId}/snapshot`)).status()).toBe(403);
    await recipient.getByRole("button", { name: "Refresh access", exact: true }).click();
    await expect(recipient.getByRole("heading", { name: "Passenger Desk", exact: true, level: 1 })).toHaveCount(0);
    await page.getByRole("region", { name: "Tenant memberships", exact: true }).getByRole("row").filter({ hasText: account.actorId }).getByRole("button", { name: "Withdraw tenant membership", exact: true }).click();
    await expect(page.getByRole("region", { name: "Tenant memberships", exact: true }).getByRole("row").filter({ hasText: account.actorId })).toContainText("Withdrawn");
    expect(productBootstrapSchema.parse(await (await recipient.request.get("/api/v1/app/bootstrap")).json()).tenants).toEqual([]);
    await users(page); await findAccount(page);
    await page.screenshot({ path: info.outputPath("live-employee-directory.png"), fullPage: true });
    await info.attach("authorized-operation-attribution", { contentType: "application/json", body: JSON.stringify({ actorId: account.actorId, accepted: true, tenantId: workspace.tenantId, workspaceId: workspace.id, runId: run.runId, checkInActorId: updated.state.audit.find(row => row.command === "checkIn")!.actorId, accessWithdrawn: true }) });
  } finally { await recipientContext.close(); }
});

test("live lifecycle forms reset disable enable and revoke the same employee and remove private browser state", async ({ page, browser }, info) => {
  await openAdministration(page); await users(page); const account = await createAccount(page);
  const recipientContext = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const replacement = "Synthetic-browser-reset-password-2026";
  try {
    const recipient = await recipientContext.newPage(); await login(recipient, employee);
    await lifecycle(page, "Reset password", replacement);
    expect((await recipient.request.get("/api/v1/app/session")).status()).toBe(401);
    await recipient.getByRole("button", { name: "Refresh access", exact: true }).click();
    await expect(recipient.getByRole("heading", { name: "Welcome back", exact: true })).toBeVisible();
    await recipient.getByRole("textbox", { name: "Username", exact: true }).fill(employee.username);
    await fillPassword(recipient.getByLabel("Password", { exact: true }), employee.password);
    await recipient.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(recipient.getByText("The username or password did not match.", { exact: true })).toBeVisible();
    await login(recipient, { ...employee, password: replacement });
    await lifecycle(page, "Disable account");
    await expect((await findAccount(page)).getByText("Disabled", { exact: true })).toBeVisible();
    expect((await recipient.request.get("/api/v1/app/session")).status()).toBe(401);
    await lifecycle(page, "Enable account");
    expect((await recipient.request.get("/api/v1/app/session")).status()).toBe(401);
    await login(recipient, { ...employee, password: replacement });
    await lifecycle(page, "Revoke device sessions");
    expect((await recipient.request.get("/api/v1/app/session")).status()).toBe(401);
    await storedCredentialsAbsent(page, [employee.password, replacement]);
    const listed = productAccountListSchema.parse(await (await page.request.get(`${root}/accounts?q=${employee.username}`)).json());
    expect(listed.accounts[0]).toMatchObject({ actorId: account.actorId, enabled: true, authorizationRevision: 5 });
    const history = productAccountAuditSchema.parse(await (await page.request.get(`${root}/accounts/audit`)).json());
    expect(history.entries.filter(entry => entry.subjectActorId === account.actorId).map(entry => entry.action)).toEqual(["account.revoked", "account.enabled", "account.disabled", "account.reset", "account.created"]);
    await page.screenshot({ path: info.outputPath("live-account-lifecycle-history.png"), fullPage: true });
  } finally { await recipientContext.close(); }
});

test("a held live creation confirms its original account and preserves a newer draft through same-context refresh", async ({ page }, info) => {
  await openAdministration(page); await users(page); await createDraft(page);
  const held = await holdCreation(page); const submit = page.getByRole("button", { name: "Create employee account", exact: true });
  await submit.click(); const original = await held.started;
  try {
    await expect(page.getByLabel("Initial password", { exact: true })).toHaveValue("");
    await page.getByRole("textbox", { name: "Employee name", exact: true }).fill("Newer Employee Draft");
    await page.getByRole("textbox", { name: "Employee username", exact: true }).fill("newer.employee");
    await page.getByRole("textbox", { name: "Work email", exact: true }).fill("newer.employee@example.invalid");
    await page.getByRole("button", { name: "Refresh tenants", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Employee name", exact: true })).toHaveValue("Newer Employee Draft");
  } finally { held.release(); }
  await expect(page.getByRole("status").filter({ hasText: "Account change confirmed" })).toContainText(employee.username);
  await expect(page.getByRole("textbox", { name: "Employee username", exact: true })).toHaveValue("newer.employee");
  expect(original.username).toBe(employee.username); expect(original.name).toBe(employee.name);
  const list = productAccountListSchema.parse(await (await page.request.get(`${root}/accounts?q=newer.employee`)).json()); expect(list.accounts).toEqual([]);
  await storedCredentialsAbsent(page);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("live-users-narrow-newer-draft.png"), fullPage: true });
});

test("lost account creation delivery retains only nonsecret uncertainty and never automatically replays", async ({ page }, info) => {
  await openAdministration(page); await users(page); await createDraft(page);
  let posts = 0; page.on("request", request => { if (new URL(request.url()).pathname === `${root}/accounts` && request.method() === "POST") posts++; });
  const held = await holdCreation(page, "drop");
  await page.getByRole("button", { name: "Create employee account", exact: true }).click(); await held.started; held.release();
  await expect(page.getByText("Account change not confirmed", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Initial password", { exact: true })).toHaveValue("");
  await page.getByRole("button", { name: "Refresh accounts", exact: true }).click();
  await expect(page.getByRole("region", { name: "Employee directory", exact: true })).toContainText(employee.username);
  expect(posts).toBe(1); await storedCredentialsAbsent(page);
  await expect(page.getByRole("region", { name: "Account history", exact: true })).toContainText("Account created");
  await page.screenshot({ path: info.outputPath("live-account-unconfirmed-recovery.png"), fullPage: true });
});

test("tenant replacement retires password inputs and held account projections without changing the committed original", async ({ page }) => {
  await openAdministration(page);
  const bootstrap = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json());
  const headers = { Origin: new URL(page.url()).origin, "X-CSRF-Token": bootstrap.csrfToken };
  for (const name of ["First Employee Tenant", "Second Employee Tenant"]) expect((await page.request.post(`${root}/tenants`, { headers, data: { name } })).status()).toBe(201);
  await page.getByRole("button", { name: "Refresh tenants", exact: true }).click();
  await chooseOwned(page, "Customer tenant", "First Employee Tenant"); await users(page); await createDraft(page);
  const held = await holdCreation(page);
  await page.getByRole("button", { name: "Create employee account", exact: true }).click(); const original = await held.started;
  try {
    await chooseOwned(page, "Customer tenant", "Second Employee Tenant");
    await expect(page.getByRole("textbox", { name: "Employee name", exact: true })).toHaveValue("");
    await expect(page.getByLabel("Initial password", { exact: true })).toHaveValue("");
  } finally { held.release(); }
  await expect(page.getByRole("status").filter({ hasText: "Account change confirmed" })).toHaveCount(0);
  const list = productAccountListSchema.parse(await (await page.request.get(`${root}/accounts?q=${employee.username}`)).json());
  expect(list.accounts.map(account => account.actorId)).toEqual([original.actorId]);
  await storedCredentialsAbsent(page);
});
