import { test, expect, type Request } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { currentNamingSchema, customerProjectionSchema, partyOriginalResultSchema, partyRequestSchema, partyReceiptSchema, retainedOriginalIndexSchema, type PartyRequest } from "@airline/contracts";
import { chooseSchema, nativeSchemaBrowserFixture, schemaContext, schemaProviderInspection } from "./support/product-customer-schema.js";
import { registerNativePortable, associateNativeProfile } from "./support/product-naming.js";
import { holdNextRequest } from "./helpers";
import { recordSourceBrowserHTTP } from "./support/product-sources.js";

test("P13-01 Native Fields approves the exact controlled source and records selected check-in items", async ({ page }, info) => {
  const fixture = await nativeSchemaBrowserFixture(page);
  const capabilities = ["flight.read", "passenger.read", "reservation.read", "entitlement.read", "acceptance.read", "boarding.read", "acceptance.checkIn", "boarding.board", "operation.lookup"];
  expect((await page.request.post(`${fixture.sourceRoot}/grants`, { headers: fixture.headers, data: { actorId: fixture.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"], capabilities } })).status()).toBe(201);
  expect((await page.request.post(`${fixture.root}/grants`, { headers: fixture.headers, data: { actorId: fixture.actorId, permissions: ["schema.preview", "source.actions.approve"], airlines: ["LAB"], stations: ["JFK"] } })).status()).toBe(201);
  const context = await schemaContext(page, fixture);
  expect(context.canOperate).toBe(true);
  expect(context.installation).toMatchObject({ id: `${fixture.tenant.id}:controlled:controlled-schema`, namespace: fixture.connection.namespace, environment: "controlled" });
  const query = async () => {
    const response = await page.request.post(`${fixture.root}/query?namespace=${encodeURIComponent(fixture.connection.namespace)}`, { headers: fixture.headers, data: { contractVersion: 1, kind: "passengerLeg", fields: { required: [], optional: [] }, filters: [], sorts: [], limit: 25, reader: { versions: [1], features: [] } } });
    expect(response.status()).toBe(200);
    return customerProjectionSchema.parse(await response.json());
  };
  const before = await query(), providerBefore = await schemaProviderInspection(page);
  expect(before.records).toHaveLength(3);
  expect(before.records.every(row => row.record.kind === "passengerLeg" && row.record.namespace === fixture.connection.namespace && row.record.relationships.operatingLegId?.kind === "flightLeg")).toBe(true);
  expect(before.records.every(row => row.actions?.find(action => action.action === "checkIn")?.code === "PARTY_ACTION_NOT_APPROVED")).toBe(true);
  expect(providerBefore.effects).toEqual([]); expect(providerBefore.partyEffects).toEqual([]); expect(providerBefore.partyOperations).toEqual([]);
  await info.attach("native-party-independent-preflight", { body: JSON.stringify({ context, before, providerBefore }), contentType: "application/json" });
  const approvals: unknown[] = [], submissions: PartyRequest[] = [];
  page.on("request", request => {
    if (request.method() !== "POST") return;
    const path = new URL(request.url()).pathname;
    if (path === `${fixture.sourceRoot}/connections/${fixture.connection.id}/party-approval`) approvals.push(request.postDataJSON());
    if (path === `${fixture.sourceRoot}/party-operations`) submissions.push(partyRequestSchema.parse(request.postDataJSON()));
  });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`);
  await chooseSchema(page, "Operational source installation", "controlled-schema · controlled");
  await chooseSchema(page, "Operational record type", "Passenger leg");
  const records = page.getByRole("region", { name: "Operational records", exact: true });
  await expect(records.getByRole("button", { name: /^Open record / })).toHaveCount(3);
  // The current Native implementation has no controlled-source approval action.
  await expect(page.getByRole("button", { name: "Approve check-in", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Approve check-in", exact: true }).click();
  expect(approvals).toEqual([{ action: "checkIn" }]);
  await expect.poll(async () => (await query()).records.every(row => row.actions?.find(action => action.action === "checkIn")?.available)).toBe(true);
  for (const row of before.records) {
    const visible = records.getByRole("row").filter({ hasText: row.record.id });
    await expect(visible).toContainText("Check-in: Ready");
    await visible.getByRole("checkbox").check();
  }
  await expect(records.getByRole("button", { name: "Board selected", exact: true })).toBeDisabled();
  await records.getByRole("button", { name: "Check in selected", exact: true }).click();
  await expect.poll(() => submissions.length).toBe(1);
  const original = submissions[0]!;
  expect(original.action).toBe("checkIn");
  expect([...original.items].sort((a, b) => a.passengerLegId.localeCompare(b.passengerLegId))).toEqual(before.records.map(({ record }) => ({ itemId: record.id, passengerLegId: record.id, expectedRevision: record.revision, input: {} })).sort((a, b) => a.passengerLegId.localeCompare(b.passengerLegId)));
  const request = page.getByRole("region", { name: "Passenger request", exact: true });
  await request.getByRole("button", { name: "Recover request", exact: true }).click();
  await expect(request).toContainText("Check-in · finished · confirmed");
  const receiptReply = await page.request.get(`${fixture.sourceRoot}/party-operations/${original.operationId}`);
  expect(receiptReply.status()).toBe(200);
  const receipt = partyReceiptSchema.parse(await receiptReply.json());
  expect(receipt).toMatchObject({ operationId: original.operationId, action: "checkIn", progress: "finished", resolution: "resolved", outcome: "confirmed" });
  expect(receipt.items.map(item => ({ itemId: item.itemId, passengerLegId: item.passengerLegId, status: item.status })).sort((a, b) => a.passengerLegId.localeCompare(b.passengerLegId))).toEqual(original.items.map(item => ({ itemId: item.itemId, passengerLegId: item.passengerLegId, status: "confirmed" })).sort((a, b) => a.passengerLegId.localeCompare(b.passengerLegId)));
  expect(receipt.groups).toHaveLength(1);
  expect(receipt.groups[0]).toMatchObject({ connectionId: fixture.connection.id, accountNamespace: fixture.connection.namespace, itemIds: original.items.map(item => item.itemId) });
  const provider = await schemaProviderInspection(page);
  expect(provider.effects).toEqual([]); expect(provider.partyEffects).toHaveLength(3); expect(provider.partyEffects.every((effect: { action: string }) => effect.action === "checkIn")).toBe(true);
  expect(provider.partyOperations).toHaveLength(1);
  expect(provider.partyOperations[0].request).toMatchObject({ operationId: receipt.groups[0]!.externalKey, action: original.action });
  expect(provider.partyEffects.every((effect: { operationId: string }) => effect.operationId === receipt.groups[0]!.externalKey)).toBe(true);
  expect(provider.partyEffects.map((effect: { itemId: string }) => effect.itemId).sort()).toEqual(original.items.map(item => item.itemId).sort());
  expect(submissions).toHaveLength(1);
  await info.attach("native-party-original-and-independent-effects", { body: JSON.stringify({ approvals, original, receipt, provider }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-controlled-party.png"), fullPage: true });
});

test("P13-03 Native Party rejects the exact fresh held Naming capture after peer replacement without admission or effects, then admits a distinct current intent", async ({ page, context }, info) => {
  test.setTimeout(90_000);
  info.annotations.push({ type: "baseline-feature", description: "CN-16" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeSchemaBrowserFixture(page), configurationBefore = await readFile(fixture.configurationPath, "utf8");
  const flushPage = await recordSourceBrowserHTTP(page, info), peer = await context.newPage(), flushPeer = await recordSourceBrowserHTTP(peer, info);
  const partyPath = `${fixture.sourceRoot}/party-operations`, namingPath = `${fixture.sourceRoot}/client-naming`, namingRoute = `/app/workspaces/${fixture.workspace.id}/client-naming`;
  const submissions: { owner: "original-tab" | "peer-tab"; request: Request }[] = [], observations: unknown[] = [];
  const record = (owner: "original-tab" | "peer-tab") => (request: Request) => { if (request.method() === "POST" && new URL(request.url()).pathname === partyPath) submissions.push({ owner, request }); };
  const recordPage = record("original-tab"), recordPeer = record("peer-tab"); page.on("request", recordPage); peer.on("request", recordPeer);
  let dispatch: Awaited<ReturnType<typeof holdNextRequest>> | undefined;
  const inspect = async (label: string, path: string, status = 200) => {
    const response = await page.request.get(path), raw = await response.text(); observations.push({ label, method: "GET", path, status: response.status(), raw }); expect(response.status(), label).toBe(status); return JSON.parse(raw);
  };
  const query = async (label: string) => {
    const input = { contractVersion: 1, kind: "passengerLeg", fields: { required: [], optional: [] }, filters: [], sorts: [], limit: 25, reader: { versions: [1], features: [] } };
    const response = await page.request.post(`${fixture.root}/query?namespace=${fixture.connection.namespace}`, { headers: fixture.headers, data: input }), raw = await response.text(); observations.push({ label, path: `${fixture.root}/query`, input, status: response.status(), raw }); expect(response.status()).toBe(200); return customerProjectionSchema.parse(JSON.parse(raw));
  };
  const storedParty = async () => retainedOriginalIndexSchema.parse(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!), `airline-original-runs-v1:named:${fixture.actorId}`)).filter(row => row.kind === "party-request");
  try {
    const configuration = JSON.parse(configurationBefore); await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, clientNaming: { enabled: true, available: true } }));
    const capabilities = ["flight.read", "passenger.read", "reservation.read", "entitlement.read", "acceptance.read", "boarding.read", "acceptance.checkIn", "boarding.board", "operation.lookup"];
    expect((await page.request.post(`${fixture.sourceRoot}/grants`, { headers: fixture.headers, data: { actorId: fixture.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"], capabilities } })).status()).toBe(201);
    expect((await page.request.post(`${fixture.root}/grants`, { headers: fixture.headers, data: { actorId: fixture.actorId, permissions: ["schema.preview", "source.actions.approve"], airlines: ["LAB"], stations: ["JFK"] } })).status()).toBe(201);
    await page.goto(namingRoute); const originalCode = await registerNativePortable(page, "Original Party capture desk"); await associateNativeProfile(page);
    const current = currentNamingSchema.parse(await inspect("original-current-browser-association", namingPath + "/current")); if (current.state !== "named") throw Error("The original tab must establish its real named browser association.");
    expect(current.association.profile.code).toBe(originalCode); const naming = { associationId: current.association.associationId, captureReference: current.association.captureReference };
    await page.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`); await chooseSchema(page, "Operational source installation", "controlled-schema · controlled"); await chooseSchema(page, "Operational record type", "Passenger leg");
    const records = page.getByRole("region", { name: "Operational records", exact: true }); await expect(records.getByRole("button", { name: /^Open record / })).toHaveCount(3);
    await page.getByRole("button", { name: "Approve check-in", exact: true }).click(); await expect.poll(async () => (await query("current-approved-party-records")).records.every(row => row.actions?.some(action => action.action === "checkIn" && action.available))).toBe(true);
    const before = await query("exact-selected-party-before-dispatch"), providerBefore = await schemaProviderInspection(page), listBefore = await inspect("no-party-before-fresh-intent", partyPath + "?limit=100");
    expect(before.records).toHaveLength(3); expect(providerBefore.effects).toEqual([]); expect(providerBefore.partyEffects).toEqual([]); expect(providerBefore.partyOperations).toEqual([]); expect(listBefore.operations).toEqual([]);
    for (const row of before.records) await records.getByRole("checkbox", { name: `Select passenger leg ${row.record.id}`, exact: true }).check();
    const submit = records.getByRole("button", { name: "Check in selected", exact: true }); await expect(submit).toBeEnabled(); dispatch = await holdNextRequest(page, "**" + partyPath);
    await submit.click(); await dispatch.started; expect(submissions).toHaveLength(1); const captured = submissions[0]!.request, raw = captured.postData(), input = partyRequestSchema.parse(captured.postDataJSON());
    expect(input.action).toBe("checkIn"); expect(input.items).toEqual(before.records.map(({ record }) => ({ itemId: record.id, passengerLegId: record.id, expectedRevision: record.revision, input: {} })));
    expect({ associationId: await captured.headerValue("X-Client-Association"), captureReference: await captured.headerValue("X-Client-Context") }).toEqual(naming);
    const retainedBefore = await storedParty(); expect(retainedBefore).toHaveLength(1); expect(retainedBefore[0]).toMatchObject({ realm: "named", actorId: fixture.actorId, tenantId: fixture.tenant.id, workspaceId: fixture.workspace.id, request: input, naming });
    await peer.goto(namingRoute); const replacementCode = await registerNativePortable(peer, "Replacement Party capture desk"); await associateNativeProfile(peer);
    const replacement = currentNamingSchema.parse(await inspect("same-browser-peer-replacement-before-party-admission", namingPath + "/current")); if (replacement.state !== "named") throw Error("The peer must complete the real replacement before fresh Party admission.");
    expect(replacement.reference.browserReferenceId).toBe(current.reference.browserReferenceId); expect(replacement.association.associationId).toBe(naming.associationId); expect(replacement.association.profile.code).toBe(replacementCode); expect(replacement.association.captureReference).not.toBe(naming.captureReference);
    const whileHeld = partyOriginalResultSchema.parse(await inspect("public-original-absent-while-fresh-http-is-held", `${partyPath}/${input.operationId}/original`)); expect(whileHeld).toEqual({ state: "absent", realm: "named", actorId: fixture.actorId, tenantId: fixture.tenant.id, workspaceId: fixture.workspace.id, operationId: input.operationId });
    expect((await inspect("no-party-allocation-while-fresh-http-is-held", partyPath + "?limit=100")).operations).toEqual(listBefore.operations); const providerHeld = await schemaProviderInspection(page); expect(providerHeld.partyOperations).toEqual(providerBefore.partyOperations); expect(providerHeld.partyEffects).toEqual(providerBefore.partyEffects); expect(providerHeld.effects).toEqual(providerBefore.effects);
    const refusedPending = page.waitForResponse(response => response.request() === captured); dispatch.release(); const refused = await refusedPending, refusedBody = await refused.json(); expect(refused.status()).toBe(409); expect(refusedBody).toMatchObject({ error: { code: "NAMING_CONTEXT_CHANGED" } });
    expect(refused.request().postData()).toBe(raw); expect(await refused.request().headerValue("X-Client-Association")).toBe(naming.associationId); expect(await refused.request().headerValue("X-Client-Context")).toBe(naming.captureReference); expect(submissions).toHaveLength(1);
    const panel = page.getByRole("region", { name: "Passenger request", exact: true }); await expect(panel).toContainText(input.operationId); await expect(panel).toContainText("Result not confirmed"); await expect(submit).toBeDisabled();
    const absent = partyOriginalResultSchema.parse(await inspect("public-original-remains-absent-after-fresh-capture-rejection", `${partyPath}/${input.operationId}/original`)); expect(absent).toEqual(whileHeld);
    const after = await query("exact-party-records-unchanged-after-capture-rejection"), providerAfter = await schemaProviderInspection(page), listAfter = await inspect("no-party-persisted-after-capture-rejection", partyPath + "?limit=100");
    expect(after.records).toEqual(before.records); expect(providerAfter.partyOperations).toEqual(providerBefore.partyOperations); expect(providerAfter.partyEffects).toEqual(providerBefore.partyEffects); expect(providerAfter.effects).toEqual(providerBefore.effects); expect(listAfter.operations).toEqual(listBefore.operations);
    const retainedAfter = await storedParty(); expect(retainedAfter).toHaveLength(1); expect(retainedAfter[0]).toMatchObject({ request: input, naming }); expect("receipt" in retainedAfter[0]!).toBe(false);
    await info.attach("native-party-fresh-naming-refusal-no-effects", { body: JSON.stringify({ current, naming, originalCode, input, raw, retainedBefore, replacement, replacementCode, whileHeld, refusedStatus: refused.status(), refusedBody, absent, before, after, providerBefore, providerHeld, providerAfter, listBefore, listAfter, retainedAfter }), contentType: "application/json" });

    // The peer deliberately submits a distinct new intent. The rejected tab never recaptures or rewrites its Original.
    await peer.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`); await chooseSchema(peer, "Operational source installation", "controlled-schema · controlled"); await chooseSchema(peer, "Operational record type", "Passenger leg");
    const peerRecords = peer.getByRole("region", { name: "Operational records", exact: true }); await expect(peerRecords.getByRole("button", { name: /^Open record / })).toHaveCount(3);
    for (const row of before.records) await peerRecords.getByRole("checkbox", { name: `Select passenger leg ${row.record.id}`, exact: true }).check();
    const currentSubmit = peerRecords.getByRole("button", { name: "Check in selected", exact: true }); await expect(currentSubmit).toBeEnabled(); const admittedPending = peer.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === partyPath); await currentSubmit.click(); const admitted = await admittedPending; expect(admitted.status()).toBe(202);
    expect(submissions).toHaveLength(2); expect(submissions.map(value => value.owner)).toEqual(["original-tab", "peer-tab"]); const fresh = partyRequestSchema.parse(admitted.request().postDataJSON()); expect(fresh.operationId).not.toBe(input.operationId); expect({ ...fresh, operationId: input.operationId }).toEqual(input);
    const currentCapture = { associationId: replacement.association.associationId, captureReference: replacement.association.captureReference }; expect({ associationId: await admitted.request().headerValue("X-Client-Association"), captureReference: await admitted.request().headerValue("X-Client-Context") }).toEqual(currentCapture);
    const queued = partyReceiptSchema.parse(await admitted.json()), peerPanel = peer.getByRole("region", { name: "Passenger request", exact: true }); await expect(peerPanel).toContainText(fresh.operationId); await peerPanel.getByRole("button", { name: "Recover request", exact: true }).click(); await expect(peerPanel).toContainText("Check-in · finished · confirmed");
    const original = partyOriginalResultSchema.parse(await inspect("current-peer-exact-admitted-original", `${partyPath}/${fresh.operationId}/original`)); expect(original.state).toBe("retained"); if (original.state !== "retained") throw Error("The peer's distinct current intent must have its exact admitted Original.");
    expect(original).toMatchObject({ realm: "named", actorId: fixture.actorId, tenantId: fixture.tenant.id, workspaceId: fixture.workspace.id, request: fresh, receipt: { operationId: fresh.operationId, action: "checkIn", progress: "finished", resolution: "resolved", outcome: "confirmed" } }); expect(original.receipt.groups).toEqual(queued.groups); expect(original.clientAttribution?.clientAttribution).toMatchObject({ associationId: replacement.association.associationId, associationRevision: replacement.association.revision, profileId: replacement.association.profile.id, code: replacementCode });
    const providerCurrent = await schemaProviderInspection(page); expect(providerCurrent.effects).toEqual([]); expect(providerCurrent.partyOperations).toHaveLength(1); expect(providerCurrent.partyEffects).toHaveLength(3); expect(providerCurrent.partyEffects.map((effect: { itemId: string }) => effect.itemId).sort()).toEqual(fresh.items.map(item => item.itemId).sort()); expect(providerCurrent.partyEffects.every((effect: { operationId: string; action: string }) => effect.operationId === original.receipt.groups[0]!.externalKey && effect.action === "checkIn")).toBe(true);
    const listCurrent = await inspect("only-current-intent-persisted", partyPath + "?limit=100"); expect(listCurrent.operations.map((value: { operationId: string }) => value.operationId)).toEqual([fresh.operationId]); expect(partyOriginalResultSchema.parse(await inspect("rejected-original-not-created-by-current-peer-intent", `${partyPath}/${input.operationId}/original`))).toEqual(absent); expect(await storedParty()).toEqual(retainedAfter);
    await info.attach("native-party-current-naming-intent-original-effects", { body: JSON.stringify({ replacement, currentCapture, input, fresh, queued, original, providerCurrent, listCurrent, rejectedIntent: retainedAfter, capturedCommandCount: submissions.length, submittedPaths: submissions.map(value => new URL(value.request.url()).pathname) }), contentType: "application/json" });
  } finally {
    dispatch?.release(); page.off("request", recordPage); peer.off("request", recordPeer); await writeFile(fixture.configurationPath, configurationBefore);
    await info.attach("native-party-fresh-naming-public-observations", { body: JSON.stringify(observations), contentType: "application/json" }); await peer.close(); await page.close(); await flushPeer(); await flushPage();
  }
});
