import { test, expect, type Locator, type Request } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import {
  currentNamingSchema, customerFieldCatalogSchema, customerProjectionSchema, customerReadRequestSchema, localEditReceiptSchema, localEditRequestSchema,
  localOriginalContextSchema, namingMutationReceiptSchema, namingRegistrySchema, operationClientAttributionSchema, originalLocalEditResultSchema, retainedLocalEditSummarySchema, retainedOriginalIndexSchema,
  schemaBundleSchema, staffTargetListSchema, type FieldDefinition,
} from "@airline/contracts";
import { chooseSchema, nativeSchemaBrowserFixture, schemaContext, schemaProviderInspection } from "./support/product-customer-schema.js";
import { holdNextRequest } from "./helpers";
import { holdSourceReply, recordSourceBrowserHTTP } from "./support/product-sources.js";
import { registerNativePortable, associateNativeProfile } from "./support/product-naming.js";

test("P12-08 Native Fields rejects a fresh captured local save after another tab replaces its Naming association without recapturing or creating a contribution", async ({ page, context }, info) => {
  test.setTimeout(90_000);
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeSchemaBrowserFixture(page), flushHTTP = await recordSourceBrowserHTTP(page, info);
  const configurationBefore = await readFile(fixture.configurationPath, "utf8");
  const observations: unknown[] = [], browserEdits: Request[] = [], captured: Request[] = [], held: Awaited<ReturnType<typeof holdSourceReply>>[] = [];
  const editPath = `${fixture.root}/edits`, params = new URLSearchParams({ namespace: fixture.connection.namespace });
  const selected = (route: string) => `${fixture.root}/${route}?${params}`;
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
  const peer = await context.newPage();
  let dispatch: Awaited<ReturnType<typeof holdNextRequest>> | undefined;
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
    const before = await currentQuery("no-contribution-before-fresh-save");
    dispatch = await holdNextRequest(page, "**" + selected("edits"));
    await capture.getByRole("button", { name: "Save local capture", exact: true }).click(); await dispatch.started;
    expect(browserEdits).toHaveLength(1); const submitted = browserEdits[0]!;
    const request = localEditRequestSchema.parse(submitted.postDataJSON()), raw = submitted.postData();
    expect(request.changes).toEqual([{ fieldId: memo.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "text", value: originalValue } } }]);
    expect({ associationId: await submitted.headerValue("X-Client-Association"), captureReference: await submitted.headerValue("X-Client-Context") }).toEqual(originalNaming);
    await capture.getByLabel("Resend memo value", { exact: true }).fill(newerValue);
    await peer.goto(`/app/workspaces/${fixture.workspace.id}/client-naming`);
    const replacementCode = await registerNativePortable(peer, "Replacement field desk"); await associateNativeProfile(peer);
    const replacement = currentNamingSchema.parse(await inspect("actual-peer-replacement-before-local-admission", `${namingPath}/current`, 200));
    expect(replacement.state).toBe("named"); if (replacement.state !== "named") throw Error("The actual peer Naming replacement is absent.");
    expect(replacement.reference.browserReferenceId).toBe(originalCurrent.reference.browserReferenceId);
    expect(replacement.association.profile.code).toBe(replacementCode); expect(replacement.association.captureReference).not.toBe(originalNaming.captureReference);
    const reply = page.waitForResponse(response => response.request() === submitted); dispatch.release();
    const refused = await reply; expect(refused.status()).toBe(409); expect(await refused.json()).toMatchObject({ error: { code: "NAMING_CONTEXT_CHANGED" } });
    expect(refused.request().postData()).toBe(raw); expect(await refused.request().headerValue("X-Client-Context")).toBe(originalNaming.captureReference);
    await expect(capture.getByLabel("Resend memo value", { exact: true })).toHaveValue(newerValue);
    const originalPath = `/api/v1/app/operations/originals/customer-fields/workspaces/${fixture.workspace.id}/operations/${request.operationId}?${params}`;
    expect(await inspect("no-original-after-fresh-naming-rejection", originalPath, 404)).toMatchObject({ error: { code: "RECEIPT_UNAVAILABLE" } });
    const after = await currentQuery("no-local-contribution-after-fresh-naming-rejection"); expect(after.records).toEqual(before.records);
    expect(browserEdits).toHaveLength(1); await effects("no-provider-effect-after-fresh-naming-rejection");
    const index = retainedOriginalIndexSchema.parse(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!), `airline-original-runs-v1:named:${fixture.actorId}`));
    const retained = index.find(value => value.kind === "customer-local-edit"); expect(retained).toMatchObject({ request, naming: originalNaming });
    observations.push({ label: "actual-held-save-rejected-before-admission", request, raw, originalNaming, originalCurrent, replacement, retained, before, after, status: refused.status() });
    await page.screenshot({ path: info.outputPath("native-fields-fresh-naming-replacement.png"), fullPage: true });
  } finally {
    dispatch?.release(); page.off("request", recordEdit);
    await writeFile(fixture.configurationPath, configurationBefore);
    await info.attach("native-fields-fresh-naming-public-facts", { body: JSON.stringify(observations), contentType: "application/json" });
    await peer.close(); await page.close(); await flushHTTP();
  }
});
