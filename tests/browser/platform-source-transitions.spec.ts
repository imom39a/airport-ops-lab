import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { createHash } from "node:crypto";
import { connectedCommandSchema, productAdministrationWorkspaceSchema, productBootstrapSchema, retainedOriginalIndexSchema, sourceComparisonSchema, sourceConnectionSchema, sourceOriginalPageSchema, sourceOriginalResultSchema, type SourceConnection } from "@airline/contracts";
import { nativeRead, nativeSave, nativeSourceSnapshot, holdSourceReply, namedSourceActor, providerInspection, recordSourceBrowserHTTP, sourceActionUI, sourceCard, sourcesPlatform } from "./support/product-sources.js";
import { nativeSourceRecoveryBrowserFixture, sourceRecoveryExternalId } from "./support/product-source-recovery.js";
import { platformEmployee } from "../support/product-platform-fixture.js";

type Source = Awaited<ReturnType<typeof nativeSourceRecoveryBrowserFixture>>;
const providerPort = Number(process.env.OPS_E2E_PROVIDER_PORT ?? 4372);
const providerKey = (tenantId: string, id: string) => createHash("sha256").update(JSON.stringify([tenantId, id])).digest("hex").slice(0, 32);
async function candidate(page: Page, source: Source, info: TestInfo) {
  const created = await nativeSave(page, source, source.root + "/connections", { profileId: "browser-source" }, info);
  expect(created.response.status()).toBe(201); const result = sourceConnectionSchema.parse(created.body);
  for (const action of ["test", "sync"]) expect((await nativeSave(page, source, `${source.root}/connections/${result.id}/${action}`, {}, info)).response.status()).toBe(200);
  return result;
}
async function review(page: Page, source: Source, connection: SourceConnection, info: TestInfo) {
  await page.getByRole("tab", { name: "Connections", exact: true }).click(); const card = sourceCard(page, connection);
  await card.getByRole("tab", { name: "Review", exact: true }).click();
  const returned = page.waitForResponse(response => new URL(response.url()).pathname === `${source.root}/connections/${connection.id}/comparison`);
  await card.getByRole("button", { name: "Review connection", exact: true }).click(); const response = await returned;
  expect(response.status()).toBe(200); const comparison = sourceComparisonSchema.parse(await response.json());
  await info.attach("current-native-cutover-review", { body: JSON.stringify(comparison), contentType: "application/json" });
  await card.getByRole("checkbox", { name: "Transfer selected capability owners explicitly", exact: true }).check();
  return comparison;
}
async function cutover(page: Page, source: Source, connection: SourceConnection, info: TestInfo, status: number) {
  await review(page, source, connection, info);
  return sourceActionUI(page, source, connection, "Activate selected capabilities", "activate", info, status);
}
async function pending(page: Page, source: Source, id: string, status: string) {
  await expect.poll(async () => sourceOriginalPageSchema.parse((await nativeRead(page, source.root + "/operations?limit=100")).body).operations.find(value => value.operationId === id)?.status,
    { message: "Inspect public original admission without resolving or resubmitting it." }).toBe(status);
}

test("P10-07 Native unknown Source intent survives customer departure and reload, fences cutover and preserves a newer draft across exact recovery", async ({ page }, info) => {
  info.annotations.push({ type: "baseline-story", description: "browser:saas-workspaces.spec.ts:68:single; browser:saas-story-audit.spec.ts:65:single; browser:ux-updates.spec.ts:150:source-original-lookup" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const source = await nativeSourceRecoveryBrowserFixture(page, info), replacement = await candidate(page, source, info), flush = await recordSourceBrowserHTTP(page, info);
  const facts: unknown[] = [], held: Awaited<ReturnType<typeof holdSourceReply>>[] = [], submits: string[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === source.root + "/commands") submits.push(request.postData()!); });
  try {
    const baseline = await providerInspection(page, providerPort); expect(baseline.effects).toEqual([]);
    await providerInspection(page, providerPort, { behavior: "lose-reply" });
    await page.goto(`/app/workspaces/${source.workspace.id}/sources/requests`);
    await page.getByRole("combobox", { name: "Connected operating flight", exact: true }).click();
    await page.getByRole("option", { name: "LAB 102 · JFK · controlled-lab", exact: true }).click();
    await page.getByRole("textbox", { name: "New source gate", exact: true }).fill("Q71");
    const admission = await holdSourceReply(page, source.root + "/commands", info, "drop"); held.push(admission);
    await page.getByRole("button", { name: "Request gate change", exact: true }).click(); const admitted = await admission.started;
    expect(admitted.status).toBe(202); const input = connectedCommandSchema.parse(admitted.request.postDataJSON());
    expect(input).toEqual({ operationId: expect.any(String), command: "setGate", recordId: source.flight.id, generation: source.view.generation, expectedRevision: source.flight.provenance.sourceRevision, payload: { gate: "Q71" } });
    await pending(page, source, input.operationId, "unknown");
    admission.release();
    await expect(page.getByRole("region", { name: "Original external request", exact: true })).toContainText("unknown");
    const expected = [{ operationId: providerKey(source.tenant.id, input.operationId), externalId: sourceRecoveryExternalId, gate: "Q71" }];
    expect((await providerInspection(page, providerPort)).effects).toEqual(expected);
    const blocked = await cutover(page, source, replacement, info, 409); expect(blocked.error.code).toBe("UNRESOLVED_OPERATIONS");
    await expect(sourceCard(page, replacement)).toContainText("Reconcile original requests");
    const before = await nativeSourceSnapshot(page, source, info); expect(before.generation).toBe(source.view.generation);
    const otherReply = await nativeSave(page, source, `${sourcesPlatform}/tenants/${source.tenant.id}/workspaces`, { name: "Other current Source customer", mode: "connected", airlines: ["LAB"], stations: ["JFK"] }, info);
    expect(otherReply.response.status()).toBe(201); const other = productAdministrationWorkspaceSchema.parse(otherReply.body);
    expect((await nativeSave(page, source, `${sourcesPlatform}/workspaces/${other.id}/grants`, { actorId: source.actorId, role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read", "flight.setGate", "operation.lookup"] }, info)).response.status()).toBe(201);
    await page.goto(`/app/workspaces/${other.id}/sources/requests`);
    const original = page.getByRole("region", { name: "Original external request", exact: true });
    await expect(original).toHaveCount(0); await expect(page.getByText(input.operationId, { exact: true })).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "New source gate", exact: true })).toHaveValue("");
    await page.goto(`/app/workspaces/${source.workspace.id}/sources/requests`); await page.reload();
    await expect(original).toContainText(input.operationId); await expect(original).toContainText("unknown"); await expect(original).toContainText("Q71");
    const key = "airline-original-runs-v1:named:" + source.actorId, raw = await page.evaluate(name => sessionStorage.getItem(name), key);
    expect(raw).not.toBeNull(); const index = retainedOriginalIndexSchema.parse(JSON.parse(raw!)); expect(index).toHaveLength(1);
    expect(index[0]).toMatchObject({ kind: "source-command", realm: "named", actorId: source.actorId, workspaceId: source.workspace.id, envelope: input });
    expect(raw).not.toMatch(/"(?:receipt|observation|message|originalCredential|dispatchCredential)"\s*:/);
    const operationPath = source.root + "/operations/" + input.operationId;
    await page.route("**" + operationPath, route => route.abort("failed"), { times: 1 });
    const failure = page.waitForEvent("requestfailed", { predicate: request => new URL(request.url()).pathname === operationPath });
    await original.getByRole("button", { name: "Resolve original external request", exact: true }).click(); const failed = await failure;
    expect(failed.method()).toBe("GET"); expect(failed.failure()).not.toBeNull();
    // Recovery feedback belongs beside the action for this immutable original.
    await expect(original.getByText("Original result not confirmed", { exact: true })).toBeVisible();
    await expect(original).toContainText(input.operationId); expect(submits).toHaveLength(1);
    const recovery = await holdSourceReply(page, operationPath, info); held.push(recovery);
    await original.getByRole("button", { name: "Resolve original external request", exact: true }).click(); const returned = await recovery.started;
    expect(returned.status).toBe(200); expect(returned.payload).toMatchObject({ operationId: input.operationId, status: "confirmed", attempts: 1 });
    await page.getByRole("textbox", { name: "New source gate", exact: true }).fill("LATER-72"); recovery.release();
    await expect(original).toContainText("confirmed"); await expect(original).toContainText("Q71"); await expect(original).not.toContainText("LATER-72");
    await expect(page.getByRole("textbox", { name: "New source gate", exact: true })).toHaveValue("LATER-72");
    const exact = sourceOriginalResultSchema.parse((await nativeRead(page, operationPath + "/original", info)).body);
    expect(exact.state).toBe("retained"); if (exact.state !== "retained") throw Error("The original admission must retain its exact body.");
    expect(exact.envelope).toEqual(input); expect(exact.target.connectionId).toBe(source.connection.id); expect(exact.target.providerOperationId).toBe(expected[0]!.operationId);
    await original.getByRole("button", { name: "Acknowledge request result", exact: true }).click(); await expect(original).toHaveCount(0);
    await page.getByRole("tab", { name: "Connections", exact: true }).click();
    await sourceActionUI(page, source, replacement, "Sync source", "sync", info);
    await cutover(page, source, replacement, info, 200); const after = await nativeSourceSnapshot(page, source, info);
    expect(after.generation).toBe(before.generation + 1); expect(after.bindings.filter(binding => binding.capability === "flight.setGate").map(binding => binding.connectionId)).toEqual([replacement.id]);
    expect((await providerInspection(page, providerPort)).effects).toEqual(expected); expect(submits).toEqual([JSON.stringify(input)]);
    facts.push({ sourceWorkspace: source.workspace.id, otherWorkspace: other.id, input, blocked, failedLookup: { path: operationPath, method: failed.method(), failure: failed.failure() }, returned: returned.payload, exact, before, after, baseline, providerAfter: await providerInspection(page, providerPort), submits });
    await page.screenshot({ path: info.outputPath("native-source-unknown-customer-original.png"), fullPage: true });
  } finally { for (const barrier of held) barrier.release(); await info.attach("native-source-unknown-customer-original", { body: JSON.stringify(facts), contentType: "application/json" }); await page.close(); await flush(); }
});

test("P10-08 Native Source administration reconciles a closed named actor's exact unknown Original before deliberate cutover and displays attributable audit cells", async ({ page }, info) => {
  info.annotations.push({ type: "baseline-story", description: "browser:saas-workspaces.spec.ts:839:single; RE-04; RE-05" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const source = await nativeSourceRecoveryBrowserFixture(page, info), replacement = await candidate(page, source, info), peer = await namedSourceActor(page, platformEmployee);
  const flush = await recordSourceBrowserHTTP(page, info), facts: unknown[] = []; let closed = false;
  try {
    expect(peer.actorId).not.toBe(source.actorId);
    expect((await nativeSave(page, source, `${sourcesPlatform}/tenants/${source.tenant.id}/memberships`, { actorId: peer.actorId, role: "member" }, info)).response.status()).toBe(201);
    expect((await nativeSave(page, source, source.root + "/grants", { actorId: peer.actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read", "flight.setGate", "operation.lookup"] }, info)).response.status()).toBe(201);
    await providerInspection(page, providerPort, { behavior: "lose-reply" });
    const input = { operationId: crypto.randomUUID(), command: "setGate", recordId: source.flight.id, generation: source.view.generation, expectedRevision: source.flight.provenance.sourceRevision, payload: { gate: "CLOSED-73" } };
    const submitted = await peer.client.post(source.root + "/commands", { headers: peer.headers, data: input }); expect(submitted.status()).toBe(202);
    await pending(page, source, input.operationId, "unknown"); await peer.client.dispose(); closed = true;
    const expected = [{ operationId: providerKey(source.tenant.id, input.operationId), externalId: sourceRecoveryExternalId, gate: "CLOSED-73" }];
    expect((await providerInspection(page, providerPort)).effects).toEqual(expected);
    await page.goto(`/app/workspaces/${source.workspace.id}/sources/requests`);
    const blocked = await cutover(page, source, replacement, info, 409); expect(blocked.error.code).toBe("UNRESOLVED_OPERATIONS");
    await page.getByRole("tab", { name: "Requests", exact: true }).click();
    await expect(page.getByRole("region", { name: "Original external request", exact: true })).toHaveCount(0);
    const reconciliation = page.getByRole("region", { name: "Workspace original request reconciliation", exact: true });
    const row = reconciliation.getByRole("article").filter({ has: page.getByRole("heading", { name: input.operationId, exact: true }) });
    await expect(row).toContainText("unknown"); const operationPath = source.root + "/operations/" + input.operationId;
    const recovery = page.waitForResponse(response => new URL(response.url()).pathname === operationPath && response.request().method() === "GET");
    await row.getByRole("button", { name: "Recover original result", exact: true }).click(); const recovered = await recovery;
    expect(recovered.status()).toBe(200); expect(await recovered.json()).toMatchObject({ operationId: input.operationId, status: "confirmed", attempts: 1 });
    await expect(row).toContainText("confirmed"); await row.getByText("Captured original route and attribution", { exact: true }).click();
    await expect(row).toContainText(peer.actorId); await expect(row).toContainText(expected[0]!.operationId); await expect(row).toContainText("CLOSED-73");
    const exact = sourceOriginalResultSchema.parse((await nativeRead(page, operationPath + "/original", info)).body);
    expect(exact.state).toBe("retained"); if (exact.state !== "retained") throw Error("Closed-client recovery must retain the original.");
    expect(exact.actorId).toBe(peer.actorId); expect(exact.envelope).toEqual(input); expect(exact.target.connectionId).toBe(source.connection.id);
    await page.getByRole("tab", { name: "Audit", exact: true }).click();
    const audit = page.getByRole("region", { name: "Source audit and retention", exact: true });
    await audit.getByRole("button", { name: "Inspect source administration", exact: true }).click();
    const actualAudit = await nativeRead(page, source.root + "/audit?purpose=originals", info); expect(actualAudit.response.status()).toBe(200);
    const attributable = actualAudit.body.entries.filter((entry: { actorId: string; subject?: string }) => entry.actorId === peer.actorId && entry.subject === input.operationId);
    expect(attributable.length).toBeGreaterThan(0);
    for (const entry of attributable) {
      const auditRow = page.getByRole("table", { name: "Source audit entries", exact: true }).getByRole("row").filter({ has: page.getByRole("cell", { name: entry.code, exact: true }) }).filter({ has: page.getByRole("cell", { name: input.operationId, exact: true }) }).filter({ has: page.getByRole("cell", { name: new Date(entry.created).toISOString(), exact: true }) });
      await expect(auditRow).toContainText(peer.actorId); await expect(auditRow).toContainText(new Date(entry.created).toISOString()); await expect(auditRow).toContainText(source.connection.id);
    }
    await page.getByRole("tab", { name: "Connections", exact: true }).click();
    await sourceActionUI(page, source, source.connection, "Sync source", "sync", info);
    const reconciledActive = await nativeSourceSnapshot(page, source, info);
    expect(reconciledActive.records.find(record => record.id === source.flight.id)?.data.gate).toBe("CLOSED-73");
    const settledActiveConnection = sourceConnectionSchema.parse((await nativeRead(page, source.root + "/connections/" + source.connection.id, info)).body);
    expect(settledActiveConnection.health.state).toBe("healthy");
    await sourceActionUI(page, source, replacement, "Sync source", "sync", info);
    const settledCandidateConnection = sourceConnectionSchema.parse((await nativeRead(page, source.root + "/connections/" + replacement.id, info)).body);
    expect(settledCandidateConnection.checkpoint).toEqual(settledActiveConnection.checkpoint);
    await cutover(page, source, replacement, info, 200); const after = await nativeSourceSnapshot(page, source, info);
    expect(after.generation).toBe(source.view.generation + 1); expect((await providerInspection(page, providerPort)).effects).toEqual(expected);
    const currentBootstrap = await nativeRead(page, "/api/v1/app/bootstrap", info); expect(currentBootstrap.response.status()).toBe(200); const bootstrap = productBootstrapSchema.parse(currentBootstrap.body);
    expect(bootstrap.identity.actorId).toBe(source.actorId);
    const visibleWorkspace = bootstrap.workspaces.find(workspace => workspace.id === source.workspace.id); expect(visibleWorkspace).toBeDefined();
    if (!visibleWorkspace) throw Error("The current source workspace must remain authorized for its exact visible context.");
    expect(visibleWorkspace).toMatchObject({ id: source.workspace.id, tenantId: source.tenant.id, name: source.workspace.name, mode: "connected", role: "airport-agent", airlines: ["LAB"], stations: ["JFK"] });
    await page.getByRole("link", { name: "Overview", exact: true }).click();
    await expect(page).toHaveURL(`${new URL(page.url()).origin}/app/workspaces/${visibleWorkspace.id}`);
    await expect(page.getByRole("heading", { name: visibleWorkspace.name, exact: true })).toBeVisible();
    await expect(page.locator("main").getByText("CONNECTED OPERATIONS", { exact: true })).toBeVisible();
    await expect(page.locator("main").getByText(`${visibleWorkspace.stations.join(", ")} · ${visibleWorkspace.airlines.join(", ")} · ${visibleWorkspace.role}`, { exact: true })).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Application navigation", exact: true }).getByText(bootstrap.identity.name, { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Sources", exact: true }).click();
    await expect(page).toHaveURL(`${new URL(page.url()).origin}/app/workspaces/${visibleWorkspace.id}/sources`);
    await expect(page.locator("main").getByText(`${visibleWorkspace.name} · ${visibleWorkspace.mode} · ${visibleWorkspace.airlines.join(", ")} / ${visibleWorkspace.stations.join(", ")}`, { exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Source observations", exact: true }).getByText("Source generation", { exact: true }).locator("..").locator("dd")).toHaveText(String(after.generation));
    facts.push({ phase: "Exact visible workspace attribution", identity: bootstrap.identity, workspace: visibleWorkspace, sourceGeneration: after.generation });
    facts.push({ closedActor: peer.actorId, clientDisposed: closed, input, blocked, recovered: exact, attributable, current: after, providerAfter: await providerInspection(page, providerPort) });
  } finally { if (!closed) await peer.client.dispose(); await info.attach("native-source-closed-actor-audit", { body: JSON.stringify(facts), contentType: "application/json" }); await page.close(); await flush(); }
});

test("P10-09 Native Source administrator deliberately pages past twenty unresolved named originals without another provider admission or effect", async ({ page }, info) => {
  info.annotations.push({ type: "feature", description: "RE-04 pagination beyond the first current administration page" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const source = await nativeSourceRecoveryBrowserFixture(page, info), flush = await recordSourceBrowserHTTP(page, info), inputs: unknown[] = [];
  try {
    await providerInspection(page, providerPort, { behavior: "pending" });
    for (let index = 0; index < 21; index++) {
      const input = { operationId: crypto.randomUUID(), command: "setGate", recordId: source.flight.id, generation: source.view.generation, expectedRevision: source.flight.provenance.sourceRevision, payload: { gate: "PAGE-" + index } };
      const response = await nativeSave(page, source, source.root + "/commands", input, info); expect(response.response.status()).toBe(202); inputs.push(input);
      await pending(page, source, input.operationId, "externallyaccepted");
    }
    const before = await providerInspection(page, providerPort); expect(before.effects).toEqual([]); expect(before.operations).toHaveLength(21);
    const first = sourceOriginalPageSchema.parse((await nativeRead(page, source.root + "/operations?limit=20", info)).body);
    expect(first.operations).toHaveLength(20); expect(first.nextCursor).not.toBeNull();
    await page.goto(`/app/workspaces/${source.workspace.id}/sources/requests`);
    const reconciliation = page.getByRole("region", { name: "Workspace original request reconciliation", exact: true });
    await expect(reconciliation.getByRole("article")).toHaveCount(20);
    const next = page.waitForResponse(response => new URL(response.url()).pathname === source.root + "/operations" && new URL(response.url()).searchParams.has("after"));
    await reconciliation.getByRole("button", { name: "Load more original requests", exact: true }).click(); const response = await next;
    expect(response.status()).toBe(200); const second = sourceOriginalPageSchema.parse(await response.json()); expect(second.operations).toHaveLength(1); expect(second.nextCursor).toBeNull();
    await expect(reconciliation.getByRole("article")).toHaveCount(21); await expect(reconciliation.getByRole("button", { name: "Load more original requests", exact: true })).toHaveCount(0);
    const expectedIds = inputs.map(value => connectedCommandSchema.parse(value).operationId);
    expect([...first.operations, ...second.operations].map(value => value.operationId)).toEqual(expectedIds);
    for (const id of expectedIds) await expect(reconciliation.getByRole("heading", { name: id, exact: true })).toHaveCount(1);
    const last = second.operations[0]!; const observed = page.waitForResponse(reply => new URL(reply.url()).pathname === source.root + "/operations/" + last.operationId);
    await reconciliation.getByRole("article").filter({ has: page.getByRole("heading", { name: last.operationId, exact: true }) }).getByRole("button", { name: "Recover original result", exact: true }).click();
    expect((await observed).status()).toBe(202);
    const after = await providerInspection(page, providerPort); expect(after.operations).toEqual(before.operations); expect(after.effects).toEqual([]);
    const receiptsBefore = [...first.operations, ...second.operations].map(({ operationId, attempts }) => ({ operationId, attempts }));
    expect(receiptsBefore).toEqual(expectedIds.map(operationId => ({ operationId, attempts: 1 })));
    const receiptsAfter = sourceOriginalPageSchema.parse((await nativeRead(page, source.root + "/operations?limit=100", info)).body);
    expect(receiptsAfter.operations.map(({ operationId, attempts }) => ({ operationId, attempts }))).toEqual(receiptsBefore);
    expect(after.operations.map((operation: { operationId: string }) => operation.operationId).sort()).toEqual(expectedIds.map(id => providerKey(source.tenant.id, id)).sort());
    await info.attach("native-source-pagination-no-admission", { body: JSON.stringify({ inputs, first, second, before, after }), contentType: "application/json" });
  } finally { await page.close(); await flush(); }
});

import { currentNamingSchema } from "@airline/contracts";
import { readFile, writeFile } from "node:fs/promises";
import { holdSourceDispatch } from "./support/product-sources.js";
import { registerNativePortable, associateNativeProfile } from "./support/product-naming.js";

test("P10-10 Native Source fences a fresh captured gate request after another tab replaces its Naming association without admitting or recapturing the old intent", async ({ page, context }, info) => {
  info.annotations.push({ type: "feature", description: "CN-16 Source gate preadmission; workstation-and-mobile-naming.md:235-247" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const source = await nativeSourceRecoveryBrowserFixture(page, info), configuration = JSON.parse(await readFile(source.configurationPath, "utf8"));
  await writeFile(source.configurationPath, JSON.stringify({ ...configuration, clientNaming: { enabled: true, available: true } }));
  const namingPath = source.root + "/client-naming", namingRoute = `/app/workspaces/${source.workspace.id}/client-naming`;
  const flush = await recordSourceBrowserHTTP(page, info), peer = await context.newPage(), facts: unknown[] = [];
  let held: Awaited<ReturnType<typeof holdSourceDispatch>> | undefined;
  try {
    await page.goto(namingRoute); await expect(page.getByRole("heading", { name: "Client names", exact: true, level: 1 })).toBeVisible();
    const originalCode = await registerNativePortable(page, "Fresh Source original client"); await associateNativeProfile(page);
    const current = currentNamingSchema.parse((await nativeRead(page, namingPath + "/current", info)).body);
    expect(current.state).toBe("named"); if (current.state !== "named") throw Error("The fresh Source input needs its actual named browser association.");
    expect(current.association.profile.code).toBe(originalCode);
    const naming = { associationId: current.association.associationId, captureReference: current.association.captureReference };
    await page.goto(`/app/workspaces/${source.workspace.id}/sources/requests`);
    await page.getByRole("combobox", { name: "Connected operating flight", exact: true }).click();
    await page.getByRole("option", { name: "LAB 102 · JFK · controlled-lab", exact: true }).click();
    const gate = page.getByRole("textbox", { name: "New source gate", exact: true }); await gate.fill("FRESH-81");
    const submit = page.getByRole("button", { name: "Request gate change", exact: true }); await expect(submit).toBeEnabled();
    const providerBefore = await providerInspection(page, providerPort), viewBefore = await nativeSourceSnapshot(page, source, info);
    const operationsBefore = sourceOriginalPageSchema.parse((await nativeRead(page, source.root + "/operations?limit=100", info)).body);
    const submitted: import("@playwright/test").Request[] = [], commandsPath = source.root + "/commands";
    page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === commandsPath) submitted.push(request); });
    held = await holdSourceDispatch(page, commandsPath);
    await submit.click(); const request = await held.started, input = connectedCommandSchema.parse(request.postDataJSON()), headers = await request.allHeaders();
    expect(input).toEqual({ operationId: expect.any(String), command: "setGate", recordId: source.flight.id, generation: source.view.generation, expectedRevision: source.flight.provenance.sourceRevision, payload: { gate: "FRESH-81" } });
    expect(Object.keys(input).sort()).toEqual(["command", "expectedRevision", "generation", "operationId", "payload", "recordId"]);
    expect(headers["x-client-association"]).toBe(naming.associationId); expect(headers["x-client-context"]).toBe(naming.captureReference);
    const stored = retainedOriginalIndexSchema.parse(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!), `airline-original-runs-v1:named:${source.actorId}`));
    const original = stored.find(row => row.kind === "source-command");
    expect(original).toBeTruthy(); if (!original || original.kind !== "source-command") throw Error("The one canonical named index must retain the sealed Source intent before dispatch.");
    expect(original).toMatchObject({ envelope: input, naming }); await gate.fill("NEWER-82");
    await peer.goto(namingRoute); await expect(peer.getByRole("heading", { name: "Client names", exact: true, level: 1 })).toBeVisible();
    const replacementCode = await registerNativePortable(peer, "Replacement Source client"); await associateNativeProfile(peer);
    const replaced = currentNamingSchema.parse((await nativeRead(peer, namingPath + "/current", info)).body);
    expect(replaced.state).toBe("named"); if (replaced.state !== "named") throw Error("The other tab must complete the real replacement before the held input reaches admission.");
    expect(replaced.reference.browserReferenceId).toBe(current.reference.browserReferenceId); expect(replaced.association.profile.code).toBe(replacementCode);
    expect(replaced.association.captureReference).not.toBe(naming.captureReference);
    await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveText(replacementCode);
    const rejection = page.waitForResponse(response => response.request() === request); held.release();
    const refused = await rejection, refusedBody = await refused.json(); expect(refused.status()).toBe(409); expect(refusedBody).toMatchObject({ error: { code: "NAMING_CONTEXT_CHANGED" } });
    expect(refused.request().postDataJSON()).toEqual(input); expect((await refused.request().allHeaders())["x-client-context"]).toBe(naming.captureReference);
    const panel = page.getByRole("region", { name: "Original external request", exact: true }); await expect(panel).toContainText(input.operationId);
    await expect(gate).toHaveValue("NEWER-82");
    const absent = await nativeRead(page, `${source.root}/operations/${input.operationId}/original`, info); expect(absent.response.status()).toBe(404);
    const lookup = page.waitForResponse(response => new URL(response.url()).pathname === `${source.root}/operations/${input.operationId}` && response.request().method() === "GET");
    await panel.getByRole("button", { name: "Resolve original external request", exact: true }).click(); expect((await lookup).status()).toBe(404);
    await expect(submit).toBeDisabled(); await expect(gate).toHaveValue("NEWER-82"); expect(submitted).toHaveLength(1);
    const retained = retainedOriginalIndexSchema.parse(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!), `airline-original-runs-v1:named:${source.actorId}`)).find(row => row.kind === "source-command");
    expect(retained).toMatchObject({ envelope: input, naming });
    const providerAfter = await providerInspection(page, providerPort), viewAfter = await nativeSourceSnapshot(page, source, info);
    expect(providerAfter.operations).toEqual(providerBefore.operations); expect(providerAfter.effects).toEqual(providerBefore.effects);
    expect(viewAfter.records).toEqual(viewBefore.records); expect(viewAfter.generation).toBe(viewBefore.generation);
    expect(sourceOriginalPageSchema.parse((await nativeRead(page, source.root + "/operations?limit=100", info)).body).operations).toEqual(operationsBefore.operations);
    facts.push({ current, naming, originalCode, input, original, replaced, replacementCode, refusedStatus: refused.status(), refusedBody, absentStatus: absent.response.status(), retained, providerBefore, providerAfter, viewBefore, viewAfter, commands: submitted.map(value => value.postDataJSON()) });
    await page.screenshot({ path: info.outputPath("native-source-fresh-naming-replacement.png"), fullPage: true });
  } finally { held?.release(); await info.attach("native-source-fresh-naming-replacement", { body: JSON.stringify(facts), contentType: "application/json" }); await peer.close(); await page.close(); await flush(); }
});
