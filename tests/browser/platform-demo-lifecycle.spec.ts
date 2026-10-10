import { test, expect, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { commandEnvelopeSchema, demoBootstrapSchema, originalRunResultSchema, receiptSchema, runJoinSchema, snapshotSchema, type CommandEnvelope } from "@airline/contracts";
import { chooseOwned, nativeHomeFixture } from "./support/product-home.js";

test.use({ trace: "on" });
const demo = "/api/v1/demo/operations";

async function enableDemo(page: Page) {
  const fixture = await nativeHomeFixture(page), configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, home: { enabled: true }, passengerDesk: { enabled: true }, lab: { enabled: true }, clientNaming: { enabled: true }, stationBoard: { enabled: true } }));
  await page.goto("/app/demo");
  await expect(page.getByRole("heading", { name: "Demo access", exact: true })).toBeVisible();
  return fixture;
}

async function startVisitor(page: Page, label: string) {
  await chooseOwned(page, "Demo scenario", label);
  const created = page.waitForResponse(response => new URL(response.url()).pathname === demo + "/runs" && response.request().method() === "POST");
  await page.getByRole("button", { name: "Start private demo", exact: true }).click();
  const response = await created; expect(response.status()).toBe(201);
  expect(response.request().postDataJSON()).toMatchObject({ kind: "visitor", workspaceId: "demo-workspace" });
  const run = snapshotSchema.parse(await response.json()); expect(run.run.kind).toBe("visitor"); expect(run.clock.state).toBe("paused");
  await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText(run.runId.slice(0, 8));
  return run;
}

test("P20-02 explicit Native Visitor clock controls preserve bounded speed, one reset Original and explicit replacement rejoin", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  await enableDemo(page); const run = await startVisitor(page, "Normal departure"), root = demo + "/lab/runs/" + run.runId;
  const submitted: { path: string; envelope: CommandEnvelope }[] = [];
  const registrations: { path: string; payload: unknown }[] = [];
  page.on("request", request => { const path = new URL(request.url()).pathname; if (path.startsWith(demo) && request.method() === "POST") { if (path.endsWith("/commands")) submitted.push({ path, envelope: commandEnvelopeSchema.parse(request.postDataJSON()) }); if (path.endsWith("/workstations")) registrations.push({ path, payload: request.postDataJSON() }); } });
  await page.getByRole("link", { name: "Lab", exact: true }).click();
  const context = page.getByRole("region", { name: "Lab operating context", exact: true });
  await expect(context).toContainText(run.runId.slice(0, 8)); await expect(context).toContainText("Visitor agent"); await expect(context).toContainText("Current");
  await expect(page.getByRole("combobox", { name: "Lab workstation station", exact: true })).toBeEnabled(); const firstStation = run.state.stations.find(value => value.code === "JFK")!; await chooseOwned(page, "Lab workstation station", `${firstStation.code} · ${firstStation.name}`); await page.getByRole("button", { name: "Use this station", exact: true }).click(); await expect(context).toContainText("JFK · lobby");
  await page.getByRole("button", { name: "Run controls", exact: true }).click(); const dialog = page.getByRole("dialog", { name: "Run controls", exact: true });
  await expect(dialog).toBeVisible(); await page.keyboard.press("Shift+Tab"); await expect.poll(() => dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape"); await expect(dialog).toHaveCount(0); await expect(page.getByRole("button", { name: "Run controls", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Run controls", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Resume simulation", exact: true })).toBeEnabled();
  await page.getByRole("combobox", { name: "Speed", exact: true }).click();
  await expect(page.getByRole("option", { name: "16×", exact: true })).toHaveCount(0);
  await page.getByRole("option", { name: "8×", exact: true }).click();
  await expect(dialog.getByRole("region", { name: "Simulation clock", exact: true })).toContainText("8×");
  await dialog.getByRole("button", { name: "Resume simulation", exact: true }).click(); await expect(dialog.getByRole("region", { name: "Simulation clock", exact: true })).toContainText("Running");
  await dialog.getByRole("button", { name: "Pause simulation", exact: true }).click(); await expect(dialog.getByRole("region", { name: "Simulation clock", exact: true })).toContainText("Paused");
  const pausedReply = await page.request.get(root + "/snapshot"); expect(pausedReply.status()).toBe(200); const paused = snapshotSchema.parse(await pausedReply.json());
  await dialog.getByRole("button", { name: "Step next activity", exact: true }).click(); await expect(dialog.getByRole("region", { name: "Run control feedback", exact: true })).toContainText("Clock target completed.");
  const stepped = snapshotSchema.parse(await (await page.request.get(root + "/snapshot")).json()); expect(Date.parse(stepped.clock.simulationTime)).toBeGreaterThanOrEqual(Date.parse(paused.clock.simulationTime));
  const flight = paused.state.flights.find(value => value.departureStation === "JFK")!;
  await chooseOwned(page, "Run control flight", `${flight.displayFlight} · ${flight.departureStation} → ${flight.arrivalStation} · ${flight.departureLocalDate ?? flight.originDate}`);
  await chooseOwned(page, "Advance to milestone", "Boarding opens"); await dialog.getByRole("button", { name: "Advance and pause", exact: true }).click();
  await expect.poll(async () => snapshotSchema.parse(await (await page.request.get(root + "/snapshot")).json()).clock.simulationTime).toBe(new Date(Math.max(Date.parse(stepped.clock.simulationTime), Date.parse(flight.estimatedDeparture) - 30 * 60000)).toISOString());
  const beforeResetReply = await page.request.get(root + "/snapshot"); expect(beforeResetReply.status()).toBe(200); const beforeReset = snapshotSchema.parse(await beforeResetReply.json());
  expect(beforeReset.clock.state).toBe("paused"); expect(beforeReset.clock.speed).toBe(8); expect(beforeReset.state.passengerLegs.filter(value => value.boarded)).toEqual([]);
  for (const label of ["Change gate and delay", "Fail next virtual output", "Lose next successful reply", "Download experiment"]) await expect(dialog.getByRole("button", { name: label, exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Reset this demo", exact: true }).click(); await dialog.getByRole("button", { name: "Cancel reset", exact: true }).click();
  expect(submitted.filter(value => value.envelope.command === "reset")).toEqual([]); expect(snapshotSchema.parse(await (await page.request.get(root + "/snapshot")).json())).toEqual(beforeReset);
  await dialog.getByRole("button", { name: "Reset this demo", exact: true }).click();
  const resetReply = page.waitForResponse(response => new URL(response.url()).pathname === root + "/commands" && response.request().postDataJSON()?.command === "reset");
  await dialog.getByRole("button", { name: "Confirm reset", exact: true }).click(); const response = await resetReply; expect(response.status()).toBe(200);
  const envelope = commandEnvelopeSchema.parse(response.request().postDataJSON()), reset = receiptSchema.parse(await response.json()); expect(reset.outcome.status).toBe("committed");
  const replacementId = reset.outcome.details?.replacementRunId; if (typeof replacementId !== "string") throw Error("The exact reset replacement is required.");
  expect(replacementId).not.toBe(run.runId); await expect(page.getByText("Run replaced", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/app\/demo\/workspaces\/demo-workspace\/lab$/); await expect(context).toContainText(run.runId.slice(0, 8)); await expect(context).not.toContainText(replacementId.slice(0, 8)); await expect(context).toContainText("Choose an explicit station");
  const originalReply = await page.request.get(`${demo}/originals/runs/${run.runId}/operations/${envelope.operationId}`); expect(originalReply.status()).toBe(200); const original = originalRunResultSchema.parse(await originalReply.json()); expect(original.envelope).toEqual(envelope); expect(original.receipt).toEqual(reset);
  const rejoinReply = page.waitForResponse(reply => new URL(reply.url()).pathname === root + "/rejoin"); await page.getByRole("button", { name: "Join replacement", exact: true }).click();
  const rejoin = await rejoinReply; expect(rejoin.status()).toBe(200); expect(runJoinSchema.parse(await rejoin.json())).toMatchObject({ runId: replacementId, role: "visitor-agent" });
  await expect(page).toHaveURL(new RegExp(`runId=${replacementId}$`)); const replacementRoot = `${demo}/lab/runs/${replacementId}`;
  const freshReply = await page.request.get(replacementRoot + "/snapshot"); expect(freshReply.status()).toBe(200); const fresh = snapshotSchema.parse(await freshReply.json());
  expect(fresh.clock.state).toBe("paused"); expect(fresh.clock.speed).toBe(run.clock.speed); expect(fresh.state.workstations).toHaveLength(1); expect(fresh.state.workstations[0]).toMatchObject({ mode: "lobby", station: "JFK" });
  expect(beforeReset.state.workstations.map(value => value.id)).not.toContain(fresh.state.workstations[0]!.id); expect(registrations).toEqual([{ path: replacementRoot + "/workstations", payload: { mode: "lobby", station: "JFK" } }]);
  const station = fresh.state.stations.find(value => value.code === "JFK")!; await chooseOwned(page, "Lab workstation station", `${station.code} · ${station.name}`);
  await page.getByRole("button", { name: "Use this station", exact: true }).click(); await expect(context).toContainText("JFK · lobby"); await expect(context).toContainText("Current");
  const registered = snapshotSchema.parse(await (await page.request.get(replacementRoot + "/snapshot")).json()); expect(registered.state.workstations).toEqual(fresh.state.workstations); expect(registrations).toHaveLength(1);
  await page.reload(); await expect(page.getByRole("region", { name: "Lab operating context", exact: true })).toContainText(replacementId.slice(0, 8));
  await page.getByRole("link", { name: "Original operations", exact: true }).click(); const retained = page.getByRole("region", { name: "Original " + envelope.operationId, exact: true }); await expect(retained).toContainText("reset");
  await expect(retained).toContainText("Completed"); await expect(retained.getByRole("button", { name: "Resolve original", exact: true })).toHaveCount(0);
  const recoveredReply = await page.request.get(`${demo}/originals/runs/${run.runId}/operations/${envelope.operationId}`); expect(recoveredReply.status()).toBe(200); expect(originalRunResultSchema.parse(await recoveredReply.json())).toEqual(original); expect(submitted.filter(value => value.envelope.command === "reset")).toHaveLength(1);
  await info.attach("native-demo-visitor-clock-reset-facts", { body: JSON.stringify({ runId: run.runId, paused, stepped, beforeReset, submitted, reset: { envelope, receipt: reset }, exactOriginal: original, replacementId, fresh, registered, registrations }), contentType: "application/json" });
});

test("P20-03 explicit Native Core and Station Visitor presets create distinct paused private runs without Staff authority", async ({ page, browser }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  await enableDemo(page); const origin = new URL(page.url()).origin, contexts: import("@playwright/test").BrowserContext[] = [], facts: unknown[] = [];
  try {
    for (const [label, preset] of [["Core Recovery", "core-recovery"], ["Station Operations", "station-operations"]] as const) {
      const context = await browser.newContext({ baseURL: origin }); contexts.push(context); const visitor = await context.newPage(); await visitor.goto("/app/demo"); await expect(visitor.getByRole("heading", { name: "Demo access", exact: true })).toBeVisible();
      const run = await startVisitor(visitor, label); expect(run.run.preset).toBe(preset);
      const bootstrapReply = await visitor.request.get("/api/v1/demo/bootstrap"); expect(bootstrapReply.status()).toBe(200); const bootstrap = demoBootstrapSchema.parse(await bootstrapReply.json()); expect(bootstrap.staff).toBe(false);
      await visitor.reload(); await expect(visitor.getByRole("region", { name: "Operating context", exact: true })).toContainText(run.runId.slice(0, 8)); facts.push({ actorId: bootstrap.identity.actorId, run });
    }
    await info.attach("native-demo-visitor-presets-facts", { body: JSON.stringify(facts), contentType: "application/json" });
  } finally { for (const context of contexts) await context.close(); }
});

test("P20-04 canonical Demo Staff sign-in creates four paused presets and issues exact single-use Native run invitations with explicit reset rejoin", async ({ page, browser }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const named = await enableDemo(page), origin = new URL(page.url()).origin;
  await page.getByRole("tab", { name: "Staff lab", exact: true }).click();
  await page.getByLabel("Staff password", { exact: true }).fill("wrong-synthetic-password");
  const wrongReply = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/session/staff" && response.request().method() === "POST"); await page.getByRole("button", { name: "Sign in to staff lab", exact: true }).click(); expect((await wrongReply).status()).toBe(401);
  await expect(page.getByText("Demo request failed", { exact: true })).toBeVisible(); await expect(page.getByLabel("Staff password", { exact: true })).toHaveValue("");
  expect(demoBootstrapSchema.parse(await (await page.request.get("/api/v1/demo/bootstrap")).json()).staff).toBe(false);
  await page.getByLabel("Staff password", { exact: true }).fill(process.env.OPS_E2E_PASSWORD ?? "Synthetic-browser-testing-only-2026");
  const signedInReply = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/session/staff" && response.request().method() === "POST"); await page.getByRole("button", { name: "Sign in to staff lab", exact: true }).click(); expect((await signedInReply).status()).toBe(200);
  await expect(page.getByRole("combobox", { name: "Staff preset", exact: true })).toBeVisible(); const staff = demoBootstrapSchema.parse(await (await page.request.get("/api/v1/demo/bootstrap")).json()); expect(staff.staff).toBe(true); expect(staff.identity.actorId).not.toBe(named.actorId);
  const runs: ReturnType<typeof snapshotSchema.parse>[] = [];
  for (const [label, preset] of [["Normal departure", "normal"], ["Core Recovery", "core-recovery"], ["Station Operations", "station-operations"], ["Empty Lab", "empty-lab"]] as const) {
    if (runs.length) { await page.goto("/app/demo"); await expect(page.getByRole("combobox", { name: "Staff preset", exact: true })).toBeVisible(); }
    await chooseOwned(page, "Staff preset", label); const createdReply = page.waitForResponse(response => new URL(response.url()).pathname === demo + "/runs" && response.request().method() === "POST"); await page.getByRole("button", { name: "Create staff run", exact: true }).click();
    const response = await createdReply; expect(response.status()).toBe(201); expect(response.request().postDataJSON()).toEqual({ preset, kind: "staff", workspaceId: "demo-workspace" }); const run = snapshotSchema.parse(await response.json()); expect(run.run.kind).toBe("staff"); expect(run.run.preset).toBe(preset); expect(run.clock.state).toBe("paused"); runs.push(run);
    await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText(run.runId.slice(0, 8)); await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText("Facilitator");
  }
  expect(new Set(runs.map(run => run.runId)).size).toBe(4); const run = runs.at(-1)!; expect(run.state.flights).toEqual([]); const root = demo + "/lab/runs/" + run.runId;
  await page.getByRole("link", { name: "Lab", exact: true }).click(); await expect(page.getByRole("region", { name: "Lab operating context", exact: true })).toContainText("Current");
  const contexts: import("@playwright/test").BrowserContext[] = [], peers: { page: Page; actorId: string; role: "observer" | "airport-agent" }[] = [], invitations: unknown[] = [];
  try {
    for (const [label, role] of [["Observer · read only", "observer"], ["Airport agent", "airport-agent"]] as const) {
      await chooseOwned(page, "Invitation role", label); const issuedReply = page.waitForResponse(response => new URL(response.url()).pathname === root + "/invitations" && response.request().method() === "POST"); await page.getByRole("button", { name: "Create single-use invitation", exact: true }).click(); const response = await issuedReply; expect(response.status()).toBe(201);
      const invitation: { token: string; runId: string; role: string; expiresAt: string } = await response.json(); expect(invitation.runId).toBe(run.runId); expect(invitation.role).toBe(role); expect(Date.parse(invitation.expiresAt)).toBeGreaterThan(Date.now()); await expect(page.getByRole("textbox", { name: "Invitation token", exact: true })).toHaveValue(invitation.token); await expect(page.getByRole("region", { name: "Single-use run invitation", exact: true })).toContainText(invitation.expiresAt);
      const context = await browser.newContext({ baseURL: origin }); contexts.push(context); const peer = await context.newPage(); await peer.goto("/app/demo"); await expect(peer.getByRole("heading", { name: "Demo access", exact: true })).toBeVisible();
      const visitor = demoBootstrapSchema.parse(await (await peer.request.get("/api/v1/demo/bootstrap")).json()); expect(visitor.staff).toBe(false); expect(visitor.identity.actorId).not.toBe(staff.identity.actorId);
      await peer.getByRole("tab", { name: "Join invitation", exact: true }).click(); await peer.getByRole("textbox", { name: "Run invitation token", exact: true }).fill(invitation.token);
      const joinedReply = peer.waitForResponse(reply => new URL(reply.url()).pathname === demo + "/invitations/redeem" && reply.request().method() === "POST"); await peer.getByRole("button", { name: "Join shared run", exact: true }).click(); const joined = await joinedReply; expect(joined.status()).toBe(200); expect(runJoinSchema.parse(await joined.json())).toMatchObject({ runId: run.runId, role });
      await expect(peer.getByRole("region", { name: "Operating context", exact: true })).toContainText(role === "observer" ? "Observer" : "Airport agent"); await expect(peer.getByRole("region", { name: "Operating context", exact: true })).toContainText(run.runId.slice(0, 8));
      const owned = await peer.request.get(`${demo}/runs/${run.runId}/workstations`); expect(owned.status()).toBe(200); const workstations: { workstations: { workstationId: string }[] } = await owned.json(); expect(workstations.workstations).toHaveLength(0);
      if (role === "airport-agent") {
        const registration = await peer.request.post(`${demo}/runs/${run.runId}/workstations`, { headers: { Origin: origin, "X-CSRF-Token": visitor.csrfToken }, data: { mode: "lobby", station: "JFK" } }); expect(registration.status()).toBe(201); const registered: { workstationId: string } = await registration.json();
        const before = await peer.request.get(`${demo}/runs/${run.runId}/snapshot`); expect(before.status()).toBe(200); const snapshot = snapshotSchema.parse(await before.json());
        const operation = { operationId: crypto.randomUUID(), command: "pause", workstationId: registered.workstationId, expected: {}, payload: {} }; const denied = await peer.request.post(`${demo}/runs/${run.runId}/commands`, { headers: { Origin: origin, "X-CSRF-Token": visitor.csrfToken }, data: operation }); expect(denied.status()).toBe(403);
        expect(snapshotSchema.parse(await (await peer.request.get(`${demo}/runs/${run.runId}/snapshot`)).json())).toEqual(snapshot); expect((await peer.request.get(`${demo}/originals/runs/${run.runId}/operations/${operation.operationId}`)).status()).toBe(404);
      }
      await peer.goto("/app/demo"); await peer.getByRole("tab", { name: "Join invitation", exact: true }).click(); await peer.getByRole("textbox", { name: "Run invitation token", exact: true }).fill(invitation.token); const replayReply = peer.waitForResponse(reply => new URL(reply.url()).pathname === demo + "/invitations/redeem" && reply.request().method() === "POST"); await peer.getByRole("button", { name: "Join shared run", exact: true }).click(); expect((await replayReply).status()).toBe(422); await expect(peer.getByText("Demo request failed", { exact: true })).toBeVisible();
      await peer.getByRole("button", { name: "Return to current demo", exact: true }).click(); await expect(peer.getByRole("region", { name: "Operating context", exact: true })).toContainText(run.runId.slice(0, 8)); peers.push({ page: peer, actorId: visitor.identity.actorId, role }); invitations.push({ ...invitation, actorId: visitor.identity.actorId });
    }
    const station = run.state.stations.find(value => value.code === "JFK")!; await chooseOwned(page, "Lab workstation station", `${station.code} · ${station.name}`); await page.getByRole("button", { name: "Use this station", exact: true }).click(); await expect(page.getByRole("region", { name: "Lab operating context", exact: true })).toContainText("JFK · lobby");
    await page.getByRole("button", { name: "Run controls", exact: true }).click(); const dialog = page.getByRole("dialog", { name: "Run controls", exact: true }); await dialog.getByRole("button", { name: "Reset this demo", exact: true }).click(); const resetReply = page.waitForResponse(response => new URL(response.url()).pathname === root + "/commands" && response.request().postDataJSON()?.command === "reset"); await dialog.getByRole("button", { name: "Confirm reset", exact: true }).click(); const resetResponse = await resetReply; expect(resetResponse.status()).toBe(200); const reset = receiptSchema.parse(await resetResponse.json()), envelope = commandEnvelopeSchema.parse(resetResponse.request().postDataJSON()), replacementId = reset.outcome.details?.replacementRunId; if (typeof replacementId !== "string") throw Error("Reset must name its exact replacement.");
    await expect(page.getByText("Run replaced", { exact: true })).toBeVisible();
    const rejoined: unknown[] = [];
    for (const peer of peers) {
      await expect(peer.page.getByRole("button", { name: "Join replacement", exact: true })).toBeVisible(); await expect(peer.page.getByRole("region", { name: "Operating context", exact: true })).toContainText(run.runId.slice(0, 8)); expect((await peer.page.request.get(`${demo}/runs/${replacementId}/snapshot`)).status()).toBe(403);
      const reply = peer.page.waitForResponse(response => new URL(response.url()).pathname === `${demo}/runs/${run.runId}/rejoin`); await peer.page.getByRole("button", { name: "Join replacement", exact: true }).click(); const response = await reply; expect(response.status()).toBe(200); const joined = runJoinSchema.parse(await response.json()); expect(joined).toMatchObject({ runId: replacementId, role: peer.role }); await expect(peer.page).toHaveURL(new RegExp(`runId=${replacementId}$`)); rejoined.push({ actorId: peer.actorId, joined });
    }
    await page.getByRole("button", { name: "Join replacement", exact: true }).click(); await expect(page).toHaveURL(new RegExp(`runId=${replacementId}$`));
    const original = originalRunResultSchema.parse(await (await page.request.get(`${demo}/originals/runs/${run.runId}/operations/${envelope.operationId}`)).json()); expect(original.envelope).toEqual(envelope); expect(original.receipt).toEqual(reset);
    await info.attach("native-demo-staff-and-invitation-facts", { body: JSON.stringify({ staffActorId: staff.identity.actorId, namedActorId: named.actorId, runs, invitations, reset: { envelope, receipt: reset }, replacementId, rejoined, exactOriginal: original }), contentType: "application/json" });
  } finally { for (const context of contexts) await context.close(); }
  await page.goto("/app/demo"); await page.getByRole("tab", { name: "Visitor demo", exact: true }).click(); await expect(page.getByRole("button", { name: "Start private demo", exact: true })).toBeEnabled();
  const visitorRun = await startVisitor(page, "Normal departure"); expect(demoBootstrapSchema.parse(await (await page.request.get("/api/v1/demo/bootstrap")).json()).identity.actorId).toBe(staff.identity.actorId); await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText("Visitor airport agent");
  await info.attach("native-demo-staff-private-run-facts", { body: JSON.stringify({ actorId: staff.identity.actorId, staff: true, visitorRun }), contentType: "application/json" });
});

test("P20-05 explicit Demo signout retires private views and retries the same credential after an actual network failure", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const named = await enableDemo(page); await page.getByRole("tab", { name: "Staff lab", exact: true }).click(); await page.getByLabel("Staff password", { exact: true }).fill(process.env.OPS_E2E_PASSWORD ?? "Synthetic-browser-testing-only-2026"); await page.getByRole("button", { name: "Sign in to staff lab", exact: true }).click(); await expect(page.getByRole("combobox", { name: "Staff preset", exact: true })).toBeVisible();
  const staff = demoBootstrapSchema.parse(await (await page.request.get("/api/v1/demo/bootstrap")).json()), createdReply = page.waitForResponse(response => new URL(response.url()).pathname === demo + "/runs" && response.request().method() === "POST"); await page.getByRole("button", { name: "Create staff run", exact: true }).click(); const created = await createdReply; expect(created.status()).toBe(201); const run = snapshotSchema.parse(await created.json()); await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText(run.runId.slice(0, 8));
  const signoutPath = "/api/v1/session/signout", signouts: { csrfToken: string }[] = []; page.on("request", request => { if (new URL(request.url()).pathname === signoutPath) signouts.push({ csrfToken: request.headers()["x-csrf-token"] ?? "" }); });
  await page.route("**" + signoutPath, route => route.abort("failed")); await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("region", { name: "Operating context", exact: true })).toHaveCount(0); await expect(page.getByText("Your session could not be ended. Retry signing out before leaving this workstation.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry signing out", exact: true })).toBeEnabled(); expect(demoBootstrapSchema.parse(await (await page.request.get("/api/v1/demo/bootstrap")).json()).identity.actorId).toBe(staff.identity.actorId);
  await page.unroute("**" + signoutPath); const endedReply = page.waitForResponse(response => new URL(response.url()).pathname === signoutPath && response.request().method() === "POST"); await page.getByRole("button", { name: "Retry signing out", exact: true }).click(); expect((await endedReply).status()).toBe(200);
  expect(signouts).toHaveLength(2); expect(signouts[0]!.csrfToken).not.toBe(""); expect(signouts[1]!.csrfToken).toBe(signouts[0]!.csrfToken);
  expect((await page.request.get("/api/v1/demo/bootstrap")).status()).toBe(401); expect((await page.request.get(`${demo}/runs/${run.runId}/snapshot`)).status()).toBe(401);
  const namedAfter = await page.request.get("/api/v1/app/bootstrap"); expect(namedAfter.status()).toBe(200); expect((await namedAfter.json()).identity.actorId).toBe(named.actorId);
  await page.getByRole("link", { name: "Open demo access", exact: true }).click(); await expect(page.getByRole("button", { name: "Start private demo", exact: true })).toBeVisible(); const visitor = demoBootstrapSchema.parse(await (await page.request.get("/api/v1/demo/bootstrap")).json()); expect(visitor.staff).toBe(false); expect(visitor.identity.actorId).not.toBe(staff.identity.actorId);
  await expect(page.getByRole("button", { name: "Return to current demo", exact: true })).toHaveCount(0); expect((await page.request.get(`${demo}/runs/${run.runId}/snapshot`)).status()).toBe(403);
  await info.attach("native-demo-signout-facts", { body: JSON.stringify({ originalActorId: staff.identity.actorId, freshVisitorActorId: visitor.identity.actorId, originalRunId: run.runId, namedActorId: named.actorId, namedActorAfterSignout: (await namedAfter.json()).identity.actorId, actualSignoutRequests: signouts.length, sameCredentialRetry: signouts[0]!.csrfToken === signouts[1]!.csrfToken }), contentType: "application/json" });
});

test("P20-06 a held exact Demo Original retires on a named document change and recovers only in its canonical Demo realm", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const named = await enableDemo(page); await page.getByRole("tab", { name: "Staff lab", exact: true }).click(); await page.getByLabel("Staff password", { exact: true }).fill(process.env.OPS_E2E_PASSWORD ?? "Synthetic-browser-testing-only-2026"); await page.getByRole("button", { name: "Sign in to staff lab", exact: true }).click(); await expect(page.getByRole("combobox", { name: "Staff preset", exact: true })).toBeVisible();
  const actor = demoBootstrapSchema.parse(await (await page.request.get("/api/v1/demo/bootstrap")).json()).identity.actorId, createdReply = page.waitForResponse(response => new URL(response.url()).pathname === demo + "/runs" && response.request().method() === "POST"); await page.getByRole("button", { name: "Create staff run", exact: true }).click(); const created = await createdReply; expect(created.status()).toBe(201); const run = snapshotSchema.parse(await created.json());
  await expect(page).toHaveURL(new RegExp(`/app/demo/workspaces/demo-workspace/home\\?runId=${run.runId}$`)); await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText(run.runId.slice(0, 8)); await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText("Facilitator");
  await page.getByRole("link", { name: "Lab", exact: true }).click(); const station = run.state.stations.find(value => value.code === "JFK")!; await chooseOwned(page, "Lab workstation station", `${station.code} · ${station.name}`); await page.getByRole("button", { name: "Use this station", exact: true }).click(); await expect(page.getByRole("region", { name: "Lab operating context", exact: true })).toContainText("Current");
  const commands: CommandEnvelope[] = [], allDemoCommands: CommandEnvelope[] = [], commandPath = `${demo}/lab/runs/${run.runId}/commands`, targetSpeed = run.clock.speed === 4 ? 8 : 4;
  page.on("request", request => { if (new URL(request.url()).pathname === commandPath && request.method() === "POST") { const envelope = commandEnvelopeSchema.parse(request.postDataJSON()); allDemoCommands.push(envelope); if (envelope.command === "setSpeed") commands.push(envelope); } });
  await page.getByRole("button", { name: "Run controls", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Run controls", exact: true }), faultReply = page.waitForResponse(response => new URL(response.url()).pathname === commandPath && response.request().postDataJSON()?.command === "loseNextReply");
  await dialog.getByRole("button", { name: "Lose next successful reply", exact: true }).click(); const faultResponse = await faultReply; expect(faultResponse.status()).toBe(200); expect(receiptSchema.parse(await faultResponse.json()).outcome.status).toBe("committed"); await expect(page.getByRole("combobox", { name: "Speed", exact: true })).toBeEnabled();
  const automaticMatch = (url: URL) => url.pathname.startsWith(`${demo}/originals/runs/${run.runId}/operations/`), failAutomatic = async (route: import("@playwright/test").Route) => { await route.abort("failed"); };
  await page.route(automaticMatch, failAutomatic, { times: 1 });
  const automaticFailure = page.waitForEvent("requestfailed", { predicate: request => automaticMatch(new URL(request.url())) });
  await chooseOwned(page, "Speed", `${targetSpeed}×`); await automaticFailure; await expect.poll(() => commands.length).toBe(1);
  await expect(dialog.getByRole("region", { name: "Run control feedback", exact: true })).toContainText("Failed to fetch");
  await expect(dialog.getByRole("combobox", { name: "Speed", exact: true })).toBeDisabled();
  const close = dialog.getByRole("button", { name: "Close dialog", exact: true }); await expect(close).toBeEnabled();
  await page.unroute(automaticMatch, failAutomatic); await close.click(); await expect(dialog).toBeHidden();
  expect(allDemoCommands.map(row => row.command)).toEqual(["loseNextReply", "setSpeed"]);
  const envelope = commands[0]!, path = `${demo}/originals/runs/${run.runId}/operations/${envelope.operationId}`, beforeReply = await page.request.get(path); expect(beforeReply.status()).toBe(200); const before = originalRunResultSchema.parse(await beforeReply.json()); expect(before.envelope).toEqual(envelope); expect(before.actorId).toBe(actor); expect(envelope.payload).toEqual({ speed: targetSpeed }); expect(before.receipt.outcome.status).toBe("committed");
  await page.goto("/app/demo/originals"); await page.reload(); const original = page.getByRole("region", { name: "Original " + envelope.operationId, exact: true }); await expect(original.getByRole("button", { name: "Resolve original", exact: true })).toBeEnabled();
  let release!: () => void, reached!: () => void, finished!: () => void; const barrier = new Promise<void>(resolve => { release = resolve; }), held = new Promise<void>(resolve => { reached = resolve; }), delivered = new Promise<void>(resolve => { finished = resolve; });
  const match = (url: URL) => url.pathname === path;
  const handler = async (route: import("@playwright/test").Route) => { try { const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 }); expect(response.status()).toBe(200); expect(originalRunResultSchema.parse(await response.json())).toEqual(before); reached(); await barrier; await route.fulfill({ response }).catch(() => undefined); } finally { finished(); } };
  await page.route(match, handler, { times: 1 });
  let departedDocumentUrl: string | undefined, namedContextText: string | undefined;
  try {
    await original.getByRole("button", { name: "Resolve original", exact: true }).click(); await held;
    await page.getByRole("link", { name: "Named employee workspace", exact: true }).click(); await expect(page).toHaveURL(/\/app\/?$/); await expect(page.getByRole("heading", { name: "Choose a workspace", exact: true })).toBeVisible(); departedDocumentUrl = page.url();
    const bootstrap = await page.request.get("/api/v1/app/bootstrap"); expect(bootstrap.status()).toBe(200); expect((await bootstrap.json()).identity.actorId).toBe(named.actorId); await expect(page.getByRole("region", { name: "Original " + envelope.operationId, exact: true })).toHaveCount(0);
    await page.goto(`/app/workspaces/${named.workspace.id}/home?runId=${named.run.runId}`); const context = page.getByRole("region", { name: "Operating context", exact: true }); await expect(context).toContainText(named.run.runId.slice(0, 8)); await expect(context).not.toContainText(run.runId.slice(0, 8));
    namedContextText = await context.innerText(); release(); await delivered; await expect(context).toContainText(named.run.runId.slice(0, 8)); await expect(context).not.toContainText(run.runId.slice(0, 8)); await expect(page.getByRole("region", { name: "Original " + envelope.operationId, exact: true })).toHaveCount(0); expect(allDemoCommands.map(row => row.command)).toEqual(["loseNextReply", "setSpeed"]);
  } finally { release(); await delivered; await page.unroute(match, handler); }
  await page.getByRole("link", { name: "Explicit demo access", exact: true }).click(); await expect(page.getByRole("heading", { name: "Demo access", exact: true })).toBeVisible(); expect(demoBootstrapSchema.parse(await (await page.request.get("/api/v1/demo/bootstrap")).json()).identity.actorId).toBe(actor); await page.getByRole("link", { name: "Original operations", exact: true }).click(); const returned = page.getByRole("region", { name: "Original " + envelope.operationId, exact: true }); await returned.getByRole("button", { name: "Resolve original", exact: true }).click(); await expect(returned).toContainText("Completed");
  const currentReply = await page.request.get(path); expect(currentReply.status()).toBe(200); const current = originalRunResultSchema.parse(await currentReply.json()); expect(current).toEqual(before); expect(commands).toHaveLength(1);
  const snapshotReply = await page.request.get(`${demo}/runs/${run.runId}/snapshot`); expect(snapshotReply.status()).toBe(200); expect(snapshotSchema.parse(await snapshotReply.json()).clock).toMatchObject({ state: "paused", speed: targetSpeed });
  expect((await page.request.get(`/api/v1/app/operations/originals/runs/${run.runId}/operations/${envelope.operationId}`)).status()).toBe(403);
  await info.attach("native-demo-held-original-realm-facts", { body: JSON.stringify({ actorId: actor, namedActorId: named.actorId, demoRunId: run.runId, namedRunId: named.run.runId, exactEnvelope: envelope, before, current, departedDocumentUrl, namedContextText, submitted: allDemoCommands, observedCommandCount: commands.length }), contentType: "application/json" });
});
