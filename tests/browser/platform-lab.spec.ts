import { test, expect, type Request, type Route } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { FULL_RUN_READ_CAPABILITIES, operatingMembersSchema, operatingContextSchema, productBootstrapSchema, runJoinSchema, commandEnvelopeSchema, flightPreviewReplySchema, operatingWorkstationsSchema, originalRunResultSchema, productModuleAdmissionSchema, receiptSchema, snapshotSchema } from "@airline/contracts";
import { chooseOwned, nativeHomeFixture, nativeOperating, nativePlatform } from "./support/product-home.js";

import { emptyEmployee, platformEmployee } from "../support/product-platform-fixture.js";

test.use({ trace: "off" });

test("an eligible named facilitator opens Native Lab and controls its exact run independently of Home", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, lab: { available: true, enabled: true }, home: { available: true, enabled: false }, passengerDesk: { available: true, enabled: false } }));
  const admission = await page.request.get(`/api/v1/app/workspaces/${fixture.workspace.id}/modules/lab`);
  expect(admission.status()).toBe(200);
  const path = `${nativeOperating}/lab/runs/${fixture.run.runId}`;
  const observed = await page.request.get(path + "/snapshot");
  expect(observed.status()).toBe(200);
  expect(snapshotSchema.parse(await observed.json()).runId).toBe(fixture.run.runId);
  const legacyRequests: string[] = [], submitted: unknown[] = [];
  page.on("request", request => {
    const route = new URL(request.url()).pathname;
    if (/^\/api\/v1\/(runs|platform|session)(\/|$)/.test(route)) legacyRequests.push(route);
    if (route === path + "/commands") submitted.push(request.postDataJSON());
  });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/lab?runId=${fixture.run.runId}`);
  await expect(page.getByRole("heading", { name: "Lab", level: 1, exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/app/workspaces/${fixture.workspace.id}/lab\\?runId=${fixture.run.runId}`));
  const context = page.getByRole("region", { name: "Lab operating context", exact: true });
  await expect(context).toContainText(fixture.run.runId.slice(0, 8));
  await expect(context).toContainText("Facilitator");
  await expect(context).toContainText("Paused");
  await expect(context).toContainText("Current");
  await page.getByRole("button", { name: "Run controls", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Run controls", exact: true });
  await expect(dialog).toBeVisible();
  await chooseOwned(page, "Speed", "16×");
  await expect(dialog.getByRole("region", { name: "Run control feedback", exact: true })).toContainText("Run time updated.");
  const speed = await page.request.get(path + "/snapshot");
  expect(speed.status()).toBe(200);
  expect(snapshotSchema.parse(await speed.json()).clock.speed).toBe(16);
  await dialog.getByRole("button", { name: "Resume simulation", exact: true }).click();
  await expect(dialog.getByRole("region", { name: "Simulation clock", exact: true })).toContainText("Running");
  await dialog.getByRole("button", { name: "Pause simulation", exact: true }).click();
  await expect(dialog.getByRole("region", { name: "Simulation clock", exact: true })).toContainText("Paused");
  type Exported = { commands: { input: unknown; outcome: unknown }[]; pendingWork: { id: string; kind: string; dueTime: string; timeBasis: string; status: string; operationId: string; workstationId: string; payload: Record<string, unknown> }[]; finalSnapshot: unknown };
  const beforeStepResponse = await page.request.get(path + "/export"); expect(beforeStepResponse.status()).toBe(200);
  const beforeStep: Exported = await beforeStepResponse.json();
  const next = beforeStep.pendingWork.filter(work => work.timeBasis === "simulation" && work.status === "pending").sort((a, b) => Date.parse(a.dueTime) - Date.parse(b.dueTime))[0]!;
  expect(next.kind).toBe("check-in");
  await dialog.getByRole("button", { name: "Step next activity", exact: true }).click();
  await expect.poll(() => submitted.length).toBe(4);
  const manual = submitted.map(input => commandEnvelopeSchema.parse(input)), manualIds = new Set(manual.map(input => input.operationId));
  expect(manual.map(input => input.command)).toEqual(["setSpeed", "resume", "pause", "step"]);
  await expect.poll(async () => {
    const response = await page.request.get(path + "/export");
    expect(response.status()).toBe(200);
    const exported: Exported = await response.json();
    return exported.commands.map(row => commandEnvelopeSchema.parse(row.input)).filter(input => manualIds.has(input.operationId));
  }).toEqual(manual);
  for (const input of submitted) expect(input).toMatchObject({ workstationId: expect.any(String), operationId: expect.any(String), expected: {}, payload: expect.any(Object) });
  const operation = manual.at(-1)!;
  const original = await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${operation.operationId}`);
  expect(original.status()).toBe(200);
  const exactOriginal = originalRunResultSchema.parse(await original.json()); expect(exactOriginal.envelope).toEqual(operation);
  const stepReceipt = receiptSchema.parse(exactOriginal.receipt), target = new Date(next.dueTime).toISOString();
  expect(stepReceipt.outcome.status).toBe("committed"); expect(stepReceipt.outcome.details?.target).toBe(target);
  expect(stepReceipt.outcome.details?.beats).toEqual([{ workId: next.id, status: "executed", attempt: 0, simulationTime: target }]);
  const finalExportResponse = await page.request.get(path + "/export"); expect(finalExportResponse.status()).toBe(200);
  const finalExport: Exported = await finalExportResponse.json(), generated = finalExport.commands.filter(row => !manualIds.has(commandEnvelopeSchema.parse(row.input).operationId));
  expect(finalExport.commands).toHaveLength(5); expect(generated).toHaveLength(1);
  expect(commandEnvelopeSchema.parse(generated[0]!.input)).toMatchObject({ operationId: next.operationId, command: "checkIn", workstationId: next.workstationId, payload: next.payload });
  expect(receiptSchema.parse(generated[0]!.outcome)).toMatchObject({ operationId: next.operationId, command: "checkIn", simulationTime: target, outcome: { status: "committed" } });
  const finalSnapshot = snapshotSchema.parse(finalExport.finalSnapshot); expect(finalSnapshot.clock.simulationTime).toBe(target); expect(finalSnapshot.clock.state).toBe("paused");
  await info.attach("native-lab-exact-clock-effects", { body: JSON.stringify({ manual, plannedWork: next, generated, exactOriginal, finalSnapshot, unexplainedExtraCommands: 0 }), contentType: "application/json" });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Run controls", exact: true })).toBeFocused();
  expect(legacyRequests).toEqual([]);
  await page.screenshot({ path: info.outputPath("native-lab-clock.png"), fullPage: true });
});

test("Native Empty Lab fences held preview input and recovers its exact lost Add Flight original through reload", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, lab: { available: true, enabled: true } }));
  const admission = await page.request.get(`/api/v1/app/workspaces/${fixture.workspace.id}/modules/lab`); expect(admission.status()).toBe(200); productModuleAdmissionSchema.parse(await admission.json());
  const created = await page.request.post(nativeOperating + "/lab/runs", { headers: fixture.headers, data: { workspaceId: fixture.workspace.id, preset: "empty-lab", kind: "staff" } }); expect(created.status()).toBe(201);
  const run = snapshotSchema.parse(await created.json()), root = nativeOperating + "/lab/runs/" + run.runId, destination = `/app/workspaces/${fixture.workspace.id}/lab?runId=${run.runId}`;
  expect(run.state.flights).toEqual([]);
  const publicSnapshot = async () => { const response = await page.request.get(root + "/snapshot"); expect(response.status()).toBe(200); return snapshotSchema.parse(await response.json()); };
  expect((await publicSnapshot()).runId).toBe(run.runId);
  const commands: ReturnType<typeof commandEnvelopeSchema.parse>[] = [], legacy: string[] = [];
  page.on("request", request => { const path = new URL(request.url()).pathname; if (path === root + "/commands") commands.push(commandEnvelopeSchema.parse(request.postDataJSON())); if (/^\/api\/v1\/(runs|platform|session)(\/|$)/.test(path)) legacy.push(path); });
  await page.goto(destination); await expect(page.getByRole("heading", { name: "Lab", level: 1, exact: true })).toBeVisible();
  await expect(page.getByRole("status").getByText("Empty Lab", { exact: true })).toBeVisible();
  const stationLabel = (code: string) => { const station = run.state.stations.find(row => row.code === code)!; return `${station.code} · ${station.name}`; };
  await chooseOwned(page, "Lab workstation station", stationLabel("ORD"));
  await page.getByRole("button", { name: "Use this station", exact: true }).click();
  await expect(page.getByRole("region", { name: "Lab operating context", exact: true })).toContainText("ORD · lobby");
  await page.getByRole("button", { name: "Add synthetic flight", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add synthetic flight", exact: true }); await expect(dialog).toBeVisible();
  await chooseOwned(page, "Origin station", stationLabel("ORD")); await chooseOwned(page, "Destination station", stationLabel("JFK"));
  await dialog.getByLabel("Local departure time", { exact: true }).fill("15:00");
  let release!: () => void, reached!: () => void, failCapture!: (failure: unknown) => void, delivered!: () => void, failDelivery!: (failure: unknown) => void;
  const barrier = new Promise<void>(resolve => { release = resolve; }), held = new Promise<void>((resolve, reject) => { reached = resolve; failCapture = reject; }), delivery = new Promise<void>((resolve, reject) => { delivered = resolve; failDelivery = reject; }); void held.catch(() => {}); void delivery.catch(() => {});
  let oldPreview: ReturnType<typeof flightPreviewReplySchema.parse> | undefined, captured: Request | undefined, released = false, premature = false;
  const previewRoute = (url: URL) => url.pathname === root + "/flights/preview", previewEvents: { event: string; at: number; status?: number }[] = [];
  const observe = (response: import("@playwright/test").Response) => { if (response.request() !== captured) return; premature ||= !released; previewEvents.push({ event: "exact-browser-response", at: Date.now(), status: response.status() }); };
  const handler = async (route: Route) => {
    captured = route.request();
    try { const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 }), bytes = await response.body(); expect(response.status()).toBe(201); oldPreview = flightPreviewReplySchema.parse(JSON.parse(bytes.toString())); previewEvents.push({ event: "native-preview201-fetched", at: Date.now(), status: response.status() }); reached(); await barrier; await route.fulfill({ response, body: bytes }); const received = await captured.response(); expect(received).not.toBeNull(); expect(received!.status()).toBe(201); expect(await received!.finished()).toBeNull(); expect(premature).toBe(false); delivered(); }
    catch (failure) { failCapture(failure); failDelivery(failure); await route.abort("failed").catch(() => {}); }
    finally { await page.unroute(previewRoute, handler); page.off("response", observe); previewEvents.push({ event: "owned-preview-barrier-disposed", at: Date.now() }); }
  };
  page.on("response", observe); await page.route(previewRoute, handler, { times: 1 });
  try {
    await dialog.getByRole("button", { name: "Preview exact records", exact: true }).click(); await held;
    await dialog.getByLabel("Lab flight number", { exact: true }).fill("411"); released = true; previewEvents.push({ event: "newer-input-before-release", at: Date.now() }); release(); await delivery;
    await expect(dialog.getByRole("heading", { name: "Immutable flight preview", exact: true })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Preview exact records", exact: true })).toBeEnabled();
  } finally { released = true; release(); if (captured) await delivery; await page.unroute(previewRoute, handler); page.off("response", observe); }
  await chooseOwned(page, "Manifest profile", "Standard · 96 travellers");
  const response = page.waitForResponse(reply => new URL(reply.url()).pathname === root + "/flights/preview");
  await dialog.getByRole("button", { name: "Preview exact records", exact: true }).click();
  const reviewedResponse = await response; expect(reviewedResponse.status()).toBe(201); const reviewed = flightPreviewReplySchema.parse(await reviewedResponse.json());
  expect(reviewed.input.flightNumber).toBe("411"); expect(reviewed.input.profile).toBe("standard"); expect(reviewed.id).not.toBe(oldPreview!.id);
  await expect(dialog.getByRole("heading", { name: "Immutable flight preview", exact: true })).toBeVisible();
  await expect(dialog).toContainText("America/Chicago"); await expect(dialog).toContainText("America/New_York"); await expect(dialog).toContainText(reviewed.departureUtc); await expect(dialog).toContainText(reviewed.arrivalUtc); await expect(dialog).toContainText(reviewed.versions.generatorVersion);
  const collections = ["flights", "reservations", "passengers", "segments", "coupons", "passengerLegs", "boardingDocuments", "bags", "seats"] as const;
  for (const collection of collections) { await dialog.getByRole("button", { name: "Show " + collection, exact: true }).click(); expect(JSON.parse(await dialog.getByRole("region", { name: "Exact " + collection, exact: true }).innerText())).toEqual(reviewed.records[collection]); }
  await dialog.getByRole("button", { name: "Show background schedule", exact: true }).click(); expect(JSON.parse(await dialog.getByRole("region", { name: "Exact background schedule", exact: true }).innerText())).toEqual(reviewed.schedule);
  const registered = (await publicSnapshot()).state.workstations.find(row => row.station === "ORD" && row.mode === "lobby")!;
  const ownedResponse = await page.request.get(root + "/workstations"); expect(ownedResponse.status()).toBe(200); const owned = operatingWorkstationsSchema.parse(await ownedResponse.json()); expect(owned.workstations.some(row => row.workstationId === registered.id)).toBe(true);
  const armed = await page.request.post(root + "/commands", { headers: fixture.headers, data: { operationId: crypto.randomUUID(), command: "loseNextReply", workstationId: registered.id, expected: {}, payload: { workstationId: registered.id } } }); expect(armed.status()).toBe(200);
  await dialog.getByRole("button", { name: "Add previewed flight", exact: true }).click(); await expect(dialog.getByRole("region", { name: "Add Flight feedback", exact: true })).toContainText("Result not confirmed");
  const added = commands.filter(row => row.command === "addFlight"); expect(added).toHaveLength(1); expect(added[0]!.payload).toEqual({ previewId: reviewed.id });
  await dialog.getByLabel("Lab flight number", { exact: true }).fill("412"); await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Lobby", exact: true }).click(); await expect(page.getByRole("heading", { name: "Find a passenger", level: 1, exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Lab", exact: true }).click(); await expect(page.getByRole("heading", { name: "Lab", level: 1, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add synthetic flight", exact: true }).click(); await expect(page.getByLabel("Lab flight number", { exact: true })).toHaveValue("412"); await page.keyboard.press("Escape");
  const committed = await publicSnapshot(); for (const collection of collections) expect(committed.state[collection]).toEqual(reviewed.records[collection]);
  await page.goto("/app/originals"); await page.reload();
  const original = page.getByRole("region", { name: "Original " + added[0]!.operationId, exact: true }); await expect(original).toContainText("addFlight"); await expect(original.getByRole("button", { name: "Resolve original", exact: true })).toBeEnabled();
  await original.getByRole("button", { name: "Resolve original", exact: true }).click(); await expect(original).toContainText("Completed");
  const recovered = await page.request.get(nativeOperating + "/originals/runs/" + run.runId + "/operations/" + added[0]!.operationId); expect(recovered.status()).toBe(200); const currentOriginal = originalRunResultSchema.parse(await recovered.json()); expect(currentOriginal.envelope).toEqual(added[0]); expect(currentOriginal.receipt.outcome.status).toBe("committed");
  expect(commands.filter(row => row.command === "addFlight")).toHaveLength(1); for (const collection of collections) expect((await publicSnapshot()).state[collection]).toEqual(reviewed.records[collection]); expect(legacy).toEqual([]);
  await info.attach("native-exact-add-flight-effects", { body: JSON.stringify({ runId: run.runId, firstHeldPreview: oldPreview, previewEvents, reviewed, submitted: added[0], currentOriginal, exactNineCollections: true, commandCount: 1 }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-empty-lab-original.png"), fullPage: true });
});

test("Native Home redeems exact single-use run invitations for agents and observers while Lab is unavailable", async ({ page, browser }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page), origin = new URL(page.url()).origin, root = nativeOperating + "/lab/runs/" + fixture.run.runId;
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, lab: { available: true, enabled: true } }));
  expect((await page.request.get(`/api/v1/app/workspaces/${fixture.workspace.id}/modules/lab`)).status()).toBe(200);
  const contexts: import("@playwright/test").BrowserContext[] = [], effects: unknown[] = [], legacy: string[] = [], commands: unknown[] = [];
  const recipients: { page: import("@playwright/test").Page; actorId: string; role: "airport-agent" | "observer"; label: string; invitation: { token: string; role: string; expiresAt: string; runId: string } }[] = [];
  try {
    for (const entry of [{ employee: platformEmployee, role: "airport-agent", label: "Airport agent" }, { employee: emptyEmployee, role: "observer", label: "Observer" }] as const) {
      const context = await browser.newContext({ baseURL: origin }); contexts.push(context);
      const recipient = await context.newPage(); recipient.on("request", request => { const route = new URL(request.url()).pathname; if (/^\/api\/v1\/(runs|platform|session)(\/|$)/.test(route)) legacy.push(route); if (route === nativeOperating + "/runs/" + fixture.run.runId + "/commands") commands.push(request.postDataJSON()); });
      const login = await recipient.request.post("/api/auth/sign-in/username", { headers: { Origin: origin }, data: { username: entry.employee.username, password: entry.employee.password } }); expect(login.status()).toBe(200);
      const signedIn = await recipient.request.get("/api/v1/app/bootstrap"); expect(signedIn.status()).toBe(200); const identity = productBootstrapSchema.parse(await signedIn.json());
      expect(identity.identity.name).toBe(entry.employee.name);
      const actorId = identity.identity.actorId, stations = ["JFK", "ATL", "BOS", "ORD", "LAX"], capabilities = [...FULL_RUN_READ_CAPABILITIES, ...(entry.role === "airport-agent" ? ["acceptance.checkIn"] : [])];
      expect((await page.request.post(`${nativePlatform}/tenants/${fixture.tenant.id}/memberships`, { headers: fixture.headers, data: { actorId, role: "member" } })).status()).toBe(201);
      expect((await page.request.post(`${nativePlatform}/workspaces/${fixture.workspace.id}/grants`, { headers: fixture.headers, data: { actorId, role: entry.role, airlines: ["LAB"], stations, capabilities } })).status()).toBe(201);
      const issuedAt = Date.now(), response = await page.request.post(root + "/invitations", { headers: fixture.headers, data: { role: entry.role } }); expect(response.status()).toBe(201);
      const invitation: { token: string; role: string; expiresAt: string; runId: string } = await response.json(), receivedAt = Date.now();
      expect(invitation).toEqual({ token: expect.any(String), role: entry.role, runId: fixture.run.runId, expiresAt: expect.any(String) });
      expect(Date.parse(invitation.expiresAt)).toBeGreaterThanOrEqual(issuedAt + 900_000); expect(Date.parse(invitation.expiresAt)).toBeLessThanOrEqual(receivedAt + 900_000);
      recipients.push({ page: recipient, actorId, role: entry.role, label: entry.label, invitation });
      effects.push({ actorId, role: entry.role, capabilities, invitation, issuedAt, receivedAt });
    }
    await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, lab: { available: true, enabled: false } }));
    const beforeResponse = await page.request.get(nativeOperating + "/runs/" + fixture.run.runId + "/snapshot"); expect(beforeResponse.status()).toBe(200); const before = snapshotSchema.parse(await beforeResponse.json());
    for (const recipient of recipients) {
      const homeAdmission = await recipient.page.request.get(`/api/v1/app/workspaces/${fixture.workspace.id}/modules/home`), labAdmission = await recipient.page.request.get(`/api/v1/app/workspaces/${fixture.workspace.id}/modules/lab`);
      expect(homeAdmission.status()).toBe(200); productModuleAdmissionSchema.parse(await homeAdmission.json()); expect(labAdmission.status()).toBe(403);
      const currentReply = await recipient.page.request.get("/api/v1/app/bootstrap"); expect(currentReply.status()).toBe(200); const current = productBootstrapSchema.parse(await currentReply.json()).workspaces.find(row => row.id === fixture.workspace.id)!;
      expect(current.role).toBe(recipient.role); expect(current.capabilities).toEqual(expect.arrayContaining([...FULL_RUN_READ_CAPABILITIES])); expect(current.modules.find(row => row.id === "lab")!.status).not.toBe("ready");
      const submitted: unknown[] = [];
      recipient.page.on("request", request => { if (new URL(request.url()).pathname === nativeOperating + "/invitations/redeem" && request.method() === "POST") submitted.push(request.postDataJSON()); });
      await recipient.page.goto(`/app/workspaces/${fixture.workspace.id}/home`); await expect(recipient.page.getByRole("heading", { name: "Find a passenger", level: 1, exact: true })).toBeVisible();
      const token = recipient.page.getByRole("textbox", { name: "Run invitation token", exact: true }); await expect(token).toBeVisible(); await token.fill(recipient.invitation.token);
      const joinedResponse = recipient.page.waitForResponse(response => new URL(response.url()).pathname === nativeOperating + "/invitations/redeem" && response.request().method() === "POST");
      await recipient.page.getByRole("button", { name: "Join this run", exact: true }).click(); const accepted = await joinedResponse; expect(accepted.status()).toBe(200);
      const joined = runJoinSchema.parse(await accepted.json()); expect(joined.runId).toBe(fixture.run.runId); expect(joined.role).toBe(recipient.role); expect(joined.snapshot.runId).toBe(fixture.run.runId);
      await expect(recipient.page).toHaveURL(new RegExp(`/app/workspaces/${fixture.workspace.id}/home\\?runId=${fixture.run.runId}`));
      const operating = recipient.page.getByRole("region", { name: "Operating context", exact: true }); await expect(operating).toContainText(fixture.run.runId.slice(0, 8)); await expect(operating).toContainText(recipient.label); await expect(operating).toContainText("Current");
      await expect(recipient.page.getByRole("button", { name: "Run controls", exact: true })).toHaveCount(0);
      const contextReply = await recipient.page.request.get(nativeOperating + "/runs/" + fixture.run.runId + "/context"); expect(contextReply.status()).toBe(200); const exactContext = operatingContextSchema.parse(await contextReply.json()); expect(exactContext.runRole).toBe(recipient.role); expect(exactContext.workspaceId).toBe(fixture.workspace.id); expect(exactContext.canOperate).toBe(recipient.role === "airport-agent");
      const ownedResponse = await recipient.page.request.get(nativeOperating + "/runs/" + fixture.run.runId + "/workstations"); expect(ownedResponse.status()).toBe(200); const owned = operatingWorkstationsSchema.parse(await ownedResponse.json());
      if (recipient.role === "observer") { expect(owned.workstations).toEqual([]); await expect(operating).toContainText("Read only"); }
      else { expect(owned.workstations).toHaveLength(1); await expect(operating).toContainText("JFK · lobby"); }
      await token.fill(recipient.invitation.token); const repeatedResponse = recipient.page.waitForResponse(response => new URL(response.url()).pathname === nativeOperating + "/invitations/redeem" && response.request().method() === "POST");
      await recipient.page.getByRole("button", { name: "Join this run", exact: true }).click(); const refused = await repeatedResponse; expect(refused.status()).toBe(422); expect(await refused.json()).toMatchObject({ error: { code: "INVITATION_INVALID" } });
      await expect(recipient.page.getByRole("region", { name: "Run invitation feedback", exact: true })).toContainText("The invitation expired or was already used.");
      expect(submitted).toEqual([{ token: recipient.invitation.token }, { token: recipient.invitation.token }]);
      await expect(operating).toContainText(fixture.run.runId.slice(0, 8)); await expect(operating).toContainText(recipient.label);
      effects.push({ actorId: recipient.actorId, homeStatus: homeAdmission.status(), labStatus: labAdmission.status(), joined, exactContext, owned, submitted, repeatedStatus: refused.status() });
    }
    await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, lab: { available: true, enabled: true } }));
    const memberReply = await page.request.get(root + "/memberships"); expect(memberReply.status()).toBe(200); const members = operatingMembersSchema.parse(await memberReply.json());
    const expected = [{ actorId: fixture.actorId, role: "facilitator", revoked: false }, ...recipients.map(recipient => ({ actorId: recipient.actorId, role: recipient.role, revoked: false }))];
    expect(members.members.toSorted((a, b) => a.actorId.localeCompare(b.actorId))).toEqual(expected.toSorted((a, b) => a.actorId.localeCompare(b.actorId)));
    const finalResponse = await page.request.get(nativeOperating + "/runs/" + fixture.run.runId + "/snapshot"); expect(finalResponse.status()).toBe(200); const final = snapshotSchema.parse(await finalResponse.json()); expect(final.clock).toEqual(before.clock);
    expect(final.state.flights).toEqual(before.state.flights); expect(final.state.passengerLegs).toEqual(before.state.passengerLegs); expect(legacy).toEqual([]); expect(commands).toEqual([]);
    const exportResponse = await page.request.get(root + "/export"); expect(exportResponse.status()).toBe(200); const exported: { commands: unknown[] } = await exportResponse.json(); expect(exported.commands).toEqual([]);
    await info.attach("native-home-run-recipient-effects", { body: JSON.stringify({ runId: fixture.run.runId, effects, members, beforeClock: before.clock, finalClock: final.clock, observedCommands: commands, exportedCommands: exported.commands }), contentType: "application/json" });
  } finally { for (const context of contexts) await context.close(); }
});

test("Native Lab explicitly creates every staff preset, manages actual invited roles and rejoins its reset replacement", async ({ page, browser }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page), origin = new URL(page.url()).origin, configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, lab: { available: true, enabled: true } }));
  const admission = await page.request.get(`/api/v1/app/workspaces/${fixture.workspace.id}/modules/lab`); expect(admission.status()).toBe(200); productModuleAdmissionSchema.parse(await admission.json());
  const created: ReturnType<typeof snapshotSchema.parse>[] = [], submitted: { path: string; body: unknown }[] = [], legacy: string[] = [], contexts: import("@playwright/test").BrowserContext[] = [];
  page.on("request", request => { const path = new URL(request.url()).pathname; if (path.startsWith(nativeOperating + "/lab/runs") && request.method() === "POST") submitted.push({ path, body: request.postDataJSON() }); if (/^\/api\/v1\/(runs|platform|session)(\/|$)/.test(path)) legacy.push(path); });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/lab?runId=${fixture.run.runId}`); await expect(page.getByRole("heading", { name: "Lab", level: 1, exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Lab operating context", exact: true })).toContainText("Current");
  for (const [preset, label] of [["normal", "Normal"], ["core-recovery", "Core Recovery"], ["station-operations", "Station Operations"], ["empty-lab", "Empty Lab"]] as const) {
    await chooseOwned(page, "Lab preset", label);
    const response = page.waitForResponse(reply => new URL(reply.url()).pathname === nativeOperating + "/lab/runs" && reply.request().method() === "POST");
    await page.getByRole("button", { name: "Create scoped run", exact: true }).click(); const reply = await response; expect(reply.status()).toBe(201); expect(reply.request().postDataJSON()).toEqual({ preset, kind: "staff", workspaceId: fixture.workspace.id });
    const run = snapshotSchema.parse(await reply.json()); expect(run.run.kind).toBe("staff"); expect(run.run.preset).toBe(preset); expect(run.clock.state).toBe("paused"); created.push(run);
    await expect(page).toHaveURL(new RegExp(`/app/workspaces/${fixture.workspace.id}/lab\\?runId=${run.runId}`)); await expect(page.getByRole("region", { name: "Lab operating context", exact: true })).toContainText(run.runId.slice(0, 8)); await expect(page.getByRole("region", { name: "Lab operating context", exact: true })).toContainText("Current");
  }
  expect(new Set(created.map(run => run.runId)).size).toBe(4); expect(submitted.filter(row => row.path === nativeOperating + "/lab/runs")).toHaveLength(4);
  const run = created.at(-1)!, root = nativeOperating + "/lab/runs/" + run.runId, peers: { page: import("@playwright/test").Page; actorId: string; role: "airport-agent" | "observer"; invitation: { runId: string; role: string; token: string; expiresAt: string } }[] = [];
  await chooseOwned(page, "Lab workstation station", `${run.state.stations.find(station => station.code === "ORD")!.code} · ${run.state.stations.find(station => station.code === "ORD")!.name}`); await page.getByRole("button", { name: "Use this station", exact: true }).click(); await expect(page.getByRole("region", { name: "Lab operating context", exact: true })).toContainText("ORD · lobby");
  try {
    for (const entry of [{ employee: platformEmployee, role: "airport-agent", label: "Airport agent" }, { employee: emptyEmployee, role: "observer", label: "Observer · read only" }] as const) {
      const context = await browser.newContext({ baseURL: origin }); contexts.push(context); const peer = await context.newPage();
      expect((await peer.request.post("/api/auth/sign-in/username", { headers: { Origin: origin }, data: { username: entry.employee.username, password: entry.employee.password } })).status()).toBe(200);
      const bootstrapReply = await peer.request.get("/api/v1/app/bootstrap"); expect(bootstrapReply.status()).toBe(200); const bootstrap = productBootstrapSchema.parse(await bootstrapReply.json()), actorId = bootstrap.identity.actorId;
      expect((await page.request.post(`${nativePlatform}/tenants/${fixture.tenant.id}/memberships`, { headers: fixture.headers, data: { actorId, role: "member" } })).status()).toBe(201);
      expect((await page.request.post(`${nativePlatform}/workspaces/${fixture.workspace.id}/grants`, { headers: fixture.headers, data: { actorId, role: entry.role, airlines: ["LAB"], stations: ["JFK", "ATL", "BOS", "ORD", "LAX"], capabilities: [...FULL_RUN_READ_CAPABILITIES] } })).status()).toBe(201);
      await chooseOwned(page, "Invitation role", entry.label); const response = page.waitForResponse(reply => new URL(reply.url()).pathname === root + "/invitations" && reply.request().method() === "POST");
      await page.getByRole("button", { name: "Create single-use invitation", exact: true }).click(); const reply = await response; expect(reply.status()).toBe(201); expect(reply.request().postDataJSON()).toEqual({ role: entry.role });
      const invitation: { runId: string; role: string; token: string; expiresAt: string } = await reply.json(); expect(invitation.runId).toBe(run.runId); expect(invitation.role).toBe(entry.role); expect(Date.parse(invitation.expiresAt)).toBeGreaterThan(Date.now());
      const invitationRegion = page.getByRole("region", { name: "Single-use run invitation", exact: true }); await expect(invitationRegion.getByRole("textbox", { name: "Invitation token", exact: true })).toHaveValue(invitation.token); await expect(invitationRegion).toContainText(invitation.expiresAt); await expect(invitationRegion).toContainText(entry.label);
      const joined = await peer.request.post(nativeOperating + "/invitations/redeem", { headers: { Origin: origin, "X-CSRF-Token": bootstrap.csrfToken }, data: { token: invitation.token } }); expect(joined.status()).toBe(200); expect(runJoinSchema.parse(await joined.json())).toMatchObject({ runId: run.runId, role: entry.role });
      expect((await peer.request.get(`/api/v1/app/workspaces/${fixture.workspace.id}/modules/lab`)).status()).toBe(403);
      peers.push({ page: peer, actorId, role: entry.role, invitation });
    }
    await page.getByRole("button", { name: "Refresh run members", exact: true }).click();
    for (const peer of peers) await expect(page.getByRole("region", { name: "Run member " + peer.actorId, exact: true })).toContainText(peer.role === "observer" ? "Observer" : "Airport agent");
    const owner = page.getByRole("region", { name: "Run member " + fixture.actorId, exact: true }); await expect(owner).toContainText("Facilitator"); await expect(owner.getByRole("button", { name: "Revoke run member", exact: true })).toHaveCount(0);
    const observer = peers.find(peer => peer.role === "observer")!, agent = peers.find(peer => peer.role === "airport-agent")!, revoked = page.waitForResponse(reply => new URL(reply.url()).pathname === root + "/memberships/" + observer.actorId && reply.request().method() === "DELETE");
    await page.getByRole("region", { name: "Run member " + observer.actorId, exact: true }).getByRole("button", { name: "Revoke run member", exact: true }).click(); expect((await revoked).status()).toBe(200); await expect(page.getByRole("region", { name: "Run member " + observer.actorId, exact: true })).toContainText("Revoked");
    expect((await observer.page.request.get(nativeOperating + "/runs/" + run.runId + "/snapshot")).status()).toBe(403);
    await agent.page.goto(`/app/workspaces/${fixture.workspace.id}/home?runId=${run.runId}`); await expect(agent.page.getByRole("region", { name: "Operating context", exact: true })).toContainText(run.runId.slice(0, 8));
    await page.getByRole("button", { name: "Add synthetic flight", exact: true }).click(); await page.getByLabel("Lab flight number", { exact: true }).fill("477"); await page.keyboard.press("Escape");
    const beforeResponse = await page.request.get(root + "/snapshot"); expect(beforeResponse.status()).toBe(200); const before = snapshotSchema.parse(await beforeResponse.json()), oldWorkstation = before.state.workstations.find(row => row.station === "ORD")!;
    await page.getByRole("button", { name: "Run controls", exact: true }).click(); const dialog = page.getByRole("dialog", { name: "Run controls", exact: true }); await dialog.getByRole("button", { name: "Reset this demo", exact: true }).click(); expect(submitted.filter(row => row.path.endsWith("/commands") && commandEnvelopeSchema.parse(row.body).command === "reset")).toEqual([]);
    const resetReply = page.waitForResponse(reply => new URL(reply.url()).pathname === root + "/commands" && reply.request().postDataJSON()?.command === "reset"); await dialog.getByRole("button", { name: "Confirm reset", exact: true }).click(); const response = await resetReply; expect(response.status()).toBe(200); const reset = receiptSchema.parse(await response.json()), envelope = commandEnvelopeSchema.parse(response.request().postDataJSON()); expect(reset.outcome.status).toBe("committed");
    const replacementId = reset.outcome.details?.replacementRunId; if (typeof replacementId !== "string") throw Error("Reset must return its exact replacement run."); expect(replacementId).not.toBe(run.runId);
    await expect(page.getByText("Run replaced", { exact: true })).toBeVisible(); await expect(page).toHaveURL(new RegExp(`runId=${run.runId}$`)); expect(submitted.filter(row => row.path === root + "/rejoin")).toEqual([]);
    await expect(agent.page.getByRole("region", { name: "Operating context", exact: true })).toContainText(run.runId.slice(0, 8)); await expect(agent.page.getByRole("button", { name: "Join replacement", exact: true })).toBeVisible(); expect((await agent.page.request.get(nativeOperating + "/runs/" + replacementId + "/snapshot")).status()).toBe(403);
    const exactOriginal = await page.request.get(nativeOperating + "/originals/runs/" + run.runId + "/operations/" + envelope.operationId); expect(exactOriginal.status()).toBe(200); expect(originalRunResultSchema.parse(await exactOriginal.json())).toMatchObject({ envelope, receipt: reset });
    const joinedOwner = page.waitForResponse(reply => new URL(reply.url()).pathname === root + "/rejoin"); await page.getByRole("button", { name: "Join replacement", exact: true }).click(); const ownerReply = await joinedOwner; expect(ownerReply.status()).toBe(200); expect(runJoinSchema.parse(await ownerReply.json()).runId).toBe(replacementId);
    await expect(page).toHaveURL(new RegExp(`runId=${replacementId}$`)); const newRoot = nativeOperating + "/lab/runs/" + replacementId, unregisteredResponse = await page.request.get(newRoot + "/snapshot"); expect(unregisteredResponse.status()).toBe(200); expect(snapshotSchema.parse(await unregisteredResponse.json()).state.workstations).toEqual([]);
    await chooseOwned(page, "Lab workstation station", `${run.state.stations.find(station => station.code === "ORD")!.code} · ${run.state.stations.find(station => station.code === "ORD")!.name}`); await page.getByRole("button", { name: "Use this station", exact: true }).click(); await expect(page.getByRole("region", { name: "Lab operating context", exact: true })).toContainText("Current");
    await page.getByRole("button", { name: "Add synthetic flight", exact: true }).click(); await expect(page.getByLabel("Lab flight number", { exact: true })).toHaveValue("410"); await page.keyboard.press("Escape");
    const agentJoin = agent.page.waitForResponse(reply => new URL(reply.url()).pathname === nativeOperating + "/runs/" + run.runId + "/rejoin"); await agent.page.getByRole("button", { name: "Join replacement", exact: true }).click(); const peerJoin = await agentJoin; expect(peerJoin.status()).toBe(200); expect(runJoinSchema.parse(await peerJoin.json())).toMatchObject({ runId: replacementId, role: "airport-agent" }); await expect(agent.page).toHaveURL(new RegExp(`runId=${replacementId}$`));
    const finalResponse = await page.request.get(newRoot + "/snapshot"); expect(finalResponse.status()).toBe(200); const final = snapshotSchema.parse(await finalResponse.json()); expect(final.state.workstations).toHaveLength(1); expect(final.state.workstations[0]!.id).not.toBe(oldWorkstation.id); expect(final.state.flights).toEqual([]); expect(final.clock.state).toBe("paused");
    expect(submitted.filter(row => row.path.endsWith("/commands") && commandEnvelopeSchema.parse(row.body).command === "reset")).toHaveLength(1); expect(legacy).toEqual([]);
    await info.attach("native-lab-roles-reset-effects", { body: JSON.stringify({ presets: created.map(snapshot => ({ runId: snapshot.runId, preset: snapshot.run.preset, kind: snapshot.run.kind, paused: snapshot.clock.state })), invitations: peers.map(peer => ({ actorId: peer.actorId, role: peer.role, invitation: peer.invitation })), revokedActor: observer.actorId, reset: { envelope, receipt: reset }, replacementId, oldWorkstation, replacementSnapshot: final, submitted }), contentType: "application/json" });
  } finally { for (const context of contexts) await context.close(); }
});
