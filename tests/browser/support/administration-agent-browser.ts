import { expect, type Page, type Request } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { administrationTaskSchema, productBootstrapSchema, type AdministrationModelProposal, type AdministrationTask } from "@airline/contracts";
import { administrationEmployee } from "../../support/product-platform-fixture.js";
import { fillInvitation as fillPassword } from "../../support/invitation-diagnostics.js";

export const adminRoot = "/api/v1/app/operations/platform";
export const operatingRoot = "/api/v1/app/operations";
export const syntheticEmployee = { username: "avery.browser", name: "Avery Browser", email: "avery.browser@example.invalid", password: "Synthetic-Avery-browser-password-2026" };
export async function administrationFixture() {
  return JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!, "utf8")) as { administrationActorId: string; configurationPath: string;
    administrationAgent: { installationId: string; controlOrigin: string; controlToken: string } };
}
export async function modelProposal(proposal: AdministrationModelProposal) {
  const fixture = (await administrationFixture()).administrationAgent;
  if (!fixture) throw new Error("This test requires the isolated Administration agent cohort.");
  const result = await fetch(`${fixture.controlOrigin}/proposal`, { method: "POST", headers: { Authorization: `Bearer ${fixture.controlToken}`, "Content-Type": "application/json" }, body: JSON.stringify(proposal) });
  expect(result.status).toBe(204);
}
export async function inspectModel() {
  const fixture = (await administrationFixture()).administrationAgent;
  const result = await fetch(`${fixture.controlOrigin}/inspection`, { headers: { Authorization: `Bearer ${fixture.controlToken}` } });
  expect(result.status).toBe(200); return result.json() as Promise<{ requests: unknown[] }>;
}
export async function configureAdministration(enabled: boolean, available = true) {
  const fixture = await administrationFixture(), config = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...config, workspaceAdmin: { enabled, available } }));
}
export async function loginEmployee(page: Page, employee = administrationEmployee) {
  await page.goto("/app/");
  await page.getByRole("textbox", { name: "Username", exact: true }).fill(employee.username);
  await fillPassword(page.getByLabel("Password", { exact: true }), employee.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText(employee.name, { exact: true })).toBeVisible();
}
export async function openAgent(page: Page) {
  await loginEmployee(page); await page.goto("/app/administration");
  await expect(page.getByRole("heading", { name: "Administration", exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Agent", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("combobox", { name: "Agent authority scope", exact: true })).toContainText("Platform account");
  await expect(page.getByText("AI authority required", { exact: true })).toHaveCount(0);
}
export async function askAgent(page: Page, goal: string, proposal: AdministrationModelProposal) {
  await modelProposal(proposal);
  await page.getByRole("textbox", { name: "What should the agent do?", exact: true }).fill(goal);
  const posted = page.waitForResponse(response => new URL(response.url()).pathname === `${adminRoot}/agent-tasks` && response.request().method() === "POST");
  await page.getByRole("button", { name: "Ask agent", exact: true }).click();
  const reply = await posted; expect(reply.status()).toBe(201);
  const task = administrationTaskSchema.parse(await reply.json());
  await expect(page.getByRole("region", { name: "Current task", exact: true })).toContainText(task.goal);
  await expect(page.getByRole("button", { name: "Ask agent", exact: true })).toBeVisible();
  return task;
}
export async function approveAndExecute(page: Page, task: AdministrationTask, password = syntheticEmployee.password) {
  const approvedReply = page.waitForResponse(response => new URL(response.url()).pathname === `${adminRoot}/agent-tasks/${task.id}/approve`);
  await page.getByRole("button", { name: `Approve ${task.steps.length} ${task.steps.length === 1 ? "action" : "actions"}`, exact: true }).click();
  expect((await approvedReply).status()).toBe(200);
  const passwords = page.locator('input[type="password"]');
  await expect(passwords).toHaveCount(task.steps.filter(step => step.needsSecret).length);
  for (const input of await passwords.all()) await fillPassword(input, password);
  const executedReply = page.waitForResponse(response => new URL(response.url()).pathname === `${adminRoot}/agent-tasks/${task.id}/execute`);
  await page.getByRole("button", { name: "Execute approved task", exact: true }).click();
  const reply = await executedReply; expect(reply.status()).toBe(200);
  const done = administrationTaskSchema.parse(await reply.json()); expect(done.status).toBe("completed");
  await expect(page.getByRole("region", { name: "Current task", exact: true }).getByText("Completed", { exact: true })).toBeVisible();
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
  return done;
}
export async function createScope(page: Page, grantSelf = false) {
  const intents: AdministrationModelProposal["intents"] = [
    { kind: "create-tenant", name: "Example Air" },
    { kind: "create-workspace", tenant: "Example Air", name: "Departure practice", mode: "demo", airlines: ["LAB"], stations: ["JFK", "BOS", "ATL", "ORD", "LAX"] },
  ];
  if (grantSelf) intents.push({ kind: "assign-grant", account: administrationEmployee.username, workspace: "Departure practice", role: "facilitator", airlines: ["LAB"], stations: ["JFK", "BOS", "ATL", "ORD", "LAX"] });
  const planned = await askAgent(page, `Create tenant Example Air and Demo workspace Departure practice for LAB at JFK, BOS, ATL, ORD and LAX.${grantSelf ? ` Give ${administrationEmployee.username} facilitator access to Departure practice for LAB at those stations.` : ""}`, { intents });
  const done = await approveAndExecute(page, planned);
  return { tenantId: done.receipts[0]!.resourceId!, workspaceId: done.receipts[1]!.resourceId!, done };
}
export async function onboard(page: Page, withAccess = true) {
  const account = syntheticEmployee;
  return askAgent(page, `Create ${account.name} with username ${account.username} and work email ${account.email}${withAccess ? ", add them to Example Air, and give them airport-agent access to Departure practice" : ""}.`,
    { intents: [{ kind: "onboard", name: account.name, username: account.username, email: account.email, ...(withAccess ? { tenant: "Example Air", workspace: "Departure practice", role: "airport-agent" as const } : {}) }] });
}
export async function nativeHeaders(page: Page) {
  const bootstrap = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json());
  return { bootstrap, headers: { Origin: new URL(page.url()).origin, "X-CSRF-Token": bootstrap.csrfToken } };
}
export async function credentialsAbsent(page: Page, passwords = [syntheticEmployee.password]) {
  const persisted = await page.evaluate(() => JSON.stringify({ local: Object.entries(localStorage), session: Object.entries(sessionStorage), url: location.href }));
  const domain = await (await page.request.get(`${adminRoot}/agent-tasks`)).text();
  const model = JSON.stringify(await inspectModel());
  for (const value of passwords) { expect(persisted.includes(value)).toBe(false); expect(domain.includes(value)).toBe(false); expect(model.includes(value)).toBe(false); }
}
export async function holdAgentReply(page: Page, path: string, delivery: "reply" | "drop" = "reply") {
  let release!: () => void, reached!: (value: { request: Request; payload: AdministrationTask; status: number }) => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<{ request: Request; payload: AdministrationTask; status: number }>(resolve => { reached = resolve; });
  await page.route(`**${path}`, async route => {
    const response = await route.fetch(), body = await response.body();
    reached({ request: route.request(), payload: administrationTaskSchema.parse(JSON.parse(body.toString())), status: response.status() });
    await wait;
    if (delivery === "drop") await route.abort("failed").catch(() => {});
    else await route.fulfill({ response, body }).catch(() => {});
  }, { times: 1 });
  return { started, release };
}
