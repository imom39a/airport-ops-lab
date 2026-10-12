import { openReaderSetup } from "./support/native-reader-ui";
import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { agentTaskViewSchema, agentTaskControlSchema, agentTaskMutationAckSchema, agentTaskRequestOutcomeSchema, canonicalAgentTaskRequest, commandEnvelopeSchema, originalRunResultSchema, productBootstrapSchema, type AgentTaskView } from "@airline/contracts";
import { scannerPairingReplySchema, scannerStateSchema } from "@airline/contracts/scanner";
import { administrationEmployee } from "../support/product-platform-fixture.js";
import { currentNativeRun, nativeOperating } from "./support/product-home.js";
import { holdNextRequest } from "./helpers.js";

type GateFixture = { workspaceId: string; tenantId: string; runId: string; installationId: string; actorId: string };
async function openSelectedGate(page: Page, prepare?: (fixture: GateFixture) => Promise<void>) {
  const metadata = JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!, "utf8"));
  const fixture = metadata.agent as GateFixture;
  expect(fixture).toBeTruthy();
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/app/");
  await page.getByRole("textbox", { name: "Username", exact: true }).fill(administrationEmployee.username);
  await page.getByLabel("Password", { exact: true }).fill(administrationEmployee.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText(administrationEmployee.name, { exact: true })).toBeVisible();
  if (prepare) await prepare(fixture);
  await page.goto(`/app/workspaces/${fixture.workspaceId}/gate/flights/leg-102-20261004/manifest?runId=${fixture.runId}`);
  await expect(page.getByRole("heading", { name: "Gate", exact: true, level: 1 })).toBeVisible();
  const current = await currentNativeRun(page, fixture.runId), person = current.state.passengers.find(row => row.id === "pax-003")!, reservation = current.state.reservations.find(row => row.id === person.reservationId)!;
  await page.getByRole("textbox", { name: "Filter Gate traveller, PNR, or seat", exact: true }).fill("Lina Patel");
  await page.getByRole("region", { name: "Flight manifest", exact: true }).getByRole("row").filter({ has: page.getByText(reservation.locator, { exact: true }) }).getByRole("button", { name: "Lina Patel", exact: true }).click();
  await expect(page.getByRole("region", { name: "Active Gate traveller", exact: true })).toContainText("Lina Patel");
  await page.getByRole("button", { name: "Delegate exception", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Delegated goal", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start task", exact: true })).toBeEnabled();
  return fixture;
}
const lina = (run: Awaited<ReturnType<typeof currentNativeRun>>) => run.state.passengerLegs.find(row => row.id === "pax-003-leg-102")!;
async function currentTask(page: Page, taskId: string): Promise<AgentTaskView> {
  const response = await page.request.get(`/api/v1/app/agent-tasks/${taskId}`); expect(response.status()).toBe(200);
  return agentTaskViewSchema.parse(await response.json());
}

test("AGENT-GATE-01 staff reviews and separately approves Lina's exact hold before the native check-in handoff", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await openSelectedGate(page), before = await currentNativeRun(page, fixture.runId);
  const admission = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/app/agent-tasks" && response.request().method() === "POST");
  await page.getByRole("textbox", { name: "Delegated goal", exact: true }).fill("Review and resolve Lina's synthetic eligibility hold.");
  await page.getByRole("button", { name: "Start task", exact: true }).click();
  const created = await admission; expect(created.status()).toBe(201); const task = agentTaskViewSchema.parse(await created.json());
  expect(task.scope.payload.passengerLegId).toBe("pax-003-leg-102"); expect(task.scope.payload.flightLegId).toBe("leg-102-20261004");
  const workbench = page.getByRole("region", { name: "AI task workbench", exact: true });
  await expect(workbench.getByRole("button", { name: "Record staff review", exact: true })).toBeDisabled();
  await workbench.getByRole("radio", { name: "Cleared for this synthetic procedure", exact: true }).click();
  await workbench.getByRole("textbox", { name: "Staff review note", exact: true }).fill("I reviewed the synthetic eligibility facts for this exact traveller.");
  await workbench.getByRole("button", { name: "Record staff review", exact: true }).click();
  await expect(workbench.getByRole("button", { name: "Approve exact change", exact: true })).toBeEnabled();
  expect(lina(await currentNativeRun(page, fixture.runId))).toEqual(lina(before));
  await workbench.getByRole("button", { name: "Approve exact change", exact: true }).click();
  await expect.poll(async () => (await currentTask(page, task.taskId)).status).toBe("completed");
  await workbench.getByRole("button", { name: "Refresh task", exact: true }).click();
  await workbench.getByRole("tab", { name: "Result", exact: true }).click();
  await expect(workbench).toContainText("Not accepted"); await expect(workbench).toContainText("Not boarded");
  const after = await currentNativeRun(page, fixture.runId); expect(lina(after)).toMatchObject({ hold: null, accepted: false, boarded: false, revision: lina(before).revision + 1 });
  expect(after.state.boardingDocuments).toEqual(before.state.boardingDocuments); expect(after.state.bags).toEqual(before.state.bags); expect(after.state.workstations).toEqual(before.state.workstations); expect(after.state.devices).toEqual(before.state.devices);
  const completed = await currentTask(page, task.taskId); expect(completed.actions).toHaveLength(1); expect(completed.actions[0]!.state).toBe("committed");
  const handoff = workbench.getByRole("button", { name: "Open Passenger Desk for check-in", exact: true }); await handoff.click();
  await expect(page).toHaveURL(new RegExp(`/workspaces/${fixture.workspaceId}/passenger-desk/flights/leg-102-20261004/overview\\?runId=${fixture.runId}`));
  expect(new URL(page.url()).searchParams.get("passengerLegId")).toBe("pax-003-leg-102");
  await expect(page.getByRole("heading", { name: "Passenger Desk", exact: true, level: 1 })).toBeVisible(); await expect(page.getByRole("region", { name: "Active traveller", exact: true })).toContainText("Lina Patel");
  expect(lina(await currentNativeRun(page, fixture.runId))).toEqual(lina(after));
  await info.attach("gate-agent-independent-native-facts", { body: JSON.stringify({ taskId: task.taskId, before: lina(before), after: lina(after), execution: completed.actions[0]!.execution, nativeDestination: page.url(), effects: completed.actions.length }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("agent-native-check-in-handoff.png"), fullPage: true });
});

test("AGENT-GATE-04 a lost committed Pause reply reloads its exact original before a fresh typed investigation mandate", async ({ page }, info) => {
  const fixture = await openSelectedGate(page), before = await currentNativeRun(page, fixture.runId);
  const admission = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/app/agent-tasks" && response.request().method() === "POST");
  await page.getByRole("textbox", { name: "Delegated goal", exact: true }).fill("Private synthetic paused Gate remedy.");
  await page.getByRole("button", { name: "Start task", exact: true }).click();
  const created = await admission; expect(created.status()).toBe(201); const task = agentTaskViewSchema.parse(await created.json());
  const workbench = page.getByRole("region", { name: "AI task workbench", exact: true });
  await expect(workbench.getByRole("button", { name: "Record staff review", exact: true })).toBeVisible();
  let pauseRequest: ReturnType<typeof agentTaskControlSchema.parse> | undefined, pausePosts = 0, pauseCommitted!: () => void;
  const lostPauseReply = new Promise<void>(resolve => { pauseCommitted = resolve; });
  await page.route(`**/api/v1/app/agent-tasks/${task.taskId}/control`, async route => {
    pausePosts++; pauseRequest = agentTaskControlSchema.parse(route.request().postDataJSON()); expect(pauseRequest.action).toBe("pause");
    const response = await route.fetch(); expect(response.status()).toBe(200); expect(agentTaskMutationAckSchema.parse(await response.json()).taskId).toBe(task.taskId);
    try { await route.abort("failed"); } catch { /* The current scope_revoked notification may already abort delivery. */ }
    pauseCommitted();
  }, { times: 1 });
  await workbench.getByRole("button", { name: "Pause task", exact: true }).click();
  await lostPauseReply; expect(pauseRequest).toBeTruthy();
  await expect.poll(async () => (await currentTask(page, task.taskId)).status).toBe("suspended");
  await page.goto(`/app/workspaces/${fixture.workspaceId}/agent-work`);
  await expect(page.getByRole("heading", { name: "Agent work", exact: true, level: 1 })).toBeVisible();
  await page.getByRole("row").filter({ has: page.getByText("Task authority requires renewal", { exact: true }) }).getByRole("button", { name: "View task", exact: true }).click();
  await expect(workbench).not.toContainText("Private synthetic paused Gate remedy.");
  await expect(workbench.getByRole("button", { name: "Record staff review", exact: true })).toHaveCount(0);
  await workbench.getByText("Renew task mandate", { exact: true }).click();
  const investigation = workbench.getByRole("radio", { name: "Investigate this exact exception", exact: true });
  await expect(investigation).toBeDisabled();
  const saved = await page.evaluate(() => [...Object.entries(localStorage), ...Object.entries(sessionStorage)].filter(([key]) => key.includes("agent-request")).map(([, value]) => JSON.parse(value)));
  const pauseDigest = createHash("sha256").update(canonicalAgentTaskRequest("POST", `/api/v1/app/agent-tasks/${task.taskId}/control`, pauseRequest!)).digest("hex");
  expect(saved).toHaveLength(1); expect(saved[0]).toMatchObject({ routeFamily: "task.control", taskId: task.taskId, requestId: pauseRequest!.requestId, requestDigest: pauseDigest });
  const originalReply = page.waitForResponse(response => new URL(response.url()).pathname === `/api/v1/app/agent-requests/${pauseRequest!.requestId}` && response.request().method() === "GET");
  await workbench.getByRole("button", { name: "Check original request", exact: true }).click();
  const original = await originalReply; expect(original.status()).toBe(200);
  expect(agentTaskRequestOutcomeSchema.parse(await original.json())).toMatchObject({ state: "admitted", taskId: task.taskId, requestId: pauseRequest!.requestId, requestDigest: pauseDigest });
  await expect(workbench.getByRole("button", { name: "Check original request", exact: true })).toHaveCount(0);
  await expect(investigation).toBeEnabled();
  await investigation.click();
  await workbench.getByRole("combobox", { name: "New mandate duration", exact: true }).click();
  await page.getByRole("option", { name: "5 minutes", exact: true }).click();
  const renewalReply = page.waitForResponse(response => new URL(response.url()).pathname === `/api/v1/app/agent-tasks/${task.taskId}/control` && response.request().method() === "POST");
  await workbench.getByRole("button", { name: "Renew exact task mandate", exact: true }).click();
  const renewed = await renewalReply; expect(renewed.status()).toBe(200);
  const control = renewed.request().postDataJSON(); expect(control).toMatchObject({ action: "renew", mode: "investigate", durationSeconds: 300, allowedEffects: [], recipeControlInput: { requestedRemedies: [] } });
  await expect.poll(async () => (await currentTask(page, task.taskId)).status).toBe("completed");
  const current = await currentTask(page, task.taskId); expect(current.generation).toBeGreaterThan(task.generation); expect(current.mode).toBe("investigate"); expect(current.scope).toEqual(task.scope); expect(current.actions).toHaveLength(0); expect(current.reviews).toHaveLength(0);
  expect(lina(await currentNativeRun(page, fixture.runId))).toEqual(lina(before));
  expect(pausePosts).toBe(1);
  await info.attach("paused-task-typed-renewal", { body: JSON.stringify({ taskId: task.taskId, originalGeneration: task.generation, renewedGeneration: current.generation, originalPause: { requestId: pauseRequest!.requestId, requestDigest: pauseDigest, posts: pausePosts, recoveredState: "admitted" }, submittedControl: control, exactScopeRetained: true, zeroNativeEffects: true }), contentType: "application/json" });
});

test("AGENT-GATE-05 actual scope-revoked SSE clears private review content before a held committed review reply returns", async ({ page }, info) => {
  const fixture = await openSelectedGate(page), before = await currentNativeRun(page, fixture.runId), goal = "Private synthetic Gate task during held staff review.";
  const live = page.waitForResponse(response => /^\/api\/v1\/app\/agent-tasks\/[^/]+\/events$/.test(new URL(response.url()).pathname));
  const admission = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/app/agent-tasks" && response.request().method() === "POST");
  await page.getByRole("textbox", { name: "Delegated goal", exact: true }).fill(goal); await page.getByRole("button", { name: "Start task", exact: true }).click();
  const created = await admission; expect(created.status()).toBe(201); const task = agentTaskViewSchema.parse(await created.json()); expect((await live).status()).toBe(200);
  const workbench = page.getByRole("region", { name: "AI task workbench", exact: true });
  await workbench.getByRole("radio", { name: "Cleared for this synthetic procedure", exact: true }).click();
  await workbench.getByRole("textbox", { name: "Staff review note", exact: true }).fill("Private synthetic review note that must disappear on withdrawal.");
  let reached!: () => void, release!: () => void; const held = new Promise<void>(resolve => { reached = resolve; }), released = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**/api/v1/app/agent-tasks/${task.taskId}/reviews`, async route => {
    const response = await route.fetch(); expect(response.status()).toBe(201); reached(); await released;
    try { await route.fulfill({ response }); } catch { /* Revocation can abort the original in-flight browser request. */ }
  }, { times: 1 });
  try {
    await workbench.getByRole("button", { name: "Record staff review", exact: true }).click(); await held;
    await expect(workbench).toContainText(goal);
    const listed = await page.request.get(`/api/v1/app/agent-installations/${fixture.installationId}/grants`); expect(listed.status()).toBe(200);
    const grant = (await listed.json()).grants.find((value: { actorId: string }) => value.actorId === fixture.actorId); expect(grant).toBeTruthy();
    const bootstrap = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json()), requestId = crypto.randomUUID();
    const revoked = await page.request.delete(`/api/v1/app/agent-installations/${fixture.installationId}/grants/${fixture.actorId}`, { headers: { Origin: new URL(page.url()).origin, "X-CSRF-Token": bootstrap.csrfToken, "Idempotency-Key": requestId }, data: { contractVersion: 1, requestId, expectedRevision: grant.revision } }); expect(revoked.status()).toBe(200);
    await expect(workbench).not.toContainText(goal);
    await expect(workbench.getByRole("textbox", { name: "Staff review note", exact: true })).toHaveCount(0);
    await expect(workbench.getByRole("button", { name: "Approve exact change", exact: true })).toHaveCount(0);
    expect((await page.request.get(`/api/v1/app/agent-tasks/${task.taskId}`)).status()).toBe(403);
    release(); await expect(workbench).not.toContainText(goal); await expect(workbench.getByRole("textbox", { name: "Staff review note", exact: true })).toHaveCount(0);
    expect(lina(await currentNativeRun(page, fixture.runId))).toEqual(lina(before));
    await info.attach("actual-sse-held-review-withdrawal", { body: JSON.stringify({ taskId: task.taskId, heldReviewWasCommitted: true, oldContentClearedBeforeRelease: true, taskReadDeniedAfterWithdrawal: true, zeroNativeEffects: true }), contentType: "application/json" });
  } finally { release(); }
});

test("AGENT-GATE-02 a lost admitted create reply reloads the same task from a minimal original index", async ({ page }, info) => {
  const fixture = await openSelectedGate(page), before = await currentNativeRun(page, fixture.runId);
  let taskId = "", submitted = "", createCount = 0;
  let committed!: () => void;
  const createCommitted = new Promise<void>(resolve => { committed = resolve; });
  await page.route("**/api/v1/app/agent-tasks", async route => {
    if (route.request().method() !== "POST") { await route.continue(); return; }
    createCount++; submitted = route.request().postData() ?? "";
    const response = await route.fetch(); expect(response.status()).toBe(201); taskId = agentTaskViewSchema.parse(await response.json()).taskId;
    await route.abort("failed");
    committed();
  }, { times: 1 });
  await page.getByRole("textbox", { name: "Delegated goal", exact: true }).fill("Private synthetic goal: resolve Lina's selected hold.");
  await page.getByRole("button", { name: "Start task", exact: true }).click();
  await createCommitted;
  await expect(page.getByRole("button", { name: "Check original request", exact: true })).toBeVisible(); expect(taskId).not.toBe("");
  const saved = await page.evaluate(() => [...Object.entries(localStorage), ...Object.entries(sessionStorage)].filter(([key]) => key.includes("agent-request")).map(([key, value]) => ({ key, value })));
  expect(saved).toHaveLength(1); const exact = JSON.parse(submitted);
  for (const value of saved) { expect(value.value).toContain(exact.requestId); expect(value.value).not.toContain("Lina"); expect(value.value).not.toContain("Private synthetic goal"); expect(value.value).not.toContain("holdFingerprint"); expect(value.value).not.toContain("recipeInput"); }
  await page.goto(`/app/workspaces/${fixture.workspaceId}/agent-work`);
  await expect(page.getByRole("button", { name: "Check original request", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Check original request", exact: true }).click();
  await expect(page.getByRole("button", { name: "Record staff review", exact: true })).toBeVisible();
  await page.getByText("Task and authority identities", { exact: true }).click(); await expect(page.getByRole("region", { name: "AI task workbench", exact: true })).toContainText(taskId);
  expect(createCount).toBe(1); expect(lina(await currentNativeRun(page, fixture.runId))).toEqual(lina(before)); expect((await currentTask(page, taskId)).actions).toHaveLength(0);
  await info.attach("lost-create-original-recovery", { body: JSON.stringify({ taskId, requestId: exact.requestId, saved, createCount, zeroEffects: true, runId: fixture.runId, nativeOperating }), contentType: "application/json" });
});

test("AGENT-GATE-03 background AI completion retains reader focus and Agent work navigation waits for confirmed pause", async ({ page }, info) => {
  const fixture = await openSelectedGate(page, async fixture => {
    const root = `${nativeOperating}/runs/${fixture.runId}`, bootstrap = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json());
    const headers = { Origin: new URL(page.url()).origin, "X-CSRF-Token": bootstrap.csrfToken };
    const lobbyReply = await page.request.post(root + "/workstations", { headers, data: { mode: "lobby", station: "JFK" } }); expect(lobbyReply.status()).toBe(201);
    const advance = commandEnvelopeSchema.parse({ operationId: crypto.randomUUID(), command: "advance", workstationId: (await lobbyReply.json()).workstationId, expected: {}, payload: { flightLegId: "leg-102-20261004", milestone: "boarding-open" } });
    expect([200, 202]).toContain((await page.request.post(root + "/commands", { headers, data: advance })).status());
    await expect.poll(async () => originalRunResultSchema.parse(await (await page.request.get(`${nativeOperating}/originals/runs/${fixture.runId}/operations/${advance.operationId}`)).json()).receipt.outcome.status).toBe("committed");
  }), root = `${nativeOperating}/runs/${fixture.runId}`;
  const flight = (await currentNativeRun(page, fixture.runId)).state.flights.find(row => row.id === "leg-102-20261004")!;
  for (const name of ["Gate prepared", `Aircraft ${flight.aircraftId} acknowledged`, `Reader at ${flight.gate} acknowledged`]) { const field = page.getByRole("checkbox", { name, exact: true }); await field.click(); await expect(field).toBeChecked(); }
  await page.getByRole("button", { name: "Start boarding", exact: true }).click(); await expect(page.getByRole("button", { name: "Stop boarding", exact: true })).toBeEnabled();
  const controls = page.getByRole("region", { name: "Paired boarding pass reader", exact: true }), popup = page.waitForEvent("popup"), pairing = page.waitForResponse(response => new URL(response.url()).pathname === root + "/scanner/pairings" && response.request().method() === "POST");
  await openReaderSetup(controls);
  await controls.getByRole("button", { name: "Open emulator", exact: true }).click(); const reader = await popup, launch = scannerPairingReplySchema.parse(await (await pairing).json());
  try {
    await expect(reader.getByRole("heading", { name: "Gate reader emulator", exact: true })).toBeVisible(); await expect(controls).toContainText("Emulator connected");
    await controls.getByRole("button", { name: "Arm reader", exact: true }).click(); await expect(controls).toContainText("Armed");
    await page.getByRole("radio", { name: "Investigate and propose a remedy", exact: true }).click();
    const admitted = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/app/agent-tasks" && response.request().method() === "POST");
    await page.getByRole("button", { name: "Start task", exact: true }).click(); const task = agentTaskViewSchema.parse(await (await admitted).json()); await expect.poll(async () => (await currentTask(page, task.taskId)).status).toBe("completed");
    const refresh = await holdNextRequest(page, `**/api/v1/app/agent-tasks/${task.taskId}`); await page.getByRole("button", { name: "Refresh task", exact: true }).click(); await refresh.started;
    const focused = reader.getByRole("button", { name: "Return to Gate", exact: true }); await focused.focus(); await expect(focused).toBeFocused(); refresh.release();
    await expect(page.getByRole("region", { name: "AI task workbench", exact: true })).toContainText("Bounded task complete"); await expect(focused).toBeFocused();
    const pause = await holdNextRequest(page, `**${root}/scanner/pause`); await page.getByRole("button", { name: "Open Agent work", exact: true }).click(); await pause.started;
    await expect(page.getByRole("heading", { name: "Gate", exact: true, level: 1 })).toBeVisible();
    pause.release(); await expect(page.getByRole("heading", { name: "Agent work", exact: true, level: 1 })).toBeVisible();
    const state = scannerStateSchema.parse(await (await page.request.get(root + `/scanner/state?gateContextId=${launch.pairing.gateContextId}`)).json()); expect(state.armed).toBe(false); expect(state.canScan).toBe(false);
    expect((await currentTask(page, task.taskId)).actions).toHaveLength(0); expect((await currentNativeRun(page, fixture.runId)).state.passengerLegs.find(row => row.id === "pax-003-leg-102")).toMatchObject({ accepted: false, boarded: false, hold: { code: "REVIEW_REQUIRED" } });
    const owned = (await currentNativeRun(page, fixture.runId)).state.workstations; expect(owned.some(row => row.actorId === task.agentActorId)).toBe(false);
    await info.attach("agent-work-reader-navigation", { body: JSON.stringify({ taskId: task.taskId, pairing: launch.pairing, readerState: state, focusRetained: true, pauseConfirmedBeforeNavigation: true, actions: 0 }), contentType: "application/json" });
  } finally { await reader.close(); }
});
