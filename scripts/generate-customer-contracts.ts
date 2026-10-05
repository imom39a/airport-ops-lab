import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import {
  canonicalRecordSchema, entityReferenceSchema, fieldDefinitionSchema, fieldTypeSchema,
  typedValueSchema, fieldValueSchema, fieldMappingSchema, schemaBundleSchema,
  publishSchemaRequestSchema, publicationReceiptSchema, localEditRequestSchema,
  localEditReceiptSchema, customerQuerySchema, customerProjectionSchema, customerFieldCatalogSchema,
  partyRequestSchema, partyReceiptSchema, customerSchemaErrorSchema,
  customerHttpErrorSchema, customerSchemaEventSchema, CUSTOMER_SCHEMA_LIMITS,
  permissionRegistrationSchema, schemaGrantRequestSchema, schemaGrantSchema,
  schemaGrantListSchema, schemaGrantRevocationSchema, customerReaderSchema,
  customerSnapshotRequestSchema, customerPreviewRequestSchema, customerInstallationSchema,
  customerSyntheticScopeSchema, customerSchemaContextSchema, customerRegistrySchema,
  staffTargetSchema, staffTargetListSchema, draftReceiptSchema,
  partyApprovalRequestSchema, partyApprovalSchema,
  customerReadRequestSchema, partyReceiptListSchema,
} from "../packages/contracts/src/customer-schema.ts";

const codecs = {
  CanonicalRecord: canonicalRecordSchema, EntityReference: entityReferenceSchema,
  FieldDefinition: fieldDefinitionSchema, FieldType: fieldTypeSchema, TypedValue: typedValueSchema,
  FieldValue: fieldValueSchema, FieldMapping: fieldMappingSchema, SchemaBundle: schemaBundleSchema,
  PublishSchemaRequest: publishSchemaRequestSchema, PublicationReceipt: publicationReceiptSchema,
  LocalEditRequest: localEditRequestSchema, LocalEditReceipt: localEditReceiptSchema,
  CustomerQuery: customerQuerySchema, CustomerProjection: customerProjectionSchema,
  CustomerFieldCatalog: customerFieldCatalogSchema,
  PartyRequest: partyRequestSchema, PartyReceipt: partyReceiptSchema,
  CustomerSchemaError: customerSchemaErrorSchema, CustomerHttpError: customerHttpErrorSchema,
  CustomerSchemaEvent: customerSchemaEventSchema, EntityIdentifier: entityReferenceSchema.shape.id,
  PermissionRegistration: permissionRegistrationSchema, SchemaGrantRequest: schemaGrantRequestSchema,
  SchemaGrant: schemaGrantSchema, SchemaGrantList: schemaGrantListSchema,
  SchemaGrantRevocation: schemaGrantRevocationSchema, CustomerReader: customerReaderSchema,
  CustomerSnapshotRequest: customerSnapshotRequestSchema, CustomerPreviewRequest: customerPreviewRequestSchema,
  CustomerInstallation: customerInstallationSchema, CustomerSyntheticScope: customerSyntheticScopeSchema,
  CustomerSchemaContext: customerSchemaContextSchema, CustomerRegistry: customerRegistrySchema,
  StaffTarget: staffTargetSchema, StaffTargetList: staffTargetListSchema,
  DraftReceipt: draftReceiptSchema, PartyApprovalRequest: partyApprovalRequestSchema, PartyApproval: partyApprovalSchema,
  CustomerReadRequest: customerReadRequestSchema, PartyReceiptList: partyReceiptListSchema,
  CustomerFieldMask: customerSnapshotRequestSchema.shape.fields.unwrap(),
  CustomerPageCursor: customerSnapshotRequestSchema.shape.cursor.unwrap(),
  CustomerPageLimit: customerQuerySchema.shape.limit,
};
type SchemaName = keyof typeof codecs;
type Example = { schema: SchemaName; value: unknown };

function executableExamples(): Record<string, Example> {
  const tenantId = "synthetic-customer-a", namespace = `custom.${tenantId}`;
  const instant = "2026-10-05T12:00:00.000Z";
  const operationId = "225db0aa-96c8-482d-8878-8101b0e79d40";
  const person = { contractVersion: 1, id: "person-1", tenantId, namespace: "controlled-account", scope: { airline: "LAB", station: "JFK" }, revision: 1, kind: "passenger", data: {}, relationships: {} };
  const reference = { tenantId, namespace: "tenant-staff", kind: "staffActor", id: "approved-staff-1" };
  const fieldBase = { namespace, tenantId, entityKind: "passengerLeg", definitionRevision: 1, nullable: false, applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, dependencies: [], lifecycle: "active" };
  const assistance = { ...fieldBase, fieldId: `${namespace}.assistanceOwner`, label: "Assistance owner", meaning: "Local assistance owner", owner: "local", localScope: "tenant", type: { kind: "reference", targetKinds: ["staffActor"], namespace: "tenant-staff", cardinality: "one", lifecycle: "unavailable-on-missing" }, permissions: { read: ["customer.assistance.read"], write: ["customer.assistance.write"], search: [], export: [], ai: [] } };
  const handling = { ...fieldBase, fieldId: `${namespace}.handlingContract`, label: "Handling agreement", meaning: "Approved synthetic handling agreement code", owner: "provider", type: { kind: "enum", values: ["handler-a"] }, permissions: { read: ["customer.handling.read"], write: [], search: [], export: [], ai: [] } };
  const derivedHandling = { ...handling, fieldId: `${namespace}.handlingDisplay`, label: "Handling display", meaning: "Identity presentation of the approved handling code", owner: "derived", dependencies: [handling.fieldId] };
  const privateCapture = { ...fieldBase, fieldId: `${namespace}.captureAcknowledged`, label: "Private acknowledgement", meaning: "Local required capture acknowledgement", owner: "local", localScope: "tenant", type: { kind: "boolean" }, permissions: { read: ["customer.private.read"], write: ["customer.private.write"], search: [], export: [], ai: [] } };
  const bundle = { contractVersion: 1, bundleId: "synthetic-schema", tenantId, revision: 1, fields: [assistance, handling, derivedHandling, privateCapture], forms: [{ formId: "assistance-handoff", entityKind: "passengerLeg", label: "Assistance handoff", fieldIds: [assistance.fieldId], requiredFieldIds: [assistance.fieldId] }, { formId: "handling-capture", entityKind: "passengerLeg", label: "Handling capture", fieldIds: [assistance.fieldId, privateCapture.fieldId], requiredFieldIds: [privateCapture.fieldId] }], layouts: [{ layoutId: "handling-detail", entityKind: "passengerLeg", label: "Customer details", fieldIds: [assistance.fieldId, handling.fieldId], placement: "details" }], packs: [], mappings: [{ fieldId: handling.fieldId, sourceKind: "passengerLeg", namespace: "controlled-account", selector: ["handlingContract"], conversion: "enum", enumMap: { "SYN-A": "handler-a" }, onInvalid: "quarantine" }] };
  const leg = { ...person, kind: "passengerLeg", id: "leg-1", data: { passengerId: "person-1", operatingLegId: "flight-1" }, relationships: { passengerId: { tenantId, namespace: "controlled-account", kind: "passenger", id: "person-1" }, operatingLegId: { tenantId, namespace: "controlled-account", kind: "flightLeg", id: "flight-1" } } };
  const entity = { tenantId, namespace: leg.namespace, kind: leg.kind, id: leg.id };
  const scope = { tenantId, installationId: `${tenantId}:controlled:controlled-account`, environment: "controlled" };
  const edit = { operationId, entity, scope, schemaRevision: 1, expectedContributionRevision: 0, formId: "assistance-handoff", changes: [{ fieldId: assistance.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "reference", value: reference } } }] };
  const localReceipt = { operationId, entity, scope, schemaRevision: 1, contributionRevision: 1, status: "committed", changes: edit.changes, createdAt: instant, capture: { formId: "assistance-handoff", status: "complete", schemaRevision: 1 } };
  const projection = { contractVersion: 1, schemaRevision: 1, generation: 1, sourceGeneration: 1, viewId: "a".repeat(64), cursor: `${"a".repeat(64)}:${"b".repeat(64)}`, fields: [assistance, handling, derivedHandling], layouts: bundle.layouts, forms: [bundle.forms[0]], coverage: { state: "partial" }, nextCursor: null, records: [{ record: leg, contributionRevision: 1, contributionRevisions: { tenant: 1, workspace: 0 }, fields: [{ fieldId: assistance.fieldId, definitionRevision: 1, value: edit.changes[0]!.value, contribution: { actorId: "approved-staff-1", updatedAt: instant, revision: 1 } }, { fieldId: handling.fieldId, definitionRevision: 1, value: { state: "known", value: { type: "enum", value: "handler-a" } }, provenance: { connectionId: "connection-1", accountNamespace: "controlled-account", ingestedAt: instant, mappingVersion: 1, sourceMetadata: { revision: "unavailable", observedAt: "unavailable", checkpoint: "unavailable", ordering: "none", publicationId: "opaque-inventory-publication" } } }, { fieldId: derivedHandling.fieldId, definitionRevision: 1, value: { state: "known", value: { type: "enum", value: "handler-a" } }, derivation: { kind: "identity", fieldId: handling.fieldId, definitionRevision: handling.definitionRevision } }], actions: [{ action: "board", available: false, code: "CAPABILITY_UNAVAILABLE" }] }] };
  const partyItems = [1, 2, 3].map(number => ({ itemId: `item-${number}`, passengerLegId: `leg-${number}`, expectedRevision: 1, input: {} }));
  const group = { groupId: "group-1", itemIds: partyItems.map(item => item.itemId), connectionId: "connection-1", accountNamespace: "controlled-account", externalKey: "original-group-key", interpretation: { adapterId: "controlled-http", schemaRevision: 1, mappingVersion: 1, policyVersion: 1, configurationFingerprint: "c".repeat(64) } };
  const partyReceipt = { operationId, action: "checkIn", createdAt: instant, updatedAt: instant, progress: "active", resolution: "unresolved", outcome: "pending", items: [{ itemId: "item-1", passengerLegId: "leg-1", status: "confirmed", recoveryEligible: false, evidence: { operationId, itemId: "item-1", passengerLegId: "leg-1", status: "accepted" } }, { itemId: "item-2", passengerLegId: "leg-2", status: "rejected", code: "DOCUMENT_REQUIRED", providerReason: { code: "SYN_DOC_REQUIRED" }, recoveryEligible: false }, { itemId: "item-3", passengerLegId: "leg-3", status: "unknown", code: "PARTY_ITEM_RESULT_UNKNOWN", recoveryEligible: true }], groups: [group] };
  const installation = { id: scope.installationId, namespace: leg.namespace, environment: "controlled" };
  const permission = { id: "customer.assistance.read", label: "Read assistance owner" };
  const grant = { actorId: "approved-staff-1", permissions: ["schema.preview", "staff.reference.read", permission.id], airlines: ["LAB"], stations: ["JFK"] };
  return {
    permissionRegistration: { schema: "PermissionRegistration", value: permission },
    grantRequest: { schema: "SchemaGrantRequest", value: grant },
    grant: { schema: "SchemaGrant", value: { ...grant, version: 1, revoked: 0 } },
    grantList: { schema: "SchemaGrantList", value: { grants: [{ ...grant, version: 1, revoked: 0 }] } },
    grantRevoked: { schema: "SchemaGrantRevocation", value: { status: "revoked" } },
    context: { schema: "CustomerSchemaContext", value: { contractVersion: 1, installation, installations: [installation, { id: `${tenantId}:sandbox:another-account`, namespace: "another-account", environment: "sandbox" }], canAdmin: false, canOperate: false, permissions: grant.permissions, activeRevision: 1 } },
    registry: { schema: "CustomerRegistry", value: { contractVersion: 1, installation, permissions: [permission, { id: "customer.assistance.write", label: "Edit assistance owner" }, { id: "customer.handling.read", label: "Read handling agreement" }, { id: "customer.private.read", label: "Read capture acknowledgement" }, { id: "customer.private.write", label: "Edit capture acknowledgement" }], activeRevision: 1, bundle } },
    fieldCatalog: { schema: "CustomerFieldCatalog", value: { contractVersion: 1, schemaRevision: 1, generation: 1, viewId: "authorized-catalog-1", fields: [assistance, handling, derivedHandling], layouts: bundle.layouts, forms: [bundle.forms[0]], unavailableForms: [{ formId: "handling-capture", entityKind: "passengerLeg", label: "Handling capture", code: "CAPTURE_UNAVAILABLE" }] } },
    staffTargets: { schema: "StaffTargetList", value: { targets: [{ id: reference.id, tenantId, namespace: reference.namespace, available: true, label: "Synthetic authorized staff" }] } },
    preview: { schema: "CustomerPreviewRequest", value: { bundle, fields: [assistance.fieldId] } },
    selection: { schema: "CustomerSnapshotRequest", value: { fields: [assistance.fieldId], reader: { versions: [1], features: ["local-capture-v1"] } } },
    partyApprovalRequest: { schema: "PartyApprovalRequest", value: { action: "checkIn" } },
    partyApproval: { schema: "PartyApproval", value: { connectionId: "connection-1", capability: "acceptance.checkIn", scopes: [{ airline: "LAB", station: "JFK" }], configurationFingerprint: "c".repeat(64) } },
    unnamedPassenger: { schema: "CanonicalRecord", value: person },
    partialFlight: { schema: "CanonicalRecord", value: { ...person, kind: "flightLeg", id: "flight-1", data: { gate: "A12" } } },
    reservationMembership: { schema: "CanonicalRecord", value: { ...person, kind: "reservationMembership", id: "membership-1", data: { passengerId: "person-1", reservationId: "reservation-1", status: "active" } } },
    ticketlessEntitlement: { schema: "CanonicalRecord", value: { ...person, kind: "entitlement", id: "entitlement-1", data: { passengerId: "person-1", itinerarySegmentId: "segment-1", type: "ticketless", status: "unknown" } } },
    knownEmpty: { schema: "FieldValue", value: { state: "known", value: { type: "text", value: "" } } },
    definedNull: { schema: "FieldValue", value: { state: "null" } },
    localUnset: { schema: "FieldValue", value: { state: "unset" } },
    unavailable: { schema: "FieldValue", value: { state: "unavailable", reason: "not-provided" } },
    quarantined: { schema: "FieldValue", value: { state: "quarantined", code: "MAPPING_CODE_UNREGISTERED" } },
    schemaBundle: { schema: "SchemaBundle", value: bundle },
    publish: { schema: "PublishSchemaRequest", value: { expectedActiveRevision: 0, bundle } },
    published: { schema: "PublicationReceipt", value: { contractVersion: 1, schemaRevision: 1, generation: 1, schemaHash: "c".repeat(64) } },
    localEdit: { schema: "LocalEditRequest", value: edit },
    localReceipt: { schema: "LocalEditReceipt", value: localReceipt },
    explicitUnset: { schema: "LocalEditRequest", value: { ...edit, operationId: "86ad1d8e-6d4c-4cc1-a768-87e555d215a1", formId: undefined, expectedContributionRevision: 1, changes: [{ fieldId: assistance.fieldId, definitionRevision: 1, op: "unset" }] } },
    query: { schema: "CustomerQuery", value: { contractVersion: 1, kind: "passengerLeg", fields: { required: [assistance.fieldId], optional: [handling.fieldId] }, filters: [], sorts: [], limit: 20, reader: { versions: [1], features: ["typed-fields-v1", "references-v1"] } } },
    projection: { schema: "CustomerProjection", value: projection },
    unavailableCapture: { schema: "CustomerProjection", value: { ...projection, fields: [assistance], layouts: [], forms: [bundle.forms[0]], unavailableForms: [{ formId: "handling-capture", entityKind: "passengerLeg", label: "Handling capture", code: "CAPTURE_UNAVAILABLE" }], records: projection.records.map(row => ({ ...row, fields: row.fields.filter(field => field.fieldId === assistance.fieldId) })) } },
    checkIn: { schema: "PartyRequest", value: { contractVersion: 1, operationId, action: "checkIn", items: partyItems } },
    board: { schema: "PartyRequest", value: { contractVersion: 1, operationId, action: "board", items: [{ itemId: "item-1", passengerLegId: "leg-1", expectedRevision: 1, input: { operatingLegId: "flight-1" } }] } },
    mixedPendingParty: { schema: "PartyReceipt", value: partyReceipt },
    partyList: { schema: "PartyReceiptList", value: { operations: [partyReceipt], nextCursor: null } },
    mixedResolvedParty: { schema: "PartyReceipt", value: { ...partyReceipt, progress: "finished", resolution: "resolved", outcome: "mixed", items: partyReceipt.items.map(item => item.status === "unknown" ? { ...item, status: "rejected", code: "SYN_FINAL_REJECTION", recoveryEligible: false } : item) } },
    editConflict: { schema: "CustomerHttpError", value: { error: { code: "EDIT_CONFLICT", message: "Another desk changed these contributions. Review the current revision." } } },
    sessionRequired: { schema: "CustomerHttpError", value: { error: { code: "SESSION_REQUIRED", message: "Your session expired." } } },
    invalidRequest: { schema: "CustomerHttpError", value: { error: { code: "INVALID_REQUEST", message: "The request fields are invalid." } } },
    incompatibleReader: { schema: "CustomerHttpError", value: { error: { code: "SCHEMA_UPGRADE_REQUIRED", message: "The declared client contract or mandatory renderer features are unsupported." } } },
    snapshotEvent: { schema: "CustomerSchemaEvent", value: { event: "snapshot", id: projection.cursor, data: projection } },
    replacementEvent: { schema: "CustomerSchemaEvent", value: { event: "replacement", id: projection.cursor, data: projection } },
    contextEvent: { schema: "CustomerSchemaEvent", value: { event: "context", data: { code: "VIEW_REPLACEMENT_REQUIRED" } } },
  };
}

function withoutDialect(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutDialect);
  if (!value || typeof value !== "object") return value;
  // Registry exports refer to a shared document plus its fragment. Once bundled,
  // compose those into one JSON Pointer instead of retaining a second fragment.
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "$schema").map(([key, item]) => [key, key === "$ref" && typeof item === "string" && item.startsWith("#/") ? "#" + item.slice(1).replaceAll("#/", "/") : withoutDialect(item)]));
}
function documentSchemas(prefix: string) {
  type Params = NonNullable<Parameters<typeof canonicalRecordSchema.toJSONSchema>[0]>;
  type Registry = NonNullable<Params["metadata"]>;
  // Resolve the existing public dependency from the contracts package; no new root dependency.
  const library = createRequire(new URL("../packages/contracts/package.json", import.meta.url))("zod") as { registry: () => Registry; toJSONSchema: (registry: Registry, params: Params & { uri: (name: string) => string }) => { schemas: Record<string, unknown> } };
  const registry = library.registry(), registered = new Map<unknown, string>(), aliases: Record<string, unknown> = {};
  for (const [name, codec] of Object.entries(codecs)) {
    const prior = registered.get(codec);
    if (prior) aliases[name] = { $ref: `${prefix}/${prior}` };
    else { registry.add(codec, { id: name }); registered.set(codec, name); }
  }
  const result = library.toJSONSchema(registry, { target: "draft-2020-12", unrepresentable: "throw", reused: "ref", metadata: registry, uri: name => `${prefix}/${name}` });
  return { ...withoutDialect(result.schemas) as Record<string, unknown>, ...aliases };
}
function openApi() {
  const ref = (name: SchemaName) => ({ $ref: `#/components/schemas/${name}` });
  const response = (name: SchemaName, description: string) => ({ description, content: { "application/json": { schema: ref(name) } } });
  const errors = Object.fromEntries([400, 401, 403, 404, 409, 410, 413, 422, 429, 500, 502].map(code => [code, response("CustomerHttpError", "Typed schema, authentication, visibility, conflict, limit or provider error. Inspect code; status alone never proves a remote effect.")]));
  const workspaceParameter = { name: "workspaceId", in: "path", required: true, schema: ref("EntityIdentifier") };
  const operationParameter = { name: "operationId", in: "path", required: true, schema: ref("EntityIdentifier") };
  const route = (operationId: string, result: SchemaName, status = "200", request?: SchemaName, mutation = false) => ({ operationId, security: [{ Session: [], ...(request || mutation ? { Csrf: [] } : {}) }], ...(request ? { requestBody: { required: true, content: { "application/json": { schema: ref(request) } } } } : {}), responses: { [status]: response(result, "Currently authorized response."), ...errors } });
  const schemaParameters = [workspaceParameter, { name: "namespace", in: "query", required: false, description: "Select one currently authorized installation; never expands source access.", schema: ref("EntityIdentifier") }, { name: "runId", in: "query", required: false, description: "Synthetic run in this workspace; values remain reset-isolated.", schema: ref("EntityIdentifier") }];
  const selectionParameters = [{ name: "fields", in: "query", required: false, style: "form", explode: false, schema: ref("CustomerFieldMask") }, { name: "cursor", in: "query", required: false, description: "Opaque context-bound page cursor for snapshots; event-registration view cursor for SSE. They are not interchangeable.", schema: ref("CustomerPageCursor") }, { name: "reader", in: "query", required: false, description: "URL-encoded JSON reader declaration.", content: { "application/json": { schema: ref("CustomerReader") } } }];
  const base = "/api/v1/platform/workspaces/{workspaceId}", schema = base + "/customer-schema";
  return {
    openapi: "3.1.0", info: { title: "Customer schema v1 contracted routes", version: "1.0.0", description: "Generated from runtime codecs. This bounded surface supplements existing platform/source APIs. Mutations require the approved Origin header as well as session and CSRF. Cross-field refinements and server authority rules are not fully represented by JSON Schema." },
    jsonSchemaDialect: "https://json-schema.org/draft/2020-12/schema",
    paths: {
      [schema + "/context"]: { parameters: schemaParameters, get: route("readCustomerSchemaContext", "CustomerSchemaContext") },
      [schema + "/registry"]: { parameters: schemaParameters, get: route("readCustomerPermissionRegistry", "CustomerRegistry"), post: route("registerCustomerPermission", "PermissionRegistration", "201", "PermissionRegistration") },
      [schema + "/field-catalog"]: { parameters: schemaParameters, get: route("discoverAuthorizedCustomerFields", "CustomerFieldCatalog") },
      [schema + "/grants"]: { parameters: schemaParameters, get: route("readCustomerSchemaGrants", "SchemaGrantList"), post: route("grantCustomerSchemaPermission", "SchemaGrant", "201", "SchemaGrantRequest") },
      [schema + "/grants/{actorId}"]: { parameters: [...schemaParameters, { name: "actorId", in: "path", required: true, schema: ref("EntityIdentifier") }], delete: route("revokeCustomerSchemaGrant", "SchemaGrantRevocation", "200", undefined, true) },
      [schema + "/staff-targets"]: { parameters: schemaParameters, get: route("lookupApprovedStaffReferences", "StaffTargetList") },
      [schema + "/drafts"]: { parameters: schemaParameters, post: route("saveCustomerDraft", "DraftReceipt", "201", "SchemaBundle") },
      [schema + "/preview"]: { parameters: schemaParameters, post: route("previewCustomerSchema", "CustomerProjection", "200", "CustomerPreviewRequest") },
      [schema + "/publish"]: { parameters: schemaParameters, post: route("publishCustomerSchema", "PublicationReceipt", "201", "PublishSchemaRequest") },
      [schema + "/snapshot"]: { parameters: [...schemaParameters, ...selectionParameters], get: route("readCustomerSnapshot", "CustomerProjection") },
      [schema + "/query"]: { parameters: schemaParameters, post: route("queryCustomerFields", "CustomerProjection", "200", "CustomerQuery") },
      [schema + "/export"]: { parameters: schemaParameters, get: { ...route("exportCustomerFields", "CustomerProjection"), parameters: selectionParameters }, post: route("exportCustomerFieldQuery", "CustomerProjection", "200", "CustomerReadRequest") },
      [schema + "/tool"]: { parameters: schemaParameters, post: route("readCustomerFieldsForTool", "CustomerProjection", "200", "CustomerReadRequest") },
      [schema + "/edits"]: { parameters: schemaParameters, post: route("editLocalCustomerFields", "LocalEditReceipt", "201", "LocalEditRequest") },
      [schema + "/receipts/{operationId}"]: { parameters: [...schemaParameters, operationParameter], get: route("lookupOriginalLocalEdit", "LocalEditReceipt") },
      [schema + "/events"]: { parameters: [...schemaParameters, ...selectionParameters, { name: "Last-Event-ID", in: "header", required: false, schema: ref("CustomerPageCursor") }], get: { ...route("streamAuthorizedCustomerProjection", "CustomerProjection"), responses: { ...errors, "200": { description: "SSE text. snapshot/replacement data is CustomerProjection; context data invalidates the view. Last-Event-ID is a view fingerprint, not upstream replay.", content: { "text/event-stream": { schema: { type: "string" }, example: "event: context\ndata: {\"code\":\"VIEW_REPLACEMENT_REQUIRED\"}\n\n" } }, "x-parsed-event-schema": ref("CustomerSchemaEvent") } } } },
      [base + "/party-operations"]: { parameters: [workspaceParameter], post: route("submitControlledPassengerParty", "PartyReceipt", "202", "PartyRequest"), get: { ...route("listAuthorizedPassengerParties", "PartyReceiptList"), parameters: [{ name: "after", in: "query", required: false, schema: ref("CustomerPageCursor") }, { name: "limit", in: "query", required: false, schema: ref("CustomerPageLimit") }] } },
      [base + "/party-operations/{operationId}"]: { parameters: [workspaceParameter, operationParameter], get: route("lookupOriginalPassengerParty", "PartyReceipt") },
      [base + "/connections/{connectionId}/party-approval"]: { parameters: [workspaceParameter, { name: "connectionId", in: "path", required: true, schema: ref("EntityIdentifier") }], post: route("approveControlledPassengerAction", "PartyApproval", "201", "PartyApprovalRequest") },
    },
    components: { securitySchemes: { Session: { type: "apiKey", in: "cookie", name: "ops_session" }, Csrf: { type: "apiKey", in: "header", name: "X-CSRF-Token" } }, schemas: documentSchemas("#/components/schemas") },
  };
}

export async function generateCustomerContracts(output: string, options: { check?: boolean; examples?: Record<string, unknown> } = {}) {
  const examples = executableExamples();
  for (const [name, override] of Object.entries(options.examples ?? {})) {
    if (!examples[name]) throw new Error(`Unknown executable example ${name}.`);
    examples[name] = { ...examples[name], value: override };
  }
  // Parse every request, receipt and event before producing or writing any artifact.
  for (const [name, example] of Object.entries(examples)) {
    try { example.value = codecs[example.schema].parse(example.value); }
    catch (error) { throw new Error(`Executable example ${name} failed ${example.schema}.`, { cause: error }); }
  }
  const schema = { $schema: "https://json-schema.org/draft/2020-12/schema", $id: "urn:airline-ops-lab:customer-schema:v1", title: "Customer schema v1 codec collection", $comment: "Select a named $defs contract. Structural export does not encode all Zod refinements, permissions or durable transitions.", $defs: documentSchemas("#/$defs") };
  const events = ["snapshotEvent", "replacementEvent", "contextEvent"].map(name => customerSchemaEventSchema.parse(examples[name]!.value));
  const artifacts: Record<string, string> = {
    "schema.json": JSON.stringify(schema, null, 2) + "\n",
    "openapi.json": JSON.stringify(openApi(), null, 2) + "\n",
    "examples.json": JSON.stringify({ description: "Synthetic executable examples. They assert no actual airline acceptance.", budgets: CUSTOMER_SCHEMA_LIMITS, examples }, null, 2) + "\n",
    "events.sse": events.map(event => `${"id" in event ? `id: ${event.id}\n` : ""}event: ${event.event}\ndata: ${JSON.stringify(event.data)}\n\n`).join(""),
  };
  if (options.check) {
    for (const [name, expected] of Object.entries(artifacts)) if (await readFile(join(output, name), "utf8") !== expected) throw new Error(`Generated artifact ${name} is stale. Run the generator.`);
  } else {
    await mkdir(output, { recursive: true });
    for (const [name, content] of Object.entries(artifacts)) await writeFile(join(output, name), content);
  }
  return { files: Object.keys(artifacts), exampleCount: Object.keys(examples).length, schemaCount: Object.keys(codecs).length };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const defaultOutput = join(dirname(fileURLToPath(import.meta.url)), "../docs/specifications/contracts/customer-schema-v1");
  const args = process.argv.slice(2);
  const result = await generateCustomerContracts(defaultOutput, { check: args.includes("--check") });
  process.stdout.write(`${args.includes("--check") ? "Checked" : "Generated"} ${result.files.length} artifacts, ${result.schemaCount} schemas and ${result.exampleCount} validated examples.\n`);
}
