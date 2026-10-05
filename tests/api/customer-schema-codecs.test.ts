import assert from "node:assert/strict";
import test from "node:test";
import { canonicalRecordSchema, fieldDefinitionSchema, validateFieldValue, partyRequestSchema, partyReceiptSchema, schemaBundleSchema, localEditRequestSchema, toCanonicalRecord, customerQuerySchema, customerProjectionSchema, customerFieldCatalogSchema, fieldMappingSchema } from "../../packages/contracts/src/customer-schema.ts";

test("canonical passenger identity does not acquire a name, adult type or reservation", () => {
  const passenger = canonicalRecordSchema.parse({
    contractVersion: 1, id: "person-1", kind: "passenger", tenantId: "tenant-a",
    namespace: "host-a", scope: { airline: "LAB", station: "JFK" }, revision: 1,
    data: {}, relationships: {},
  });
  assert.deepEqual(passenger.data, {});
  assert.equal(canonicalRecordSchema.safeParse({ ...passenger, data: { type: "adult" } }).success, false);
  assert.equal(canonicalRecordSchema.safeParse({ ...passenger, kind: "newCustomerObject" }).success, false);
});

test("source projection normalizes an explicit instant without inventing absent source metadata", () => {
  const record = toCanonicalRecord({ id: "person-1", externalId: "p1", kind: "passenger", airline: "LAB", station: "JFK", data: { passengerType: "child" }, provenance: { connectionId: "connection-a", namespace: "host-a", configurationVersion: 1, mappingVersion: 1, sourceRevision: 5, sourceObservedAt: "2026-10-05T12:00:00Z", ingestedAt: "2026-10-05T12:00:01Z" } }, "tenant-a");
  assert.deepEqual(record.data, { passengerType: "child" });
  assert.equal(record.provenance?.observedAt, "2026-10-05T12:00:00.000Z");
  assert.equal(record.provenance?.policyVersion, undefined);
  assert.equal(record.provenance?.sourceCheckpoint, undefined);
});

test("publication and local edits reject injected operational gates and ambiguous duplicate changes", () => {
  const bundle = { contractVersion: 1, bundleId: "bundle-a", tenantId: "tenant-a", revision: 1, fields: [], forms: [], layouts: [], packs: [], mappings: [] };
  assert.equal(schemaBundleSchema.safeParse(bundle).success, true);
  assert.equal(schemaBundleSchema.safeParse({ ...bundle, actionGates: [{ action: "board", requiredField: "note" }] }).success, false);
  const edit = { operationId: "225db0aa-96c8-482d-8878-8101b0e79d40", entity: { tenantId: "tenant-a", namespace: "host-a", kind: "passengerLeg", id: "leg-a" }, scope: { tenantId: "tenant-a", installationId: "install-a", environment: "sandbox" }, schemaRevision: 1, expectedContributionRevision: 0, changes: [{ fieldId: "custom.tenant-a.note", definitionRevision: 1, op: "unset" }] };
  assert.equal(localEditRequestSchema.safeParse(edit).success, true);
  assert.equal(localEditRequestSchema.safeParse({ ...edit, changes: [edit.changes[0], edit.changes[0]] }).success, false);
  assert.equal(localEditRequestSchema.safeParse({ ...edit, scope: { ...edit.scope, runId: "demo-run" } }).success, false);
});

test("named forms and layouts cannot reuse identities or repeat required fields", () => {
  const field = fieldDefinitionSchema.parse({ fieldId: "custom.tenant-a.note", namespace: "custom.tenant-a", tenantId: "tenant-a", entityKind: "passengerLeg", definitionRevision: 1, label: "Note", meaning: "Local note", owner: "local", localScope: "tenant", type: { kind: "text", minLength: 0, maxLength: 100 }, nullable: false, applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: ["note.read"], write: ["note.write"], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" });
  const form = { formId: "capture", entityKind: field.entityKind, label: "Capture", fieldIds: [field.fieldId], requiredFieldIds: [field.fieldId] };
  const layout = { layoutId: "details", entityKind: field.entityKind, label: "Details", fieldIds: [field.fieldId], placement: "details" };
  const bundle = { contractVersion: 1, bundleId: "bundle-a", tenantId: field.tenantId, revision: 1, fields: [field], forms: [form], layouts: [layout], packs: [], mappings: [] };
  assert.equal(schemaBundleSchema.safeParse(bundle).success, true);
  assert.equal(schemaBundleSchema.safeParse({ ...bundle, forms: [{ ...form, requiredFieldIds: [] }, form] }).success, false, "An optional duplicate must not shadow a required capture form.");
  assert.equal(schemaBundleSchema.safeParse({ ...bundle, layouts: [layout, { ...layout, label: "Other layout" }] }).success, false);
  assert.equal(schemaBundleSchema.safeParse({ ...bundle, forms: [{ ...form, requiredFieldIds: [field.fieldId, field.fieldId] }] }).success, false);
});

test("field discovery rejects values, duplicate metadata and hidden presentation references", () => {
  const field = fieldDefinitionSchema.parse({ fieldId: "custom.tenant-a.note", namespace: "custom.tenant-a", tenantId: "tenant-a", entityKind: "flightLeg", definitionRevision: 1, label: "Note", meaning: "Local note", owner: "local", localScope: "tenant", type: { kind: "text", minLength: 0, maxLength: 100 }, nullable: false, applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: ["note.read"], write: ["note.write"], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" });
  const layout = { layoutId: "details", entityKind: "flightLeg", label: "Details", fieldIds: [field.fieldId], placement: "details" };
  const form = { formId: "capture", entityKind: "flightLeg", label: "Capture", fieldIds: [field.fieldId], requiredFieldIds: [field.fieldId] };
  const catalog = { contractVersion: 1, schemaRevision: 1, generation: 1, viewId: "authorized-view", fields: [field], layouts: [layout], forms: [form], unavailableForms: [] };
  assert.equal(customerFieldCatalogSchema.safeParse(catalog).success, true);
  assert.equal(customerFieldCatalogSchema.safeParse({ ...catalog, records: [] }).success, false);
  assert.equal(customerFieldCatalogSchema.safeParse({ ...catalog, fields: [field, field] }).success, false);
  assert.equal(customerFieldCatalogSchema.safeParse({ ...catalog, forms: [form, form] }).success, false);
  assert.equal(customerFieldCatalogSchema.safeParse({ ...catalog, layouts: [layout, layout] }).success, false);
  assert.equal(customerFieldCatalogSchema.safeParse({ ...catalog, layouts: [{ ...layout, fieldIds: ["custom.tenant-a.hidden"] }] }).success, false);
  assert.equal(customerFieldCatalogSchema.safeParse({ ...catalog, forms: [{ ...form, entityKind: "passengerLeg" }] }).success, false);
  assert.equal(customerFieldCatalogSchema.safeParse({ ...catalog, unavailableForms: [{ formId: form.formId, entityKind: "flightLeg", label: "Capture", code: "CAPTURE_UNAVAILABLE" }] }).success, false);
  const projection = { ...catalog, sourceGeneration: 1, cursor: "authorized-cursor", coverage: { state: "partial" }, nextCursor: null, records: [] };
  assert.equal(customerProjectionSchema.safeParse(projection).success, true);
  assert.equal(customerProjectionSchema.safeParse({ ...projection, forms: [form, form] }).success, false);
});

test("party commands pin unique items and cannot report finished while an item is unknown", () => {
  const request = partyRequestSchema.parse({ contractVersion: 1, operationId: "225db0aa-96c8-482d-8878-8101b0e79d40", action: "board", items: [{ itemId: "item-a", passengerLegId: "leg-a", expectedRevision: 1, input: { operatingLegId: "flight-a" } }] });
  assert.equal(partyRequestSchema.safeParse({ ...request, items: [request.items[0], request.items[0]] }).success, false);
  assert.equal(partyRequestSchema.safeParse({ ...request, action: "board", items: [{ ...request.items[0], input: {} }] }).success, false);
  const receipt = { operationId: request.operationId, action: "board", createdAt: "2026-10-05T12:00:00.000Z", updatedAt: "2026-10-05T12:00:00.000Z", progress: "active", resolution: "unresolved", outcome: "pending", items: [{ itemId: "item-a", passengerLegId: "leg-a", status: "unknown", recoveryEligible: true }], groups: [] };
  assert.equal(partyReceiptSchema.safeParse(receipt).success, true);
  assert.equal(partyReceiptSchema.safeParse({ ...receipt, progress: "finished", resolution: "resolved", outcome: "confirmed" }).success, false);
});

test("authorized local values retain false, zero and empty text while null and unset stay distinct", () => {
  const definition = fieldDefinitionSchema.parse({ fieldId: "custom.tenant-a.passengerLeg.note", namespace: "custom.tenant-a", tenantId: "tenant-a", entityKind: "passengerLeg", definitionRevision: 1, label: "Note", meaning: "Local note", owner: "local", localScope: "tenant", type: { kind: "text", minLength: 0, maxLength: 100 }, nullable: true, applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: ["note.read"], write: ["note.write"], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" });
  assert.deepEqual(validateFieldValue(definition, { state: "known", value: { type: "text", value: "" } }), { state: "known", value: { type: "text", value: "" } });
  assert.deepEqual(validateFieldValue(definition, { state: "null" }), { state: "null" });
  assert.deepEqual(validateFieldValue(definition, { state: "unset" }), { state: "unset" });
  assert.throws(() => validateFieldValue({ ...definition, nullable: false }, { state: "null" }));
  assert.throws(() => validateFieldValue(definition, { state: "known", value: { type: "boolean", value: false } }));
  assert.deepEqual(validateFieldValue({ ...definition, type: { kind: "boolean" } }, { state: "known", value: { type: "boolean", value: false } }), { state: "known", value: { type: "boolean", value: false } });
  assert.deepEqual(validateFieldValue({ ...definition, type: { kind: "integer", minimum: 0, maximum: 10 } }, { state: "known", value: { type: "integer", value: 0 } }), { state: "known", value: { type: "integer", value: 0 } });
  assert.throws(() => validateFieldValue({ ...definition, owner: "provider", localScope: undefined }, { state: "unset" }));
});

test("field identities and reference targets cannot collide through labels or cross tenant references", () => {
  const definition = fieldDefinitionSchema.parse({ fieldId: "custom.tenant-a.assistanceOwner", namespace: "custom.tenant-a", tenantId: "tenant-a", entityKind: "passengerLeg", definitionRevision: 1, label: "Assigned to", meaning: "Local assistance owner", owner: "local", localScope: "tenant", type: { kind: "reference", targetKinds: ["staffActor"], namespace: "tenant-staff", cardinality: "one", lifecycle: "unavailable-on-missing" }, nullable: false, applicability: { airlines: [], stations: [], workspaceIds: [] }, permissions: { read: ["staff.read"], write: ["staff.assign"], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" });
  assert.throws(() => fieldDefinitionSchema.parse({ ...definition, fieldId: "standard.assistanceOwner" }));
  const value = { state: "known", value: { type: "reference", value: { tenantId: "tenant-a", namespace: "tenant-staff", kind: "staffActor", id: "actor-a" } } };
  assert.deepEqual(validateFieldValue(definition, value), value);
  assert.throws(() => validateFieldValue(definition, { ...value, value: { ...value.value, value: { ...value.value.value, tenantId: "tenant-b" } } }));
  assert.throws(() => validateFieldValue(definition, { ...value, value: { ...value.value, value: { ...value.value.value, namespace: "provider-host" } } }));
});

test("query masks and cursor byte limits reject ambiguous or oversized reads", () => {
  const query = { contractVersion: 1, kind: "passengerLeg", fields: { required: ["core.identity"], optional: [] }, filters: [], sorts: [], limit: 100, reader: { versions: [1], features: [] } };
  assert.equal(customerQuerySchema.safeParse(query).success, true);
  assert.equal(customerQuerySchema.safeParse({ ...query, reader: { versions: [2], features: ["future-required-feature"] } }).success, true, "Negotiation reaches the server, which returns an upgrade-required result.");
  assert.equal(customerQuerySchema.safeParse({ ...query, fields: { required: ["core.identity"], optional: ["core.identity"] } }).success, false);
  assert.equal(customerQuerySchema.safeParse({ ...query, cursor: "é".repeat(2049) }).success, false);
  assert.equal(customerQuerySchema.safeParse({ ...query, filters: [{ fieldId: "custom.tenant-a.owner", op: "eq" }] }).success, false);
  const passenger = canonicalRecordSchema.parse({ contractVersion: 1, id: "p1", kind: "passenger", tenantId: "tenant-a", namespace: "host-a", scope: { airline: "LAB", station: "JFK" }, revision: 1, data: {}, relationships: {} });
  assert.equal(customerProjectionSchema.safeParse({ contractVersion: 1, schemaRevision: 1, generation: 1, sourceGeneration: 1, viewId: "view-a", cursor: "event-0", fields: [], layouts: [], forms: [], coverage: { state: "partial" }, nextCursor: null, records: [{ record: passenger, contributionRevision: 0, fields: [{ fieldId: "custom.tenant-a.leak", definitionRevision: 1, value: { state: "known", value: { type: "text", value: "hidden" } } }] }] }).success, false);
});

test("exact decimals, declared units and UTC precision reject silent reinterpretation", () => {
  const field = fieldDefinitionSchema.parse({ fieldId: "custom.tenant-a.weight", namespace: "custom.tenant-a", tenantId: "tenant-a", entityKind: "bag", definitionRevision: 1, label: "Measured mass", meaning: "Captured scale reading", owner: "local", localScope: "workspace", type: { kind: "measurement", precision: 5, scale: 2, unit: "kg", conversion: "none", rounding: "reject" }, nullable: false, applicability: { airlines: [], stations: [], workspaceIds: [] }, permissions: { read: ["mass.read"], write: ["mass.write"], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" });
  assert.deepEqual(validateFieldValue(field, { state: "known", value: { type: "measurement", value: "123.45", unit: "kg" } }), { state: "known", value: { type: "measurement", value: "123.45", unit: "kg" } });
  for (const value of ["001.5", "1.50", "1e2", "-0", "1234.5", "1.234"]) assert.throws(() => validateFieldValue(field, { state: "known", value: { type: "measurement", value, unit: "kg" } }));
  assert.throws(() => validateFieldValue(field, { state: "known", value: { type: "measurement", value: "10", unit: "lb" } }));
  const source = { id: "f1", externalId: "f1", kind: "flightLeg" as const, airline: "LAB", station: "JFK", data: { scheduledDeparture: "2026-10-05T08:00:00-04:00" }, provenance: { connectionId: "c1", namespace: "host-a", configurationVersion: 1, mappingVersion: 1, sourceRevision: 1, sourceObservedAt: "2026-10-05T12:00:00Z", ingestedAt: "2026-10-05T12:00:01Z" } };
  const projected = toCanonicalRecord(source, "tenant-a");
  assert.equal(projected.kind, "flightLeg");
  if (projected.kind !== "flightLeg") throw new Error("Expected a flight projection.");
  assert.equal(projected.data.scheduledDeparture, "2026-10-05T12:00:00.000Z");
  assert.throws(() => toCanonicalRecord({ ...source, data: { scheduledDeparture: "2026-10-05T12:00:00.0001Z" } }, "tenant-a"));
  assert.throws(() => toCanonicalRecord({ ...source, data: { scheduledDeparture: "2026-10-05T12:00:00" } }, "tenant-a"));
});

test("party confirmation evidence belongs to the original operation, item and action", () => {
  const operationId = "225db0aa-96c8-482d-8878-8101b0e79d40";
  const item = { itemId: "item-a", passengerLegId: "leg-a", status: "confirmed", recoveryEligible: false, evidence: { operationId, itemId: "item-a", passengerLegId: "leg-a", operatingLegId: "flight-a", status: "boarded" } };
  const receipt = { operationId, action: "board", createdAt: "2026-10-05T12:00:00.000Z", updatedAt: "2026-10-05T12:00:00.000Z", progress: "finished", resolution: "resolved", outcome: "confirmed", items: [item], groups: [] };
  assert.equal(partyReceiptSchema.safeParse(receipt).success, true);
  for (const patch of [{ operationId: "different-original" }, { itemId: "item-b" }, { passengerLegId: "leg-b" }, { status: "accepted" }]) assert.equal(partyReceiptSchema.safeParse({ ...receipt, items: [{ ...item, evidence: { ...item.evidence, ...patch } }] }).success, false);
});

test("mapping paths and canonical relationships reject undeclared interpretation", () => {
  const mapping = { fieldId: "custom.tenant-a.handling", sourceKind: "passengerLeg", selector: ["attributes", "handlingCode"], conversion: "enum", enumMap: { A1: "vendor-a" }, onInvalid: "quarantine" };
  assert.equal(fieldMappingSchema.safeParse(mapping).success, true);
  assert.equal(fieldMappingSchema.safeParse({ ...mapping, selector: ["attributes", "__proto__", "secret"] }).success, false);
  const record = { contractVersion: 1, id: "leg-a", kind: "passengerLeg", tenantId: "tenant-a", namespace: "host-a", scope: { airline: "LAB", station: "JFK" }, revision: 1, data: { passengerId: "p1", operatingLegId: "f1" }, relationships: { passengerId: { tenantId: "tenant-a", namespace: "passenger-host", kind: "passenger", id: "p1" } } };
  assert.equal(canonicalRecordSchema.safeParse(record).success, true);
  assert.equal(canonicalRecordSchema.safeParse({ ...record, relationships: { passengerId: { ...record.relationships.passengerId, tenantId: "tenant-b" } } }).success, false);
  assert.equal(canonicalRecordSchema.safeParse({ ...record, relationships: { passengerId: { ...record.relationships.passengerId, kind: "staffActor" } } }).success, false);
});

test("derived lineage retains distinct ownership and unavailable forms disclose no hidden field metadata", () => {
  const base = { namespace: "custom.tenant-a", tenantId: "tenant-a", entityKind: "passenger", definitionRevision: 1, label: "Visible information", meaning: "Synthetic information", owner: "provider", type: { kind: "text", minLength: 0, maxLength: 20 }, nullable: false, applicability: { airlines: [], stations: [], workspaceIds: [] }, permissions: { read: ["customer.note.read"], write: [], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" };
  const source = { ...base, fieldId: "custom.tenant-a.source" };
  const derived = { ...base, fieldId: "custom.tenant-a.derived", owner: "derived", dependencies: [source.fieldId] };
  const lineage = { kind: "identity", fieldId: source.fieldId, definitionRevision: 1 };
  const row = { record: { contractVersion: 1, id: "p1", kind: "passenger", tenantId: "tenant-a", namespace: "host-a", scope: { airline: "LAB", station: "JFK" }, revision: 1, data: {}, relationships: {} }, contributionRevision: 0, fields: [{ fieldId: derived.fieldId, definitionRevision: 1, value: { state: "known", value: { type: "text", value: "approved" } }, derivation: lineage }] };
  const unavailable = { formId: "capture-a", entityKind: "passenger", label: "Local capture", code: "CAPTURE_UNAVAILABLE" };
  const projection = { contractVersion: 1, schemaRevision: 1, generation: 1, sourceGeneration: 1, viewId: "view-a", cursor: "event-0", fields: [source, derived], layouts: [], forms: [], unavailableForms: [unavailable], coverage: { state: "partial" }, nextCursor: null, records: [row] };
  assert.equal(customerProjectionSchema.safeParse(projection).success, true);
  assert.equal(customerProjectionSchema.safeParse({ ...projection, fields: [derived] }).success, true, "An explicit derived-only mask retains approved lineage without expanding dependency metadata.");
  const entry = row.fields[0]!;
  const localDependency = { ...source, owner: "local", localScope: "tenant", permissions: { ...source.permissions, write: ["customer.note.write"] } };
  assert.deepEqual(validateFieldValue(fieldDefinitionSchema.parse(derived), { state: "unset" }), { state: "unset" }, "Identity-derived views preserve the absence of their local input.");
  assert.throws(() => validateFieldValue(fieldDefinitionSchema.parse(source), { state: "unset" }));
  assert.equal(customerProjectionSchema.safeParse({ ...projection, fields: [localDependency, derived], records: [{ ...row, fields: [{ ...entry, value: { state: "unset" } }] }] }).success, true);
  for (const bad of [
    { ...entry, fieldId: source.fieldId },
    { ...entry, derivation: { ...lineage, fieldId: "custom.tenant-a.hidden" } },
    { ...entry, derivation: { ...lineage, definitionRevision: 2 } },
    { ...entry, contribution: { updatedAt: "2026-10-05T12:00:00.000Z", revision: 1 } },
    { ...entry, provenance: { connectionId: "c1", accountNamespace: "host-a", ingestedAt: "2026-10-05T12:00:00.000Z", mappingVersion: 1 } },
  ]) assert.equal(customerProjectionSchema.safeParse({ ...projection, records: [{ ...row, fields: [bad] }] }).success, false);
  assert.equal(customerProjectionSchema.safeParse({ ...projection, unavailableForms: [{ ...unavailable, requiredFieldIds: ["custom.tenant-a.hidden"] }] }).success, false);
  assert.equal(customerProjectionSchema.safeParse({ ...projection, unavailableForms: [{ ...unavailable, entityKind: "bag" }] }).success, false);
});
