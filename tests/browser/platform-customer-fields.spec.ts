import { test, expect } from "@playwright/test";
import { customerProjectionSchema, customerFieldCatalogSchema, customerSchemaEventSchema, schemaBundleSchema, sourceComparisonSchema, sourceConnectionSchema, sourceSnapshotSchema, type FieldDefinition, type FieldType } from "@airline/contracts";
import { chooseSchema, nativeSchemaBrowserFixture, schemaContext, schemaGrants, schemaProviderControl, schemaProviderInspection, schemaRegistry } from "./support/product-customer-schema.js";
import { holdSourceReply } from "./support/product-sources.js";

test("P12-01 Native Fields opens exact installation and keeps selected bounded record queries", async ({ page }, info) => {
  const fixture = await nativeSchemaBrowserFixture(page);
  const rights = ["read", "write", "search", "export", "ai"].map(right => `customer.fields.${right}`);
  for (const id of rights) expect((await page.request.post(`${fixture.root}/registry`, { headers: fixture.headers, data: { id, label: id } })).status()).toBe(201);
  const namespace = `custom.${fixture.tenant.id}`;
  const fields: FieldDefinition[] = Array.from({ length: 26 }, (_, index) => ({ fieldId: `${namespace}.flightLeg.memo-${index}`, namespace, tenantId: fixture.tenant.id, entityKind: "flightLeg", definitionRevision: 1,
    label: `Operational memo ${index}`, meaning: `Synthetic bounded operational memo ${index}`, owner: "local", localScope: "tenant", type: { kind: "text", minLength: 0, maxLength: 256 }, nullable: true,
    applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: [rights[0]!], write: [rights[1]!], search: [rights[2]!], export: [rights[3]!], ai: [rights[4]!] }, dependencies: [], lifecycle: "active" }));
  const bundle = schemaBundleSchema.parse({ contractVersion: 1, tenantId: fixture.tenant.id, bundleId: "browser-native-fields", revision: 1, fields,
    forms: [], layouts: [{ layoutId: "late-fields", entityKind: "flightLeg", label: "Late operational fields", fieldIds: [fields[25]!.fieldId], placement: "columns" }], packs: [], mappings: [] });
  expect((await page.request.post(`${fixture.root}/publish`, { headers: fixture.headers, data: { expectedActiveRevision: 0, bundle } })).status()).toBe(201);
  expect((await page.request.post(`${fixture.root}/grants`, { headers: fixture.headers, data: { actorId: fixture.actorId, permissions: ["schema.preview", ...rights], airlines: ["LAB"], stations: ["JFK"] } })).status()).toBe(201);
  const independent = await schemaProviderInspection(page), seed = independent.records.find((record: { kind: string }) => record.kind === "flightLeg");
  expect(seed).toBeTruthy();
  for (let index = 1; index <= 31; index++) await schemaProviderControl(page, { record: { ...seed, externalId: `browser-fields-${String(index).padStart(2, "0")}`, data: { ...seed.data, operatingFlightNumber: String(700 + index), displayFlight: `LAB ${700 + index}` } } });
  expect((await page.request.post(`${fixture.sourceRoot}/connections/${fixture.connection.id}/sync`, { headers: fixture.headers, data: {} })).status()).toBe(200);
  await page.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`);
  const records = page.getByRole("region", { name: "Operational records", exact: true });
  await expect(page.getByRole("heading", { name: "Operational records", exact: true })).toBeVisible();
  await expect(records.getByRole("table")).toHaveCount(0);
  await chooseSchema(page, "Operational source installation", "controlled-schema · controlled");
  await chooseSchema(page, "Operational record type", "Flight leg");
  await expect(records.getByRole("table").getByRole("row")).toHaveCount(26);
  await chooseSchema(page, "Field layout", "Late operational fields");
  await expect(records.getByRole("columnheader", { name: "Operational memo 25", exact: true })).toBeVisible();
  await expect(records.getByRole("columnheader", { name: "Operational memo 0", exact: true })).toHaveCount(0);
  const context = await schemaContext(page, fixture), params = new URLSearchParams({ namespace: context.installation.namespace });
  const catalogReply = await page.request.get(`${fixture.root}/field-catalog?${params}`);
  expect(catalogReply.status()).toBe(200); expect(customerFieldCatalogSchema.parse(await catalogReply.json()).fields).toHaveLength(26);
  const firstIds = await records.getByRole("button", { name: /^Open record / }).evaluateAll(nodes => nodes.map(node => node.getAttribute("data-entity-id")));
  expect(firstIds).toHaveLength(25);
  await records.getByRole("button", { name: "Next records", exact: true }).click();
  await expect(records.getByRole("table").getByRole("row")).toHaveCount(8);
  const nextIds = await records.getByRole("button", { name: /^Open record / }).evaluateAll(nodes => nodes.map(node => node.getAttribute("data-entity-id")));
  expect(nextIds).toHaveLength(7); expect(nextIds.every(id => !firstIds.includes(id))).toBe(true);
  await chooseSchema(page, "Operational record type", "Passenger");
  await expect(records.getByText("No authorized records match this view.", { exact: true })).toBeVisible();
  await expect(records.getByRole("button", { name: /^Open record / })).toHaveCount(0);
  const effects = await schemaProviderInspection(page); expect(effects.effects).toEqual([]); expect(effects.partyEffects).toEqual([]);
  await info.attach("native-fields-query-pages", { body: JSON.stringify({ firstIds, nextIds, context, provider: effects }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-operational-fields.png"), fullPage: true });
});

test("P12-02 Native local capture preserves all nine exact types form requirements and a separate export", async ({ page }, info) => {
  const fixture = await nativeSchemaBrowserFixture(page);
  const rights = ["read", "write", "search", "export", "ai"].map(right => `customer.capture.${right}`);
  for (const id of rights) expect((await page.request.post(`${fixture.root}/registry`, { headers: fixture.headers, data: { id, label: id } })).status()).toBe(201);
  const types: { key: string; label: string; type: FieldType }[] = [
    { key: "memo", label: "Local memo", type: { kind: "text", minLength: 0, maxLength: 256 } },
    { key: "ready", label: "Local ready", type: { kind: "boolean" } },
    { key: "count", label: "Local count", type: { kind: "integer", minimum: -100, maximum: 100 } },
    { key: "decimal", label: "Local exact decimal", type: { kind: "decimal", precision: 38, scale: 8 } },
    { key: "mass", label: "Local mass", type: { kind: "measurement", precision: 18, scale: 6, unit: "kg", conversion: "none", rounding: "reject" } },
    { key: "day", label: "Local day", type: { kind: "date" } },
    { key: "instant", label: "Local instant", type: { kind: "instant", precision: "millisecond" } },
    { key: "priority", label: "Local priority", type: { kind: "enum", values: ["standard", "priority"] } },
    { key: "owner", label: "Local owner", type: { kind: "reference", targetKinds: ["staffActor"], namespace: "tenant-staff", cardinality: "one", lifecycle: "unavailable-on-missing" } },
  ];
  const namespace = `custom.${fixture.tenant.id}`, fields: FieldDefinition[] = types.map(({ key, label, type }) => ({ fieldId: `${namespace}.flightLeg.${key}`, namespace, tenantId: fixture.tenant.id, entityKind: "flightLeg", definitionRevision: 1,
    label, meaning: `Synthetic ${label}; local information only`, owner: "local", localScope: "tenant", type, nullable: true, applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] },
    permissions: { read: [rights[0]!], write: [rights[1]!], search: [rights[2]!], export: [rights[3]!], ai: [rights[4]!] }, dependencies: [], lifecycle: "active" }));
  const bundle = schemaBundleSchema.parse({ contractVersion: 1, tenantId: fixture.tenant.id, bundleId: "browser-native-typed-capture", revision: 1, fields,
    forms: [{ formId: "nine-type-capture", entityKind: "flightLeg", label: "Nine type capture", fieldIds: fields.map(field => field.fieldId), requiredFieldIds: [fields[2]!.fieldId, fields[8]!.fieldId] }], layouts: [], packs: [], mappings: [] });
  expect((await page.request.post(`${fixture.root}/publish`, { headers: fixture.headers, data: { expectedActiveRevision: 0, bundle } })).status()).toBe(201);
  expect((await page.request.post(`${fixture.root}/grants`, { headers: fixture.headers, data: { actorId: fixture.actorId, permissions: ["schema.preview", "staff.reference.read", ...rights], airlines: ["LAB"], stations: ["JFK"] } })).status()).toBe(201);
  const params = new URLSearchParams({ namespace: fixture.connection.namespace });
  const targetsReply = await page.request.get(`${fixture.root}/staff-targets?${params}`); expect(targetsReply.status()).toBe(200);
  const target = (await targetsReply.json()).targets.find((value: { id: string; available: boolean }) => value.id === fixture.actorId && value.available); expect(target).toBeTruthy();
  await page.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`);
  await chooseSchema(page, "Operational source installation", "controlled-schema · controlled"); await chooseSchema(page, "Operational record type", "Flight leg");
  const records = page.getByRole("region", { name: "Operational records", exact: true });
  const first = records.getByRole("button", { name: /^Open record / }).first(); await expect(first).toBeVisible(); const entityId = await first.getAttribute("data-entity-id"); expect(entityId).toBeTruthy(); await first.click();
  const capture = page.getByRole("region", { name: "Local capture", exact: true });
  await expect(page.getByRole("heading", { name: "Local capture", exact: true })).toBeVisible();
  await chooseSchema(page, "Local contribution scope", "Tenant"); await chooseSchema(page, "Local capture form", "Nine type capture");
  const requests: unknown[] = []; page.on("request", request => { if (request.method() === "POST" && request.url().includes("/customer-schema/edits?")) requests.push(request.postDataJSON()); });
  for (const { label } of types) await chooseSchema(page, `${label} value state`, "Known value");
  await capture.getByLabel("Local memo value", { exact: true }).fill("Synthetic desk memo");
  await chooseSchema(page, "Local ready value", "False");
  await capture.getByLabel("Local count value", { exact: true }).fill("");
  await capture.getByLabel("Local exact decimal value", { exact: true }).fill("9007199254740993.12345678");
  await capture.getByLabel("Local mass value", { exact: true }).fill("12.34");
  await expect(capture.getByText("Fixed unit kg · conversion none · rounding reject", { exact: true })).toBeVisible();
  await capture.getByLabel("Local day value", { exact: true }).fill("2026-11-01");
  await capture.getByLabel("Local instant local time", { exact: true }).fill("2026-11-01T01:30"); await capture.getByLabel("Local instant time zone", { exact: true }).fill("America/New_York");
  await chooseSchema(page, "Local priority value", "priority");
  await chooseSchema(page, "Local owner approved target", `${target.label ?? target.id} · ${target.namespace} / ${target.id}`);
  await capture.getByRole("button", { name: "Save local capture", exact: true }).click();
  await expect(capture.getByRole("alert")).toContainText("Enter an integer without a fraction or exponent"); expect(requests).toHaveLength(0);
  await capture.getByLabel("Local count value", { exact: true }).fill("0");
  await capture.getByRole("button", { name: "Save local capture", exact: true }).click();
  await expect(capture.getByRole("alert")).toContainText("Choose a UTC occurrence for the ambiguous local time"); expect(requests).toHaveLength(0);
  await chooseSchema(page, "Local instant UTC occurrence", "2026-11-01T06:30:00.000Z");
  await capture.getByRole("button", { name: "Save local capture", exact: true }).click();
  await expect(capture.getByRole("status")).toContainText("Local capture confirmed · contribution 1");
  expect(requests).toHaveLength(1);
  const known = [
    { type: "text", value: "Synthetic desk memo" }, { type: "boolean", value: false }, { type: "integer", value: 0 }, { type: "decimal", value: "9007199254740993.12345678" },
    { type: "measurement", value: "12.34", unit: "kg" }, { type: "date", value: "2026-11-01" }, { type: "instant", value: "2026-11-01T06:30:00.000Z" }, { type: "enum", value: "priority" },
    { type: "reference", value: { tenantId: fixture.tenant.id, namespace: "tenant-staff", kind: "staffActor", id: fixture.actorId } },
  ];
  expect(requests[0]).toMatchObject({ entity: { tenantId: fixture.tenant.id, namespace: "controlled-schema", kind: "flightLeg", id: entityId }, scope: { tenantId: fixture.tenant.id, installationId: `${fixture.tenant.id}:controlled:controlled-schema`, environment: "controlled" }, schemaRevision: 1, expectedContributionRevision: 0, formId: "nine-type-capture",
    changes: fields.map((field, index) => ({ fieldId: field.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: known[index] } })) });
  await chooseSchema(page, "Local memo value state", "Null"); await chooseSchema(page, "Local ready value state", "Unset");
  await capture.getByRole("button", { name: "Save local capture", exact: true }).click();
  await expect(capture.getByRole("status")).toContainText("Local capture confirmed · contribution 2"); expect(requests).toHaveLength(2);
  expect(requests[1]).toMatchObject({ expectedContributionRevision: 1, changes: [{ fieldId: fields[0]!.fieldId, definitionRevision: 1, op: "set", value: { state: "null" } }, { fieldId: fields[1]!.fieldId, definitionRevision: 1, op: "unset" }] });
  const downloading = page.waitForEvent("download"); await records.getByRole("button", { name: "Export selected field page", exact: true }).click(); const download = await downloading;
  const exportedPath = await download.path(); expect(exportedPath).toBeTruthy(); const { readFile } = await import("node:fs/promises");
  const exported = customerProjectionSchema.parse(JSON.parse(await readFile(exportedPath!, "utf8"))), row = exported.records.find(row => row.record.id === entityId); expect(row).toBeTruthy();
  expect(row!.fields.map(entry => entry.value)).toEqual([{ state: "null" }, { state: "unset" }, ...known.slice(2).map(value => ({ state: "known", value }))]);
  await chooseSchema(page, "Local count value state", "Unset"); await capture.getByRole("button", { name: "Save local capture", exact: true }).click();
  await expect(capture.getByRole("alert")).toContainText("Local count is required by this local capture form"); expect(requests).toHaveLength(2);
  const provider = await schemaProviderInspection(page); expect(provider.effects).toEqual([]); expect(provider.partyEffects).toEqual([]);
  await info.attach("native-fields-exact-types-and-export", { body: JSON.stringify({ entityId, target, requests, exported, provider }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-fields-local-capture.png"), fullPage: true });
});

test("P12-03 Native field query controls preserve current-page search typed states and complete masks", async ({ page }, info) => {
  const fixture = await nativeSchemaBrowserFixture(page), rights = ["read", "write", "search", "export", "ai"].map(right => `customer.query.${right}`);
  for (const id of rights) expect((await page.request.post(`${fixture.root}/registry`, { headers: fixture.headers, data: { id, label: id } })).status()).toBe(201);
  const namespace = `custom.${fixture.tenant.id}`, definitions: { key: string; label: string; type: FieldType }[] = [
    { key: "code", label: "Provider code", type: { kind: "text", minLength: 0, maxLength: 256 } },
    { key: "empty", label: "Provider empty text", type: { kind: "text", minLength: 0, maxLength: 256 } },
    { key: "none", label: "Provider null", type: { kind: "text", minLength: 0, maxLength: 256 } },
    { key: "missing", label: "Provider missing", type: { kind: "text", minLength: 0, maxLength: 256 } },
    { key: "category", label: "Provider quarantine", type: { kind: "enum", values: ["registered"] } },
  ];
  const providerFields: FieldDefinition[] = definitions.map(({ key, label, type }) => ({ fieldId: `${namespace}.flightLeg.${key}`, namespace, tenantId: fixture.tenant.id, entityKind: "flightLeg", definitionRevision: 1, label, meaning: `Synthetic ${label}`, owner: "provider", type, nullable: true,
    applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: [rights[0]!], write: [], search: [rights[2]!], export: [rights[3]!], ai: [rights[4]!] }, dependencies: [], lifecycle: "active" }));
  const localFields: FieldDefinition[] = Array.from({ length: 195 }, (_, index) => ({ fieldId: `${namespace}.flightLeg.memo-${index}`, namespace, tenantId: fixture.tenant.id, entityKind: "flightLeg", definitionRevision: 1, label: `Operational memo ${index}`, meaning: `Synthetic local query memo ${index}`, owner: "local", localScope: "tenant", type: { kind: "text", minLength: 0, maxLength: 256 }, nullable: true,
    applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: [rights[0]!], write: [rights[1]!], search: index === 193 ? [] : [rights[2]!], export: [rights[3]!], ai: [rights[4]!] }, dependencies: [], lifecycle: "active" }));
  const fields = [...providerFields, ...localFields], late = fields[199]!, details = [...fields.slice(0, 6).map(field => field.fieldId), late.fieldId];
  const bundle = schemaBundleSchema.parse({ contractVersion: 1, tenantId: fixture.tenant.id, bundleId: "native-query-states", revision: 1, fields, forms: [],
    layouts: [{ layoutId: "review-details", entityKind: "flightLeg", label: "Review field details", placement: "details", fieldIds: details }], packs: [],
    mappings: definitions.map(({ key }, index) => ({ fieldId: fields[index]!.fieldId, sourceKind: "flightLeg", namespace: fixture.connection.namespace, selector: [key], conversion: key === "category" ? "enum" : "identity", ...(key === "category" ? { enumMap: { REGISTERED: "registered" } } : {}), onInvalid: "quarantine" })) });
  expect((await page.request.post(`${fixture.root}/publish`, { headers: fixture.headers, data: { expectedActiveRevision: 0, bundle } })).status()).toBe(201);
  const grant = (permissions: string[]) => page.request.post(`${fixture.root}/grants`, { headers: fixture.headers, data: { actorId: fixture.actorId, permissions, airlines: ["LAB"], stations: ["JFK"] } });
  expect((await grant(["schema.preview", rights[0]!, rights[1]!, rights[3]!])).status()).toBe(201);
  const before = await schemaProviderInspection(page), seed = before.records.find((record: { kind: string }) => record.kind === "flightLeg"); expect(seed).toBeTruthy();
  for (const [index, code] of ["Alpha", "Beta", "Gamma"].entries()) await schemaProviderControl(page, { record: { ...seed, externalId: index ? `browser-query-${code}` : seed.externalId, revision: seed.revision + 1, observedAt: "2026-10-04T10:01:00.000Z", data: { ...seed.data, displayFlight: `LAB ${102 + index}`, operatingFlightNumber: String(102 + index) }, attributes: { code, empty: "", none: null, category: "UNRECOGNIZED" } } });
  expect((await page.request.post(`${fixture.sourceRoot}/connections/${fixture.connection.id}/sync`, { headers: fixture.headers, data: {} })).status()).toBe(200);
  const context = await schemaContext(page, fixture), params = new URLSearchParams({ namespace: fixture.connection.namespace });
  const publicQuery = { contractVersion: 1, kind: "flightLeg", fields: { required: details, optional: [] }, filters: [], sorts: [], limit: 25, reader: { versions: [1], features: [] } };
  const setupReply = await page.request.post(`${fixture.root}/query?${params}`, { headers: fixture.headers, data: publicQuery }); expect(setupReply.status()).toBe(200);
  const setup = customerProjectionSchema.parse(await setupReply.json()); expect(setup.records).toHaveLength(3);
  const ids: Record<string, string> = {};
  for (const row of setup.records) {
    expect(row.fields.slice(0, 6).map(entry => entry.value)).toEqual([{ state: "known", value: { type: "text", value: row.record.kind === "flightLeg" ? ["Alpha", "Beta", "Gamma"][Number(row.record.data.operatingFlightNumber) - 102] : "" } }, { state: "known", value: { type: "text", value: "" } }, { state: "null" }, { state: "unavailable", reason: "not-provided" }, { state: "quarantined", code: "MAPPING_CODE_UNREGISTERED" }, { state: "unset" }]);
    if (row.record.kind !== "flightLeg") throw Error("The selected public query returned a different kind.");
    const code = row.fields[0]!.value; if (code.state !== "known" || code.value.type !== "text") throw Error("No current known provider code."); ids[code.value.value] = row.record.id;
    if (code.value.value === "Gamma") continue;
    expect((await page.request.post(`${fixture.root}/edits?${params}`, { headers: fixture.headers, data: { operationId: crypto.randomUUID(), entity: { tenantId: row.record.tenantId, namespace: row.record.namespace, kind: row.record.kind, id: row.record.id }, scope: { tenantId: row.record.tenantId, installationId: context.installation.id, environment: context.installation.environment }, schemaRevision: 1, expectedContributionRevision: 0,
      changes: [{ fieldId: late.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "text", value: `synthetic ${code.value.value}` } } }] } })).status()).toBe(201);
  }
  const catalogBefore = await schemaProviderInspection(page), catalogReply = await page.request.get(`${fixture.root}/field-catalog?${params}`); expect(catalogReply.status()).toBe(200);
  expect(customerFieldCatalogSchema.parse(await catalogReply.json()).fields).toHaveLength(200);
  const catalogAfter = await schemaProviderInspection(page); expect(catalogAfter.records).toEqual(catalogBefore.records); expect(catalogAfter.effects).toEqual(catalogBefore.effects);
  const queries: { fields: { required: string[]; optional: string[] }; filters: { fieldId: string; op: string; value?: string }[]; sorts: { fieldId: string; direction: string }[]; kind: string; limit: number }[] = [];
  page.on("request", request => { if (request.method() === "POST" && request.url().includes("/customer-schema/query?")) queries.push(request.postDataJSON()); });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`); await chooseSchema(page, "Operational source installation", "controlled-schema · controlled"); await chooseSchema(page, "Operational record type", "Flight leg");
  const records = page.getByRole("region", { name: "Operational records", exact: true }); await expect(records.getByRole("button", { name: /^Open record / })).toHaveCount(3);
  const find = records.getByRole("textbox", { name: "Find record on current page", exact: true }); await expect(find).toBeVisible();
  const beforeFind = queries.length; await find.fill(ids.Alpha!); await expect(records.getByRole("button", { name: /^Open record / })).toHaveCount(1); expect(queries).toHaveLength(beforeFind); await find.fill("");
  await records.getByRole("combobox", { name: "Search customer field", exact: true }).click(); await expect(page.getByRole("option", { name: "Provider code", exact: true })).toHaveCount(0); await page.keyboard.press("Escape");
  expect((await grant(["schema.preview", ...rights])).status()).toBe(201);
  await records.getByRole("button", { name: "Refresh records", exact: true }).click(); await chooseSchema(page, "Search customer field", "Operational memo 194");
  await records.getByLabel("Starts with", { exact: true }).fill("synthetic"); await expect(records.getByRole("button", { name: /^Open record / })).toHaveCount(2);
  await chooseSchema(page, "Sort customer field", "Operational memo 194"); await chooseSchema(page, "Sort direction", "Descending");
  await expect.poll(async () => records.getByRole("button", { name: /^Open record / }).evaluateAll(nodes => nodes.map(node => node.getAttribute("data-entity-id")))).toEqual([ids.Beta, ids.Alpha]);
  await records.getByRole("combobox", { name: "Search customer field", exact: true }).click(); await expect(page.getByRole("option", { name: "Operational memo 193", exact: true })).toHaveCount(0); await page.keyboard.press("Escape");
  expect(queries.some(query => query.filters.some(filter => filter.fieldId === late.fieldId && filter.op === "startsWith") && query.sorts.some(sort => sort.fieldId === late.fieldId && sort.direction === "desc"))).toBe(true);
  expect(queries.every(query => query.kind === "flightLeg" && query.limit === 25 && new Set([...query.fields.required, ...query.fields.optional, ...query.filters.map(filter => filter.fieldId), ...query.sorts.map(sort => sort.fieldId)]).size <= 20)).toBe(true);
  await chooseSchema(page, "Field layout", "Review field details"); await records.getByRole("button", { name: `Open record ${ids.Beta}`, exact: true }).click();
  const detail = records.getByRole("region", { name: "Operational record details", exact: true }); await expect(detail).toBeVisible();
  for (const value of [fixture.tenant.id, fixture.connection.namespace, "LAB", "JFK", "Known · Empty text", "Null", "Unset", "Unavailable · not-provided", "Quarantined · MAPPING_CODE_UNREGISTERED"]) await expect(detail).toContainText(value);
  await expect(detail.getByText("Record revision", { exact: true })).toBeVisible(); await expect(detail.getByText("Provider provenance", { exact: true }).first()).toBeVisible();
  await expect(detail).not.toContainText("adult"); await expect(detail).not.toContainText("coupon");
  const independent = await schemaProviderInspection(page); expect(independent.effects).toEqual([]); expect(independent.partyEffects).toEqual([]);
  await info.attach("native-fields-query-states-and-mask", { body: JSON.stringify({ setup, ids, queries, catalog: await catalogReply.json(), provider: independent }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-fields-query-controls.png"), fullPage: true });
});

// Ignored preparation only. Add to the canonical browser file only after Root grants it.
// Public imports already used by that file plus customerSchemaEventSchema / CustomerSchemaEvent / Page.
async function observeNativeFieldStream(page: import("@playwright/test").Page, path: string) {
  const url = new URL(path, page.url()), abort = new AbortController();
  const cookies = await page.context().cookies(url.origin);
  const response = await fetch(url, { headers: { Cookie: cookies.map(cookie => `${cookie.name}=${cookie.value}`).join("; ") }, signal: abort.signal });
  expect(response.status).toBe(200); expect(response.headers.get("content-type")).toContain("text/event-stream");
  if (!response.body) throw Error("The actual public Native SSE response has no body.");
  const reader = response.body.getReader(), decoder = new TextDecoder(), frames: import("@airline/contracts").CustomerSchemaEvent[] = [];
  let pending = "", ended = false, failure: unknown;
  const pumping = (async () => {
    try {
      while (true) {
        const chunk = await reader.read(); if (chunk.done) break;
        pending += decoder.decode(chunk.value, { stream: true });
        let boundary: number;
        while ((boundary = pending.indexOf("\n\n")) >= 0) {
          const raw = pending.slice(0, boundary); pending = pending.slice(boundary + 2);
          const lines = raw.split("\n"), event = lines.find(line => line.startsWith("event: "))?.slice(7);
          if (!event) continue;
          const id = lines.find(line => line.startsWith("id: "))?.slice(4), data = lines.find(line => line.startsWith("data: "))?.slice(6);
          if (!data) throw Error("An actual Native SSE event omitted its data.");
          frames.push(customerSchemaEventSchema.parse({ event, ...(id ? { id } : {}), data: JSON.parse(data) }));
        }
      }
    } catch (error) { if (!abort.signal.aborted) failure = error; }
    finally { ended = true; reader.releaseLock(); }
  })();
  return { frames, status: response.status, ended: () => ended, close: async () => { abort.abort(); await pumping; if (failure) throw failure; } };
}

test("P12-04 Native live field invalidation reruns the selected query and retires a held older authority", async ({ page }, info) => {
  const fixture = await nativeSchemaBrowserFixture(page, { stations: ["JFK", "BOS"] }), rights = ["read", "write", "search"].map(right => `customer.live.${right}`);
  for (const id of rights) expect((await page.request.post(`${fixture.root}/registry`, { headers: fixture.headers, data: { id, label: id } })).status()).toBe(201);
  const namespace = `custom.${fixture.tenant.id}`, common = { namespace, tenantId: fixture.tenant.id, entityKind: "flightLeg" as const, definitionRevision: 1, type: { kind: "text" as const, minLength: 0, maxLength: 256 }, nullable: true,
    applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, dependencies: [], lifecycle: "active" as const };
  const code: FieldDefinition = { ...common, fieldId: `${namespace}.flightLeg.live-code`, label: "Stream code", meaning: "Synthetic provider order for the selected query.", owner: "provider", permissions: { read: [rights[0]!], write: [], search: [rights[2]!], export: [], ai: [] } };
  const memo: FieldDefinition = { ...common, fieldId: `${namespace}.flightLeg.live-memo`, label: "Stream memo", meaning: "Synthetic local stream contribution.", owner: "local", localScope: "tenant", permissions: { read: [rights[0]!], write: [rights[1]!], search: [rights[2]!], export: [], ai: [] } };
  const bundle = schemaBundleSchema.parse({ contractVersion: 1, tenantId: fixture.tenant.id, bundleId: "native-live-fields", revision: 1, fields: [code, memo], forms: [], layouts: [], packs: [],
    mappings: [{ fieldId: code.fieldId, sourceKind: "flightLeg", namespace: fixture.connection.namespace, selector: ["streamCode"], conversion: "identity", onInvalid: "quarantine" }] });
  expect((await page.request.post(`${fixture.root}/publish`, { headers: fixture.headers, data: { expectedActiveRevision: 0, bundle } })).status()).toBe(201);
  expect((await page.request.post(`${fixture.root}/grants`, { headers: fixture.headers, data: { actorId: fixture.actorId, permissions: ["schema.preview", ...rights], airlines: ["LAB"], stations: ["JFK"] } })).status()).toBe(201);
  const initialProvider = await schemaProviderInspection(page), seed = initialProvider.records.find((record: { kind: string; deleted?: boolean }) => record.kind === "flightLeg" && !record.deleted); expect(seed).toBeTruthy();
  for (let index = 0; index < 27; index++) await schemaProviderControl(page, { record: { ...seed, externalId: index ? `native-stream-${index}` : seed.externalId, revision: seed.revision + 1, observedAt: "2026-10-04T10:02:00.000Z",
    data: { ...seed.data, displayFlight: `LAB ${300 + index}`, operatingFlightNumber: String(300 + index) }, attributes: { streamCode: `STREAM-${String(index).padStart(2, "0")}` } } });
  expect((await page.request.post(`${fixture.sourceRoot}/connections/${fixture.connection.id}/sync`, { headers: fixture.headers, data: {} })).status()).toBe(200);
  const context = await schemaContext(page, fixture), params = new URLSearchParams({ namespace: fixture.connection.namespace });
  const query = { contractVersion: 1, kind: "flightLeg", fields: { required: [code.fieldId, memo.fieldId], optional: [] }, filters: [{ fieldId: code.fieldId, op: "startsWith", value: { type: "text", value: "STREAM-" } }], sorts: [{ fieldId: code.fieldId, direction: "asc" }], limit: 25, reader: { versions: [1], features: [] } };
  const currentQuery = async () => { const reply = await page.request.post(`${fixture.root}/query?${params}`, { headers: fixture.headers, data: query }); expect(reply.status()).toBe(200); return customerProjectionSchema.parse(await reply.json()); };
  const first = await currentQuery(); expect(first.records).toHaveLength(25); expect(first.nextCursor).not.toBeNull();
  const target = first.records.find(row => row.fields.some(entry => entry.fieldId === code.fieldId && entry.value.state === "known" && entry.value.value.type === "text" && entry.value.value.value === "STREAM-00")); expect(target).toBeTruthy();
  const edit = async (expectedContributionRevision: number, value: string) => {
    const input = { operationId: crypto.randomUUID(), entity: { tenantId: fixture.tenant.id, namespace: fixture.connection.namespace, kind: "flightLeg", id: target!.record.id }, scope: { tenantId: fixture.tenant.id, installationId: context.installation.id, environment: context.installation.environment }, schemaRevision: 1, expectedContributionRevision,
      changes: [{ fieldId: memo.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "text", value } } }] };
    const reply = await page.request.post(`${fixture.root}/edits?${params}`, { headers: fixture.headers, data: input }); expect(reply.status()).toBe(201); return { input, receipt: await reply.json() };
  };
  const original = await edit(0, "stream-contribution-one"), queries: unknown[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === `${fixture.root}/query`) queries.push(request.postDataJSON()); });
  const stream = await observeNativeFieldStream(page, `${fixture.root}/events?${params}&fields=${encodeURIComponent([code.fieldId, memo.fieldId].join(","))}`);
  let held: Awaited<ReturnType<typeof holdSourceReply>> | undefined;
  const observations: unknown[] = [original];
  try {
    await expect.poll(() => stream.frames.some(event => event.event !== "context" && event.data.records.length === 27)).toBe(true);
    await page.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`); await chooseSchema(page, "Operational source installation", "controlled-schema · controlled"); await chooseSchema(page, "Operational record type", "Flight leg");
    const records = page.getByRole("region", { name: "Operational records", exact: true }); await expect(records.getByRole("button", { name: /^Open record / })).toHaveCount(25);
    await chooseSchema(page, "Search customer field", "Stream code"); await records.getByLabel("Starts with", { exact: true }).fill("STREAM-"); await chooseSchema(page, "Sort customer field", "Stream code");
    await expect(records).toContainText("stream-contribution-one"); const beforeLive = queries.length;
    const changed = await edit(1, "stream-contribution-two"); observations.push(changed);
    await expect.poll(() => stream.frames.some(event => event.event === "replacement" && event.data.records.some(row => row.record.id === target!.record.id && row.contributionRevisions?.tenant === 2 && row.fields.some(entry => entry.fieldId === memo.fieldId && entry.value.state === "known" && entry.value.value.type === "text" && entry.value.value.value === "stream-contribution-two")))).toBe(true);
    // First expected functional RED: the current consumer does not subscribe/rerun its query.
    await expect(records).toContainText("stream-contribution-two"); await expect(records.getByRole("button", { name: /^Open record / })).toHaveCount(25); expect(queries.length).toBeGreaterThan(beforeLive);
    for (const input of queries.slice(beforeLive)) expect(input).toMatchObject({ kind: "flightLeg", limit: 25, fields: { required: [code.fieldId, memo.fieldId] }, filters: query.filters, sorts: query.sorts });
    await records.getByRole("button", { name: `Open record ${target!.record.id}`, exact: true }).click();
    await expect(records.getByRole("region", { name: "Local capture", exact: true })).toBeVisible();
    const catalogBefore = customerFieldCatalogSchema.parse(await (await page.request.get(`${fixture.root}/field-catalog?${params}`)).json());
    held = await holdSourceReply(page, `${fixture.root}/query?${params}`, info);
    await records.getByRole("button", { name: "Refresh records", exact: true }).click(); const old = await held.started; expect(old.status).toBe(200);
    expect(customerProjectionSchema.parse(old.payload).viewId).toBe(catalogBefore.viewId);
    await records.getByRole("textbox", { name: "Find record on current page", exact: true }).fill(target!.record.id);
    const workspaceGrant = async (stations: string[]) => { const reply = await page.request.post(`${fixture.sourceRoot}/grants`, { headers: fixture.headers, data: { actorId: fixture.actorId, role: "administrator", airlines: ["LAB"], stations, capabilities: ["flight.read"] } }); expect(reply.status()).toBe(201); return reply.json(); };
    const narrowed = await workspaceGrant(["JFK"]), sameFields = await schemaContext(page, fixture), narrowedCatalog = customerFieldCatalogSchema.parse(await (await page.request.get(`${fixture.root}/field-catalog?${params}`)).json());
    expect(sameFields).toMatchObject({ permissions: context.permissions, permissionRevision: context.permissionRevision, activeRevision: 1, sourceGeneration: context.sourceGeneration }); expect(narrowedCatalog.viewId).not.toBe(catalogBefore.viewId);
    await expect(records.getByRole("region", { name: "Operational record details", exact: true })).toHaveCount(0); await expect(records.getByRole("region", { name: "Local capture", exact: true })).toHaveCount(0); await expect(records.getByRole("button", { name: /^Open record / })).toHaveCount(0);
    const restored = await workspaceGrant(["JFK", "BOS"]), restoredCatalog = customerFieldCatalogSchema.parse(await (await page.request.get(`${fixture.root}/field-catalog?${params}`)).json());
    expect(restoredCatalog.viewId).not.toBe(catalogBefore.viewId); expect(restoredCatalog.viewId).not.toBe(narrowedCatalog.viewId);
    observations.push({ captured: old.payload, narrowed, narrowedCatalog, restored, restoredCatalog, oldProtectedViewRetiredBeforeRelease: true });
    held.release(); const delivered = await old.request.response(); observations.push({ oldDelivery: delivered?.status() ?? null, failure: old.request.failure() });
    await expect(records.getByRole("region", { name: "Operational record details", exact: true })).toHaveCount(0); await expect(records.getByRole("button", { name: /^Open record / })).toHaveCount(0);
    await records.getByRole("button", { name: "Refresh records", exact: true }).click(); await expect(records.getByRole("textbox", { name: "Find record on current page", exact: true })).toHaveValue(target!.record.id); await records.getByRole("textbox", { name: "Find record on current page", exact: true }).fill("");
    await expect(records.getByRole("button", { name: /^Open record / })).toHaveCount(25); await expect(records).toContainText("stream-contribution-two");
    await page.screenshot({ path: info.outputPath("native-fields-current-live-query.png"), fullPage: true });
  } finally {
    held?.release(); await stream.close();
    const provider = await schemaProviderInspection(page); expect(provider.effects).toEqual([]); expect(provider.partyEffects).toEqual([]);
    await info.attach("native-fields-public-stream-and-authority", { body: JSON.stringify({ independentStream: { status: stream.status, frames: stream.frames, ended: stream.ended() }, queries, observations, provider }), contentType: "application/json" });
  }
});

test("P11-01 Native schema administration publishes a bounded local field without granting preview", async ({ page }, info) => {
  const fixture = await nativeSchemaBrowserFixture(page);
  await page.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`);
  await expect(page.getByRole("heading", { name: "Customer fields", level: 1, exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Add a customer field", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Preview customer field", exact: true })).toBeDisabled();
  await chooseSchema(page, "Record type", "Flight leg");
  await page.getByLabel("Stable field key", { exact: true }).fill("native-memo");
  await page.getByLabel("Label", { exact: true }).fill("Native flight memo");
  await page.getByRole("textbox", { name: "Meaning", exact: true }).fill("Synthetic local flight memo for authorized desks.");
  await chooseSchema(page, "Value type", "Text");
  await page.getByRole("checkbox", { name: "Require this field to complete its local capture form", exact: true }).check();
  await page.getByRole("button", { name: "Publish customer field", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Native flight memo published");
  const registry = await schemaRegistry(page, fixture, info);
  expect(registry.activeRevision).toBe(1);
  expect(registry.bundle?.fields).toHaveLength(1);
  expect(registry.bundle?.fields[0]).toMatchObject({ fieldId: `custom.${fixture.tenant.id}.flightLeg.native-memo`, label: "Native flight memo", type: { kind: "text", minLength: 0, maxLength: 256 }, owner: "local", localScope: "tenant" });
  expect(registry.bundle?.forms[0]?.requiredFieldIds).toEqual([registry.bundle!.fields[0]!.fieldId]);
  expect(registry.bundle?.layouts[0]?.placement).toBe("columns");
  expect(registry.permissions.filter(permission => permission.id.startsWith("customer.fields.")).map(permission => permission.id).sort()).toEqual(["customer.fields.ai", "customer.fields.export", "customer.fields.read", "customer.fields.search", "customer.fields.write"]);
  await expect(page.getByRole("button", { name: "Preview customer field", exact: true })).toBeDisabled();
  const independent = await schemaProviderInspection(page);
  expect(independent.effects).toEqual([]);
  expect(independent.partyEffects).toEqual([]);
  await info.attach("schema-no-provider-effects", { body: JSON.stringify(independent), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-schema-publication.png"), fullPage: true });
});

test("P11-02 Native installation grants retain separate authority and a newer permission draft", async ({ page }, info) => {
  const fixture = await nativeSchemaBrowserFixture(page);
  for (const right of ["read", "write", "search", "export", "ai"]) {
    const response = await page.request.post(`${fixture.root}/registry`, { headers: fixture.headers, data: { id: `customer.fields.${right}`, label: `Customer fields: ${right}` } });
    expect(response.status()).toBe(201);
  }
  await page.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`);
  await expect(page.getByRole("heading", { name: "Customer fields", level: 1, exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Installation permissions", exact: true })).toBeVisible();
  await expect(page.getByLabel("Approved tenant actor", { exact: true })).toHaveValue(fixture.actorId);
  const preview = page.getByRole("checkbox", { name: "Preview authorized schema data", exact: true });
  const read = page.getByRole("checkbox", { name: "Customer fields: read", exact: true });
  const ai = page.getByRole("checkbox", { name: "Customer fields: ai", exact: true });
  await expect(preview).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Preview customer field", exact: true })).toBeDisabled();
  for (const right of ["Preview authorized schema data", "Customer fields: read", "Read scoped staff reference labels", "Approve authorized source passenger actions"]) await page.getByRole("checkbox", { name: right, exact: true }).check();
  let release!: () => void, reached!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { reached = resolve; });
  let original: unknown;
  await page.route("**/customer-schema/grants?*", async route => {
    if (route.request().method() !== "POST") { await route.continue(); return; }
    original = route.request().postDataJSON(); reached(); await held; await route.continue();
  });
  await page.getByRole("button", { name: "Save field permissions", exact: true }).click();
  await started;
  await preview.uncheck(); await ai.check();
  release();
  await expect(page.getByRole("button", { name: "Save field permissions", exact: true })).toBeEnabled();
  await page.unroute("**/customer-schema/grants?*");
  const captured = { actorId: fixture.actorId, permissions: ["schema.preview", "customer.fields.read", "staff.reference.read", "source.actions.approve"], airlines: ["LAB"], stations: ["JFK"] };
  expect(original).toEqual(captured);
  expect((await schemaGrants(page, fixture, info))[0]).toMatchObject({ ...captured, version: 1, revoked: 0 });
  await expect(preview).not.toBeChecked(); await expect(ai).toBeChecked(); await expect(read).toBeChecked();
  expect((await schemaContext(page, fixture)).permissions).toEqual(captured.permissions);
  await page.getByRole("button", { name: "Save field permissions", exact: true }).click();
  await expect.poll(async () => (await schemaGrants(page, fixture))[0]?.version).toBe(2);
  const newer = (await schemaGrants(page, fixture, info))[0]!;
  expect(newer.permissions).toEqual(["customer.fields.read", "staff.reference.read", "source.actions.approve", "customer.fields.ai"]);
  await expect(page.getByRole("button", { name: "Preview customer field", exact: true })).toBeDisabled();
  await page.getByLabel("Approved tenant actor", { exact: true }).fill("another-synthetic-actor");
  await expect(read).not.toBeChecked(); await expect(ai).not.toBeChecked();
  await page.getByLabel("Approved tenant actor", { exact: true }).fill(fixture.actorId);
  await expect(read).toBeChecked(); await expect(ai).toBeChecked(); await expect(preview).not.toBeChecked();
  await page.getByRole("button", { name: "Revoke installation permissions", exact: true }).click();
  await expect.poll(async () => (await schemaContext(page, fixture)).permissions).toEqual([]);
  expect((await schemaGrants(page, fixture, info))[0]).toMatchObject({ version: 3, revoked: 1 });
  const independent = await schemaProviderInspection(page);
  expect(independent.effects).toEqual([]); expect(independent.partyEffects).toEqual([]);
  await info.attach("schema-permission-no-provider-effects", { body: JSON.stringify(independent), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-schema-permissions.png"), fullPage: true });
});

test("P11-03 Native permission uncertainty reads back the captured grant without resubmitting a newer draft", async ({ page }, info) => {
  const fixture = await nativeSchemaBrowserFixture(page);
  for (const right of ["read", "write", "search", "export", "ai"]) {
    expect((await page.request.post(`${fixture.root}/registry`, { headers: fixture.headers, data: { id: `customer.fields.${right}`, label: `Customer fields: ${right}` } })).status()).toBe(201);
  }
  await page.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`);
  await expect(page.getByRole("heading", { name: "Installation permissions", exact: true })).toBeVisible();
  const preview = page.getByRole("checkbox", { name: "Preview authorized schema data", exact: true });
  const ai = page.getByRole("checkbox", { name: "Customer fields: ai", exact: true });
  await preview.check();
  await page.getByRole("checkbox", { name: "Customer fields: read", exact: true }).check();
  let release!: () => void, reached!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; }), committed = new Promise<void>(resolve => { reached = resolve; });
  let submitted: unknown, posts = 0;
  await page.route("**/customer-schema/grants?*", async route => {
    if (route.request().method() !== "POST") { await route.continue(); return; }
    posts++; submitted = route.request().postDataJSON();
    const response = await route.fetch();
    expect(response.status()).toBe(201);
    reached(); await held;
    await route.abort("failed");
  });
  try {
    await page.getByRole("button", { name: "Save field permissions", exact: true }).click();
    await committed;
    await preview.uncheck(); await ai.check();
    release();
    const captured = { actorId: fixture.actorId, permissions: ["schema.preview", "customer.fields.read"], airlines: ["LAB"], stations: ["JFK"] };
    expect(submitted).toEqual(captured);
    expect((await schemaGrants(page, fixture, info))[0]).toMatchObject({ ...captured, version: 1, revoked: 0 });
    await expect(page.getByRole("button", { name: "Save field permissions", exact: true })).toBeDisabled();
    await expect(preview).not.toBeChecked(); await expect(ai).toBeChecked();
    await expect(page.getByText("An original permission request is retained", { exact: false })).toBeVisible();
    const readBack = page.getByRole("button", { name: "Read back original permissions", exact: true });
    await expect(readBack).toBeVisible();
    await readBack.click();
    await expect(page.getByRole("status")).toContainText("Original permission request confirmed");
    await expect(page.getByRole("button", { name: "Save field permissions", exact: true })).toBeEnabled();
    await expect(preview).not.toBeChecked(); await expect(ai).toBeChecked();
    expect((await schemaGrants(page, fixture, info))[0]).toMatchObject({ ...captured, version: 1, revoked: 0 });
    expect((await schemaContext(page, fixture)).permissions).toEqual(captured.permissions);
    expect(posts).toBe(1);
    await page.unroute("**/customer-schema/grants?*");
    await page.getByRole("button", { name: "Save field permissions", exact: true }).click();
    await expect.poll(async () => (await schemaGrants(page, fixture))[0]?.version).toBe(2);
    expect((await schemaGrants(page, fixture, info))[0]?.permissions).toEqual(["customer.fields.read", "customer.fields.ai"]);
    const independent = await schemaProviderInspection(page);
    expect(independent.effects).toEqual([]); expect(independent.partyEffects).toEqual([]);
    await info.attach("schema-recovery-no-provider-effects", { body: JSON.stringify(independent), contentType: "application/json" });
    await page.screenshot({ path: info.outputPath("native-schema-permission-readback.png"), fullPage: true });
  } finally { release(); await page.unroute("**/customer-schema/grants?*"); }
});

test("P11-04 Native provider draft preview keeps its selected kind and known missing invalid values through empty inventory", async ({ page }, info) => {
  const fixture = await nativeSchemaBrowserFixture(page);
  expect((await page.request.post(`${fixture.sourceRoot}/grants`, { headers: fixture.headers, data: { actorId: fixture.actorId, role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read", "passenger.read"] } })).status()).toBe(201);
  for (const right of ["read", "write", "search", "export", "ai"]) {
    expect((await page.request.post(`${fixture.root}/registry`, { headers: fixture.headers, data: { id: `customer.fields.${right}`, label: `Customer fields: ${right}` } })).status()).toBe(201);
  }
  expect((await page.request.post(`${fixture.root}/grants`, { headers: fixture.headers, data: { actorId: fixture.actorId, permissions: ["schema.preview", "customer.fields.read"], airlines: ["LAB"], stations: ["JFK"] } })).status()).toBe(201);
  const independent = await schemaProviderInspection(page);
  const legs = independent.records.filter((record: { kind: string }) => record.kind === "passengerLeg");
  expect(legs).toHaveLength(3);
  const invalid = legs.find((record: { externalId: string }) => record.externalId === "party-leg-3");
  expect(invalid).toBeDefined();
  await schemaProviderControl(page, { record: { ...invalid, revision: invalid.revision + 1, attributes: { handlingContract: 42 } } });
  expect((await page.request.post(`${fixture.sourceRoot}/connections/${fixture.connection.id}/sync`, { headers: fixture.headers, data: {} })).status()).toBe(200);
  const snapshotReply = await page.request.get(`${fixture.sourceRoot}/snapshot`);
  expect(snapshotReply.status()).toBe(200);
  const snapshot = sourceSnapshotSchema.parse(await snapshotReply.json());
  await info.attach("independent-preview-record-identities", { body: JSON.stringify(snapshot), contentType: "application/json" });
  const previewRecordId = (externalId: string) => {
    const record = snapshot.records.find(record => record.kind === "passengerLeg" && record.externalId === externalId);
    expect(record).toBeDefined();
    return record!.id;
  };
  await page.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`);
  await expect(page.getByRole("heading", { name: "Add a customer field", exact: true })).toBeVisible();
  await chooseSchema(page, "Record type", "Passenger leg");
  await page.getByLabel("Stable field key", { exact: true }).fill("draft-handler");
  await page.getByLabel("Label", { exact: true }).fill("Draft handler contract");
  await page.getByRole("textbox", { name: "Meaning", exact: true }).fill("Bounded provider handling agreement for synthetic passenger legs.");
  await chooseSchema(page, "Value type", "Text");
  await chooseSchema(page, "Owner", "Provider observation");
  await page.getByLabel("Provider attribute", { exact: true }).fill("handlingContract");
  await page.getByRole("button", { name: "Preview customer field", exact: true }).click();
  const table = page.getByRole("table", { name: "Authorized draft values", exact: true });
  await expect(table).toBeVisible();
  await expect(table.getByRole("row")).toHaveCount(4);
  await expect(table.getByRole("row").filter({ hasText: previewRecordId("party-leg-1") })).toContainText("SYN-HANDLER-A");
  await expect(table.getByRole("row").filter({ hasText: previewRecordId("party-leg-2") })).toContainText("Unavailable");
  await expect(table.getByRole("row").filter({ hasText: previewRecordId("party-leg-3") })).toContainText("Mapping needs review");
  await expect(table).not.toContainText("SYN-HANDLER-B");
  const registry = await schemaRegistry(page, fixture, info);
  expect(registry.activeRevision).toBe(0); expect(registry.bundle).toBeNull();
  await page.screenshot({ path: info.outputPath("native-schema-provider-preview.png"), fullPage: true });
  const current = await schemaProviderInspection(page);
  for (const leg of current.records.filter((record: { kind: string }) => record.kind === "passengerLeg")) {
    await schemaProviderControl(page, { record: { ...leg, revision: leg.revision + 1, deleted: true } });
  }
  expect((await page.request.post(`${fixture.sourceRoot}/connections/${fixture.connection.id}/sync`, { headers: fixture.headers, data: {} })).status()).toBe(200);
  await page.getByRole("button", { name: "Refresh fields", exact: true }).click();
  await expect(page.getByRole("button", { name: "Preview customer field", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Preview customer field", exact: true }).click();
  await expect(page.getByText("No authorized records appear in this draft preview.", { exact: true })).toBeVisible();
  await expect(table.getByRole("row")).toHaveCount(1);
  await expect(page.getByRole("combobox", { name: "Source installation", exact: true })).toContainText("controlled-schema");
  const emptyRegistry = await schemaRegistry(page, fixture, info);
  expect(emptyRegistry.activeRevision).toBe(0); expect(emptyRegistry.bundle).toBeNull();
  const effects = await schemaProviderInspection(page);
  expect(effects.effects).toEqual([]); expect(effects.partyEffects).toEqual([]);
  await info.attach("schema-preview-no-provider-effects", { body: JSON.stringify(effects), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-schema-empty-preview.png"), fullPage: true });
});

test("P11-05 Native lost publication retains its captured release and reads it back without replacing a newer draft", async ({ page }, info) => {
  const fixture = await nativeSchemaBrowserFixture(page);
  await page.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`);
  await expect(page.getByRole("heading", { name: "Add a customer field", exact: true })).toBeVisible();
  await chooseSchema(page, "Record type", "Flight leg");
  await page.getByLabel("Stable field key", { exact: true }).fill("captured-memo");
  await page.getByLabel("Label", { exact: true }).fill("Captured flight memo");
  await page.getByRole("textbox", { name: "Meaning", exact: true }).fill("Synthetic memo captured before publication.");
  await chooseSchema(page, "Value type", "Text");
  let publications = 0;
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === `${fixture.root}/publish`) publications++; });
  const held = await holdSourceReply(page, `${fixture.root}/publish?namespace=controlled-schema`, info, "drop");
  try {
    await page.getByRole("button", { name: "Publish customer field", exact: true }).click();
    const actual = await held.started;
    expect(actual.status).toBe(201);
    const original = actual.request.postDataJSON();
    expect(original).toMatchObject({ expectedActiveRevision: 0, bundle: { revision: 1, fields: [{ fieldId: `custom.${fixture.tenant.id}.flightLeg.captured-memo`, label: "Captured flight memo" }] } });
    await page.getByLabel("Stable field key", { exact: true }).fill("newer-memo");
    await page.getByLabel("Label", { exact: true }).fill("Newer unsaved memo");
    await page.getByRole("textbox", { name: "Meaning", exact: true }).fill("Newer intent must remain separate from the captured release.");
    const committed = await schemaRegistry(page, fixture, info);
    expect(committed.activeRevision).toBe(1);
    expect(committed.bundle).toEqual(original.bundle);
    held.release();
    const publish = page.getByRole("button", { name: "Publish customer field", exact: true });
    await expect(publish).not.toHaveAttribute("aria-busy", "true");
    await expect(publish).toBeDisabled();
    await expect(page.getByText("An original publication request is retained", { exact: false })).toBeVisible();
    const readBack = page.getByRole("button", { name: "Read back original publication", exact: true });
    await expect(readBack).toBeEnabled();
    await readBack.click();
    await expect(page.getByRole("status")).toContainText("Original publication confirmed");
    await expect(page.getByLabel("Stable field key", { exact: true })).toHaveValue("newer-memo");
    await expect(page.getByLabel("Label", { exact: true })).toHaveValue("Newer unsaved memo");
    expect(publications).toBe(1);
    expect((await schemaRegistry(page, fixture, info)).bundle).toEqual(original.bundle);
    await page.getByRole("button", { name: "Publish customer field", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("Newer unsaved memo published");
    const newer = await schemaRegistry(page, fixture, info);
    expect(newer.activeRevision).toBe(2);
    expect(newer.bundle?.fields.map(field => field.label)).toEqual(["Captured flight memo", "Newer unsaved memo"]);
    expect(publications).toBe(2);
    const independent = await schemaProviderInspection(page);
    expect(independent.effects).toEqual([]); expect(independent.partyEffects).toEqual([]);
    await info.attach("schema-publication-recovery-no-provider-effects", { body: JSON.stringify(independent), contentType: "application/json" });
    await page.screenshot({ path: info.outputPath("native-schema-publication-readback.png"), fullPage: true });
  } finally { held.release(); }
});

test("P11-06 Native current scope and source revisions withdraw held preview bytes without clearing a newer action", async ({ page }, info) => {
  const fixture = await nativeSchemaBrowserFixture(page, { stations: ["JFK", "BOS"] });
  const initial = await schemaProviderInspection(page);
  const flight = initial.records.find((record: { kind: string; deleted?: boolean }) => record.kind === "flightLeg" && !record.deleted);
  expect(flight).toBeDefined();
  await schemaProviderControl(page, { record: { ...flight, revision: flight.revision + 1, attributes: { ...flight.attributes, handlingContract: "SYN-HANDLER-A" } } });
  expect((await page.request.post(`${fixture.sourceRoot}/connections/${fixture.connection.id}/sync`, { headers: fixture.headers, data: {} })).status()).toBe(200);
  expect((await page.request.post(`${fixture.root}/registry`, { headers: fixture.headers, data: { id: "customer.fields.read", label: "Customer fields: read" } })).status()).toBe(201);
  const permissions = ["schema.preview", "customer.fields.read"], grant = async (stations: string[]) => {
    const result = await page.request.post(`${fixture.root}/grants`, { headers: fixture.headers, data: { actorId: fixture.actorId, permissions, airlines: ["LAB"], stations } });
    expect(result.status()).toBe(201); return result.json();
  };
  await grant(["JFK"]);
  await page.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`);
  await expect(page.getByRole("heading", { name: "Add a customer field", exact: true })).toBeVisible();
  await chooseSchema(page, "Record type", "Flight leg");
  await page.getByLabel("Stable field key", { exact: true }).fill("private-handling");
  await page.getByLabel("Label", { exact: true }).fill("Captured private handling");
  await page.getByRole("textbox", { name: "Meaning", exact: true }).fill("Synthetic handling information for the current authorized station.");
  await chooseSchema(page, "Value type", "Text");
  await chooseSchema(page, "Owner", "Provider observation");
  await page.getByLabel("Provider attribute", { exact: true }).fill("handlingContract");
  const preview = page.getByRole("button", { name: "Preview customer field", exact: true });
  const publish = page.getByRole("button", { name: "Publish customer field", exact: true });
  const before = await schemaContext(page, fixture);
  const order: { event: string; at: number; error?: string }[] = [];
  let oldEnded = false, oldEndedBeforeNewAction = false;
  const old = await holdSourceReply(page, `${fixture.root}/preview?namespace=controlled-schema`, info);
  let current: Awaited<ReturnType<typeof holdSourceReply>> | undefined;
  try {
    await preview.click();
    const actual = await old.started;
    order.push({ event: "old-upstream-reply-fetched", at: Date.now() });
    expect(actual.status).toBe(200);
    const original = customerProjectionSchema.parse(actual.payload);
    expect(original.records.some(row => row.fields.some(field => field.value.state === "known" && field.value.value.type === "text" && field.value.value.value === "SYN-HANDLER-A"))).toBe(true);
    const completed = new Promise<void>(resolve => {
      const finish = (request: import("@playwright/test").Request) => { if (request !== actual.request) return; oldEnded = true; order.push({ event: "exact-old-request-ended", at: Date.now(), error: request.failure()?.errorText ?? "" }); page.off("requestfinished", finish); page.off("requestfailed", finish); resolve(); };
      page.on("requestfinished", finish); page.on("requestfailed", finish);
    });
    await page.getByLabel("Label", { exact: true }).fill("Newer authorized heading");
    const narrow = await grant(["BOS"]);
    order.push({ event: "narrow-grant-confirmed", at: Date.now() });
    expect(narrow.permissions).toEqual(before.permissions);
    const after = await schemaContext(page, fixture);
    expect(after.installation).toEqual(before.installation); expect(after.permissions).toEqual(before.permissions);
    expect(after.permissionRevision).toBe(narrow.version); expect(after.permissionRevision).toBeGreaterThan(before.permissionRevision!);
    await expect(page.getByLabel("Permission station scope", { exact: true })).toHaveValue("BOS");
    await expect(preview).toBeEnabled();
    await expect(publish).not.toHaveAttribute("aria-busy", "true");
    order.push({ event: "old-action-loading-settled-before-new-action", at: Date.now() });
    await expect(page.getByRole("table", { name: "Authorized draft values", exact: true })).toHaveCount(0);
    current = await holdSourceReply(page, `${fixture.root}/preview?namespace=controlled-schema`, info);
    oldEndedBeforeNewAction = oldEnded;
    order.push({ event: "new-current-action-click", at: Date.now() });
    await preview.click();
    const narrowedReply = await current.started;
    expect(narrowedReply.status).toBe(200);
    expect(customerProjectionSchema.parse(narrowedReply.payload).records).toEqual([]);
    await expect(publish).toHaveAttribute("aria-busy", "true"); await expect(preview).toBeDisabled();
    order.push({ event: "new-current-reply-held-and-loading", at: Date.now() });
    old.release(); await completed;
    order.push({ event: "old-released-and-ended-new-reply-still-held", at: Date.now() });
    await expect(publish).toHaveAttribute("aria-busy", "true"); await expect(preview).toBeDisabled();
    await expect(page.getByRole("table", { name: "Authorized draft values", exact: true })).toHaveCount(0);
  } finally { old.release(); current?.release(); }
  await info.attach("schema-current-action-order", { body: JSON.stringify({ oldEndedBeforeNewAction, oldActionLoadingSettledBeforeNewAction: true, order, interpretation: "The old action's public loading state settled before the current action. This proves stale-byte withdrawal and current pending regression; it does not claim a late old finally was exercised, even if the network completion notification arrived later." }), contentType: "application/json" });
  await expect(preview).toBeEnabled();
  const empty = page.getByRole("table", { name: "Authorized draft values", exact: true });
  await expect(empty.getByRole("row")).toHaveCount(1); await expect(empty).toContainText("Newer authorized heading");
  await expect(page.getByText("No authorized records appear in this draft preview.", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Label", { exact: true })).toHaveValue("Newer authorized heading");
  await expect(empty).not.toContainText("HANDLER-A");
  await grant(["JFK"]); await expect(page.getByLabel("Permission station scope", { exact: true })).toHaveValue("JFK");
  const priorSource = await schemaContext(page, fixture);
  const sourceHeld = await holdSourceReply(page, `${fixture.root}/preview?namespace=controlled-schema`, info);
  try {
    await preview.click(); const actual = await sourceHeld.started; expect(actual.status).toBe(200);
    expect(actual.raw).toContain("HANDLER-A");
    const inspection = await schemaProviderInspection(page);
    const providerLeg = inspection.records.find((record: { kind: string; externalId: string }) => record.kind === "flightLeg" && record.externalId === flight.externalId);
    expect(providerLeg).toBeTruthy();
    await schemaProviderControl(page, { record: { ...providerLeg, revision: providerLeg.revision + 1, attributes: { ...providerLeg.attributes, handlingContract: "SYN-HANDLER-NEW" } } });
    const candidateReply = await page.request.post(`${fixture.sourceRoot}/connections`, { headers: fixture.headers, data: { profileId: "browser-schema" } });
    expect(candidateReply.status()).toBe(201);
    const candidate = sourceConnectionSchema.parse(await candidateReply.json());
    expect((await page.request.post(`${fixture.sourceRoot}/connections/${candidate.id}/sync`, { headers: fixture.headers, data: {} })).status()).toBe(200);
    const comparisonReply = await page.request.get(`${fixture.sourceRoot}/connections/${candidate.id}/comparison`);
    expect(comparisonReply.status()).toBe(200);
    const review = sourceComparisonSchema.parse(await comparisonReply.json());
    const activationReply = await page.request.post(`${fixture.sourceRoot}/connections/${candidate.id}/activate`, { headers: fixture.headers, data: { capabilities: ["flight.read"], replace: true, reviewFingerprint: review.reviewFingerprint } });
    expect(activationReply.status()).toBe(200);
    const snapshot = sourceSnapshotSchema.parse((await activationReply.json()).snapshot);
    expect(snapshot.bindings.find(binding => binding.capability === "flight.read")?.connectionId).toBe(candidate.id);
    const latest = await schemaContext(page, fixture);
    expect(latest.installation).toEqual(priorSource.installation); expect(latest.sourceGeneration).toBeGreaterThan(priorSource.sourceGeneration!);
    await info.attach("schema-reviewed-source-owner-change", { body: JSON.stringify({ previousOwner: fixture.connection.id, currentOwner: candidate.id, review, snapshot, priorContext: priorSource, currentContext: latest }), contentType: "application/json" });
    await page.getByRole("button", { name: "Refresh fields", exact: true }).click();
    await expect(preview).toBeEnabled();
    await expect(publish).not.toHaveAttribute("aria-busy", "true");
    await expect(page.getByRole("table", { name: "Authorized draft values", exact: true })).toHaveCount(0);
    sourceHeld.release();
    await preview.click();
    await expect(page.getByRole("table", { name: "Authorized draft values", exact: true })).toContainText("HANDLER-NEW");
    await expect(page.getByRole("table", { name: "Authorized draft values", exact: true })).not.toContainText("HANDLER-A");
    await expect(page.getByLabel("Label", { exact: true })).toHaveValue("Newer authorized heading");
  } finally { sourceHeld.release(); }
  expect((await schemaRegistry(page, fixture, info)).activeRevision).toBe(0);
  await schemaGrants(page, fixture, info);
  const independent = await schemaProviderInspection(page);
  expect(independent.effects).toEqual([]); expect(independent.partyEffects).toEqual([]);
  await info.attach("schema-held-preview-no-provider-effects", { body: JSON.stringify(independent), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-schema-current-preview.png"), fullPage: true });
});

test("P11-07 Native configuration recovery keeps saved revoke intent and fences later versions across remount", async ({ page, browser }, info) => {
  const { schemaBundleSchema, schemaGrantRequestSchema, publishSchemaRequestSchema } = await import("@airline/contracts");
  const { namedSourceActor } = await import("./support/product-sources.js");
  const { administrationEmployee } = await import("../support/product-platform-fixture.js");
  const fixture = await nativeSchemaBrowserFixture(page);
  await page.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`);
  await expect(page.getByRole("heading", { name: "Add a customer field", exact: true })).toBeVisible();
  await chooseSchema(page, "Record type", "Flight leg");
  await chooseSchema(page, "Sharing", "This workspace only");
  await chooseSchema(page, "Field placement", "Record details");
  await page.getByRole("checkbox", { name: "Require this field to complete its local capture form", exact: true }).check();
  for (const type of ["Enum", "Measurement", "Reference"]) {
    const key = type.toLowerCase();
    await page.getByLabel("Stable field key", { exact: true }).fill(`recovery-${key}`);
    await page.getByLabel("Label", { exact: true }).fill(`Governed ${key}`);
    await page.getByRole("textbox", { name: "Meaning", exact: true }).fill(`Bounded synthetic ${key} information for this workspace.`);
    await chooseSchema(page, "Value type", type);
    if (type === "Enum") await page.getByLabel("Allowed codes", { exact: true }).fill("standard, priority");
    if (type === "Measurement") await page.getByLabel("Unit", { exact: true }).fill("kg");
    await page.getByRole("button", { name: "Publish customer field", exact: true }).click();
    await expect(page.getByRole("status")).toContainText(`Governed ${key} published`);
  }
  const governed = await schemaRegistry(page, fixture, info);
  expect(governed.activeRevision).toBe(3);
  expect(governed.bundle?.fields.map(field => field.type)).toEqual([
    { kind: "enum", values: ["standard", "priority"] },
    { kind: "measurement", precision: 18, scale: 6, unit: "kg", conversion: "none", rounding: "reject" },
    { kind: "reference", targetKinds: ["staffActor"], namespace: "tenant-staff", cardinality: "one", lifecycle: "unavailable-on-missing" },
  ]);
  expect(governed.bundle?.fields.every(field => field.localScope === "workspace" && field.applicability.workspaceIds.includes(fixture.workspace.id))).toBe(true);
  expect(governed.bundle?.forms.map(form => form.requiredFieldIds)).toEqual(governed.bundle?.fields.map(field => [field.fieldId]));
  expect(governed.bundle?.layouts.every(layout => layout.placement === "details")).toBe(true);

  const preview = page.getByRole("checkbox", { name: "Preview authorized schema data", exact: true });
  const read = page.getByRole("checkbox", { name: "Customer fields: read", exact: true });
  const ai = page.getByRole("checkbox", { name: "Customer fields: ai", exact: true });
  const save = page.getByRole("button", { name: "Save field permissions", exact: true });
  const originalGrant = { actorId: fixture.actorId, permissions: ["schema.preview", "customer.fields.read"], airlines: ["LAB"], stations: ["JFK"] };
  await preview.check(); await read.check(); await save.click(); await expect(save).toBeEnabled();
  expect(await schemaGrants(page, fixture, info)).toEqual([{ ...originalGrant, version: 1, revoked: 0 }]);
  await read.uncheck(); await ai.check();
  let deletes = 0, saves = 0, publications = 0;
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path === `${fixture.root}/grants/${fixture.actorId}` && request.method() === "DELETE") deletes++;
    if (path === `${fixture.root}/grants` && request.method() === "POST") saves++;
    if (path === `${fixture.root}/publish` && request.method() === "POST") publications++;
  });
  const revoked = await holdSourceReply(page, `${fixture.root}/grants/${fixture.actorId}?namespace=controlled-schema`, info, "drop");
  try {
    await page.getByRole("button", { name: "Revoke installation permissions", exact: true }).click();
    const actual = await revoked.started;
    expect(actual.request.method()).toBe("DELETE"); expect(actual.status).toBe(200); expect(actual.payload).toEqual({ status: "revoked" });
    await page.getByRole("checkbox", { name: "Customer fields: export", exact: true }).check();
    const saved = await schemaGrants(page, fixture, info);
    expect(saved).toEqual([{ ...originalGrant, version: 2, revoked: 1 }]);
    await info.attach("schema-revoked-original-versus-newer-draft", { body: JSON.stringify({ saved, originalGrant, newerDraft: ["schema.preview", "customer.fields.ai", "customer.fields.export"] }), contentType: "application/json" });
    revoked.release();
    await expect(save).not.toHaveAttribute("aria-busy", "true"); await expect(save).toBeDisabled();
    await expect(page.getByText("An original permission request is retained for controlled-schema. A changed draft cannot replace it.", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Read back original permissions", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("Original permission request confirmed by current installation readback");
    await expect(save).toBeEnabled(); await expect(preview).toBeChecked(); await expect(read).not.toBeChecked(); await expect(ai).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Customer fields: export", exact: true })).toBeChecked();
    await expect(page.getByRole("paragraph").filter({ hasText: "Current saved permissions:" })).toContainText("None");
    expect(deletes).toBe(1); expect(saves).toBe(0);
  } finally { revoked.release(); }
  await save.click(); await expect(save).toBeEnabled();
  const newerGrant = { actorId: fixture.actorId, permissions: ["schema.preview", "customer.fields.ai", "customer.fields.export"], airlines: ["LAB"], stations: ["JFK"] };
  expect(await schemaGrants(page, fixture, info)).toEqual([{ ...newerGrant, version: 3, revoked: 0 }]); expect(saves).toBe(1);

  const backup = await namedSourceActor(page, administrationEmployee);
  expect(backup.actorId).toBe(fixture.actorId);
  const otherDevice = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const laterGrant = await holdSourceReply(page, `${fixture.root}/grants?namespace=controlled-schema`, info, "drop");
  try {
    await page.getByRole("checkbox", { name: "Customer fields: export", exact: true }).uncheck(); await save.click();
    const actual = await laterGrant.started; expect(actual.status).toBe(201);
    const captured = schemaGrantRequestSchema.parse(actual.request.postDataJSON());
    expect(actual.payload).toMatchObject({ ...captured, version: 4, revoked: 0 });
    const replaced = await backup.client.post(`${fixture.root}/grants`, { headers: backup.headers, data: originalGrant });
    expect(replaced.status()).toBe(201); expect(await replaced.json()).toEqual({ ...originalGrant, version: 5, revoked: 0 });
    laterGrant.release(); await expect(save).not.toHaveAttribute("aria-busy", "true");
    await page.getByRole("button", { name: "Read back original permissions", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("The current grant does not confirm the captured permission request");
    await expect(save).toBeDisabled(); expect(saves).toBe(2);

    await chooseSchema(page, "Value type", "Text");
    await page.getByLabel("Stable field key", { exact: true }).fill("uncertain-release");
    await page.getByLabel("Label", { exact: true }).fill("Captured uncertain release");
    await page.getByRole("textbox", { name: "Meaning", exact: true }).fill("Stable synthetic meaning retained by an original publication.");
    const heldPublication = await holdSourceReply(page, `${fixture.root}/publish?namespace=controlled-schema`, info, "drop");
    try {
      await page.getByRole("button", { name: "Publish customer field", exact: true }).click();
      const actualPublication = await heldPublication.started; expect(actualPublication.status).toBe(201);
      const original = publishSchemaRequestSchema.parse(actualPublication.request.postDataJSON());
      expect(original.expectedActiveRevision).toBe(3); expect(original.bundle.revision).toBe(4);
      await page.getByLabel("Stable field key", { exact: true }).fill("newer-unsubmitted");
      await page.getByLabel("Label", { exact: true }).fill("Newer unsubmitted definition");
      const last = original.bundle.fields.at(-1)!;
      const later = schemaBundleSchema.parse({ ...original.bundle, bundleId: "independent-later-release", revision: 5, fields: [...original.bundle.fields, { ...last, fieldId: `custom.${fixture.tenant.id}.flightLeg.independent-later`, label: "Independent later definition" }] });
      const replacedPublication = await backup.client.post(`${fixture.root}/publish`, { headers: backup.headers, data: { expectedActiveRevision: 4, bundle: later } });
      expect(replacedPublication.status()).toBe(201);
      heldPublication.release();
      const publish = page.getByRole("button", { name: "Publish customer field", exact: true });
      await expect(publish).not.toHaveAttribute("aria-busy", "true"); await expect(publish).toBeDisabled();
      await page.getByRole("button", { name: "Read back original publication", exact: true }).click();
      await expect(page.getByRole("alert")).toContainText("The current release does not confirm the captured publication");
      await expect(page.getByLabel("Label", { exact: true })).toHaveValue("Newer unsubmitted definition");
      expect(publications).toBe(1); expect((await schemaRegistry(page, fixture, info)).bundle).toEqual(later);
      await info.attach("schema-later-versions-retain-originals", { body: JSON.stringify({ permissionOriginal: captured, expectedGrantVersion: 4, currentGrantVersion: 5, publicationOriginal: original, currentRelease: later, saves, publications, deletes }), contentType: "application/json" });
    } finally { heldPublication.release(); }

    await page.getByRole("link", { name: "Sources", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Sources", level: 1, exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Customer fields", exact: true }).click();
    await expect(page.getByRole("button", { name: "Read back original permissions", exact: true })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Read back original publication", exact: true })).toBeEnabled();
    await expect(save).toBeDisabled(); await expect(page.getByRole("button", { name: "Publish customer field", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Read back original permissions", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("The current grant does not confirm the captured permission request");
    await page.getByRole("button", { name: "Read back original publication", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("The current release does not confirm the captured publication");
    expect(saves).toBe(2); expect(publications).toBe(1); expect(deletes).toBe(1);
    const retained = await page.evaluate(() => {
      const key = Object.keys(sessionStorage).find(key => key.startsWith("schema-grant-original:"));
      if (!key) throw Error("The real lost permission request was not retained for this owner.");
      const raw = sessionStorage.getItem(key);
      if (!raw) throw Error("The retained permission request was empty.");
      return { key, raw, original: JSON.parse(raw) };
    });
    expect(retained.original).toMatchObject({ namespace: "controlled-schema", phase: "grant", expectedVersion: 4, input: captured });
    await info.attach("schema-real-original-before-unreadable-remount", { body: JSON.stringify(retained), contentType: "application/json" });
    await page.evaluate(key => sessionStorage.setItem(key, "{ unreadable original permission request"), retained.key);
    await page.getByRole("link", { name: "Sources", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Sources", level: 1, exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Customer fields", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Installation permissions", exact: true })).toBeVisible();
    await expect(save).toBeDisabled();
    await expect(page.getByRole("button", { name: "Revoke installation permissions", exact: true })).toBeDisabled();
    expect(await page.evaluate(key => sessionStorage.getItem(key), retained.key)).toBe("{ unreadable original permission request");
    expect(await schemaGrants(page, fixture, info)).toEqual([{ ...originalGrant, version: 5, revoked: 0 }]);
    expect(saves).toBe(2); expect(publications).toBe(1); expect(deletes).toBe(1);
    const fresh = await otherDevice.newPage(); await fresh.goto("/app/");
    await fresh.getByRole("textbox", { name: "Username", exact: true }).fill(administrationEmployee.username);
    await fresh.getByLabel("Password", { exact: true }).fill(administrationEmployee.password);
    await fresh.getByRole("button", { name: "Sign in", exact: true }).click(); await expect(fresh.getByText(administrationEmployee.name, { exact: true })).toBeVisible();
    await fresh.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`);
    await expect(fresh.getByRole("heading", { name: "Published definitions", exact: true })).toBeVisible();
    await expect(fresh.getByRole("button", { name: "Read back original permissions", exact: true })).toHaveCount(0);
    await expect(fresh.getByRole("button", { name: "Read back original publication", exact: true })).toHaveCount(0);
    await expect(fresh.getByRole("button", { name: "Save field permissions", exact: true })).toBeEnabled();
    await expect(fresh.getByRole("table", { name: "Published customer definitions", exact: true })).toContainText("Independent later definition");
    const independent = await schemaProviderInspection(page); expect(independent.effects).toEqual([]); expect(independent.partyEffects).toEqual([]);
    await info.attach("schema-remount-owner-no-provider-effects", { body: JSON.stringify(independent), contentType: "application/json" });
    await page.screenshot({ path: info.outputPath("native-schema-original-remount.png"), fullPage: true });
  } finally { laterGrant.release(); await backup.client.dispose(); await otherDevice.close(); }
});
test("P11-08 Native current metadata duty field rights and Fields rollout withdraw held private results", async ({ page, browser }, info) => {
  const { productBootstrapSchema } = await import("@airline/contracts");
  const { readFile, writeFile } = await import("node:fs/promises");
  const { namedSourceActor } = await import("./support/product-sources.js");
  const { emptyEmployee } = await import("../support/product-platform-fixture.js");
  const fixture = await nativeSchemaBrowserFixture(page);
  const provider = await schemaProviderInspection(page);
  const flight = provider.records.find((record: { kind: string; deleted?: boolean }) => record.kind === "flightLeg" && !record.deleted);
  expect(flight).toBeDefined();
  await schemaProviderControl(page, { record: { ...flight, revision: flight.revision + 1, attributes: { ...flight.attributes, handlingContract: "SYN-HANDLER-A" } } });
  expect((await page.request.post(`${fixture.sourceRoot}/connections/${fixture.connection.id}/sync`, { headers: fixture.headers, data: {} })).status()).toBe(200);
  await page.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`);
  await expect(page.getByRole("heading", { name: "Add a customer field", exact: true })).toBeVisible();
  await chooseSchema(page, "Record type", "Flight leg");
  await chooseSchema(page, "Value type", "Text");
  await chooseSchema(page, "Owner", "Provider observation");
  await page.getByLabel("Provider attribute", { exact: true }).fill("handlingContract");
  await page.getByLabel("Stable field key", { exact: true }).fill("authority-handling");
  await page.getByLabel("Label", { exact: true }).fill("Protected governed handling");
  await page.getByRole("textbox", { name: "Meaning", exact: true }).fill("Synthetic provider handling information with explicit current field authority.");
  await page.getByRole("button", { name: "Publish customer field", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Protected governed handling published");
  const target = await namedSourceActor(page, emptyEmployee);
  const administrationRoot = "/api/v1/app/operations/platform";
  expect((await page.request.post(`${administrationRoot}/tenants/${fixture.tenant.id}/memberships`, { headers: fixture.headers, data: { actorId: target.actorId, role: "member" } })).status()).toBe(201);
  const workspaceGrant = { actorId: target.actorId, role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] };
  const fieldGrant = { actorId: target.actorId, permissions: ["schema.preview", "customer.fields.read"], airlines: ["LAB"], stations: ["JFK"] };
  expect((await page.request.post(`${fixture.sourceRoot}/grants`, { headers: fixture.headers, data: workspaceGrant })).status()).toBe(201);
  expect((await page.request.post(`${fixture.root}/grants`, { headers: fixture.headers, data: fieldGrant })).status()).toBe(201);
  const memberBrowser = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const member = await memberBrowser.newPage();
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  try {
    await member.goto("/app/");
    await member.getByRole("textbox", { name: "Username", exact: true }).fill(emptyEmployee.username);
    await member.getByLabel("Password", { exact: true }).fill(emptyEmployee.password);
    await member.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(member.getByText(emptyEmployee.name, { exact: true })).toBeVisible();
    const bootstrap = productBootstrapSchema.parse(await (await member.request.get("/api/v1/app/bootstrap")).json());
    expect(bootstrap.identity.actorId).toBe(target.actorId);
    expect(bootstrap.tenants.find(tenant => tenant.id === fixture.tenant.id)?.role).toBe("member");
    const memberHeaders = { Origin: new URL(member.url()).origin, "X-CSRF-Token": bootstrap.csrfToken };
    await member.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`);
    await expect(member.getByRole("heading", { name: "Published definitions", exact: true })).toBeVisible();
    const baseline = await schemaContext(member, fixture);
    expect(baseline.canAdmin).toBe(true); expect(baseline.canOperate).toBe(false);
    expect(baseline.permissions).toEqual(fieldGrant.permissions);
    expect(baseline.activeRevision).toBe(1);
    const observed: unknown[] = [];
    for (const endpoint of ["registry", "grants"]) {
      const held = await holdSourceReply(member, `${fixture.root}/${endpoint}?namespace=controlled-schema`, info);
      try {
        await member.getByRole("button", { name: "Refresh fields", exact: true }).click();
        const original = await held.started;
        expect(original.status).toBe(200); expect(original.request.method()).toBe("GET");
        if (endpoint === "registry") expect(original.payload).toMatchObject({ activeRevision: 1, bundle: { fields: [{ label: "Protected governed handling" }] } });
        else expect(original.payload).toEqual({ grants: [{ ...fieldGrant, version: 1, revoked: 0 }] });
        expect((await page.request.post(`${fixture.sourceRoot}/grants`, { headers: fixture.headers, data: { ...workspaceGrant, role: "observer" } })).status()).toBe(201);
        const current = await schemaContext(member, fixture);
        expect(current.canAdmin).toBe(false); expect(current.canOperate).toBe(false);
        expect(current.permissions).toEqual(fieldGrant.permissions);
        expect(current.installation).toEqual(baseline.installation);
        expect((await member.request.get(`${fixture.root}/registry`)).status()).toBe(403);
        expect((await member.request.get(`${fixture.root}/grants`)).status()).toBe(403);
        await expect(member.getByText("Read-only field access", { exact: true })).toBeVisible();
        await expect(member.getByRole("heading", { name: "Add a customer field", exact: true })).toHaveCount(0);
        await expect(member.getByRole("heading", { name: "Installation permissions", exact: true })).toHaveCount(0);
        await expect(member.getByRole("table", { name: "Published customer definitions", exact: true })).toHaveCount(0);
        held.release();
        const returned = await original.request.response(); if (returned) await returned.finished();
        await expect(member.getByRole("heading", { name: "Add a customer field", exact: true })).toHaveCount(0);
        await expect(member.getByRole("table", { name: "Published customer definitions", exact: true })).toHaveCount(0);
        observed.push({ endpoint, captured: original.payload, current, returnedStatus: returned?.status() ?? null, failure: original.request.failure() });
        await member.screenshot({ path: info.outputPath(`native-schema-${endpoint}-duty-withdrawal.png`), fullPage: true });
      } finally { held.release(); }
      expect((await page.request.post(`${fixture.sourceRoot}/grants`, { headers: fixture.headers, data: workspaceGrant })).status()).toBe(201);
      await expect(member.getByRole("heading", { name: "Add a customer field", exact: true })).toBeVisible();
      expect((await schemaContext(member, fixture)).canAdmin).toBe(true);
    }
    await chooseSchema(member, "Record type", "Flight leg");
    await chooseSchema(member, "Value type", "Text");
    await chooseSchema(member, "Owner", "Provider observation");
    await member.getByLabel("Provider attribute", { exact: true }).fill("handlingContract");
    await member.getByLabel("Stable field key", { exact: true }).fill("current-preview");
    await member.getByLabel("Label", { exact: true }).fill("Neutral current preview definition");
    await member.getByRole("textbox", { name: "Meaning", exact: true }).fill("A neutral synthetic definition whose data requires separate field permission.");
    const preview = member.getByRole("button", { name: "Preview customer field", exact: true });
    const publish = member.getByRole("button", { name: "Publish customer field", exact: true });
    const table = member.getByRole("table", { name: "Authorized draft values", exact: true });
    const revoked = await holdSourceReply(member, `${fixture.root}/preview?namespace=controlled-schema`, info);
    try {
      await preview.click(); const original = await revoked.started;
      expect(original.status).toBe(200);
      expect(customerProjectionSchema.parse(original.payload).records.some(row => row.fields.some(field => field.value.state === "known" && JSON.stringify(field.value).includes("SYN-HANDLER-A")))).toBe(true);
      expect((await page.request.delete(`${fixture.root}/grants/${target.actorId}`, { headers: fixture.headers })).status()).toBe(200);
      const current = await schemaContext(member, fixture);
      expect(current.canAdmin).toBe(true); expect(current.permissions).toEqual([]);
      expect(current.permissionRevision).not.toBe(baseline.permissionRevision);
      const denied = await member.request.post(`${fixture.root}/preview`, { headers: memberHeaders, data: original.request.postDataJSON() });
      expect(denied.status()).toBe(403);
      await expect(preview).toBeDisabled();
      await expect(publish).not.toHaveAttribute("aria-busy", "true");
      revoked.release(); const returned = await original.request.response(); if (returned) await returned.finished();
      await expect(table).toHaveCount(0); await expect(member.getByText("SYN-HANDLER-A", { exact: true })).toHaveCount(0);
      await expect(member.getByLabel("Label", { exact: true })).toHaveValue("Neutral current preview definition");
      await member.getByLabel("Label", { exact: true }).fill("Newer neutral field intent");
      await member.getByRole("button", { name: "Refresh fields", exact: true }).click();
      await expect(member.getByLabel("Label", { exact: true })).toHaveValue("Newer neutral field intent");
      await expect(preview).toBeDisabled();
      observed.push({ endpoint: "preview", captured: original.payload, current, deniedStatus: denied.status(), returnedStatus: returned?.status() ?? null, failure: original.request.failure() });
    } finally { revoked.release(); }
    expect((await page.request.post(`${fixture.root}/grants`, { headers: fixture.headers, data: fieldGrant })).status()).toBe(201);
    await expect(preview).toBeEnabled();
    const withdrawal = await holdSourceReply(member, `${fixture.root}/preview?namespace=controlled-schema`, info);
    try {
      await preview.click(); const original = await withdrawal.started;
      expect(original.status).toBe(200);
      await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, customerFields: { ...configuration.customerFields, enabled: false } }));
      await member.getByRole("button", { name: "Refresh access", exact: true }).click();
      await expect(member.getByText("Application unavailable", { exact: true })).toBeVisible();
      await expect(member.getByRole("heading", { name: "Customer fields", level: 1, exact: true })).toHaveCount(0);
      expect((await member.request.get(`${fixture.root}/context`)).status()).toBe(404);
      withdrawal.release(); const returned = await original.request.response(); if (returned) await returned.finished();
      await expect(table).toHaveCount(0); await expect(member.getByText("SYN-HANDLER-A", { exact: true })).toHaveCount(0);
      observed.push({ endpoint: "preview-rollout", captured: original.payload, returnedStatus: returned?.status() ?? null, failure: original.request.failure() });
    } finally { withdrawal.release(); }
    await writeFile(fixture.configurationPath, JSON.stringify(configuration));
    await member.getByRole("button", { name: "Refresh access", exact: true }).click();
    await member.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`);
    await expect(member.getByRole("heading", { name: "Published definitions", exact: true })).toBeVisible();
    const restored = await schemaContext(member, fixture);
    expect(restored.installation).toEqual(baseline.installation); expect(restored.activeRevision).toBe(1);
    expect(restored.canAdmin).toBe(true); expect(restored.canOperate).toBe(false); expect(restored.permissions).toEqual(fieldGrant.permissions);
    const independent = await schemaProviderInspection(page); expect(independent.effects).toEqual([]); expect(independent.partyEffects).toEqual([]);
    await info.attach("schema-current-authority-and-rollout", { body: JSON.stringify({ actorId: target.actorId, tenantRole: "member", baseline, observed, restored, independent }), contentType: "application/json" });
    await member.screenshot({ path: info.outputPath("native-schema-current-authority-restored.png"), fullPage: true });
  } finally { await writeFile(fixture.configurationPath, JSON.stringify(configuration)); await target.client.dispose(); await memberBrowser.close(); }
});
