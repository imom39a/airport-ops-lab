import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { productAccountListSchema, productAccountAuditSchema, productBootstrapSchema, snapshotSchema } from "@airline/contracts";
import { test, registerIssuedInvitation, fillInvitation as fillPassword } from "../support/invitation-diagnostics.js";
import { chooseOwned } from "./support/product-home.js";
import { adminRoot, operatingRoot, syntheticEmployee, openAgent, createScope, onboard, approveAndExecute, askAgent,
  loginEmployee, nativeHeaders, credentialsAbsent, inspectModel } from "./support/administration-agent-browser.js";

test.use({ trace: "off" });

test("the Administration agent onboards Avery with airport-agent access and attributes a real browser check-in", async ({ page, browser }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  await openAgent(page); const scope = await createScope(page, true);
  const planned = await onboard(page);
  expect(planned.steps.map(step => step.operation.tool)).toEqual(["admin.account.create", "admin.membership.assign", "admin.grant.assign"]);
  const { headers } = await nativeHeaders(page);
  expect((await page.request.get(`${adminRoot}/accounts?q=${syntheticEmployee.username}`)).ok()).toBe(true);
  expect(productAccountListSchema.parse(await (await page.request.get(`${adminRoot}/accounts?q=${syntheticEmployee.username}`)).json()).accounts).toEqual([]);
  const done = await approveAndExecute(page, planned), accountId = done.receipts[0]!.resourceId!;
  expect(done.receipts).toHaveLength(3);
  expect(done.receipts.every(receipt => receipt.agentActorId !== receipt.delegatorActorId && receipt.approverActorId === receipt.delegatorActorId)).toBe(true);
  expect((await page.request.post(`${adminRoot}/accounts`, { headers, data: syntheticEmployee })).status()).toBe(409);
  const runReply = await page.request.post(`${operatingRoot}/runs`, { headers, data: { workspaceId: scope.workspaceId, kind: "staff", preset: "normal" } });
  expect(runReply.status()).toBe(201); const run = snapshotSchema.parse(await runReply.json());
  const invitationReply = await page.request.post(`${operatingRoot}/runs/${run.runId}/invitations`, { headers, data: { role: "airport-agent" } });
  expect(invitationReply.status()).toBe(201); const invitation = await invitationReply.json(); await registerIssuedInvitation(info, invitation);
  const recipientContext = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const recipient = await recipientContext.newPage(); await loginEmployee(recipient, syntheticEmployee);
    const recipientAuth = await nativeHeaders(recipient);
    expect(recipientAuth.bootstrap.identity.actorId).toBe(accountId);
    expect(recipientAuth.bootstrap.workspaces.find(workspace => workspace.id === scope.workspaceId)?.role).toBe("airport-agent");
    expect((await recipient.request.post(`${operatingRoot}/invitations/redeem`, { headers: recipientAuth.headers, data: { token: invitation.token } })).status()).toBe(200);
    const workstation = await recipient.request.post(`${operatingRoot}/runs/${run.runId}/workstations`, { headers: recipientAuth.headers, data: { mode: "lobby", station: "JFK" } });
    expect(workstation.status()).toBe(201); const desk = await workstation.json();
    const leg = run.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!, seat = run.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === "20A")!;
    expect((await recipient.request.post(`${operatingRoot}/runs/${run.runId}/commands`, { headers: recipientAuth.headers, data: { operationId: randomUUID(), command: "assignSeat", workstationId: desk.workstationId,
      expected: { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision }, payload: { passengerLegId: leg.id, seat: seat.label } } })).status()).toBe(200);
    const passenger = run.state.passengers.find(row => row.id === leg.passengerId)!;
    await recipient.goto(`/app/workspaces/${scope.workspaceId}/passenger-desk/reservations/${passenger.reservationId}/overview?runId=${run.runId}`);
    await expect(recipient.getByRole("heading", { name: "Passenger Desk", exact: true, level: 1 })).toBeVisible();
    const sibling = run.state.passengers.find(row => row.id === "pax-002")!;
    await recipient.getByRole("region", { name: "Passenger roster", exact: true }).getByRole("checkbox", { name: `Select ${sibling.givenName} ${sibling.familyName}`, exact: true }).uncheck();
    await recipient.getByRole("button", { name: "Check in 1 selected traveller", exact: true }).click();
    await expect(recipient.getByRole("status", { name: "Party check-in results", exact: true })).toContainText("Completed");
    const updated = snapshotSchema.parse(await (await recipient.request.get(`${operatingRoot}/runs/${run.runId}/snapshot`)).json());
    expect(updated.state.passengerLegs.find(row => row.id === leg.id)!.accepted).toBe(true);
    expect(updated.state.audit.filter(row => row.command === "checkIn").map(row => row.actorId)).toEqual([accountId]);
    const withdrawal = await askAgent(page, `Withdraw ${syntheticEmployee.username}'s grant to Departure practice.`, { intents: [{ kind: "withdraw-grant", account: syntheticEmployee.username, workspace: "Departure practice" }] });
    await approveAndExecute(page, withdrawal);
    expect((await recipient.request.get(`${operatingRoot}/runs/${run.runId}/snapshot`)).status()).toBe(403);
    await recipient.getByRole("button", { name: "Refresh access", exact: true }).click();
    await expect(recipient.getByRole("heading", { name: "Passenger Desk", exact: true, level: 1 })).toHaveCount(0);
    const memberWithdrawal = await askAgent(page, `Withdraw ${syntheticEmployee.username}'s membership in Example Air.`, { intents: [{ kind: "withdraw-membership", account: syntheticEmployee.username, tenant: "Example Air" }] });
    await approveAndExecute(page, memberWithdrawal);
    expect(productBootstrapSchema.parse(await (await recipient.request.get("/api/v1/app/bootstrap")).json()).tenants).toEqual([]);
    await credentialsAbsent(page); await credentialsAbsent(recipient);
    await info.attach("compound-access-and-native-effect", { contentType: "application/json", body: JSON.stringify({ actorId: accountId, agentActorId: done.agentActorId,
      tenantId: scope.tenantId, workspaceId: scope.workspaceId, runId: run.runId, accepted: true, checkInActorId: updated.state.audit.find(row => row.command === "checkIn")!.actorId, accessWithdrawn: true, receiptCount: done.receipts.length }) });
    await page.screenshot({ path: info.outputPath("agent-compound-onboarding-receipts.png"), fullPage: true });
  } finally { await recipientContext.close(); }
});

test("account creation grants no implicit workspace access and Inspect remains read-only", async ({ page, browser }, info) => {
  await openAgent(page); const done = await approveAndExecute(page, await onboard(page, false));
  const recipientContext = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const recipient = await recipientContext.newPage(); await loginEmployee(recipient, syntheticEmployee);
    await expect(recipient.getByRole("combobox", { name: "Workspace", exact: true })).toBeDisabled();
    const bootstrap = productBootstrapSchema.parse(await (await recipient.request.get("/api/v1/app/bootstrap")).json());
    expect(bootstrap.identity.actorId).toBe(done.receipts[0]!.resourceId); expect(bootstrap.tenants).toEqual([]); expect(bootstrap.workspaces).toEqual([]);
    expect((await recipient.request.get(`${adminRoot}/accounts`)).status()).toBe(403);
    await page.getByRole("tab", { name: "Inspect", exact: true }).click();
    await page.getByRole("textbox", { name: "Find employees", exact: true }).fill(syntheticEmployee.username);
    await page.getByRole("button", { name: "Search directory", exact: true }).click();
    await expect(page.getByRole("region", { name: "Named employees", exact: true })).toContainText(syntheticEmployee.username);
    await expect(page.getByRole("region", { name: "Account activity", exact: true })).toContainText("Administration agent");
    for (const action of ["Create employee account", "Reset password", "Disable account", "Save workspace grant", "Create tenant"]) await expect(page.getByRole("button", { name: action, exact: true })).toHaveCount(0);
    await page.setViewportSize({ width: 320, height: 900 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath("agent-read-only-directory-320.png"), fullPage: true });
    await credentialsAbsent(page);
  } finally { await recipientContext.close(); }
});

test("agent lifecycle tasks reset disable enable and revoke the stable employee actor and all device sessions", async ({ page, browser }, info) => {
  await openAgent(page); const created = await approveAndExecute(page, await onboard(page, false));
  const actorId = created.receipts[0]!.resourceId!, replacement = "Synthetic-Avery-browser-reset-2026";
  const recipientContext = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const secondContext = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const recipient = await recipientContext.newPage(), second = await secondContext.newPage();
    await loginEmployee(recipient, syntheticEmployee); await loginEmployee(second, syntheticEmployee);
    const lifecycle = async (action: "reset" | "disable" | "enable" | "revoke") => approveAndExecute(page,
      await askAgent(page, `${action} account ${syntheticEmployee.username}.`, { intents: [{ kind: "account-lifecycle", account: syntheticEmployee.username, action }] }), replacement);
    await lifecycle("reset");
    expect((await recipient.request.get("/api/v1/app/session")).status()).toBe(401); expect((await second.request.get("/api/v1/app/session")).status()).toBe(401);
    await recipient.getByRole("button", { name: "Refresh access", exact: true }).click();
    await expect(recipient.getByRole("heading", { name: "Welcome back", exact: true })).toBeVisible();
    await loginEmployee(recipient, { ...syntheticEmployee, password: replacement });
    await lifecycle("disable"); expect((await recipient.request.get("/api/v1/app/session")).status()).toBe(401);
    await lifecycle("enable"); expect((await recipient.request.get("/api/v1/app/session")).status()).toBe(401);
    await loginEmployee(recipient, { ...syntheticEmployee, password: replacement });
    await lifecycle("revoke"); expect((await recipient.request.get("/api/v1/app/session")).status()).toBe(401);
    const listed = productAccountListSchema.parse(await (await page.request.get(`${adminRoot}/accounts?q=${syntheticEmployee.username}`)).json());
    expect(listed.accounts[0]).toMatchObject({ actorId, enabled: true, authorizationRevision: 5 });
    const history = productAccountAuditSchema.parse(await (await page.request.get(`${adminRoot}/accounts/audit`)).json());
    const own = history.entries.filter(entry => entry.subjectActorId === actorId);
    expect(own.map(entry => entry.action)).toEqual(["account.revoked", "account.enabled", "account.disabled", "account.reset", "account.created"]);
    expect(own.every(entry => entry.source === "agent" && entry.actorId === created.agentActorId)).toBe(true);
    await credentialsAbsent(page, [syntheticEmployee.password, replacement]);
    expect(JSON.stringify(await inspectModel()).includes(replacement)).toBe(false);
    await page.screenshot({ path: info.outputPath("agent-account-lifecycle-receipt.png"), fullPage: true });
  } finally { await recipientContext.close(); await secondContext.close(); }
});
