import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { FULL_RUN_READ_CAPABILITIES, operatingContextSchema, originalRunResultSchema, productAdministrationWorkspaceSchema, productBootstrapSchema, receiptSchema, runJoinSchema, snapshotSchema, sourceConnectionSchema } from "@airline/contracts";
import { nativeOperating, nativePlatform, chooseOwned, currentNativeRun } from "./support/product-home.js";
import { nativeRead, nativeSave, nativeSourceSnapshot, nativeSourcesBrowserFixture, providerInspection, recordSourceBrowserHTTP } from "./support/product-sources.js";
import { platformEmployee } from "../support/product-platform-fixture.js";

const labRuns = nativeOperating + "/lab/runs", providerPort = Number(process.env.OPS_E2E_PROVIDER_PORT ?? 4372);
async function trainingFixture(page: Page, info: TestInfo) {
  const initial = await nativeSourcesBrowserFixture(page), configuration = JSON.parse(await readFile(initial.configurationPath, "utf8"));
  await writeFile(initial.configurationPath, JSON.stringify({ ...configuration, home: { enabled: true, available: true }, lab: { enabled: true, available: true } }));
  const creation = await nativeSave(page, initial, `${nativePlatform}/tenants/${initial.tenant.id}/workspaces`, { name: "Native training comparison parity", mode: "training", airlines: ["LAB"], stations: ["JFK"] }, info);
  expect(creation.response.status()).toBe(201); const workspace = productAdministrationWorkspaceSchema.parse(creation.body);
  const fixture = { ...initial, workspace, root: `${nativePlatform}/workspaces/${workspace.id}` };
  expect((await nativeSave(page, fixture, fixture.root + "/grants", { actorId: initial.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"] }, info)).response.status()).toBe(201);
  const prepared = await nativeSave(page, fixture, fixture.root + "/connections", { profileId: "browser-source" }, info); expect(prepared.response.status()).toBe(201); const connection = sourceConnectionSchema.parse(prepared.body);
  for (const action of ["sync", "activate"]) expect((await nativeSave(page, fixture, `${fixture.root}/connections/${connection.id}/${action}`, {}, info)).response.status()).toBe(200);
  const source = await nativeSourceSnapshot(page, fixture, info), imported = source.records.find(record => record.kind === "flightLeg");
  expect(imported).toBeTruthy(); if (!imported) throw Error("The actual approved training source flight is absent.");
  return { ...fixture, connection, source, imported };
}
async function selectImport(page: Page, fixture: Awaited<ReturnType<typeof trainingFixture>>) {
  await page.getByRole("combobox", { name: "Imported flight", exact: true }).click();
  await page.getByRole("option").filter({ hasText: fixture.imported.id }).click();
}
async function comparison(page: Page, current: ReturnType<typeof operatingContextSchema.parse>) {
  const training = current.training; expect(training?.comparison).toBeTruthy();
  if (!training?.comparison) throw Error("The current public training comparison is absent.");
  const table = page.getByRole("table", { name: "Training flight comparison", exact: true }); await expect(table).toBeVisible();
  for (const [label, key] of [["Gate", "gate"], ["Aircraft", "aircraftId"], ["Scheduled departure", "scheduledDeparture"], ["Scheduled arrival", "scheduledArrival"], ["Estimated departure", "estimatedDeparture"], ["Estimated arrival", "estimatedArrival"]] as const) {
    const row = table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: label, exact: true }) });
    for (const [index, value] of [training.comparison.imported, training.comparison.current, training.comparison.synthetic].entries()) await expect(row.getByRole("cell").nth(index)).toHaveText(value?.[key] == null ? "Unavailable" : String(value[key]));
  }
  for (const [label, key] of [["Booked passengers", "booked"], ["Accepted passengers", "accepted"], ["Boarded passengers", "boarded"], ["Accepted bags", "bagsAccepted"], ["Loaded bags", "bagsLoaded"]] as const) {
    const row = table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: label, exact: true }) });
    for (const [index, value] of [training.comparison.imported, training.comparison.current, training.comparison.synthetic].entries()) await expect(row.getByRole("cell").nth(index)).toHaveText(value?.counts[key] == null ? "Unavailable" : String(value.counts[key]));
  }
  await expect(page.getByText("Source counts describe observations. Synthetic counts come from this run. Source wall time cannot advance the simulation or replace passengers and occupied seats.", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Pinned training flight", exact: true })).toContainText(training.importedFlight.id);
  return training;
}

test("P19-04 Native training preserves literal Empty refusal and exact pinned, current and synthetic comparison while applying only a bounded positive delay", async ({ page }, info) => {
  info.annotations.push({ type: "baseline-story", description: "browser:saas-story-audit.spec.ts:38:single; TR-01 Empty; TR-02 six facts and five count cells; TR-04 positive delay and requires-new-run" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await trainingFixture(page, info), flush = await recordSourceBrowserHTTP(page, info), facts: unknown[] = [];
  try {
    const providerBefore = await providerInspection(page, providerPort), wire = providerBefore.records.find((record: { externalId: string }) => record.externalId === fixture.imported.externalId);
    expect(wire).toBeTruthy();
    const runsBefore = await nativeRead(page, labRuns + "?workspaceId=" + fixture.workspace.id, info); expect(runsBefore.response.status()).toBe(200);
    await page.goto(`/app/workspaces/${fixture.workspace.id}/lab`); await selectImport(page, fixture);
    await chooseOwned(page, "Lab preset", "Empty Lab");
    const start = page.getByRole("button", { name: "Import snapshot and start training", exact: true }); await expect(start).toBeEnabled();
    const empty = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === labRuns);
    await start.click(); const refused = await empty; expect(refused.status()).toBe(422); const refusedBody = await refused.json();
    expect(refused.request().postDataJSON()).toEqual({ preset: "empty-lab", kind: "staff", workspaceId: fixture.workspace.id, importRecordId: fixture.imported.id });
    expect(refusedBody).toMatchObject({ error: { code: "TRAINING_PRESET_UNSUPPORTED" } });
    await expect(page.getByText("Scoped run unavailable", { exact: true })).toBeVisible();
    expect((await nativeRead(page, labRuns + "?workspaceId=" + fixture.workspace.id, info)).body).toEqual(runsBefore.body);
    await expect(page.getByRole("region", { name: "Lab operating context", exact: true })).toHaveCount(0);
    await chooseOwned(page, "Lab preset", "Normal"); const creation = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === labRuns);
    await start.click(); const response = await creation; expect(response.status()).toBe(201); const created = snapshotSchema.parse(await response.json());
    expect(response.request().postDataJSON()).toEqual({ preset: "normal", kind: "staff", workspaceId: fixture.workspace.id, importRecordId: fixture.imported.id });
    const contextRegion = page.getByRole("region", { name: "Lab operating context", exact: true }); await expect(contextRegion).toContainText(created.runId.slice(0, 8)); await expect(contextRegion).toContainText("Facilitator"); await expect(contextRegion).toContainText("training");
    const runRoot = labRuns + "/" + created.runId, first = operatingContextSchema.parse((await nativeRead(page, runRoot + "/context", info)).body);
    const pinned = await comparison(page, first); expect(pinned.importedFlight).toEqual(fixture.imported); expect(pinned.sourceGeneration).toBe(fixture.source.generation);
    const before = await currentNativeRun(page, created.runId), shift = (value: string, minutes: number) => new Date(Date.parse(value) + minutes * 60_000).toISOString();
    let revision = wire.revision;
    const publish = async (data: Record<string, unknown>) => {
      await providerInspection(page, providerPort, { record: { ...wire, revision: ++revision, observedAt: "2026-10-04T18:00:00.000Z", data } });
      expect((await nativeSave(page, fixture, `${fixture.root}/connections/${fixture.connection.id}/sync`, {}, info)).response.status()).toBe(200);
      const refresh = page.getByRole("button", { name: "Refresh training comparison", exact: true }); await expect(refresh).toBeEnabled();
      await refresh.click(); const current = operatingContextSchema.parse((await nativeRead(page, runRoot + "/context", info)).body);
      await comparison(page, current); return current;
    };
    const changed = { ...wire.data, gate: "C30", estimatedDeparture: shift(wire.data.estimatedDeparture, 30), estimatedArrival: shift(wire.data.estimatedArrival, 30), bookedCount: 999, acceptedCount: 888, boardedCount: 777 };
    const current = await publish(changed); expect(current.training!.importedFlight).toEqual(fixture.imported); expect(current.training!.sourceGeneration).toBe(pinned.sourceGeneration);
    expect(current.training!.comparison!.current).toMatchObject({ gate: "C30", estimatedDeparture: changed.estimatedDeparture, estimatedArrival: changed.estimatedArrival, counts: { booked: 999, accepted: 888, boarded: 777 } });
    expect(current.training!.comparison!.synthetic!.gate).toBe(before.state.flights[0]!.gate);
    expect(await currentNativeRun(page, before.runId)).toEqual(before);
    const apply = page.getByRole("button", { name: "Apply supported imported flight change", exact: true }); await expect(apply).toBeEnabled();
    const applied = page.waitForResponse(reply => reply.request().method() === "POST" && new URL(reply.url()).pathname === runRoot + "/imported-flight/apply");
    await apply.click(); const reply = await applied; expect(reply.status()).toBe(200); const receipt = receiptSchema.parse(await reply.json()); expect(receipt.outcome.status).toBe("committed");
    const after = await currentNativeRun(page, before.runId), flight = after.state.flights[0]!;
    expect(flight).toMatchObject({ gate: "C30", estimatedDeparture: changed.estimatedDeparture, estimatedArrival: changed.estimatedArrival, revision: before.state.flights[0]!.revision + 1 });
    expect(after.clock).toEqual(before.clock); expect(after.state.passengers).toEqual(before.state.passengers); expect(after.state.passengerLegs).toEqual(before.state.passengerLegs); expect(after.state.seats).toEqual(before.state.seats); expect(after.state.bags).toEqual(before.state.bags);
    const original = originalRunResultSchema.parse((await nativeRead(page, `${nativeOperating}/originals/runs/${before.runId}/operations/${receipt.operationId}`, info)).body);
    expect(original.envelope.payload).toEqual({ flightLegId: flight.id, gate: "C30", delayMinutes: 30 });
    const originalPanel = page.getByRole("region", { name: "Original imported-flight request " + receipt.operationId, exact: true }); await expect(originalPanel).toContainText("Confirmed");
    await originalPanel.getByRole("button", { name: "Acknowledge imported change result", exact: true }).click(); await expect(originalPanel).toHaveCount(0);
    const unsupported = await publish({ ...changed, aircraftId: "N-REPLACEMENT" });
    const rejection = page.waitForResponse(result => result.request().method() === "POST" && new URL(result.url()).pathname === runRoot + "/imported-flight/apply");
    await expect(apply).toBeEnabled(); await apply.click(); const denied = await rejection; expect(denied.status()).toBe(422); const deniedBody = await denied.json();
    expect(deniedBody).toMatchObject({ error: { code: "TRAINING_CHANGE_REQUIRES_NEW_RUN" } }); await expect(page.getByText("Imported change result not confirmed", { exact: true })).toBeVisible();
    await expect(page.getByText(deniedBody.error.message, { exact: true })).toBeVisible(); expect(await currentNativeRun(page, before.runId)).toEqual(after);
    const providerAfter = await providerInspection(page, providerPort); expect(providerAfter.effects).toEqual([]); expect(providerAfter.partyEffects).toEqual([]); expect(providerAfter.operations).toEqual([]);
    facts.push({ imported: fixture.imported, sourceGeneration: fixture.source.generation, refusedStatus: refused.status(), refusedBody, first, before, current, receipt, original, after, unsupported, deniedStatus: denied.status(), deniedBody, providerBefore, providerAfter });
    await page.screenshot({ path: info.outputPath("native-training-facts-positive-delay-refusal.png"), fullPage: true });
  } finally { await info.attach("native-training-facts-positive-delay-refusal", { body: JSON.stringify(facts), contentType: "application/json" }); await page.close(); await flush(); }
});

test("P19-05 Native named airport-agent enters the exact imported training run without facilitator creation or imported apply authority", async ({ page, browser }, info) => {
  info.annotations.push({ type: "feature", description: "TR-01 named airport-agent entry; Exact recipient single-use run invitation; workspace invitations are a separate unproved boundary" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await trainingFixture(page, info), created = await nativeSave(page, fixture, labRuns, { preset: "normal", kind: "staff", workspaceId: fixture.workspace.id, importRecordId: fixture.imported.id }, info);
  expect(created.response.status()).toBe(201); const run = snapshotSchema.parse(created.body), origin = new URL(page.url()).origin;
  const context = await browser.newContext({ baseURL: origin }), agent = await context.newPage(), flush = await recordSourceBrowserHTTP(agent, info), mutations: unknown[] = [];
  try {
    expect((await agent.request.post("/api/auth/sign-in/username", { headers: { Origin: origin }, data: { username: platformEmployee.username, password: platformEmployee.password } })).status()).toBe(200);
    const identity = productBootstrapSchema.parse((await nativeRead(agent, "/api/v1/app/bootstrap", info)).body), actorId = identity.identity.actorId;
    expect(actorId).not.toBe(fixture.actorId);
    expect((await nativeSave(page, fixture, `${nativePlatform}/tenants/${fixture.tenant.id}/memberships`, { actorId, role: "member" }, info)).response.status()).toBe(201);
    expect((await nativeSave(page, fixture, fixture.root + "/grants", { actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: [...FULL_RUN_READ_CAPABILITIES] }, info)).response.status()).toBe(201);
    const issued = await nativeSave(page, fixture, `${labRuns}/${run.runId}/invitations`, { role: "airport-agent" }, info); expect(issued.response.status()).toBe(201);
    expect(issued.body).toMatchObject({ role: "airport-agent", runId: run.runId, token: expect.any(String) });
    agent.on("request", request => { const path = new URL(request.url()).pathname; if (request.method() === "POST" && /\/commands$|\/imported-flight\/apply$|\/lab\/runs$|\/operations\/runs$/.test(path)) mutations.push({ path, body: request.postData() }); });
    await agent.goto(`/app/workspaces/${fixture.workspace.id}/home`); await expect(agent.getByRole("heading", { name: "Find a passenger", exact: true, level: 1 })).toBeVisible();
    await agent.getByRole("textbox", { name: "Run invitation token", exact: true }).fill(issued.body.token);
    const redemption = agent.waitForResponse(response => new URL(response.url()).pathname === nativeOperating + "/invitations/redeem" && response.request().method() === "POST");
    await agent.getByRole("button", { name: "Join this run", exact: true }).click(); const redeemed = await redemption; expect(redeemed.status()).toBe(200);
    const joined = runJoinSchema.parse(await redeemed.json()); expect(joined).toMatchObject({ runId: run.runId, role: "airport-agent" });
    await expect(agent).toHaveURL(new RegExp(`/app/workspaces/${fixture.workspace.id}/home\\?runId=${run.runId}`));
    const operating = agent.getByRole("region", { name: "Operating context", exact: true }); await expect(operating).toContainText(run.runId.slice(0, 8)); await expect(operating).toContainText("Airport agent"); await expect(operating).toContainText("Current");
    const current = operatingContextSchema.parse((await nativeRead(agent, `${nativeOperating}/runs/${run.runId}/context`, info)).body);
    expect(current.runRole).toBe("airport-agent"); expect(current.workspaceId).toBe(fixture.workspace.id); expect(current.training!.importedFlight).toEqual(fixture.imported);
    await comparison(agent, current);
    await expect(agent.getByRole("button", { name: "Run controls", exact: true })).toHaveCount(0); await expect(agent.getByRole("button", { name: "Create scoped run", exact: true })).toHaveCount(0);
    await expect(agent.getByRole("button", { name: "Import snapshot and start training", exact: true })).toHaveCount(0); await expect(agent.getByRole("button", { name: "Apply supported imported flight change", exact: true })).toHaveCount(0);
    expect(mutations).toEqual([]);
    const headers = { Origin: origin, "X-CSRF-Token": identity.csrfToken }, denied: unknown[] = [];
    for (const path of [labRuns, nativeOperating + "/runs"]) { const result = await agent.request.post(path, { headers, data: { workspaceId: fixture.workspace.id, preset: "normal", kind: "staff", importRecordId: fixture.imported.id } }); expect(result.status()).toBe(403); denied.push({ path, status: result.status(), body: await result.json() }); }
    const before = await currentNativeRun(page, run.runId), input = { operationId: crypto.randomUUID(), expected: { flightRevision: before.state.flights[0]!.revision } };
    const apply = await agent.request.post(`${labRuns}/${run.runId}/imported-flight/apply`, { headers, data: input }); expect(apply.status()).toBe(403); denied.push({ path: `${labRuns}/${run.runId}/imported-flight/apply`, status: apply.status(), body: await apply.json() });
    await agent.getByRole("textbox", { name: "Run invitation token", exact: true }).fill(issued.body.token);
    const repeat = agent.waitForResponse(response => new URL(response.url()).pathname === nativeOperating + "/invitations/redeem" && response.request().method() === "POST");
    await agent.getByRole("button", { name: "Join this run", exact: true }).click(); const replay = await repeat;
    expect(replay.status()).toBe(422); expect(await replay.json()).toMatchObject({ error: { code: "INVITATION_INVALID" } });
    await expect(agent.getByRole("region", { name: "Run invitation feedback", exact: true })).toContainText("The invitation expired or was already used."); await expect(operating).toContainText(run.runId.slice(0, 8));
    const after = await currentNativeRun(page, run.runId); expect(after).toEqual(before);
    const provider = await providerInspection(page, providerPort); expect(provider.effects).toEqual([]); expect(provider.partyEffects).toEqual([]); expect(provider.operations).toEqual([]);
    await info.attach("native-training-agent-recipient-boundary", { body: JSON.stringify({ actorId, role: "airport-agent", capabilities: FULL_RUN_READ_CAPABILITIES, imported: fixture.imported, issued: issued.body, joined, current, denied, before, after, provider, browserMutations: mutations }), contentType: "application/json" });
    await agent.screenshot({ path: info.outputPath("native-training-agent-recipient.png"), fullPage: true });
  } finally { await context.close(); await flush(); }
});

import { currentNamingSchema, retainedOriginalIndexSchema } from "@airline/contracts";
import { holdSourceDispatch } from "./support/product-sources.js";
import { registerNativePortable, associateNativeProfile } from "./support/product-naming.js";

test("P19-06 Native Training fences a fresh imported apply after another tab replaces its Naming association and exact absence recovery never recaptures the newer client", async ({ page, context }, info) => {
  info.annotations.push({ type: "feature", description: "CN-16 imported apply preadmission; workstation-and-mobile-naming.md:235-247" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await trainingFixture(page, info), configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, clientNaming: { enabled: true, available: true } }));
  const namingPath = fixture.root + "/client-naming", namingRoute = `/app/workspaces/${fixture.workspace.id}/client-naming`;
  const flush = await recordSourceBrowserHTTP(page, info), peer = await context.newPage(), facts: unknown[] = [];
  let held: Awaited<ReturnType<typeof holdSourceDispatch>> | undefined;
  try {
    await page.goto(namingRoute); await expect(page.getByRole("heading", { name: "Client names", exact: true, level: 1 })).toBeVisible();
    const originalCode = await registerNativePortable(page, "Fresh imported-apply client"); await associateNativeProfile(page);
    const current = currentNamingSchema.parse((await nativeRead(page, namingPath + "/current", info)).body);
    expect(current.state).toBe("named"); if (current.state !== "named") throw Error("The fresh imported apply needs its actual named browser association.");
    expect(current.association.profile.code).toBe(originalCode);
    const naming = { associationId: current.association.associationId, captureReference: current.association.captureReference };
    await page.goto(`/app/workspaces/${fixture.workspace.id}/lab`); await selectImport(page, fixture); await chooseOwned(page, "Lab preset", "Normal");
    const creating = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === labRuns);
    await page.getByRole("button", { name: "Import snapshot and start training", exact: true }).click(); const creation = await creating;
    expect(creation.status()).toBe(201); const created = snapshotSchema.parse(await creation.json());
    const runRoot = `${labRuns}/${created.runId}`, applyPath = runRoot + "/imported-flight/apply";
    await expect(page.getByRole("region", { name: "Lab operating context", exact: true })).toContainText(created.runId.slice(0, 8));
    const providerBefore = await providerInspection(page, providerPort), wire = providerBefore.records.find((record: { externalId: string }) => record.externalId === fixture.imported.externalId);
    expect(wire).toBeTruthy();
    const changed = { ...wire.data, gate: wire.data.gate === "B90" ? "B91" : "B90" };
    await providerInspection(page, providerPort, { record: { ...wire, revision: wire.revision + 1, data: changed } });
    expect((await nativeSave(page, fixture, `${fixture.root}/connections/${fixture.connection.id}/sync`, {}, info)).response.status()).toBe(200);
    const refresh = page.getByRole("button", { name: "Refresh training comparison", exact: true }); await expect(refresh).toBeEnabled(); await refresh.click();
    const table = page.getByRole("table", { name: "Training flight comparison", exact: true });
    await expect(table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Gate", exact: true }) }).getByRole("cell")).toHaveText([wire.data.gate, changed.gate, wire.data.gate]);
    const apply = page.getByRole("button", { name: "Apply supported imported flight change", exact: true }); await expect(apply).toBeEnabled();
    const before = await currentNativeRun(page, created.runId), submitted: import("@playwright/test").Request[] = [];
    page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === applyPath) submitted.push(request); });
    held = await holdSourceDispatch(page, applyPath); await apply.click();
    const request = await held.started, input = request.postDataJSON(), headers = await request.allHeaders();
    expect(input).toEqual({ operationId: expect.any(String), workstationId: expect.any(String), expected: { flightRevision: before.state.flights[0]!.revision } });
    expect(Object.keys(input).sort()).toEqual(["expected", "operationId", "workstationId"]);
    expect(headers["x-client-association"]).toBe(naming.associationId); expect(headers["x-client-context"]).toBe(naming.captureReference);
    const stored = retainedOriginalIndexSchema.parse(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!), `airline-original-runs-v1:named:${fixture.actorId}`));
    const original = stored.find(row => row.kind === "training-apply");
    expect(original).toBeTruthy(); if (!original || original.kind !== "training-apply") throw Error("The one canonical named index must retain the imported request before dispatch.");
    expect(original).toMatchObject({ runId: before.runId, request: input, naming });
    await peer.goto(namingRoute); await expect(peer.getByRole("heading", { name: "Client names", exact: true, level: 1 })).toBeVisible();
    const replacementCode = await registerNativePortable(peer, "Replacement imported-apply client"); await associateNativeProfile(peer);
    const replaced = currentNamingSchema.parse((await nativeRead(peer, namingPath + "/current", info)).body);
    expect(replaced.state).toBe("named"); if (replaced.state !== "named") throw Error("The other tab must complete the real replacement before imported admission.");
    expect(replaced.reference.browserReferenceId).toBe(current.reference.browserReferenceId); expect(replaced.association.profile.code).toBe(replacementCode);
    expect(replaced.association.captureReference).not.toBe(naming.captureReference);
    await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveText(replacementCode);
    const rejection = page.waitForResponse(response => response.request() === request); held.release();
    const refused = await rejection, refusedBody = await refused.json(); expect(refused.status()).toBe(409); expect(refusedBody).toMatchObject({ error: { code: "NAMING_CONTEXT_CHANGED" } });
    expect(refused.request().postDataJSON()).toEqual(input); expect((await refused.request().allHeaders())["x-client-context"]).toBe(naming.captureReference);
    const panel = page.getByRole("region", { name: "Original imported-flight request " + input.operationId, exact: true }); await expect(panel).toBeVisible();
    const absent = await nativeRead(page, `${nativeOperating}/originals/runs/${before.runId}/operations/${input.operationId}`, info); expect(absent.response.status()).toBe(404);
    const retry = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === applyPath && response.request().postDataJSON().operationId === input.operationId);
    await panel.getByRole("button", { name: "Resolve original imported-flight request", exact: true }).click(); const replay = await retry;
    expect(replay.status()).toBe(409); expect(await replay.json()).toMatchObject({ error: { code: "NAMING_CONTEXT_CHANGED" } });
    expect(replay.request().postDataJSON()).toEqual(input); expect((await replay.request().allHeaders())["x-client-context"]).toBe(naming.captureReference);
    expect((await replay.request().allHeaders())["x-client-association"]).toBe(naming.associationId); expect(submitted).toHaveLength(2);
    await expect(panel).toContainText(input.operationId); await expect(apply).toBeDisabled();
    const retained = retainedOriginalIndexSchema.parse(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!), `airline-original-runs-v1:named:${fixture.actorId}`)).find(row => row.kind === "training-apply");
    expect(retained).toMatchObject({ runId: before.runId, request: input, naming });
    const after = await currentNativeRun(page, before.runId), providerAfter = await providerInspection(page, providerPort); expect(after).toEqual(before);
    expect(providerAfter.operations).toEqual(providerBefore.operations); expect(providerAfter.effects).toEqual(providerBefore.effects);
    facts.push({ current, naming, originalCode, input, original, replaced, replacementCode, refusedStatus: refused.status(), refusedBody, absentStatus: absent.response.status(), replayStatus: replay.status(), retained, before, after, providerBefore, providerAfter, submitted: await Promise.all(submitted.map(async value => ({ body: value.postDataJSON(), association: (await value.allHeaders())["x-client-association"], capture: (await value.allHeaders())["x-client-context"] }))) });
    await page.screenshot({ path: info.outputPath("native-training-fresh-naming-replacement.png"), fullPage: true });
  } finally { held?.release(); await info.attach("native-training-fresh-naming-replacement", { body: JSON.stringify(facts), contentType: "application/json" }); await peer.close(); await page.close(); await flush(); }
});
