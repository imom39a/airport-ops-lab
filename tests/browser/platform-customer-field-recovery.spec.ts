import { test, expect, type Locator, type Request } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import {
  currentNamingSchema, customerFieldCatalogSchema, customerProjectionSchema, customerReadRequestSchema, localEditReceiptSchema, localEditRequestSchema,
  localOriginalContextSchema, namingMutationReceiptSchema, namingRegistrySchema, operationClientAttributionSchema, originalLocalEditResultSchema, retainedLocalEditSummarySchema, retainedOriginalIndexSchema,
  schemaBundleSchema, staffTargetListSchema, type FieldDefinition,
} from "@airline/contracts";
import { chooseSchema, nativeSchemaBrowserFixture, schemaContext, schemaProviderInspection } from "./support/product-customer-schema.js";
import { holdSourceReply, recordSourceBrowserHTTP } from "./support/product-sources.js";
import { registerNativePortable, associateNativeProfile } from "./support/product-naming.js";

async function originalMetadata(receipt: Locator, label: string, value: string) {
  await expect(receipt.getByText(label, { exact: true }).locator("..").locator("dd")).toHaveText(value);
}

test("P12-05 Native local originals survive a lost Save and current policy transitions", async ({ page }, info) => {
  test.setTimeout(90_000);
  const fixture = await nativeSchemaBrowserFixture(page), flushHTTP = await recordSourceBrowserHTTP(page, info);
  const configurationBefore = await readFile(fixture.configurationPath, "utf8");
  const read = "customer.recovery.read", write = "customer.recovery.write", retainedRead = "customer.recovery.retained.read";
  const initialPermissions = ["schema.preview", "staff.reference.read", read, write];
  const observations: unknown[] = [], edits: unknown[] = [], held: Awaited<ReturnType<typeof holdSourceReply>>[] = [], captured: Request[] = [];
  const editPath = `${fixture.root}/edits`, params = new URLSearchParams({ namespace: fixture.connection.namespace });
  const selected = (route: string) => `${fixture.root}/${route}?${params}`;
  const recordEdit = (request: Request) => { if (request.method() === "POST" && new URL(request.url()).pathname === editPath) edits.push(request.postDataJSON()); };
  page.on("request", recordEdit);
  const inspect = async (label: string, path: string, status: number) => {
    const response = await page.request.get(path), raw = await response.text();
    const body: unknown = JSON.parse(raw);
    observations.push({ label, method: "GET", path, status: response.status(), raw });
    expect(response.status(), label).toBe(status);
    return body;
  };
  const grant = async (label: string, permissions: string[]) => {
    const input = { actorId: fixture.actorId, permissions, airlines: ["LAB"], stations: ["JFK"] };
    const response = await page.request.post(`${fixture.root}/grants`, { headers: fixture.headers, data: input });
    observations.push({ label, method: "POST", path: `${fixture.root}/grants`, input, status: response.status(), raw: await response.text() });
    expect(response.status(), label).toBe(201);
  };
  const effects = async (label: string) => {
    const provider = await schemaProviderInspection(page);
    observations.push({ label, provider });
    expect(provider.effects, label).toEqual([]); expect(provider.partyEffects, label).toEqual([]);
  };
  try {
    for (const id of [read, write, retainedRead]) {
      const response = await page.request.post(`${fixture.root}/registry`, { headers: fixture.headers, data: { id, label: id } });
      observations.push({ label: "register-recovery-permission", id, status: response.status(), raw: await response.text() });
      expect(response.status()).toBe(201);
    }
    const namespace = `custom.${fixture.tenant.id}`;
    const field = (key: string, label: string, type: FieldDefinition["type"]): FieldDefinition => ({
      fieldId: `${namespace}.flightLeg.${key}`, namespace, tenantId: fixture.tenant.id, entityKind: "flightLeg", definitionRevision: 1,
      label, meaning: `Synthetic ${label}; local capture only`, owner: "local", localScope: "workspace", type, nullable: true,
      applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [fixture.workspace.id] },
      permissions: { read: [read], write: [write], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active",
    });
    const memo = field("recovery-memo", "Recovery memo", { kind: "text", minLength: 0, maxLength: 256 });
    const owner = field("recovery-owner", "Recovery owner", { kind: "reference", targetKinds: ["staffActor"], namespace: "tenant-staff", cardinality: "one", lifecycle: "unavailable-on-missing" });
    const fields = [memo, owner], formId = "recovery-capture";
    const bundle = schemaBundleSchema.parse({ contractVersion: 1, tenantId: fixture.tenant.id, bundleId: "native-local-original-recovery", revision: 1, fields,
      forms: [{ formId, entityKind: "flightLeg", label: "Recovery capture", fieldIds: fields.map(field => field.fieldId), requiredFieldIds: fields.map(field => field.fieldId) }], layouts: [], packs: [], mappings: [] });
    const publish = async (label: string, expectedActiveRevision: number, input: unknown) => {
      const release = schemaBundleSchema.parse(input), response = await page.request.post(`${fixture.root}/publish`, { headers: fixture.headers, data: { expectedActiveRevision, bundle: release } });
      observations.push({ label, method: "POST", path: `${fixture.root}/publish`, expectedActiveRevision, bundle: release, status: response.status(), raw: await response.text() });
      expect(response.status(), label).toBe(201);
    };
    await publish("publish-original-release-one", 0, bundle); await grant("grant-original-read-and-write", initialPermissions);
    const context = await schemaContext(page, fixture);
    expect(context.installation.namespace).toBe(fixture.connection.namespace);
    expect(context.installation.environment).toBe("controlled"); expect(context.synthetic).toBeUndefined(); expect(typeof context.sourceGeneration).toBe("number");
    const targets = staffTargetListSchema.parse(await inspect("exact-approved-staff-targets", selected("staff-targets"), 200));
    const target = targets.targets.find(value => value.id === fixture.actorId && value.tenantId === fixture.tenant.id && value.namespace === "tenant-staff" && value.available);
    if (!target) throw new Error("The exact original actor is not an available scoped staff target.");
    const query = customerReadRequestSchema.parse({ contractVersion: 1, kind: "flightLeg", fields: { required: fields.map(field => field.fieldId), optional: [] }, filters: [], sorts: [], limit: 25, reader: { versions: [1], features: [] } });
    const currentQuery = async (label: string) => {
      const response = await page.request.post(selected("query"), { headers: fixture.headers, data: query }), raw = await response.text();
      observations.push({ label, method: "POST", path: selected("query"), input: query, status: response.status(), raw });
      expect(response.status(), label).toBe(200); return customerProjectionSchema.parse(JSON.parse(raw));
    };
    const projection = await currentQuery("exact-original-flight-query"), matches = projection.records.filter(row => row.record.kind === "flightLeg"
      && row.record.tenantId === fixture.tenant.id && row.record.namespace === fixture.connection.namespace && row.record.scope.airline === "LAB" && row.record.scope.station === "JFK"
      && row.record.data.operatingCarrier === "LAB" && row.record.data.operatingFlightNumber === "102" && row.record.data.originDate === "2026-10-04" && row.record.data.departureStation === "JFK");
    expect(matches).toHaveLength(1);
    const row = matches[0]; if (!row) throw new Error("The exact original flight is absent.");
    expect(row.contributionRevisions).toEqual({ tenant: 0, workspace: 0 });
    await page.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`);
    await chooseSchema(page, "Operational source installation", "controlled-schema · controlled"); await chooseSchema(page, "Operational record type", "Flight leg");
    const records = page.getByRole("region", { name: "Operational records", exact: true });
    await records.getByRole("button", { name: `Open record ${row.record.id}`, exact: true }).click();
    const capture = page.getByRole("region", { name: "Local capture", exact: true });
    await chooseSchema(page, "Local contribution scope", "Workspace"); await chooseSchema(page, "Local capture form", "Recovery capture");
    await chooseSchema(page, "Recovery memo value state", "Known value"); await capture.getByLabel("Recovery memo value", { exact: true }).fill("recovered-local-original");
    await chooseSchema(page, "Recovery owner value state", "Known value"); await chooseSchema(page, "Recovery owner approved target", `${target.label ?? target.id} · ${target.namespace} / ${target.id}`);
    const save = await holdSourceReply(page, selected("edits"), info, "drop"); held.push(save);
    await capture.getByRole("button", { name: "Save local capture", exact: true }).click();
    const saved = await save.started; captured.push(saved.request);
    expect(saved.status).toBe(201);
    const originalRequest = localEditRequestSchema.parse(saved.request.postDataJSON()), originalReceipt = localEditReceiptSchema.parse(saved.payload);
    const associationId = await saved.request.headerValue("X-Client-Association"), captureReference = await saved.request.headerValue("X-Client-Context");
    expect(associationId === null).toBe(captureReference === null);
    const naming = associationId === null && captureReference === null ? null : { associationId, captureReference };
    expect(originalRequest).toEqual({ operationId: originalRequest.operationId, entity: { tenantId: fixture.tenant.id, namespace: fixture.connection.namespace, kind: "flightLeg", id: row.record.id },
      scope: { tenantId: fixture.tenant.id, installationId: context.installation.id, environment: context.installation.environment, workspaceId: fixture.workspace.id }, schemaRevision: 1, expectedContributionRevision: 0, formId,
      changes: [{ fieldId: memo.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "text", value: "recovered-local-original" } } },
        { fieldId: owner.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "reference", value: { tenantId: fixture.tenant.id, namespace: "tenant-staff", kind: "staffActor", id: target.id } } } }] });
    expect(originalReceipt).toMatchObject({ operationId: originalRequest.operationId, entity: originalRequest.entity, scope: originalRequest.scope, schemaRevision: 1, contributionRevision: 1,
      status: "committed", changes: originalRequest.changes, capture: { formId, status: "complete", schemaRevision: 1 } });
    observations.push({ label: "actual-held-save-201", request: originalRequest, receipt: originalReceipt, naming });
    const originalPath = `/api/v1/app/operations/originals/customer-fields/workspaces/${fixture.workspace.id}/operations/${originalRequest.operationId}?${params}`;
    const witnessPath = `/api/v1/app/operations/originals/customer-fields/workspaces/${fixture.workspace.id}/operations/${originalRequest.operationId}/context?${params}`;
    const expectedOriginal = { actorId: fixture.actorId, request: originalRequest, receipt: originalReceipt };
    const original = async (label: string) => {
      const result = originalLocalEditResultSchema.parse(await inspect(label, originalPath, 200)); expect(result).toEqual(expectedOriginal); return result;
    };
    const witness = async (label: string) => localOriginalContextSchema.parse(await inspect(label, witnessPath, 200));
    const unavailable = async (label: string, status: number, code: string) => {
      expect(await inspect(`${label}-original`, originalPath, status)).toMatchObject({ error: { code } });
      expect(await inspect(`${label}-witness`, witnessPath, status)).toMatchObject({ error: { code } });
    };
    const summary = async (label: string) => {
      const key = `airline-original-runs-v1:named:${fixture.actorId}`;
      const raw = await page.evaluate(storageKey => sessionStorage.getItem(storageKey), key);
      if (raw === null) throw new Error("The single original index was not persisted before dispatch.");
      const index = retainedOriginalIndexSchema.parse(JSON.parse(raw));
      const value = index.find(value => value.kind === "customer-local-edit" && value.request.operationId === originalRequest.operationId);
      if (!value) throw new Error("The exact Local Original is absent from the shared index.");
      const record = retainedLocalEditSummarySchema.parse(value);
      expect(record).toMatchObject({ kind: "customer-local-edit", realm: "named", actorId: fixture.actorId, tenantId: fixture.tenant.id, workspaceId: fixture.workspace.id, request: originalRequest, naming });
      expect(record.sourceGeneration).toBe(context.sourceGeneration);
      observations.push({ label, key, record }); return record;
    };
    const afterSave = await currentQuery("one-workspace-contribution-before-lost-delivery"), contributed = afterSave.records.find(value => value.record.id === row.record.id && value.record.namespace === row.record.namespace);
    if (!contributed) throw new Error("The exact saved entity is absent from its current query.");
    expect(contributed.contributionRevisions).toEqual({ tenant: 0, workspace: 1 });
    expect(contributed.fields.map(entry => entry.value)).toEqual(originalRequest.changes.map(change => change.op === "set" ? change.value : { state: "unset" }));
    await original("committed-original-before-lost-delivery");
    save.release(); expect(await saved.request.response()).toBeNull();
    observations.push({ label: "lost-save-browser-delivery", response: null, failure: saved.request.failure() });
    await expect(capture.getByText("Original local capture retained", { exact: true })).toBeVisible(); await expect(capture.getByRole("button", { name: "Save local capture", exact: true })).toBeDisabled();
    expect((await summary("persisted-uncertain-original-before-reload")).state).toBe("uncertain"); expect(edits).toHaveLength(1); await effects("lost-save-has-no-airline-effects");
    await page.goto("/app/originals"); await page.reload(); await expect(page.getByRole("heading", { name: "Original operations", exact: true })).toBeVisible();
    const panel = page.getByRole("region", { name: `Original local capture ${originalRequest.operationId}`, exact: true });
    await expect(panel).toBeVisible(); // Expected initial functional RED: the retained Local Original presentation is absent.
    const receipt = panel.getByRole("region", { name: "Original local capture receipt", exact: true });
    await expect(panel.getByRole("button", { name: "Recover original local capture", exact: true })).toBeVisible(); await expect(receipt).toHaveCount(0); await expect(panel).not.toContainText("recovered-local-original");
    const explicitRecovery = async (label: string) => {
      await original(`${label}-exact-original`); await witness(`${label}-current-witness`);
      await panel.getByRole("button", { name: "Recover original local capture", exact: true }).click(); await expect(receipt).toBeVisible();
      await originalMetadata(receipt, "Original schema release", "1"); await originalMetadata(receipt, "Contribution revision", "1"); await originalMetadata(receipt, "Contribution scope", "Workspace"); await originalMetadata(receipt, "Capture form", formId);
      await expect(receipt.getByText("recovered-local-original", { exact: true })).toBeVisible(); await expect(receipt).toContainText(target.id); await expect(receipt).toContainText("tenant-staff"); await expect(receipt).toContainText(row.record.id); await expect(receipt).toContainText(fixture.connection.namespace);
      const confirmed = await summary(`${label}-confirmed-summary`); expect(confirmed.state).toBe("terminal"); expect(confirmed.outcome).toEqual({ status: "committed" }); await effects(label);
    };
    await explicitRecovery("explicit-original-recovery-after-reload");
    const beforeHeld = await witness("held-original-before-current-access-change");
    const older = await holdSourceReply(page, originalPath, info); held.push(older);
    await panel.getByRole("button", { name: "Recover original local capture", exact: true }).click();
    const old = await older.started; captured.push(old.request); expect(old.status).toBe(200); expect(originalLocalEditResultSchema.parse(old.payload)).toEqual(expectedOriginal);
    await expect(receipt).toBeVisible(); observations.push({ label: "actual-held-original-200", witness: beforeHeld, raw: old.raw, protectedReceiptVisibleBeforeWithdrawal: true });
    await grant("withdraw-current-field-read", ["schema.preview", "staff.reference.read", write]); await unavailable("field-read-withdrawn", 404, "RECEIPT_UNAVAILABLE");
    await expect(receipt).toHaveCount(0); await expect(panel).not.toContainText("recovered-local-original"); await expect(panel).toContainText("The original local capture was confirmed.");
    await expect.poll(() => old.request.failure()?.errorText ?? null, { message: "The held older lookup must be cancelled before caller release." }).toBe("net::ERR_ABORTED");
    observations.push({ label: "held-lease-invalidated-before-caller-release", failure: old.request.failure(), receiptRetired: true });
    await grant("restore-the-same-field-permissions", initialPermissions);
    const restored = await witness("restored-current-witness-before-old-delivery");
    expect(restored.context.permissions).toEqual(beforeHeld.context.permissions); expect(restored.viewId).not.toBe(beforeHeld.viewId); expect(restored.context.permissionRevision).not.toBe(beforeHeld.context.permissionRevision);
    await expect(receipt).toHaveCount(0); older.release(); expect(await old.request.response()).toBeNull();
    observations.push({ label: "older-original-delivery-after-restoration", response: null, failure: old.request.failure() });
    await expect(receipt).toHaveCount(0); await expect(panel).not.toContainText("recovered-local-original"); await explicitRecovery("explicit-recovery-under-restored-current-access");
    await grant("withdraw-approved-reference-read", ["schema.preview", read, write]); await unavailable("reference-target-currently-unavailable", 422, "REFERENCE_UNAVAILABLE");
    await expect(receipt).toHaveCount(0); await expect(panel).not.toContainText("recovered-local-original");
    const hidden = await currentQuery("reference-query-without-approved-target-right"), hiddenRow = hidden.records.find(value => value.record.id === row.record.id && value.record.namespace === row.record.namespace);
    if (!hiddenRow) throw new Error("The exact reference entity is absent.");
    const hiddenReference = hiddenRow.fields.find(value => value.fieldId === owner.fieldId); expect(hiddenReference?.value).toEqual({ state: "unavailable", reason: "target-unavailable" }); expect(hiddenReference?.targetLabel).toBeUndefined();
    await grant("restore-approved-reference-read", initialPermissions); await expect(receipt).toHaveCount(0); await explicitRecovery("explicit-current-target-recovery");
    const retired = schemaBundleSchema.parse({ ...bundle, revision: 2, fields: fields.map(field => ({ ...field, definitionRevision: 2, lifecycle: "retired", permissions: { ...field.permissions, read: [retainedRead] } })), forms: [], layouts: [] });
    await publish("retire-fields-with-a-new-read-policy", 1, retired); await unavailable("old-rights-cannot-read-retired-receipt", 404, "RECEIPT_UNAVAILABLE"); await expect(receipt).toHaveCount(0);
    const retiredCatalog = customerFieldCatalogSchema.parse(await inspect("retired-fields-absent-from-current-catalog", selected("field-catalog"), 200)); expect(retiredCatalog.fields).toEqual([]); expect(retiredCatalog.forms).toEqual([]);
    await grant("grant-current-retained-field-policy", [...initialPermissions, retainedRead]); await expect(receipt).toHaveCount(0); await explicitRecovery("original-release-one-under-retired-policy");
    await publish("remove-fields-after-retirement", 2, { ...retired, revision: 3, fields: [], forms: [], layouts: [] });
    await original("removed-fields-still-use-last-published-policy"); await expect(receipt).toHaveCount(0); await explicitRecovery("explicit-recovery-after-field-removal");
    await grant("old-default-read-cannot-resurrect-removed-fields", initialPermissions); await unavailable("removed-retained-policy-withdrawn", 404, "RECEIPT_UNAVAILABLE"); await expect(receipt).toHaveCount(0);
    await expect(panel).toContainText("The original local capture was confirmed."); await grant("restore-last-retained-policy", [...initialPermissions, retainedRead]); await expect(receipt).toHaveCount(0); await explicitRecovery("last-retained-policy-restored-explicitly");
    const metadataQuery = customerReadRequestSchema.parse({ contractVersion: 1, kind: "flightLeg", fields: { required: [], optional: [] }, filters: [], sorts: [], limit: 25, reader: { versions: [1], features: [] } });
    const contributionResponse = await page.request.post(selected("query"), { headers: fixture.headers, data: metadataQuery }), contributionRaw = await contributionResponse.text();
    observations.push({ label: "current-contribution-after-all-publication-transitions", method: "POST", path: selected("query"), input: metadataQuery, status: contributionResponse.status(), raw: contributionRaw });
    expect(contributionResponse.status()).toBe(200);
    const finalRow = customerProjectionSchema.parse(JSON.parse(contributionRaw)).records.find(value => value.record.id === row.record.id && value.record.namespace === row.record.namespace);
    if (!finalRow) throw new Error("The exact entity is absent from its current contribution metadata query.");
    expect(finalRow.contributionRevisions).toEqual({ tenant: 0, workspace: 1 }); expect(finalRow.fields).toEqual([]);
    const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
    await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, customerFields: { enabled: false, available: true } }));
    expect(await inspect("current-fields-module-withdrawn", selected("context"), 404)).toMatchObject({ error: { code: "MODULE_WITHDRAWN" } });
    await original("independent-original-outside-fields-rollout"); await witness("independent-original-witness-outside-fields-rollout");
    await page.reload(); await expect(panel).toBeVisible(); await expect(receipt).toHaveCount(0); await explicitRecovery("independent-original-ui-outside-fields-rollout");
    await panel.getByRole("button", { name: "Close original local receipt", exact: true }).click(); await expect(receipt).toHaveCount(0); await expect(panel).toContainText("The original local capture was confirmed.");
    expect(edits).toHaveLength(1); expect(edits[0]).toEqual(originalRequest); await original("exact-original-after-all-current-policy-transitions"); await effects("final-one-local-contribution-no-airline-effect");
    await page.screenshot({ path: info.outputPath("native-local-original-recovery.png"), fullPage: true });
  } finally {
    for (const barrier of held) barrier.release();
    await Promise.all(captured.map(async request => { const response = await request.response(); observations.push({ label: "held-request-terminal-cleanup", path: new URL(request.url()).pathname, status: response?.status() ?? null, failure: request.failure() }); }));
    page.off("request", recordEdit);
    await writeFile(fixture.configurationPath, configurationBefore);
    try { await effects("independent-effects-at-terminal-boundary"); }
    finally {
      await info.attach("native-local-original-public-facts", { body: JSON.stringify({ workspaceId: fixture.workspace.id, installationNamespace: fixture.connection.namespace, edits, observations }), contentType: "application/json" });
      await flushHTTP();
    }
  }
});

test("P12-06 Native local original resend preserves Naming and newer capture intent", async ({ page }, info) => {
  test.setTimeout(90_000);
  const fixture = await nativeSchemaBrowserFixture(page), flushHTTP = await recordSourceBrowserHTTP(page, info);
  const configurationBefore = await readFile(fixture.configurationPath, "utf8");
  const observations: unknown[] = [], browserEdits: Request[] = [], captured: Request[] = [], held: Awaited<ReturnType<typeof holdSourceReply>>[] = [];
  const editPath = `${fixture.root}/edits`, params = new URLSearchParams({ namespace: fixture.connection.namespace });
  const selected = (route: string) => `${fixture.root}/${route}?${params}`;
  const dropPattern = "**" + selected("edits");
  const recordEdit = (request: Request) => { if (request.method() === "POST" && new URL(request.url()).pathname === editPath) browserEdits.push(request); };
  page.on("request", recordEdit);
  const inspect = async (label: string, path: string, status: number) => {
    const response = await page.request.get(path), raw = await response.text();
    observations.push({ label, method: "GET", path, status: response.status(), raw });
    expect(response.status(), label).toBe(status); return JSON.parse(raw);
  };
  const post = async (label: string, path: string, input: unknown, status: number, headers = fixture.headers) => {
    const response = await page.request.post(path, { headers, data: input }), raw = await response.text();
    observations.push({ label, method: "POST", path, input, status: response.status(), raw });
    expect(response.status(), label).toBe(status); return JSON.parse(raw);
  };
  const effects = async (label: string) => {
    const provider = await schemaProviderInspection(page); observations.push({ label, provider });
    expect(provider.effects, label).toEqual([]); expect(provider.partyEffects, label).toEqual([]);
  };
  let dropped: Request | undefined;
  const dropBeforeAdmission = async (route: import("@playwright/test").Route) => {
    dropped = route.request(); captured.push(dropped);
    observations.push({ label: "actual-native-save-dropped-before-admission", method: dropped.method(), path: new URL(dropped.url()).pathname,
      submitted: dropped.postData(), disposition: "Browser route aborted once without route.fetch or route.continue; no server admission." });
    await route.abort("failed");
  };
  try {
    const configuration = JSON.parse(configurationBefore);
    await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, clientNaming: { enabled: true, available: true } }));
    expect((await page.request.post(`${fixture.sourceRoot}/grants`, { headers: fixture.headers,
      data: { actorId: fixture.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] } })).status()).toBe(201);
    const namingPath = `${fixture.sourceRoot}/client-naming`, originalLabel = "Synthetic original field desk", currentLabel = "Synthetic current field desk";
    await page.goto(`/app/workspaces/${fixture.workspace.id}/client-naming`);
    const code = await registerNativePortable(page, originalLabel); await associateNativeProfile(page);
    const originalCurrent = currentNamingSchema.parse(await inspect("actual-named-browser-before-capture", `${namingPath}/current`, 200));
    if (originalCurrent.state !== "named") throw new Error("The native browser has no current authorized Naming association.");
    expect(originalCurrent.association).toMatchObject({ workspaceId: fixture.workspace.id, station: "JFK", profile: { tenantId: fixture.tenant.id, kind: "portable", code, friendlyLabel: originalLabel, revision: 1 } });
    const originalNaming = { associationId: originalCurrent.association.associationId, captureReference: originalCurrent.association.captureReference };
    const initialRegistry = namingRegistrySchema.parse(await inspect("one-real-portable-profile", namingPath, 200));
    expect(initialRegistry.profiles.map(profile => [profile.id, profile.code, profile.friendlyLabel])).toEqual([[originalCurrent.association.profile.id, code, originalLabel]]);
    const read = "customer.local-resend.read", write = "customer.local-resend.write", namespace = `custom.${fixture.tenant.id}`;
    for (const id of [read, write]) await post("register-local-resend-permission", `${fixture.root}/registry`, { id, label: id }, 201);
    const memo: FieldDefinition = { fieldId: `${namespace}.flightLeg.resend-memo`, namespace, tenantId: fixture.tenant.id, entityKind: "flightLeg", definitionRevision: 1,
      label: "Resend memo", meaning: "Synthetic local coordination intent; no airline operation", owner: "local", localScope: "workspace", type: { kind: "text", minLength: 0, maxLength: 256 }, nullable: true,
      applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [fixture.workspace.id] }, permissions: { read: [read], write: [write], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" };
    const formId = "local-resend-capture", originalValue = "immutable-local-naming-intent", newerValue = "newer-local-draft-during-refresh";
    const bundle = schemaBundleSchema.parse({ contractVersion: 1, tenantId: fixture.tenant.id, bundleId: "native-local-naming-resend", revision: 1, fields: [memo],
      forms: [{ formId, entityKind: "flightLeg", label: "Local resend capture", fieldIds: [memo.fieldId], requiredFieldIds: [memo.fieldId] }], layouts: [], packs: [], mappings: [] });
    await post("publish-local-resend-release-one", `${fixture.root}/publish`, { expectedActiveRevision: 0, bundle }, 201);
    await post("grant-local-resend-read-and-write", `${fixture.root}/grants`, { actorId: fixture.actorId, permissions: ["schema.preview", read, write], airlines: ["LAB"], stations: ["JFK"] }, 201);
    const context = await schemaContext(page, fixture);
    expect(context.installation).toMatchObject({ namespace: fixture.connection.namespace, environment: "controlled" }); expect(context.synthetic).toBeUndefined(); expect(typeof context.sourceGeneration).toBe("number");
    const query = customerReadRequestSchema.parse({ contractVersion: 1, kind: "flightLeg", fields: { required: [memo.fieldId], optional: [] }, filters: [], sorts: [], limit: 25, reader: { versions: [1], features: ["typed-fields-v1", "local-capture-v1", "references-v1"] } });
    const currentQuery = async (label: string) => customerProjectionSchema.parse(await post(label, selected("query"), query, 200));
    const projection = await currentQuery("exact-flight-before-local-save"), matches = projection.records.filter(row => row.record.kind === "flightLeg"
      && row.record.tenantId === fixture.tenant.id && row.record.namespace === fixture.connection.namespace && row.record.scope.airline === "LAB" && row.record.scope.station === "JFK"
      && row.record.data.operatingCarrier === "LAB" && row.record.data.operatingFlightNumber === "102" && row.record.data.originDate === "2026-10-04" && row.record.data.departureStation === "JFK");
    expect(matches).toHaveLength(1); const row = matches[0]; if (!row) throw new Error("The exact local original flight is absent.");
    expect(row.contributionRevisions).toEqual({ tenant: 0, workspace: 0 }); expect(row.fields.map(entry => entry.value)).toEqual([{ state: "unset" }]);
    await page.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`);
    await chooseSchema(page, "Operational source installation", "controlled-schema · controlled"); await chooseSchema(page, "Operational record type", "Flight leg");
    const records = page.getByRole("region", { name: "Operational records", exact: true });
    await records.getByRole("button", { name: `Open record ${row.record.id}`, exact: true }).click();
    const capture = page.getByRole("region", { name: "Local capture", exact: true });
    await chooseSchema(page, "Local contribution scope", "Workspace"); await chooseSchema(page, "Local capture form", "Local resend capture"); await chooseSchema(page, "Resend memo value state", "Known value");
    await capture.getByLabel("Resend memo value", { exact: true }).fill(originalValue);
    await page.route(dropPattern, dropBeforeAdmission, { times: 1 });
    await capture.getByRole("button", { name: "Save local capture", exact: true }).click();
    await expect(capture.getByText("Original local capture retained", { exact: true })).toBeVisible();
    if (!dropped) throw new Error("The controlled before-admission Save drop did not capture a native request.");
    const first = dropped, originalRequest = localEditRequestSchema.parse(first.postDataJSON()), originalRaw = first.postData();
    expect(originalRequest).toEqual({ operationId: originalRequest.operationId, entity: { tenantId: fixture.tenant.id, namespace: fixture.connection.namespace, kind: "flightLeg", id: row.record.id },
      scope: { tenantId: fixture.tenant.id, installationId: context.installation.id, environment: context.installation.environment, workspaceId: fixture.workspace.id }, schemaRevision: 1, expectedContributionRevision: 0,
      changes: [{ fieldId: memo.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "text", value: originalValue } } }], formId });
    expect({ associationId: await first.headerValue("X-Client-Association"), captureReference: await first.headerValue("X-Client-Context") }).toEqual(originalNaming);
    expect(await first.response()).toBeNull(); expect(first.failure()).toEqual({ errorText: "net::ERR_FAILED" }); expect(browserEdits).toHaveLength(1);
    const originalPath = `/api/v1/app/operations/originals/customer-fields/workspaces/${fixture.workspace.id}/operations/${originalRequest.operationId}?${params}`;
    const witnessPath = `/api/v1/app/operations/originals/customer-fields/workspaces/${fixture.workspace.id}/operations/${originalRequest.operationId}/context?${params}`;
    const summary = async (label: string) => {
      const key = `airline-original-runs-v1:named:${fixture.actorId}`, raw = await page.evaluate(storageKey => sessionStorage.getItem(storageKey), key);
      if (raw === null) throw new Error("The canonical shared sessionStorage Original index is absent.");
      const index = retainedOriginalIndexSchema.parse(JSON.parse(raw)), originals = index.filter(value => value.kind === "customer-local-edit");
      expect(originals).toHaveLength(1); const value = originals[0]; if (!value) throw new Error("The exact local Original summary is absent.");
      const retained = retainedLocalEditSummarySchema.parse(value);
      expect(retained).toMatchObject({ kind: "customer-local-edit", realm: "named", actorId: fixture.actorId, tenantId: fixture.tenant.id, workspaceId: fixture.workspace.id,
        sourceGeneration: context.sourceGeneration, request: originalRequest, naming: originalNaming });
      expect(Object.hasOwn(value, "receipt")).toBe(false); observations.push({ label, key, retained }); return retained;
    };
    expect((await summary("one-original-before-held-refresh")).state).toBe("uncertain");
    expect(await inspect("original-not-admitted", originalPath, 404)).toMatchObject({ error: { code: "RECEIPT_UNAVAILABLE" } });
    const unchanged = (await currentQuery("zero-contribution-after-before-admission-drop")).records.find(value => value.record.id === row.record.id);
    expect(unchanged?.contributionRevisions).toEqual({ tenant: 0, workspace: 0 }); expect(unchanged?.fields.map(entry => entry.value)).toEqual([{ state: "unset" }]); await effects("no-airline-effect-before-native-resend");
    await capture.getByLabel("Resend memo value", { exact: true }).fill("unsaved-after-original");
    const refresh = await holdSourceReply(page, selected("query"), info); held.push(refresh);
    await records.getByRole("button", { name: "Refresh records", exact: true }).click();
    const refreshed = await refresh.started; captured.push(refreshed.request);
    expect(refreshed.request.method()).toBe("POST"); expect(customerReadRequestSchema.parse(refreshed.request.postDataJSON())).toEqual(query); expect(refreshed.status).toBe(200);
    const heldProjection = customerProjectionSchema.parse(refreshed.payload);
    expect(heldProjection.records.find(value => value.record.id === row.record.id)?.contributionRevisions).toEqual({ tenant: 0, workspace: 0 });
    await capture.getByLabel("Resend memo value", { exact: true }).fill(newerValue);
    refresh.release(); expect((await refreshed.request.response())?.status()).toBe(200);
    await expect(capture.getByLabel("Resend memo value", { exact: true })).toHaveValue(newerValue); await expect(capture.getByRole("combobox", { name: "Resend memo value state", exact: true })).toHaveText("Known value");
    await expect(capture.getByRole("button", { name: "Save local capture", exact: true })).toBeDisabled();
    expect((await summary("submitted-original-distinct-from-newer-capture-draft")).request).toEqual(originalRequest); expect(browserEdits).toHaveLength(1);
    observations.push({ label: "newer-local-intent-survives-held-same-context-refresh", submittedValue: originalValue, newerVisibleDraft: newerValue });
    await page.goto("/app/originals"); await page.reload();
    const panel = page.getByRole("region", { name: `Original local capture ${originalRequest.operationId}`, exact: true });
    await expect(panel).toBeVisible(); const receipt = panel.getByRole("region", { name: "Original local capture receipt", exact: true }); await expect(receipt).toHaveCount(0);
    expect((await summary("original-and-captured-naming-survive-reload")).state).toBe("uncertain");
    const lookup = page.waitForResponse(response => response.request().method() === "GET" && new URL(response.url()).pathname === new URL(witnessPath, page.url()).pathname);
    await panel.getByRole("button", { name: "Recover original local capture", exact: true }).click(); const unavailable = await lookup;
    expect(unavailable.status()).toBe(404); observations.push({ label: "native-passive-recovery-cannot-confirm-an-unadmitted-save", status: unavailable.status(), raw: await unavailable.text() });
    await expect(panel.getByRole("button", { name: "Recover original local capture", exact: true })).toBeEnabled(); await expect(receipt).toHaveCount(0); expect(browserEdits).toHaveLength(1);
    const resend = panel.getByRole("button", { name: "Resend original local capture", exact: true });
    await expect(resend).toBeVisible(); // Functional target: the developed exact resend affordance is absent from the native Local Original host.
    const resendReply = await holdSourceReply(page, selected("edits"), info, "drop"); held.push(resendReply);
    await resend.click(); const saved = await resendReply.started; captured.push(saved.request);
    expect(saved.status).toBe(201); expect(saved.request.postData()).toBe(originalRaw); expect(localEditRequestSchema.parse(saved.request.postDataJSON())).toEqual(originalRequest);
    expect({ associationId: await saved.request.headerValue("X-Client-Association"), captureReference: await saved.request.headerValue("X-Client-Context") }).toEqual(originalNaming);
    const originalReceipt = localEditReceiptSchema.parse(saved.payload);
    expect(originalReceipt).toMatchObject({ operationId: originalRequest.operationId, entity: originalRequest.entity, scope: originalRequest.scope, schemaRevision: 1, contributionRevision: 1,
      status: "committed", changes: originalRequest.changes, capture: { formId, status: "complete", schemaRevision: 1 } });
    expect(browserEdits).toHaveLength(2); observations.push({ label: "actual-native-original-resend-admitted-once", request: originalRequest, receipt: originalReceipt, naming: originalNaming });
    const expectedOriginal = { actorId: fixture.actorId, request: originalRequest, receipt: originalReceipt };
    expect(originalLocalEditResultSchema.parse(await inspect("exact-committed-original-before-lost-resend-reply", originalPath, 200))).toEqual(expectedOriginal);
    const attributionPath = selected(`receipts/${originalRequest.operationId}/client-attribution`);
    const expectedAttribution = { contractVersion: 1, operationId: originalRequest.operationId, tenantId: fixture.tenant.id, workspaceId: fixture.workspace.id, actorId: fixture.actorId,
      clientAttribution: { tenantId: fixture.tenant.id, profileId: originalCurrent.association.profile.id, kind: "portable", code, friendlyLabel: originalLabel,
        associationId: originalNaming.associationId, associationRevision: originalCurrent.association.revision, station: "JFK" } };
    expect(operationClientAttributionSchema.parse(await inspect("captured-server-attribution-at-admission", attributionPath, 200))).toEqual(expectedAttribution);
    namingMutationReceiptSchema.parse(await post("rename-current-profile-after-local-admission", `${namingPath}/profiles/${originalCurrent.association.profile.id}/update`,
      { operationId: randomUUID(), expectedRevision: 1, friendlyLabel: currentLabel }, 201));
    namingMutationReceiptSchema.parse(await post("replace-current-naming-capture-after-local-admission", `${namingPath}/associations`,
      { operationId: randomUUID(), profileId: originalCurrent.association.profile.id, station: "JFK", associationId: originalCurrent.association.associationId,
        expectedRevision: originalCurrent.association.revision, expectedBrowserRevision: originalCurrent.reference.bindingRevision }, 201));
    const changed = currentNamingSchema.parse(await inspect("current-client-context-is-newer", `${namingPath}/current`, 200));
    if (changed.state !== "named") throw new Error("The current authorized Naming association is absent.");
    expect(changed.association.profile).toMatchObject({ id: originalCurrent.association.profile.id, code, friendlyLabel: currentLabel, revision: 2 });
    expect(changed.association.captureReference).not.toBe(originalNaming.captureReference);
    const committed = (await currentQuery("exactly-one-contribution-before-lost-resend-delivery")).records.find(value => value.record.id === row.record.id);
    expect(committed?.contributionRevisions).toEqual({ tenant: 0, workspace: 1 }); expect(committed?.fields.map(entry => entry.value)).toEqual(originalRequest.changes.map(change => change.op === "set" ? change.value : { state: "unset" }));
    resendReply.release(); expect(await saved.request.response()).toBeNull(); observations.push({ label: "lost-native-resend-reply-after-naming-change", response: null, failure: saved.request.failure() });
    await expect(resend).toBeEnabled(); expect((await summary("lost-resend-retains-original-body-and-naming")).state).toBe("uncertain"); expect(browserEdits).toHaveLength(2); await effects("one-local-contribution-has-no-airline-effect");
    await page.reload(); await expect(panel).toBeVisible(); await expect(receipt).toHaveCount(0);
    await panel.getByRole("button", { name: "Recover original local capture", exact: true }).click(); await expect(receipt).toBeVisible();
    await expect(receipt.getByText(originalValue, { exact: true })).toBeVisible(); await expect(receipt).not.toContainText(newerValue);
    await expect(receipt.getByText("Original schema release", { exact: true }).locator("..").locator("dd")).toHaveText("1");
    await expect(receipt.getByText("Contribution revision", { exact: true }).locator("..").locator("dd")).toHaveText("1");
    await expect(receipt.getByText("Contribution scope", { exact: true }).locator("..").locator("dd")).toHaveText("Workspace");
    await expect(receipt.getByText("Capture form", { exact: true }).locator("..").locator("dd")).toHaveText(formId);
    const confirmed = await summary("explicit-passive-recovery-preserves-submitted-naming"); expect(confirmed.state).toBe("terminal"); expect(confirmed.outcome).toEqual({ status: "committed" });
    await expect(panel).not.toContainText(originalNaming.captureReference); await expect(panel.getByRole("button", { name: "Resend original local capture", exact: true })).toHaveCount(0); expect(browserEdits).toHaveLength(2);
    expect(operationClientAttributionSchema.parse(await inspect("historical-name-is-not-the-current-label", attributionPath, 200))).toEqual(expectedAttribution);
    const replayHeaders = { ...fixture.headers, "X-Client-Association": originalNaming.associationId, "X-Client-Context": originalNaming.captureReference };
    const replay = localEditReceiptSchema.parse(await post("supporting-http-exact-replay-with-original-naming", selected("edits"), originalRequest, 201, replayHeaders)); expect(replay).toEqual(originalReceipt);
    const altered = { ...originalRequest, changes: [{ fieldId: memo.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "text", value: newerValue } } }] };
    expect(await post("supporting-http-altered-original-reuse-rejected", selected("edits"), altered, 409, replayHeaders)).toMatchObject({ error: { code: "OPERATION_ID_REUSED" } });
    expect(originalLocalEditResultSchema.parse(await inspect("final-exact-original-after-replay-and-altered-reuse", originalPath, 200))).toEqual(expectedOriginal);
    expect(operationClientAttributionSchema.parse(await inspect("final-immutable-naming-attribution", attributionPath, 200))).toEqual(expectedAttribution);
    const final = (await currentQuery("one-contribution-after-all-recovery-and-replay")).records.find(value => value.record.id === row.record.id);
    expect(final?.contributionRevisions).toEqual({ tenant: 0, workspace: 1 }); expect(final?.fields.map(entry => entry.value)).toEqual(originalRequest.changes.map(change => change.op === "set" ? change.value : { state: "unset" }));
    const finalRegistry = namingRegistrySchema.parse(await inspect("one-profile-retains-its-original-code", namingPath, 200)); expect(finalRegistry.profiles.map(profile => [profile.id, profile.code, profile.friendlyLabel])).toEqual([[originalCurrent.association.profile.id, code, currentLabel]]);
    expect(browserEdits).toHaveLength(2); await effects("final-zero-airline-effects-one-local-contribution");
    await page.screenshot({ path: info.outputPath("native-local-original-naming-resend.png"), fullPage: true });
  } finally {
    for (const barrier of held) barrier.release();
    await page.unroute(dropPattern, dropBeforeAdmission);
    await Promise.all(captured.map(async request => { const response = await request.response(); observations.push({ label: "captured-native-request-terminal", method: request.method(), path: new URL(request.url()).pathname,
      submitted: request.postData(), status: response?.status() ?? null, failure: request.failure() }); }));
    page.off("request", recordEdit); await writeFile(fixture.configurationPath, configurationBefore);
    try { await effects("independent-provider-effects-at-terminal-boundary"); }
    finally { await info.attach("native-local-original-naming-public-facts", { body: JSON.stringify({ workspaceId: fixture.workspace.id, installationNamespace: fixture.connection.namespace,
      browserEditRequests: browserEdits.map(request => ({ method: request.method(), path: new URL(request.url()).pathname, submitted: request.postData() })), observations }), contentType: "application/json" }); await page.close(); await flushHTTP(); }
  }
});

import { customerSchemaContextSchema, operatingRunsSchema, operatingWorkstationsSchema, receiptSchema, snapshotSchema } from "@airline/contracts";
import { operationEnvelope } from "@airline/operational-client";
import { nativeHomeFixture, nativeOperating } from "./support/product-home.js";

test("P12-07 Native Fields bind local capture to a permitted employee run and explicit replacement", async ({ page }, info) => {
  test.setTimeout(90_000);
  const fixture = await nativeHomeFixture(page), flushHTTP = await recordSourceBrowserHTTP(page, info);
  const configurationBefore = await readFile(fixture.configurationPath, "utf8");
  const configuration = JSON.parse(configurationBefore);
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, customerFields: { enabled: true, available: true }, lab: { available: true, enabled: true } }));
  const root = `/api/v1/app/operations/platform/workspaces/${fixture.workspace.id}/customer-schema`;
  const namespace = `synthetic:${fixture.run.runId}`, params = new URLSearchParams({ namespace, runId: fixture.run.runId });
  const selected = (route: string, scope = params) => `${root}/${route}?${scope}`;
  const read = "customer.run-capture.read", write = "customer.run-capture.write";
  const observations: unknown[] = [], edits: unknown[] = [], held: Awaited<ReturnType<typeof holdSourceReply>>[] = [], captured: Request[] = [];
  const recordEdit = (request: Request) => { if (request.method() === "POST" && new URL(request.url()).pathname === `${root}/edits`) edits.push({ url: request.url(), request: request.postDataJSON() }); };
  page.on("request", recordEdit);
  const inspect = async (label: string, path: string, status: number, input?: unknown) => {
    const response = input === undefined ? await page.request.get(path) : await page.request.post(path, { headers: fixture.headers, data: input });
    const raw = await response.text(); observations.push({ label, method: input === undefined ? "GET" : "POST", path, input, status: response.status(), raw });
    expect(response.status(), label).toBe(status); return JSON.parse(raw);
  };
  const grant = async (label: string, permissions: string[], scope = params) => inspect(label, selected("grants", scope), 201, { actorId: fixture.actorId, permissions, airlines: ["LAB"], stations: fixture.workspace.stations });
  const effects = async (label: string) => { const provider = await schemaProviderInspection(page); observations.push({ label, provider }); expect(provider.effects, label).toEqual([]); expect(provider.partyEffects, label).toEqual([]); };
  try {
    const runs = operatingRunsSchema.parse(await inspect("actual-permitted-employee-runs", `${nativeOperating}/runs?workspaceId=${fixture.workspace.id}`, 200));
    expect(runs.runs).toEqual([expect.objectContaining({ runId: fixture.run.runId, status: "active", role: "facilitator" })]);
    const context = customerSchemaContextSchema.parse(await inspect("actual-run-selected-schema-context", selected("context"), 200));
    expect(context.synthetic).toEqual({ runId: fixture.run.runId, resetGeneration: 0 }); expect(context.installation).toMatchObject({ namespace, environment: "synthetic" });
    expect(context.canOperate).toBe(false); // Demo runs never acquire controlled provider write authority.
    expect(context.permissions).toEqual([]);
    for (const id of [read, write]) await inspect("register-run-capture-right", selected("registry"), 201, { id, label: id });
    const custom = `custom.${fixture.tenant.id}`, field: FieldDefinition = {
      fieldId: `${custom}.flightLeg.run-memo`, namespace: custom, tenantId: fixture.tenant.id, entityKind: "flightLeg", definitionRevision: 1,
      label: "Run memo", meaning: "Synthetic local memo bound to the exact employee run", owner: "local", localScope: "workspace", type: { kind: "text", minLength: 0, maxLength: 256 }, nullable: true,
      applicability: { airlines: ["LAB"], stations: fixture.workspace.stations, workspaceIds: [fixture.workspace.id] },
      permissions: { read: [read], write: [write], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active",
    };
    const formId = "run-local-capture", bundle = schemaBundleSchema.parse({ contractVersion: 1, tenantId: fixture.tenant.id, bundleId: "native-run-local-capture", revision: 1, fields: [field],
      forms: [{ formId, entityKind: "flightLeg", label: "Run local capture", fieldIds: [field.fieldId], requiredFieldIds: [field.fieldId] }], layouts: [], packs: [], mappings: [] });
    await inspect("publish-one-simulator-installation-release", selected("publish"), 201, { expectedActiveRevision: 0, bundle });
    await grant("explicit-run-field-read-and-write", ["schema.preview", read, write]);
    const query = customerReadRequestSchema.parse({ contractVersion: 1, kind: "flightLeg", fields: { required: [field.fieldId], optional: [] }, filters: [], sorts: [], limit: 25, reader: { versions: [1], features: [] } });
    const projection = customerProjectionSchema.parse(await inspect("real-run-canonical-records-before-ui", selected("query"), 200, query));
    const flight = fixture.run.state.flights.find(value => value.departureStation === "JFK"); if (!flight) throw Error("The fixture has no exact JFK operating flight.");
    const matches = projection.records.filter(value => value.record.kind === "flightLeg" && value.record.namespace === namespace && value.record.data.displayFlight === flight.displayFlight && value.record.data.originDate === flight.originDate);
    expect(matches).toHaveLength(1); const row = matches[0]!; expect(row.contributionRevisions).toEqual({ tenant: 0, workspace: 0 });
    await page.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`);
    const records = page.getByRole("region", { name: "Operational records", exact: true });
    const runChoice = records.getByRole("combobox", { name: "Fields operating run", exact: true });
    await expect(runChoice).toBeVisible(); // Functional RED: Native Fields has no permitted-run entry point.
    await chooseSchema(page, "Fields operating run", `Normal · ${fixture.run.runId.slice(0, 8)} · Active`);
    await chooseSchema(page, "Operational source installation", `${namespace} · synthetic`); await chooseSchema(page, "Operational record type", "Flight leg");
    await records.getByRole("button", { name: `Open record ${row.record.id}`, exact: true }).click();
    const capture = page.getByRole("region", { name: "Local capture", exact: true });
    await chooseSchema(page, "Local contribution scope", "Workspace"); await chooseSchema(page, "Local capture form", "Run local capture");
    await chooseSchema(page, "Run memo value state", "Known value"); await capture.getByLabel("Run memo value", { exact: true }).fill("original-run-local-memo");
    const lostSave = await holdSourceReply(page, selected("edits"), info, "drop"); held.push(lostSave);
    await capture.getByRole("button", { name: "Save local capture", exact: true }).click();
    const saved = await lostSave.started; captured.push(saved.request); expect(saved.status).toBe(201);
    const request = localEditRequestSchema.parse(saved.request.postDataJSON()), receipt = localEditReceiptSchema.parse(saved.payload);
    expect(request).toEqual({ operationId: request.operationId, entity: { tenantId: fixture.tenant.id, namespace, kind: "flightLeg", id: row.record.id },
      scope: { tenantId: fixture.tenant.id, installationId: context.installation.id, environment: "synthetic", workspaceId: fixture.workspace.id, runId: fixture.run.runId, resetGeneration: 0 },
      schemaRevision: 1, expectedContributionRevision: 0, formId, changes: [{ fieldId: field.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "text", value: "original-run-local-memo" } } }] });
    expect(receipt).toMatchObject({ operationId: request.operationId, scope: request.scope, entity: request.entity, schemaRevision: 1, contributionRevision: 1, changes: request.changes, capture: { formId, status: "complete", schemaRevision: 1 }, status: "committed" });
    observations.push({ label: "actual-run-bound-held-save", request, receipt });
    const originalPath = `${nativeOperating}/originals/customer-fields/workspaces/${fixture.workspace.id}/operations/${request.operationId}?${params}`;
    expect(originalLocalEditResultSchema.parse(await inspect("exact-run-original-before-lost-delivery", originalPath, 200))).toEqual({ actorId: fixture.actorId, request, receipt });
    lostSave.release(); expect(await saved.request.response()).toBeNull();
    await expect(capture.getByText("Original local capture retained", { exact: true })).toBeVisible(); expect(edits).toHaveLength(1);
    const indexKey = `airline-original-runs-v1:named:${fixture.actorId}`;
    const summary = async (label: string) => {
      const raw = await page.evaluate(key => sessionStorage.getItem(key), indexKey); if (!raw) throw Error("The shared Original index is absent.");
      const index = retainedOriginalIndexSchema.parse(JSON.parse(raw)), found = index.find(value => value.kind === "customer-local-edit" && value.request.operationId === request.operationId);
      if (!found) throw Error("The exact run-bound Local Original is absent."); const retained = retainedLocalEditSummarySchema.parse(found);
      expect(retained.request).toEqual(request); observations.push({ label, retained }); return retained;
    };
    expect((await summary("lost-run-save-retained-before-reload")).state).toBe("uncertain");
    await page.goto("/app/originals"); await page.reload();
    const original = page.getByRole("region", { name: `Original local capture ${request.operationId}`, exact: true }), detail = original.getByRole("region", { name: "Original local capture receipt", exact: true });
    await expect(original).toBeVisible(); await expect(detail).toHaveCount(0); await original.getByRole("button", { name: "Recover original local capture", exact: true }).click();
    await expect(detail).toBeVisible(); await originalMetadata(detail, "Synthetic run", fixture.run.runId); await originalMetadata(detail, "Reset generation", "0");
    await originalMetadata(detail, "Original schema release", "1"); await originalMetadata(detail, "Contribution revision", "1"); await expect(detail.getByText("original-run-local-memo", { exact: true })).toBeVisible();
    expect((await summary("explicit-recovered-original-keeps-run-envelope")).state).toBe("terminal"); expect(edits).toHaveLength(1); await effects("run-save-and-recovery-have-no-provider-effect");
    await page.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`);
    await expect(page.getByRole("heading", { name: "Customer fields", exact: true, level: 1 })).toBeVisible(); await page.reload();
    await expect(runChoice).toContainText(fixture.run.runId.slice(0, 8));
    await chooseSchema(page, "Operational source installation", `${namespace} · synthetic`); await chooseSchema(page, "Operational record type", "Flight leg");
    await records.getByRole("button", { name: `Open record ${row.record.id}`, exact: true }).click();
    await chooseSchema(page, "Local contribution scope", "Workspace"); await chooseSchema(page, "Run memo value state", "Known value"); await capture.getByLabel("Run memo value", { exact: true }).fill("old-run-unsaved-intent");
    const olderQuery = await holdSourceReply(page, selected("query"), info); held.push(olderQuery);
    await records.getByRole("button", { name: "Refresh records", exact: true }).click();
    const older = await olderQuery.started; captured.push(older.request); expect(older.status).toBe(200); expect(customerProjectionSchema.parse(older.payload).records.some(value => value.record.id === row.record.id)).toBe(true);
    const owned = operatingWorkstationsSchema.parse(await inspect("current-shared-run-owner-workstations", `${nativeOperating}/runs/${fixture.run.runId}/workstations`, 200));
    expect(owned.workstations).toHaveLength(1); const resetRequest = operationEnvelope("reset", owned.workstations[0]!.workstationId, { preset: "normal" });
    const reset = receiptSchema.parse(await inspect("actual-reset-replaces-the-run", `${nativeOperating}/runs/${fixture.run.runId}/commands`, 200, resetRequest));
    expect(reset.outcome).toMatchObject({ status: "committed", code: "RUN_REPLACED" }); const replacementId = reset.outcome.details?.replacementRunId;
    if (typeof replacementId !== "string") throw Error("The committed reset has no exact replacement run.");
    await expect(capture).toHaveCount(0); await expect(records.getByRole("button", { name: `Open record ${row.record.id}`, exact: true })).toHaveCount(0);
    await expect.poll(() => older.request.failure()?.errorText ?? null, { message: "The held old-run query must abort before caller release." }).toBe("net::ERR_ABORTED");
    expect(edits).toHaveLength(1); await expect(runChoice).not.toContainText(replacementId.slice(0, 8));
    olderQuery.release(); expect(await older.request.response()).toBeNull(); await expect(capture).toHaveCount(0); await summary("reset-keeps-original-request-immutable");
    expect(await inspect("retired-run-schema-cannot-recover-under-replacement", originalPath, 409)).toMatchObject({ error: { code: "VIEW_REPLACEMENT_REQUIRED" } });
    const replacementParams = new URLSearchParams({ namespace: `synthetic:${replacementId}`, runId: replacementId });
    const replacement = snapshotSchema.parse(await inspect("actual-active-replacement", `${nativeOperating}/runs/${replacementId}/snapshot`, 200)); expect(replacement.run.status).toBe("active");
    const beforeNew = customerProjectionSchema.parse(await inspect("replacement-starts-with-independent-contribution", selected("query", replacementParams), 200, query));
    expect(beforeNew.records.every(value => value.record.namespace === `synthetic:${replacementId}` && value.contributionRevisions?.workspace === 0)).toBe(true);
    expect(JSON.stringify(beforeNew)).not.toContain("original-run-local-memo");
    await records.getByRole("button", { name: "Refresh Fields runs", exact: true }).click(); await chooseSchema(page, "Fields operating run", `Normal · ${replacementId.slice(0, 8)} · Active`);
    await chooseSchema(page, "Operational source installation", `synthetic:${replacementId} · synthetic`); await chooseSchema(page, "Operational record type", "Flight leg");
    const nextFlight = replacement.state.flights.find(value => value.departureStation === "JFK"); if (!nextFlight) throw Error("The replacement has no exact JFK flight.");
    const nextRows = beforeNew.records.filter(value => value.record.kind === "flightLeg" && value.record.data.displayFlight === nextFlight.displayFlight && value.record.data.originDate === nextFlight.originDate); expect(nextRows).toHaveLength(1);
    await records.getByRole("button", { name: `Open record ${nextRows[0]!.record.id}`, exact: true }).click();
    await chooseSchema(page, "Local contribution scope", "Workspace"); await chooseSchema(page, "Local capture form", "Run local capture");
    await chooseSchema(page, "Run memo value state", "Known value"); await capture.getByLabel("Run memo value", { exact: true }).fill("explicit-replacement-local-memo");
    const nextSave = await holdSourceReply(page, selected("edits", replacementParams), info); held.push(nextSave);
    await capture.getByRole("button", { name: "Save local capture", exact: true }).click(); const nextSaved = await nextSave.started; captured.push(nextSaved.request); expect(nextSaved.status).toBe(201);
    const nextRequest = localEditRequestSchema.parse(nextSaved.request.postDataJSON()), nextReceipt = localEditReceiptSchema.parse(nextSaved.payload);
    expect(nextRequest.scope).toEqual({ ...request.scope, runId: replacementId }); expect(nextRequest.entity.namespace).toBe(`synthetic:${replacementId}`); expect(nextRequest.expectedContributionRevision).toBe(0);
    expect(nextRequest.changes).toEqual([{ fieldId: field.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "text", value: "explicit-replacement-local-memo" } } }]);
    expect(nextReceipt).toMatchObject({ operationId: nextRequest.operationId, scope: nextRequest.scope, entity: nextRequest.entity, contributionRevision: 1, status: "committed" }); nextSave.release();
    await expect(capture.getByText("Local capture confirmed · contribution 1", { exact: true })).toBeVisible(); expect(edits).toHaveLength(2);
    await grant("withdraw-narrow-field-read-with-run-still-permitted", ["schema.preview", write], replacementParams); await expect(capture).toHaveCount(0);
    const stillAssigned = operatingRunsSchema.parse(await inspect("run-membership-does-not-confer-field-read", `${nativeOperating}/runs?workspaceId=${fixture.workspace.id}`, 200));
    expect(stillAssigned.runs.some(value => value.runId === replacementId && value.status === "active" && value.role === "facilitator")).toBe(true);
    await expect(records).not.toContainText("explicit-replacement-local-memo"); await summary("final-original-run-envelope-remains-exact"); await effects("exact-two-local-contributions-with-no-provider-effects");
    await page.screenshot({ path: info.outputPath("native-fields-run-scope.png"), fullPage: true });
  } finally {
    for (const barrier of held) barrier.release();
    await Promise.all(captured.map(async request => observations.push({ label: "held-run-request-terminal", path: request.url(), status: (await request.response())?.status() ?? null, failure: request.failure() })));
    page.off("request", recordEdit); await writeFile(fixture.configurationPath, configurationBefore);
    try { await effects("terminal-independent-provider-facts"); }
    finally { await info.attach("native-fields-run-public-facts", { body: JSON.stringify({ workspaceId: fixture.workspace.id, originalRunId: fixture.run.runId, edits, observations }), contentType: "application/json" }); await flushHTTP(); }
  }
});
