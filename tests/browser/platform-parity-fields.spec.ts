import { test, expect } from "@playwright/test";
import { customerProjectionSchema, partyReceiptSchema, partyRequestSchema, schemaBundleSchema, type PartyRequest } from "@airline/contracts";
import { chooseSchema, nativeSchemaBrowserFixture, schemaProviderInspection } from "./support/product-customer-schema.js";

test("P22-05 Native Fields completes three approved check-ins and three approved boardings with the exact independent provider effects", async ({ page }, info) => {
  info.annotations.push({ type: "baseline-story", description: "browser:customer-schema.spec.ts:4:single" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeSchemaBrowserFixture(page);
  const rights = ["customer.parity.read", "customer.parity.write"];
  for (const id of rights) expect((await page.request.post(`${fixture.root}/registry`, { headers: fixture.headers, data: { id, label: id } })).status()).toBe(201);
  const namespace = `custom.${fixture.tenant.id}`, fieldId = `${namespace}.passengerLeg.assistance`;
  const bundle = schemaBundleSchema.parse({ contractVersion: 1, tenantId: fixture.tenant.id, bundleId: "healthy-party-local-capture", revision: 1,
    fields: [{ fieldId, namespace, tenantId: fixture.tenant.id, entityKind: "passengerLeg", definitionRevision: 1, label: "Local assistance acknowledgement", meaning: "Synthetic local information only", owner: "local", localScope: "tenant", type: { kind: "boolean" }, nullable: true,
      applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: [rights[0]!], write: [rights[1]!], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" }],
    forms: [{ formId: "local-assistance", entityKind: "passengerLeg", label: "Local assistance", fieldIds: [fieldId], requiredFieldIds: [fieldId] }], layouts: [], packs: [], mappings: [] });
  expect((await page.request.post(`${fixture.root}/publish`, { headers: fixture.headers, data: { expectedActiveRevision: 0, bundle } })).status()).toBe(201);
  expect((await page.request.post(`${fixture.sourceRoot}/grants`, { headers: fixture.headers, data: { actorId: fixture.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read", "passenger.read", "reservation.read", "entitlement.read", "acceptance.read", "boarding.read", "acceptance.checkIn", "boarding.board", "operation.lookup"] } })).status()).toBe(201);
  expect((await page.request.post(`${fixture.root}/grants`, { headers: fixture.headers, data: { actorId: fixture.actorId, permissions: ["schema.preview", "source.actions.approve", ...rights], airlines: ["LAB"], stations: ["JFK"] } })).status()).toBe(201);
  async function query() {
    const reply = await page.request.post(`${fixture.root}/query?namespace=${encodeURIComponent(fixture.connection.namespace)}`, { headers: fixture.headers, data: { contractVersion: 1, kind: "passengerLeg", fields: { required: [fieldId], optional: [] }, filters: [], sorts: [], limit: 25, reader: { versions: [1], features: [] } } });
    expect(reply.status()).toBe(200); return customerProjectionSchema.parse(await reply.json());
  }
  const initial = await query(); expect(initial.records).toHaveLength(3);
  expect(initial.forms).toEqual(bundle.forms); expect(initial.records.map(row => row.fields.find(field => field.fieldId === fieldId)!.value)).toEqual([{ state: "unset" }, { state: "unset" }, { state: "unset" }]);
  expect((await schemaProviderInspection(page)).partyEffects).toEqual([]);
  const requests: PartyRequest[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === fixture.sourceRoot + "/party-operations") requests.push(partyRequestSchema.parse(request.postDataJSON())); });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/customer-fields`);
  await chooseSchema(page, "Operational source installation", "controlled-schema · controlled");
  await page.getByRole("combobox", { name: "Operational record type", exact: true }).click();
  const recordChoices = await page.getByRole("option").allTextContents();
  expect([...recordChoices].sort()).toEqual(["Passenger leg", "Flight leg", "Passenger", "Reservation", "Reservation membership", "Itinerary segment", "Entitlement", "Acceptance", "Boarding", "Seat", "Document", "Bag", "Loading", "Closeout", "Output", "Codeshare"].sort());
  await page.keyboard.press("Escape");
  await chooseSchema(page, "Operational record type", "Passenger leg");
  const records = page.getByRole("region", { name: "Operational records", exact: true });
  const originals: ReturnType<typeof partyReceiptSchema.parse>[] = [];
  for (const action of ["checkIn", "board"] as const) {
    await records.getByRole("button", { name: action === "checkIn" ? "Approve check-in" : "Approve boarding", exact: true }).click();
    await expect.poll(async () => (await query()).records.every(row => row.actions?.some(value => value.action === action && value.available))).toBe(true);
    const before = await query();
    const refreshed = page.waitForResponse(reply => new URL(reply.url()).pathname === fixture.root + "/query" && reply.request().method() === "POST");
    await records.getByRole("button", { name: "Refresh records", exact: true }).click(); expect((await refreshed).status()).toBe(200);
    for (const row of before.records) { const box = records.getByRole("checkbox", { name: `Select passenger leg ${row.record.id}`, exact: true }); if (!(await box.isChecked())) await box.check(); }
    await records.getByRole("button", { name: action === "checkIn" ? "Check in selected" : "Board selected", exact: true }).click();
    await expect.poll(() => requests.length).toBe(action === "checkIn" ? 1 : 2);
    const submitted = requests.at(-1)!;
    expect(submitted.action).toBe(action);
    expect([...submitted.items].sort((a, b) => a.itemId.localeCompare(b.itemId))).toEqual(before.records.map(({ record }) => ({ itemId: record.id, passengerLegId: record.id, expectedRevision: record.revision, input: action === "checkIn" ? {} : { operatingLegId: record.relationships.operatingLegId!.id } })).sort((a, b) => a.itemId.localeCompare(b.itemId)));
    const panel = page.getByRole("region", { name: "Passenger request", exact: true });
    await panel.getByRole("button", { name: "Recover request", exact: true }).click();
    await expect(panel).toContainText(`${action === "checkIn" ? "Check-in" : "Boarding"} · finished · confirmed`);
    const reply = await page.request.get(`${fixture.sourceRoot}/party-operations/${submitted.operationId}`); expect(reply.status()).toBe(200);
    const receipt = partyReceiptSchema.parse(await reply.json()); expect(receipt.items).toHaveLength(3); expect(receipt.items.every(item => item.status === "confirmed")).toBe(true); originals.push(receipt);
    const observed = await page.request.get(`${fixture.sourceRoot}/party-operations/${submitted.operationId}/original`); expect(observed.status()).toBe(200); expect((await observed.json()).request).toEqual(submitted);
  }
  const finalProjection = await query();
  expect(finalProjection.records.map(row => row.fields.find(field => field.fieldId === fieldId)!.value)).toEqual([{ state: "unset" }, { state: "unset" }, { state: "unset" }]);
  expect(finalProjection.records.map(row => row.contributionRevisions)).toEqual([{ tenant: 0, workspace: 0 }, { tenant: 0, workspace: 0 }, { tenant: 0, workspace: 0 }]);
  const provider = await schemaProviderInspection(page);
  expect(provider.effects).toEqual([]); expect(provider.partyEffects.map((effect: { action: string }) => effect.action).sort()).toEqual(["board", "board", "board", "checkIn", "checkIn", "checkIn"]);
  expect(provider.partyOperations).toHaveLength(2); expect(requests).toHaveLength(2);
  for (const receipt of originals) {
    const key = receipt.groups[0]!.externalKey, effects = provider.partyEffects.filter((effect: { operationId: string }) => effect.operationId === key);
    expect(effects).toHaveLength(3); expect(effects.map((effect: { itemId: string }) => effect.itemId).sort()).toEqual(receipt.items.map(item => item.itemId).sort());
    expect(provider.partyOperations.filter((operation: { request: { operationId: string } }) => operation.request.operationId === key)).toHaveLength(1);
  }
  await page.setViewportSize({ width: 780, height: 900 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await info.attach("native-healthy-party-six-independent-effects", { body: JSON.stringify({ workspaceId: fixture.workspace.id, installation: fixture.connection.namespace, recordChoices, requests, originals, provider, requiredLocalForm: bundle.forms, unchangedLocalCapture: finalProjection.records.map(row => ({ id: row.record.id, fields: row.fields, contributionRevisions: row.contributionRevisions })) }), contentType: "application/json" });
});
