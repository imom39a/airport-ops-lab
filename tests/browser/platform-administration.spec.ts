import { expect } from "@playwright/test";
import { administrationTaskListSchema, administrationTaskSchema, agentTaskViewSchema, productAccountListSchema, productBootstrapSchema } from "@airline/contracts";
import { test, fillInvitation as fillPassword } from "../support/invitation-diagnostics.js";
import { emptyEmployee, administrationEmployee } from "../support/product-platform-fixture.js";
import { chooseOwned } from "./support/product-home.js";
import { adminRoot, openAgent, askAgent, approveAndExecute, onboard, nativeHeaders, modelProposal, holdAgentReply,
  syntheticEmployee, loginEmployee, configureAdministration, credentialsAbsent, inspectModel } from "./support/administration-agent-browser.js";

test.use({ trace: "off" });

test("a zero-workspace operator starts with Agent and approves exact tenant and workspace changes", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  await openAgent(page); const { bootstrap, headers } = await nativeHeaders(page);
  expect(bootstrap.workspaces).toEqual([]); await expect(page.getByRole("combobox", { name: "Workspace", exact: true })).toBeDisabled();
  for (const tab of ["Users", "Setup", "Access"]) await expect(page.getByRole("tab", { name: tab, exact: true })).toHaveCount(0);
  const planned = await askAgent(page, "Create tenant Coastal Air and Demo workspace Coastal practice for LAB at JFK.",
    { intents: [{ kind: "create-tenant", name: "Coastal Air" }, { kind: "create-workspace", tenant: "Coastal Air", name: "Coastal practice", mode: "demo", airlines: ["LAB"], stations: ["JFK"] }] });
  expect((await (await page.request.get(`${adminRoot}/context`)).json()).tenants).toEqual([]);
  await page.getByText("Exact approved targets and values", { exact: true }).first().press("Enter");
  await expect(page.locator("details[open] pre").first()).toContainText("Coastal Air");
  const done = await approveAndExecute(page, planned); expect(done.receipts).toHaveLength(2);
  for (const path of ["tenants", `tenants/${done.receipts[0]!.resourceId}/workspaces`]) expect((await page.request.post(`${adminRoot}/${path}`, { headers, data: { name: "Bypass attempt" } })).status()).toBe(409);
  await page.getByRole("tab", { name: "Inspect", exact: true }).click();
  await page.getByRole("tab", { name: "Inspect", exact: true }).press("ArrowLeft"); await page.getByRole("tab", { name: "Agent", exact: true }).press("Enter");
  await page.getByRole("button", { name: "Refresh saved tasks", exact: true }).click();
  await page.getByRole("tab", { name: "Inspect", exact: true }).click();
  await expect(page.getByRole("region", { name: "Accessible tenants", exact: true })).toContainText("Coastal Air");
  await expect(page.getByRole("region", { name: "Accessible workspaces", exact: true })).toContainText("Coastal practice");
  await page.screenshot({ path: info.outputPath("agent-configuration-inspection.png"), fullPage: true });
});

test("missing identity fields and duplicate tenant names require exact replies before approval", async ({ page }) => {
  await openAgent(page);
  const task = await askAgent(page, "Create Avery Browser.", { intents: [{ kind: "onboard", name: "Avery Browser", username: "invented.username", email: "invented@example.invalid" }] });
  expect(task.status).toBe("needs-input");
  await expect(page.getByRole("button", { name: "Approve 1 action", exact: true })).toHaveCount(0);
  const input = page.getByRole("region", { name: "Current task", exact: true }).getByRole("textbox");
  await input.fill(syntheticEmployee.username); await page.getByRole("button", { name: "Reply to agent", exact: true }).click();
  await expect(page.getByRole("region", { name: "Current task", exact: true })).toContainText("email");
  await page.getByRole("region", { name: "Current task", exact: true }).getByRole("textbox").fill(syntheticEmployee.email);
  await page.getByRole("button", { name: "Reply to agent", exact: true }).click();
  await expect(page.getByRole("button", { name: "Approve 1 action", exact: true })).toBeVisible();
  expect((await inspectModel()).requests).toHaveLength(1);
  await page.getByRole("button", { name: "Stop task", exact: true }).click();
  for (let index = 0; index < 2; index++) await approveAndExecute(page, await askAgent(page, "Create tenant Duplicate Air.", { intents: [{ kind: "create-tenant", name: "Duplicate Air" }] }));
  const ambiguous = await askAgent(page, "Create Demo workspace Exact practice for LAB at JFK in Duplicate Air.", { intents: [{ kind: "create-workspace", tenant: "Duplicate Air", name: "Exact practice", mode: "demo", airlines: ["LAB"], stations: ["JFK"] }] });
  expect(ambiguous.status).toBe("needs-input"); expect(ambiguous.question?.choices).toHaveLength(2);
  await chooseOwned(page, ambiguous.question!.prompt, ambiguous.question!.choices[1]!.label);
  await page.getByRole("button", { name: "Reply to agent", exact: true }).click();
  await expect(page.getByRole("button", { name: "Approve 1 action", exact: true })).toBeVisible();
  const current = administrationTaskListSchema.parse(await (await page.request.get(`${adminRoot}/agent-tasks`)).json()).tasks.find(saved => saved.id === ambiguous.id)!;
  expect(current.steps[0]!.operation).toMatchObject({ tool: "admin.workspace.create", tenant: { id: ambiguous.question!.choices[1]!.value } });
  expect((await inspectModel()).requests).toHaveLength(4);
});

test("held planning delivery preserves a newer goal and its exact submitted original through refresh", async ({ page }, info) => {
  await openAgent(page); const originalGoal = "Create tenant Held Original Air.";
  await modelProposal({ intents: [{ kind: "create-tenant", name: "Held Original Air" }] });
  const held = await holdAgentReply(page, `${adminRoot}/agent-tasks`);
  await page.getByRole("textbox", { name: "What should the agent do?", exact: true }).fill(originalGoal);
  await page.getByRole("button", { name: "Ask agent", exact: true }).click();
  const original = await held.started;
  try {
    expect(original.request.postDataJSON().goal).toBe(originalGoal); expect(original.payload.receipts).toEqual([]);
    await page.getByRole("textbox", { name: "What should the agent do?", exact: true }).fill("Create tenant Newer Draft Air.");
    await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  } finally { held.release(); }
  await expect(page.getByRole("button", { name: "Approve 1 action", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "What should the agent do?", exact: true })).toHaveValue("Create tenant Newer Draft Air.");
  const done = await approveAndExecute(page, original.payload);
  expect(done.steps[0]!.operation).toMatchObject({ tool: "admin.tenant.create", name: "Held Original Air" });
  const current = await (await page.request.get(`${adminRoot}/context`)).json(); expect(current.tenants.map((tenant: { name: string }) => tenant.name)).toEqual(["Held Original Air"]);
  await page.screenshot({ path: info.outputPath("agent-original-and-newer-goal.png"), fullPage: true });
});

test("an earlier task-list refresh cannot clear a newer returned plan", async ({ page }) => {
  await openAgent(page);
  let release!: () => void, reached!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { reached = resolve; });
  await page.route(`**${adminRoot}/agent-tasks`, async route => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch(), body = await response.body(); reached(); await wait;
    await route.fulfill({ response, body }).catch(() => {});
  }, { times: 1 });
  await page.getByRole("button", { name: "Refresh saved tasks", exact: true }).click(); await started;
  try {
    const returned = await askAgent(page, "Create tenant Newer Plan Air.", { intents: [{ kind: "create-tenant", name: "Newer Plan Air" }] });
    expect(returned.status).toBe("awaiting-approval");
  } finally { release(); }
  await expect(page.getByRole("button", { name: "Approve 1 action", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Current task", exact: true })).toContainText("Newer Plan Air");
});

test("lost committed execute delivery recovers its original receipts with no automatic effect replay", async ({ page }, info) => {
  await openAgent(page); const task = await onboard(page, false);
  await page.getByRole("button", { name: "Approve 1 action", exact: true }).click();
  const input = page.getByLabel(`Initial password for ${syntheticEmployee.name}`, { exact: true }); await expect(input).toBeVisible(); await fillPassword(input, syntheticEmployee.password);
  let posts = 0; page.on("request", request => { if (new URL(request.url()).pathname.endsWith(`/${task.id}/execute`) && request.method() === "POST") posts++; });
  const held = await holdAgentReply(page, `${adminRoot}/agent-tasks/${task.id}/execute`, "drop");
  await page.getByRole("button", { name: "Execute approved task", exact: true }).click(); const original = await held.started;
  expect(original.payload.status).toBe("completed"); expect(original.payload.receipts).toHaveLength(1); held.release();
  await expect(page.getByText("Response not confirmed", { exact: true })).toBeVisible(); await expect(input).toHaveValue("");
  await page.getByRole("button", { name: "Recover original request", exact: true }).click();
  await expect(page.getByRole("region", { name: "Committed receipts", exact: true })).toContainText("Avery Browser");
  expect(posts).toBe(1);
  const listed = productAccountListSchema.parse(await (await page.request.get(`${adminRoot}/accounts?q=${syntheticEmployee.username}`)).json());
  expect(listed.accounts.map(account => account.actorId)).toEqual([original.payload.receipts[0]!.resourceId]);
  const common = await (await page.request.get(`/api/v1/app/agent-tasks?target=${encodeURIComponent(JSON.stringify({ kind: "platform" }))}`)).json();
  expect(common.tasks.flatMap((saved: { actions: unknown[] }) => saved.actions)).toHaveLength(1);
  await credentialsAbsent(page); await page.screenshot({ path: info.outputPath("agent-lost-execute-original-recovery.png"), fullPage: true });
});

test("Stop remains available during pending execute and prevents a canceled dispatch from creating the account", async ({ page }) => {
  await openAgent(page); const task = await onboard(page, false);
  await page.getByRole("button", { name: "Approve 1 action", exact: true }).click();
  const secret = page.getByLabel(`Initial password for ${syntheticEmployee.name}`, { exact: true }); await expect(secret).toBeVisible(); await fillPassword(secret, syntheticEmployee.password);
  let release!: () => void, reached!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { reached = resolve; });
  await page.route(`**${adminRoot}/agent-tasks/${task.id}/execute`, async route => { reached(); await wait; await route.continue().catch(() => {}); }, { times: 1 });
  await page.getByRole("button", { name: "Execute approved task", exact: true }).click(); await started;
  try {
    await expect(secret).toHaveValue(""); await expect(page.getByRole("button", { name: "Stop task", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Stop task", exact: true }).click();
    await expect(page.getByText("The task was stopped.", { exact: false })).toBeVisible();
  } finally { release(); }
  expect(productAccountListSchema.parse(await (await page.request.get(`${adminRoot}/accounts?q=${syntheticEmployee.username}`)).json()).accounts).toEqual([]);
  expect((await page.request.get(`${adminRoot}/agent-tasks/${task.id}`)).status()).toBe(403);
  const original = agentTaskViewSchema.parse(await (await page.request.get(`/api/v1/app/agent-tasks/${task.executionTaskId}`)).json());
  expect(original.status).toBe("canceled"); expect(original.actions).toEqual([]);
  await credentialsAbsent(page);
});

test("same-actor credential replacement retires held plans and private goal drafts", async ({ page }) => {
  await openAgent(page);
  const before = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json());
  await modelProposal({ intents: [{ kind: "create-tenant", name: "Old Device Air" }] });
  const held = await holdAgentReply(page, `${adminRoot}/agent-tasks`);
  await page.getByRole("textbox", { name: "What should the agent do?", exact: true }).fill("Create tenant Old Device Air.");
  await page.getByRole("button", { name: "Ask agent", exact: true }).click(); const original = await held.started;
  try {
    expect((await page.request.post("/api/auth/sign-in/username", { headers: { Origin: new URL(page.url()).origin }, data: { username: administrationEmployee.username, password: administrationEmployee.password } })).status()).toBe(200);
    const after = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json());
    expect(after.identity.actorId).toBe(before.identity.actorId); expect(after.csrfToken).not.toBe(before.csrfToken);
    await page.getByRole("button", { name: "Refresh access", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "What should the agent do?", exact: true })).toHaveValue("");
  } finally { held.release(); }
  await expect(page.getByRole("region", { name: "Current task", exact: true })).toHaveCount(0);
  expect(original.payload.receipts).toEqual([]); expect((await (await page.request.get(`${adminRoot}/context`)).json()).tenants).toEqual([]);
});

test("current module withdrawal removes Administration content and ordinary named login receives no AI authority", async ({ page }) => {
  await openAgent(page); await askAgent(page, "Create tenant Protected Air.", { intents: [{ kind: "create-tenant", name: "Protected Air" }] });
  await configureAdministration(false); await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Administration", exact: true, level: 1 })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Current task", exact: true })).toHaveCount(0);
  await configureAdministration(true); await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await loginEmployee(page, emptyEmployee); await page.goto("/app/administration");
  await expect(page.getByText("Your current access does not include administration.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ask agent", exact: true })).toHaveCount(0);
  const { headers } = await nativeHeaders(page);
  const fixture = await import("./support/administration-agent-browser.js");
  const installationId = (await fixture.administrationFixture()).administrationAgent.installationId;
  expect((await page.request.post(`${adminRoot}/agent-tasks`, { headers, data: { requestId: crypto.randomUUID(), installationId, goal: "Create tenant Unauthorized Air." } })).status()).toBe(403);
});

test("AI installation withdrawal defeats a held approval reply and hides its protected plan and secure input", async ({ page }) => {
  await openAgent(page); const task = await onboard(page, false);
  const { headers } = await nativeHeaders(page);
  const query = encodeURIComponent(JSON.stringify({ kind: "platform" }));
  const catalog = await (await page.request.get(`${adminRoot}/agent-catalog?target=${query}`)).json();
  const installation = catalog.catalog.installations.find((item: { id: string }) => item.id === task.installationId);
  const held = await holdAgentReply(page, `${adminRoot}/agent-tasks/${task.id}/approve`);
  await page.getByRole("button", { name: "Approve 1 action", exact: true }).click(); const original = await held.started;
  expect(original.payload.status).toBe("needs-secret");
  const requestId = crypto.randomUUID();
  try {
    expect((await page.request.patch(`/api/v1/app/agent-installations/${task.installationId}`, { headers: { ...headers, "Idempotency-Key": requestId }, data: { contractVersion: 1, requestId, expectedRevision: installation.revision, enabled: false } })).status()).toBe(200);
    expect((await page.request.get(`${adminRoot}/agent-tasks/${task.id}`)).status()).toBe(403);
    await expect(page.getByRole("region", { name: "Current task", exact: true })).toHaveCount(0);
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
  } finally { held.release(); }
  await expect(page.getByRole("region", { name: "Current task", exact: true })).toHaveCount(0);
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
  expect(productAccountListSchema.parse(await (await page.request.get(`${adminRoot}/accounts?q=${syntheticEmployee.username}`)).json()).accounts).toEqual([]);
});
