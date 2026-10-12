import { test, expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { connectedCommandSchema, currentNamingSchema, sourceOriginalResultSchema, sourceOriginalPageSchema, type SourceOperationReceipt } from "@airline/contracts";
import { namingHeaders } from "@airline/operational-client";
import { nativeRead, providerInspection, nativeSourceConnection, nativeSourceSnapshot, holdSourceReply, namedSourceActor, sourcesPlatform } from "./support/product-sources.js";
import { nativeSourceRecoveryBrowserFixture, sourceRecoveryExternalId } from "./support/product-source-recovery.js";
import { platformEmployee } from "../support/product-platform-fixture.js";

test("P10-01 a named source operator submits and acknowledges one exact gate original in the Native Requests task", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const source = await nativeSourceRecoveryBrowserFixture(page, info);
  await page.goto(`/app/workspaces/${source.workspace.id}/sources`);
  await expect(page.getByRole("heading", { name: "Sources", exact: true, level: 1 })).toBeVisible();
  const requests = page.getByRole("tab", { name: "Requests", exact: true });
  await expect(requests).toBeVisible();
  await requests.click();
  const flight = page.getByRole("combobox", { name: "Connected operating flight", exact: true });
  await flight.click();
  await page.getByRole("option", { name: "LAB 102 · JFK · controlled-lab", exact: true }).click();
  await expect(flight).toContainText("LAB 102");
  await page.getByRole("textbox", { name: "New source gate", exact: true }).fill("B20");
  const path = source.root + "/commands";
  const submitted = page.waitForResponse(response => new URL(response.url()).pathname === path && response.request().method() === "POST");
  await page.getByRole("button", { name: "Request gate change", exact: true }).click();
  const response = await submitted, raw = await response.text(), input = connectedCommandSchema.parse(JSON.parse(response.request().postData()!));
  await info.attach("native-exact-original-admission", { body: JSON.stringify({ method: "POST", path, submitted: response.request().postData(), status: response.status(), returned: raw }), contentType: "application/json" });
  expect(response.status()).toBe(202);
  expect(input).toEqual({ operationId: expect.stringMatching(/^[a-f0-9-]{36}$/), command: "setGate", recordId: source.flight.id,
    generation: source.view.generation, expectedRevision: source.flight.provenance.sourceRevision, payload: { gate: "B20" } });
  const providerKey = createHash("sha256").update(JSON.stringify([source.tenant.id, input.operationId])).digest("hex").slice(0, 32);
  await expect.poll(async () => (await providerInspection(page)).effects).toEqual([{ operationId: providerKey, externalId: sourceRecoveryExternalId, gate: "B20" }]);
  const originalPath = source.root + "/operations/" + input.operationId;
  await expect.poll(async () => (await nativeRead(page, originalPath)).body.status).toBe("confirmed");
  const original = page.getByRole("region", { name: "Original external request", exact: true });
  await expect(original).toBeVisible();
  await expect(original).toContainText(input.operationId);
  const resolved = page.waitForResponse(reply => new URL(reply.url()).pathname === originalPath && reply.request().method() === "GET");
  await original.getByRole("button", { name: "Resolve original external request", exact: true }).click();
  expect((await resolved).status()).toBe(200);
  await expect(original).toContainText("confirmed");
  await expect(original).toContainText(source.connection.id);
  const exact = await nativeRead(page, originalPath, info);
  expect(exact.body).toMatchObject({ operationId: input.operationId, recordId: input.recordId, connectionId: source.connection.id,
    generation: input.generation, status: "confirmed", dispatchAdmission: "io-started", attempts: 1,
    result: { recordId: input.recordId, gate: "B20", sourceRevision: 2 } });
  expect((await providerInspection(page)).effects).toHaveLength(1);
  await page.screenshot({ path: info.outputPath("native-source-original.png"), fullPage: true });
  await original.getByRole("button", { name: "Acknowledge request result", exact: true }).click();
  await expect(original).toHaveCount(0);
  await page.reload();
  expect((await providerInspection(page)).effects).toHaveLength(1);
});

test("P10-02 a current Native administrator discovers an unresolved original and manages attributable source evidence and retention", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const source = await nativeSourceRecoveryBrowserFixture(page, info);
  expect(source.view.canAdmin).toBe(true);
  await providerInspection(page, 4372, { behavior: "pending" });
  const input = { operationId: crypto.randomUUID(), command: "setGate", recordId: source.flight.id,
    generation: source.view.generation, expectedRevision: source.flight.provenance.sourceRevision, payload: { gate: "A63" } };
  const admitted = await page.request.post(source.root + "/commands", { headers: source.headers, data: input });
  expect(admitted.status()).toBe(202);
  const providerKey = createHash("sha256").update(JSON.stringify([source.tenant.id, input.operationId])).digest("hex").slice(0, 32);
  await expect.poll(async () => (await nativeRead(page, source.root + "/operations/" + input.operationId)).body.status).toBe("externallyaccepted");
  const discovery = await nativeRead(page, source.root + "/operations?limit=20", info);
  expect(discovery.response.status()).toBe(200); expect(discovery.body.operations.map((row: { operationId: string }) => row.operationId)).toEqual([input.operationId]);
  const before = await providerInspection(page);
  expect(before.effects).toEqual([]); expect(before.operations).toEqual([{ operationId: providerKey, status: "accepted" }]);
  await info.attach("native-administration-original-prerequisites", { body: JSON.stringify({ workspaceId: source.workspace.id,
    canAdmin: source.view.canAdmin, input, providerKey, discoveryStatus: discovery.response.status(), unresolvedIds: discovery.body.operations.map((row: { operationId: string }) => row.operationId), providerEffects: 0, providerOriginals: before.operations }), contentType: "application/json" });
  await page.goto(`/app/workspaces/${source.workspace.id}/sources/requests`);
  await expect(page.getByRole("heading", { name: "Sources", exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Requests", exact: true })).toHaveAttribute("data-state", "active");
  const reconciliation = page.getByRole("region", { name: "Workspace original request reconciliation", exact: true });
  await expect(reconciliation).toBeVisible(); await expect(reconciliation).toContainText(input.operationId);
  const recovered = page.waitForResponse(reply => new URL(reply.url()).pathname === source.root + "/operations/" + input.operationId && reply.request().method() === "GET");
  await reconciliation.getByRole("button", { name: "Recover original result", exact: true }).click();
  expect((await recovered).status()).toBe(202); await expect(reconciliation).toContainText("externallyaccepted");
  await expect(reconciliation).toContainText(source.connection.id);
  await page.getByRole("tab", { name: "Audit", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/sources/audit$`));
  const evidence = page.getByRole("region", { name: "Source audit and retention", exact: true });
  await expect(evidence).toBeVisible();
  await evidence.getByRole("button", { name: "Inspect source administration", exact: true }).click();
  const labels = ["Audit entries", "Diagnostic entries", "Authorized view entries", "Completed request details", "Request transitions", "Authenticated callback entries"];
  for (const label of labels) await evidence.getByRole("spinbutton", { name: label, exact: true }).fill("2");
  const saved = page.waitForResponse(reply => new URL(reply.url()).pathname === source.root + "/retention" && reply.request().method() === "POST");
  await evidence.getByRole("button", { name: "Save retention classes", exact: true }).click();
  const savedResponse = await saved;
  expect(savedResponse.status()).toBe(200);
  expect(JSON.parse(savedResponse.request().postData()!)).toEqual({ auditEntries: 2, diagnosticEntries: 2, viewEntries: 2, completedOperationDetails: 2, operationTransitions: 2, callbackEntries: 2 });
  await expect(evidence).toContainText(input.operationId);
  const download = page.waitForEvent("download");
  await evidence.getByRole("button", { name: "Download source evidence", exact: true }).click();
  const downloaded = await download, path = await downloaded.path();
  expect(downloaded.suggestedFilename()).toBe(`source-evidence-${source.workspace.id}.json`);
  expect(path).not.toBeNull();
  const bytes = await readFile(path!, "utf8"), exported = JSON.parse(bytes);
  expect(exported.workspaceId).toBe(source.workspace.id);
  expect(exported.operations.map((row: { operationId: string }) => row.operationId)).toContain(input.operationId);
  expect(bytes).not.toMatch(/"(?:originalCredential|dispatchCredential|csrfToken|Cookie|Authorization|secrets)"\s*:/);
  await info.attach("actual-native-source-export", { body: bytes, contentType: "application/json" });
  const after = await providerInspection(page);
  expect(after.effects).toEqual([]); expect(after.operations).toEqual(before.operations);
  await page.screenshot({ path: info.outputPath("native-source-evidence.png"), fullPage: true });
});

test("P10-03 same current source refresh preserves newer retention intent while task departure retires private evidence", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const source = await nativeSourceRecoveryBrowserFixture(page, info);
  expect(source.view.canAdmin).toBe(true);
  await page.goto(`/app/workspaces/${source.workspace.id}/sources/audit`);
  await expect(page.getByRole("tab", { name: "Audit", exact: true })).toHaveAttribute("data-state", "active");
  const evidence = page.getByRole("region", { name: "Source audit and retention", exact: true });
  await evidence.getByRole("button", { name: "Inspect source administration", exact: true }).click();
  const auditCount = evidence.getByRole("spinbutton", { name: "Audit entries", exact: true });
  await expect(auditCount).toBeVisible(); await auditCount.fill("3");
  const before = await nativeSourceSnapshot(page, source, info);
  const oldBootstrap = await nativeRead(page, "/api/v1/app/bootstrap");
  const accessRefreshed = page.waitForResponse(reply => new URL(reply.url()).pathname === "/api/v1/app/bootstrap" && reply.request().method() === "GET");
  await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  expect((await accessRefreshed).status()).toBe(200);
  const current = await nativeSourceSnapshot(page, source, info), newBootstrap = await nativeRead(page, "/api/v1/app/bootstrap");
  expect(current.canAdmin).toBe(true); expect(current.generation).toBe(before.generation);
  expect(current.bindings.map(binding => [binding.connectionId, binding.namespace, binding.installation, binding.configurationVersion, binding.configurationFingerprint, binding.mappingVersion, binding.policyVersion])).toEqual(before.bindings.map(binding => [binding.connectionId, binding.namespace, binding.installation, binding.configurationVersion, binding.configurationFingerprint, binding.mappingVersion, binding.policyVersion]));
  const oldWorkspace = oldBootstrap.body.workspaces.find((value: { id: string }) => value.id === source.workspace.id);
  const newWorkspace = newBootstrap.body.workspaces.find((value: { id: string }) => value.id === source.workspace.id);
  expect(newWorkspace).toEqual(oldWorkspace);
  await info.attach("same-current-access-refresh", { body: JSON.stringify({ oldWorkspace, newWorkspace, canAdmin: current.canAdmin, generation: current.generation, bindings: current.bindings.map(binding => ({ connectionId: binding.connectionId, installation: binding.installation, configurationVersion: binding.configurationVersion })) }), contentType: "application/json" });
  await expect(auditCount).toHaveValue("3");
  const labels = ["Audit entries", "Diagnostic entries", "Authorized view entries", "Completed request details", "Request transitions", "Authenticated callback entries"];
  for (const label of labels) await evidence.getByRole("spinbutton", { name: label, exact: true }).fill("3");
  const held = await holdSourceReply(page, source.root + "/retention", info);
  try {
    await evidence.getByRole("button", { name: "Save retention classes", exact: true }).click();
    const original = await held.started;
    expect(original.status).toBe(200); expect(JSON.parse(original.request.postData()!)).toEqual({ auditEntries: 3, diagnosticEntries: 3, viewEntries: 3, completedOperationDetails: 3, operationTransitions: 3, callbackEntries: 3 });
    await auditCount.fill("4");
    const observationsRefreshed = page.waitForResponse(reply => new URL(reply.url()).pathname === source.root + "/snapshot" && reply.request().method() === "GET");
    await page.getByRole("button", { name: "Refresh observations", exact: true }).click();
    expect((await observationsRefreshed).status()).toBe(200);
    expect((await nativeSourceSnapshot(page, source, info)).canAdmin).toBe(true);
    await expect(auditCount).toHaveValue("4");
    held.release();
    await expect(evidence.getByText("Source retention classes saved.", { exact: true })).toBeVisible();
    await expect(auditCount).toHaveValue("4");
    const saved = await nativeRead(page, source.root + "/retention", info);
    expect(saved.body.retention).toEqual({ auditEntries: 3, diagnosticEntries: 3, viewEntries: 3, completedOperationDetails: 3, operationTransitions: 3, callbackEntries: 3 });
    await page.getByRole("tab", { name: "Requests", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/sources/requests$`));
    await expect(evidence).toHaveCount(0);
    await page.getByRole("tab", { name: "Audit", exact: true }).click();
    await expect(auditCount).toHaveCount(0);
    await evidence.getByRole("button", { name: "Inspect source administration", exact: true }).click();
    await expect(auditCount).toHaveValue("3");
    expect((await providerInspection(page)).effects).toEqual([]);
    await page.screenshot({ path: info.outputPath("native-retention-current-intent.png"), fullPage: true });
  } finally { held.release(); }
});

test("P10-04 an independent Native original host recovers one named committed request without a browser pointer after Source rollout and naming retirement", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const source = await nativeSourceRecoveryBrowserFixture(page, info);
  const configuration = JSON.parse(await readFile(source.configurationPath, "utf8"));
  await writeFile(source.configurationPath, JSON.stringify({ ...configuration, clientNaming: { enabled: true, available: true } }));
  await expect.poll(async () => (await page.request.get(`/api/v1/app/workspaces/${source.workspace.id}/modules/client-naming`)).status()).toBe(200);
  const namingRoot = source.root + "/client-naming";
  const profileReply = await page.request.post(namingRoot + "/profiles", { headers: source.headers, data: { operationId: crypto.randomUUID(), kind: "portable", friendlyLabel: "Frozen independent source browser" } });
  expect(profileReply.status()).toBe(201);
  const profile = (await profileReply.json()).value;
  const currentReply = await page.request.get(namingRoot + "/current"); expect(currentReply.status()).toBe(200);
  const current = currentNamingSchema.parse(await currentReply.json()); expect(current.state).toBe("unnamed");
  const associationReply = await page.request.post(namingRoot + "/associations", { headers: source.headers, data: { operationId: crypto.randomUUID(), profileId: profile.id, station: "JFK", expectedBrowserRevision: current.reference.bindingRevision } });
  expect(associationReply.status()).toBe(201);
  const named = currentNamingSchema.parse(await (await page.request.get(namingRoot + "/current")).json());
  expect(named.state).toBe("named"); if (named.state !== "named") throw new Error("The Native original requires a real submitting-browser naming capture.");
  const input = { operationId: crypto.randomUUID(), command: "setGate", recordId: source.flight.id,
    generation: source.view.generation, expectedRevision: source.flight.provenance.sourceRevision, payload: { gate: "D94" } };
  const admitted = await page.request.post(source.root + "/commands", { headers: { ...source.headers, ...namingHeaders({ associationId: named.association.associationId, captureReference: named.association.captureReference }) }, data: input });
  expect(admitted.status()).toBe(202);
  const providerKey = createHash("sha256").update(JSON.stringify([source.tenant.id, input.operationId])).digest("hex").slice(0, 32);
  const expectedEffects = [{ operationId: providerKey, externalId: sourceRecoveryExternalId, gate: "D94" }];
  await expect.poll(async () => (await providerInspection(page)).effects).toEqual(expectedEffects);
  const originalPath = source.root + "/operations/" + input.operationId + "/original";
  await expect.poll(async () => (await nativeRead(page, originalPath)).body.receipt.status).toBe("confirmed");
  const initial = await nativeRead(page, originalPath, info); expect(initial.response.status()).toBe(200);
  const original = sourceOriginalResultSchema.parse(initial.body);
  expect(original.state).toBe("retained"); if (original.state !== "retained") throw new Error("The actual committed original must retain its immutable details.");
  expect(original.envelope).toEqual(input); expect(original.actorId).toBe(source.actorId);
  expect(original.target.providerOperationId).toBe(providerKey); expect(original.target.connectionId).toBe(source.connection.id);
  expect(original.clientAttribution?.clientAttribution?.code).toBe(profile.code);
  expect(original.clientAttribution?.clientAttribution?.friendlyLabel).toBe("Frozen independent source browser");
  const storageKey = "airline-original-runs-v1:named:" + source.actorId;
  const beforePointer = await page.evaluate(key => sessionStorage.getItem(key), storageKey);
  expect(beforePointer === null || beforePointer === "[]").toBe(true);
  const retired = await page.request.post(namingRoot + "/profiles/" + profile.id + "/retire", { headers: source.headers, data: { operationId: crypto.randomUUID(), expectedRevision: 1 } });
  expect(retired.status()).toBe(201);
  const unavailable = currentNamingSchema.parse(await (await page.request.get(namingRoot + "/current")).json()); expect(unavailable.state).toBe("unavailable");
  const configured = JSON.parse(await readFile(source.configurationPath, "utf8"));
  await writeFile(source.configurationPath, JSON.stringify({ ...configured, sources: { enabled: false, available: true } }));
  await expect.poll(async () => (await page.request.get(`/api/v1/app/workspaces/${source.workspace.id}/modules/sources`)).status()).toBe(404);
  const blocked = await page.request.post(source.root + "/commands", { headers: source.headers, data: { ...input, operationId: crypto.randomUUID(), payload: { gate: "UNSENT" } } });
  expect(blocked.status()).toBe(404);
  const lawfulOriginal = await nativeRead(page, originalPath, info); expect(lawfulOriginal.response.status()).toBe(200);
  expect(sourceOriginalResultSchema.parse(lawfulOriginal.body)).toEqual(original);
  expect((await page.request.get("/api/v1/app/session")).status()).toBe(200);
  await info.attach("independent-original-host-prerequisites", { body: JSON.stringify({ input, original, actorId: source.actorId,
    browserPointer: beforePointer, sourceModuleStatus: 404, freshCommandStatus: blocked.status(), namingState: unavailable.state,
    exactOriginalStatus: lawfulOriginal.response.status(), providerEffects: expectedEffects }), contentType: "application/json" });
  await page.goto(`/app/originals/sources/${source.workspace.id}/${input.operationId}`);
  await expect(page.getByRole("heading", { name: "Recover original external request", exact: true, level: 1 })).toBeVisible();
  const received = page.waitForResponse(response => new URL(response.url()).pathname === originalPath && response.request().method() === "GET");
  await page.getByRole("button", { name: "Recover original external request", exact: true }).click();
  const resolved = await received; expect(resolved.status()).toBe(200);
  expect(resolved.request().headers()["x-client-association"]).toBeUndefined(); expect(resolved.request().headers()["x-client-context"]).toBeUndefined();
  const view = page.getByRole("region", { name: "Original external request", exact: true });
  await expect(view).toBeVisible(); await expect(view).toContainText(input.operationId); await expect(view).toContainText("confirmed");
  await expect(view).toContainText(source.connection.id); await expect(view).toContainText(providerKey); await expect(view).toContainText(profile.code);
  const retained = await page.evaluate(key => sessionStorage.getItem(key), storageKey); expect(retained).not.toBeNull();
  const safe = JSON.parse(retained!); expect(safe).toHaveLength(1);
  expect(safe[0]).toMatchObject({ kind: "source-command", realm: "named", actorId: source.actorId, workspaceId: source.workspace.id,
    envelope: input, target: original.target, naming: { associationId: named.association.associationId, provenance: "retained-attribution" } });
  expect(retained).not.toMatch(/"(?:receipt|observation|captureReference|csrfToken|credentialReference|originalCredential|dispatchCredential|Cookie|Authorization)"\s*:/);
  expect((await providerInspection(page)).effects).toEqual(expectedEffects);
  await page.reload();
  await page.getByRole("button", { name: "Recover original external request", exact: true }).click();
  await expect(view).toContainText(profile.code); await expect(view).toContainText("confirmed");
  expect((await providerInspection(page)).effects).toEqual(expectedEffects);
  expect(currentNamingSchema.parse(await (await page.request.get(namingRoot + "/current")).json()).state).toBe("unavailable");
  await page.screenshot({ path: info.outputPath("native-independent-source-original.png"), fullPage: true });
});

async function queuedNativeGateOriginal(page: Page, source: Awaited<ReturnType<typeof nativeSourceRecoveryBrowserFixture>>, info: TestInfo, gate: string, administration = { client: page.request, headers: source.headers }) {
  await page.goto("/app/workspaces/" + source.workspace.id + "/sources/requests");
  await expect(page.getByRole("tab", { name: "Requests", exact: true })).toHaveAttribute("data-state", "active");
  await page.getByRole("combobox", { name: "Connected operating flight", exact: true }).click();
  await page.getByRole("option", { name: "LAB 102 · JFK · controlled-lab", exact: true }).click();
  await page.getByRole("textbox", { name: "New source gate", exact: true }).fill(gate);
  expect(source.profileId).toBe("browser-source-recovery-ordered");expect(source.activation.connection.profileId).toBe(source.profileId);
  const baselineConnection=await nativeSourceConnection(page,source,source.connection.id,info),beforeHold=await providerInspection(page);expect(beforeHold.heldChanges).toBe(0);expect(beforeHold.callbackResults).toEqual([]);
  const intervalMs=60000;const assertWindow=()=>{const wallElapsed=Date.now()-source.activation.wallTime,monotonicElapsed=performance.now()-source.activation.monotonicTime;expect(wallElapsed).toBeGreaterThanOrEqual(0);expect(wallElapsed).toBeLessThan(intervalMs);expect(monotonicElapsed).toBeGreaterThanOrEqual(0);expect(monotonicElapsed).toBeLessThan(intervalMs);expect(Math.abs(wallElapsed-monotonicElapsed)).toBeLessThan(1000);return{wallElapsed,monotonicElapsed};};assertWindow();
  await providerInspection(page, 4372, { holdChanges: true });
  let released = false;
  const release = async () => { if (!released) { released = true; await providerInspection(page, 4372, { releaseChanges: true }); } };
  const synchronization = administration.client.post(source.root + "/connections/" + source.connection.id + "/sync", { headers: administration.headers, data: {} });
  void synchronization.catch(() => {});
  try {
    await expect.poll(async () => (await providerInspection(page)).heldChanges).toBe(1);
    const admittedWindow=assertWindow(),admittedConnection=await nativeSourceConnection(page,source,source.connection.id,info),providerAtAdmission=await providerInspection(page);expect(admittedConnection.usage.requests).toBe(baselineConnection.usage.requests+1);expect(providerAtAdmission.heldChanges).toBe(1);expect(providerAtAdmission.callbackResults).toEqual([]);await info.attach("actual-owned-manual-sync-before-first-poll",{body:JSON.stringify({profileId:source.profileId,intervalMs,activation:source.activation,admittedWindow,baselineConnection,admittedConnection,beforeHold,providerAtAdmission,manual:{method:"POST",path:source.root+"/connections/"+source.connection.id+"/sync",input:{}}}),contentType:"application/json"});
    const admitted = page.waitForResponse(response => new URL(response.url()).pathname === source.root + "/commands" && response.request().method() === "POST");
    await page.getByRole("button", { name: "Request gate change", exact: true }).click();
    const response = await admitted, input = connectedCommandSchema.parse(JSON.parse(response.request().postData()!));
    expect(response.status()).toBe(202);
    expect(input).toEqual({ operationId: expect.stringMatching(/^[a-f0-9-]{36}$/), command: "setGate", recordId: source.flight.id,
      generation: source.view.generation, expectedRevision: source.flight.provenance.sourceRevision, payload: { gate } });
    const originalPath = source.root + "/operations/" + input.operationId;
    await expect.poll(async () => (await nativeRead(page, originalPath)).body.code).toBe("SOURCE_BUSY");
    const providerKey = createHash("sha256").update(JSON.stringify([source.tenant.id, input.operationId])).digest("hex").slice(0, 32);
    const providerAtQueue = await providerInspection(page);
    expect(providerAtQueue.effects).toEqual([]); expect(providerAtQueue.operations).toEqual([]);
    await info.attach("native-queued-original-admission", { body: JSON.stringify({ path: source.root + "/commands", method: "POST", submitted: response.request().postData(), status: response.status(), returned: await response.text(), providerKey, providerAtQueue }), contentType: "application/json" });
    return { input, originalPath, providerKey, providerAtQueue, release, synchronization };
  } catch (failure) { await release(); await synchronization.catch(() => {}); throw failure; }
}

async function expectVisibleReceiptHistory(surface: Locator, receipt: SourceOperationReceipt) {
  await expect(surface.getByText("Next attempt", { exact: true })).toBeVisible();
  expect(receipt.nextAttemptAt).toBeDefined();
  const scheduled = surface.locator("time").filter({ hasText: receipt.nextAttemptAt! });
  await expect(scheduled).toBeVisible(); await expect(scheduled).toHaveAttribute("datetime", receipt.nextAttemptAt!);
  await expect(surface.getByText("Dispatch admission", { exact: true })).toBeVisible();
  await expect(surface.getByText("not-sent", { exact: true })).toBeVisible();
  await expect(surface.getByText("Attempts", { exact: true })).toBeVisible();
  await surface.locator("summary").filter({ hasText: /^Request transition history$/ }).click();
  const table = surface.getByRole("table", { name: "Request transition history", exact: true });
  await expect(table).toBeVisible();
  const transitions = receipt.transitions!;
  expect(transitions.some(row => row.status === "localaccepted" && row.code === "SOURCE_BUSY" && row.attempt === 0)).toBe(true);
  const rows = table.locator("tbody tr");
  await expect(rows).toHaveCount(transitions.length);
  for (let index = 0; index < transitions.length; index++) {
    const row = transitions[index]!;
    await expect(rows.nth(index).getByRole("cell")).toHaveText([row.status + (row.code ? " · " + row.code : ""), row.actorId, String(row.attempt), new Date(row.created).toISOString()]);
  }
}

test("P10-05 a queued Native gate original shows the exact observed backoff and transition history on own recovery and administrator reconciliation", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const source = await nativeSourceRecoveryBrowserFixture(page, info, "browser-source-recovery-ordered");
  const queued = await queuedNativeGateOriginal(page, source, info, "H71");
  const own = page.getByRole("region", { name: "Original external request", exact: true });
  const reconciliation = page.getByRole("region", { name: "Workspace original request reconciliation", exact: true });
  const ownReply = await holdSourceReply(page, queued.originalPath + "/original", info);
  const pageReply = await holdSourceReply(page, source.root + "/operations?limit=20", info);
  try {
    await own.getByRole("button", { name: "Resolve original external request", exact: true }).click();
    const capturedOwn = await ownReply.started;
    await reconciliation.getByRole("button", { name: "Refresh original requests", exact: true }).click();
    const capturedPage = await pageReply.started;
    // Release the provider barrier before assertions or screenshots. The existing 2s transport deadline remains unchanged.
    await queued.release();
    const synchronization = await queued.synchronization;
    expect(synchronization.status()).toBe(409);
    expect((await synchronization.json()).error.code).toBe("RECONCILIATION_REQUIRED");
    const observed = sourceOriginalResultSchema.parse(capturedOwn.payload), discovery = sourceOriginalPageSchema.parse(capturedPage.payload);
    const administered = discovery.operations.find(row => row.operationId === queued.input.operationId);
    expect(capturedOwn.status).toBe(202); expect(capturedPage.status).toBe(200);
    expect(observed.state).toBe("retained"); if (observed.state !== "retained") throw Error("Queued original details must be retained.");
    expect(observed.envelope).toEqual(queued.input); expect(observed.target.providerOperationId).toBe(queued.providerKey);
    expect(observed.target.connectionId).toBe(source.connection.id); expect(observed.actorId).toBe(source.actorId);
    expect(administered).toBeDefined(); if (!administered) throw Error("The exact queued original is absent from current scoped discovery.");
    for (const receipt of [observed.receipt, administered]) {
      expect(receipt).toMatchObject({ operationId: queued.input.operationId, recordId: source.flight.id, connectionId: source.connection.id,
        status: "localaccepted", code: "SOURCE_BUSY", dispatchAdmission: "not-sent", attempts: 0 });
      expect(receipt.nextAttemptAt).toBeDefined(); expect(receipt.transitions?.length).toBeGreaterThan(0);
      expect(receipt.transitions?.every(row => row.actorId === source.actorId && row.attempt === 0)).toBe(true);
    }
    await info.attach("observed-native-backoff-and-transitions", { body: JSON.stringify({ input: queued.input, own: observed, reconciliation: administered, providerAtQueue: queued.providerAtQueue }), contentType: "application/json" });
    ownReply.release(); pageReply.release();
    await expectVisibleReceiptHistory(own, observed.receipt);
    const adminOriginal = reconciliation.getByRole("article", { name: queued.input.operationId, exact: true });
    await expectVisibleReceiptHistory(adminOriginal, administered);
    await page.screenshot({ path: info.outputPath("native-source-backoff-and-history.png"), fullPage: true });
    const effects = [{ operationId: queued.providerKey, externalId: sourceRecoveryExternalId, gate: "H71" }];
    await expect.poll(async () => (await providerInspection(page)).effects).toEqual(effects);
    const exact = await nativeRead(page, queued.originalPath, info);
    expect(exact.body).toMatchObject({ operationId: queued.input.operationId, status: "confirmed", dispatchAdmission: "io-started", attempts: 1 });
    await own.getByRole("button", { name: "Resolve original external request", exact: true }).click();
    await expect(own).toContainText("confirmed");
    expect((await providerInspection(page)).effects).toEqual(effects);
  } finally { ownReply.release(); pageReply.release(); await queued.release(); await queued.synchronization.catch(() => {}); }
});

test("P10-06 a Native preflight rejection retains neutral feedback after observation retirement and reload without attributing provider rejection", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const source = await nativeSourceRecoveryBrowserFixture(page, info, "browser-source-recovery-ordered");
  const administration = await namedSourceActor(page, platformEmployee);
  expect(administration.actorId).not.toBe(source.actorId);
  try {
    const membership = await page.request.post(sourcesPlatform + "/tenants/" + source.tenant.id + "/memberships", { headers: source.headers, data: { actorId: administration.actorId, role: "tenant-admin" } });
    expect(membership.status()).toBe(201);
    const grant = await page.request.post(source.root + "/grants", { headers: source.headers, data: { actorId: administration.actorId, role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read", "flight.setGate", "operation.lookup"] } });
    expect(grant.status()).toBe(201);
  } catch (failure) { await administration.client.dispose(); throw failure; }
  let queued: Awaited<ReturnType<typeof queuedNativeGateOriginal>>;
  try { queued = await queuedNativeGateOriginal(page, source, info, "N72", administration); }
  catch (failure) { await administration.client.dispose(); throw failure; }
  try {
    const before = await providerInspection(page);
    expect(before.effects).toEqual([]); expect(before.operations).toEqual([]);
    const narrowed = await page.request.post(source.root + "/grants", { headers: source.headers, data: { actorId: source.actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read", "operation.lookup"] } });
    expect(narrowed.status()).toBe(201);
    await queued.release();
    const synchronization = await queued.synchronization;
    expect(synchronization.status()).toBe(409);
    expect((await synchronization.json()).error.code).toBe("RECONCILIATION_REQUIRED");
    await expect.poll(async () => (await nativeRead(page, queued.originalPath)).body.status).toBe("rejected");
    const rejected = await nativeRead(page, queued.originalPath + "/original", info);
    expect(rejected.response.status()).toBe(200);
    const original = sourceOriginalResultSchema.parse(rejected.body);
    expect(original.state).toBe("retained"); if (original.state !== "retained") throw Error("The actual preflight rejection must retain its original details.");
    expect(original.envelope).toEqual(queued.input); expect(original.target.providerOperationId).toBe(queued.providerKey);
    expect(original.receipt).toMatchObject({ operationId: queued.input.operationId, status: "rejected", dispatchAdmission: "not-sent", attempts: 0,
      message: "The command was blocked before provider dispatch." });
    expect(original.receipt.transitions?.at(-1)).toMatchObject({ actorId: source.actorId, status: "rejected", attempt: 0 });
    expect((await providerInspection(page)).effects).toEqual([]); expect((await providerInspection(page)).operations).toEqual([]);
    await info.attach("native-rejection-authority-prerequisites", { body: JSON.stringify({ original, originalProviderKey: queued.providerKey, currentCapability: "operation.lookup", providerOriginals: [], providerEffects: [] }), contentType: "application/json" });
    await page.goto("/app/originals/sources/" + source.workspace.id + "/" + queued.input.operationId);
    await expect(page.getByRole("heading", { name: "Recover original external request", exact: true, level: 1 })).toBeVisible();
    await page.getByRole("button", { name: "Recover original external request", exact: true }).click();
    const own = page.getByRole("region", { name: "Original external request", exact: true });
    await expect(own.getByText("The command was blocked before provider dispatch.", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Original operations", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Original operations", exact: true, level: 1 })).toBeVisible();
    const neutral = "The original request was rejected. Resolve to read current original evidence.";
    await expect(own.getByText(neutral, { exact: true })).toBeVisible();
    await expect(own.getByText("The original provider rejected the request.", { exact: true })).toHaveCount(0);
    await expect(own.getByText("The command was blocked before provider dispatch.", { exact: true })).toHaveCount(0);
    await expect(own.getByText("Resolve to read current original evidence.", { exact: true })).toBeVisible();
    await page.reload();
    await expect(own.getByText(neutral, { exact: true })).toBeVisible();
    await expect(own).toContainText(queued.input.operationId); await expect(own).toContainText("rejected");
    await expect(own.getByText("The original provider rejected the request.", { exact: true })).toHaveCount(0);
    const storageKey = "airline-original-runs-v1:named:" + source.actorId;
    const saved = await page.evaluate(key => sessionStorage.getItem(key), storageKey);
    expect(saved).not.toBeNull();
    const summaries = JSON.parse(saved!); expect(summaries).toHaveLength(1);
    expect(summaries[0]).toMatchObject({ kind: "source-command", realm: "named", actorId: source.actorId, workspaceId: source.workspace.id,
      envelope: queued.input, target: original.target, state: "terminal", outcome: { status: "rejected" } });
    expect(saved).not.toMatch(/"(?:receipt|observation|message|credentialReference|originalCredential|dispatchCredential)"\s*:/);
    expect((await providerInspection(page)).effects).toEqual([]); expect((await providerInspection(page)).operations).toEqual([]);
    await page.screenshot({ path: info.outputPath("native-neutral-rejected-original.png"), fullPage: true });
  } finally { await queued.release(); await queued.synchronization.catch(() => {}); await administration.client.dispose(); }
});
