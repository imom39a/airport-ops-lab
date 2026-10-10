import { z } from "zod";
import { agentExecutionAttributionSchema } from "./agents/native.js";
import { sourceDataSchemas, sourceRecordSchema, sourceMetadataSchema, type ConnectedRecord } from "./integrations.ts";

/** Browser-safe v1 wire contract. Authorization and durable transitions remain server duties. */
export const CUSTOMER_SCHEMA_LIMITS = Object.freeze({ text: 4096, definitions: 200, bundleBytes: 2_097_152, edits: 50, partyItems: 100, providerGroups: 20, queryRows: 100, maskedFields: 20, filters: 5, sorts: 3, cursorBytes: 4096 });
const id = z.string().min(1).max(160);
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const canonicalKindSchema = sourceRecordSchema.shape.kind;
export type CanonicalKind = z.infer<typeof canonicalKindSchema>;
export const entityReferenceSchema = z.strictObject({ tenantId: id, namespace: id, kind: z.enum([...canonicalKindSchema.options, "staffActor"]), id });
export type EntityReference = z.infer<typeof entityReferenceSchema>;
export const utcInstantSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/).pipe(z.iso.datetime({ precision: 3 }));
export const calendarDateSchema = z.iso.date();
const scopeSchema = z.strictObject({ airline: id, station: id });
const provenanceSchema = z.strictObject({ connectionId: id, accountNamespace: id, observedAt: utcInstantSchema.optional(), ingestedAt: utcInstantSchema, mappingVersion: revision, policyVersion: revision.optional(), sourceRevision: id.optional(), sourceEpoch: id.optional(), sourceCheckpoint: id.optional(), sourceMetadata: sourceMetadataSchema.optional() });
const baseRecord = { contractVersion: z.literal(1), id, tenantId: id, namespace: id, scope: scopeSchema, revision, relationships: z.record(id, entityReferenceSchema), provenance: provenanceSchema.optional() };
const dataSchemas = { ...sourceDataSchemas,
  flightLeg: sourceDataSchemas.flightLeg.extend({ scheduledDeparture: utcInstantSchema.optional(), scheduledArrival: utcInstantSchema.optional(), estimatedDeparture: utcInstantSchema.optional(), estimatedArrival: utcInstantSchema.optional(), actualDeparture: utcInstantSchema.optional(), actualArrival: utcInstantSchema.optional() }),
  acceptance: sourceDataSchemas.acceptance.extend({ acceptedAt: utcInstantSchema.optional() }),
  document: sourceDataSchemas.document.extend({ issuedAt: utcInstantSchema.optional() }),
  output: sourceDataSchemas.output.extend({ acknowledgedAt: utcInstantSchema.optional() }),
  bag: sourceDataSchemas.bag.extend({ acceptedAt: utcInstantSchema.optional() }),
  loading: sourceDataSchemas.loading.extend({ observedAt: utcInstantSchema.optional() }),
  boarding: sourceDataSchemas.boarding.extend({ boardedAt: utcInstantSchema.optional() }),
  closeout: sourceDataSchemas.closeout.extend({ closedAt: utcInstantSchema.optional() }),
};
export const canonicalRecordSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...baseRecord, kind: z.literal("flightLeg"), data: dataSchemas.flightLeg }),
  z.strictObject({ ...baseRecord, kind: z.literal("passengerLeg"), data: dataSchemas.passengerLeg }),
  z.strictObject({ ...baseRecord, kind: z.literal("reservation"), data: dataSchemas.reservation }),
  z.strictObject({ ...baseRecord, kind: z.literal("entitlement"), data: dataSchemas.entitlement }),
  z.strictObject({ ...baseRecord, kind: z.literal("bag"), data: dataSchemas.bag }),
  z.strictObject({ ...baseRecord, kind: z.literal("document"), data: dataSchemas.document }),
  z.strictObject({ ...baseRecord, kind: z.literal("codeshare"), data: dataSchemas.codeshare }),
  z.strictObject({ ...baseRecord, kind: z.literal("itinerarySegment"), data: dataSchemas.itinerarySegment }),
  z.strictObject({ ...baseRecord, kind: z.literal("acceptance"), data: dataSchemas.acceptance }),
  z.strictObject({ ...baseRecord, kind: z.literal("seat"), data: dataSchemas.seat }),
  z.strictObject({ ...baseRecord, kind: z.literal("output"), data: dataSchemas.output }),
  z.strictObject({ ...baseRecord, kind: z.literal("loading"), data: dataSchemas.loading }),
  z.strictObject({ ...baseRecord, kind: z.literal("boarding"), data: dataSchemas.boarding }),
  z.strictObject({ ...baseRecord, kind: z.literal("closeout"), data: dataSchemas.closeout }),
  z.strictObject({ ...baseRecord, kind: z.literal("passenger"), data: dataSchemas.passenger }),
  z.strictObject({ ...baseRecord, kind: z.literal("reservationMembership"), data: dataSchemas.reservationMembership }),
]).superRefine((record, ctx) => {
  const targetKinds: Record<string, CanonicalKind> = { operatingLegId: "flightLeg", marketedFlightId: "codeshare", reservationId: "reservation", itinerarySegmentId: "itinerarySegment", entitlementId: "entitlement", passengerId: "passenger", passengerLegId: "passengerLeg", documentId: "document", bagId: "bag" };
  for (const [field, target] of Object.entries(record.relationships)) if (target.tenantId !== record.tenantId || target.kind !== targetKinds[field]) ctx.addIssue({ code: "custom", path: ["relationships", field], message: "Relationship must declare an established target kind in the same tenant." });
});
export type CanonicalRecord = z.infer<typeof canonicalRecordSchema>;

/** Legacy source projection bridge. Absent source metadata stays absent. */
export function toCanonicalRecord(record: ConnectedRecord, tenantId: string, options: { revision?: number; policyVersion?: number; relationshipNamespaces?: Record<string, string> } = {}): CanonicalRecord {
  const normalizeInstant = (input: string): string => {
    z.iso.datetime({ offset: true }).parse(input);
    if (/\.\d{4,}/.test(input)) throw new z.ZodError([{ code: "custom", path: ["data"], message: "Instant precision exceeds milliseconds." }]);
    return utcInstantSchema.parse(new Date(input).toISOString());
  };
  const data = { ...record.data };
  const instantFields = ["scheduledDeparture", "scheduledArrival", "estimatedDeparture", "estimatedArrival", "actualDeparture", "actualArrival", "acceptedAt", "issuedAt", "acknowledgedAt", "observedAt", "boardedAt", "closedAt"];
  for (const field of instantFields) if (typeof data[field] === "string") data[field] = normalizeInstant(data[field]);
  const relationships: Record<string, EntityReference> = {};
  for (const [field, relation] of Object.entries(record.relationships ?? {})) {
    const namespace = (relation as typeof relation & { namespace?: string }).namespace ?? options.relationshipNamespaces?.[field];
    if (namespace) relationships[field] = { tenantId, namespace, kind: relation.kind, id: relation.id };
  }
  return canonicalRecordSchema.parse({ contractVersion: 1, id: record.id, kind: record.kind, tenantId, namespace: record.provenance.namespace, scope: { airline: record.airline, station: record.station }, revision: options.revision ?? record.provenance.sourceRevision, data, relationships,
    provenance: { connectionId: record.provenance.connectionId, accountNamespace: record.provenance.namespace, observedAt: record.provenance.sourceMetadata?.observedAt === "unavailable" || !record.provenance.sourceObservedAt ? undefined : normalizeInstant(record.provenance.sourceObservedAt), ingestedAt: normalizeInstant(record.provenance.ingestedAt), mappingVersion: record.provenance.mappingVersion, policyVersion: options.policyVersion, sourceRevision: record.provenance.sourceMetadata?.revision === "unavailable" || record.provenance.sourceRevision === undefined ? undefined : String(record.provenance.sourceRevision), sourceEpoch: record.provenance.sourceMetadata?.checkpoint === "unavailable" ? undefined : record.provenance.sourceEpoch, sourceMetadata: record.provenance.sourceMetadata },
  });
}

const exactDecimal = z.string().max(128).regex(/^(?:0|[1-9]\d*|-[1-9]\d*)(?:\.\d*[1-9])?$|^-0\.\d*[1-9]$/);
export const fieldTypeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("text"), minLength: z.number().int().min(0).max(4096), maxLength: z.number().int().min(0).max(4096) }),
  z.strictObject({ kind: z.literal("boolean") }),
  z.strictObject({ kind: z.literal("integer"), minimum: z.number().int().safe(), maximum: z.number().int().safe() }),
  z.strictObject({ kind: z.literal("decimal"), precision: z.number().int().min(1).max(38), scale: z.number().int().min(0).max(18) }),
  z.strictObject({ kind: z.literal("measurement"), precision: z.number().int().min(1).max(38), scale: z.number().int().min(0).max(18), unit: id, conversion: z.literal("none"), rounding: z.literal("reject") }),
  z.strictObject({ kind: z.literal("date") }),
  z.strictObject({ kind: z.literal("instant"), precision: z.literal("millisecond") }),
  z.strictObject({ kind: z.literal("enum"), values: z.array(id).min(1).max(100) }),
  z.strictObject({ kind: z.literal("reference"), targetKinds: z.array(entityReferenceSchema.shape.kind).min(1).max(17), namespace: id, cardinality: z.literal("one"), lifecycle: z.literal("unavailable-on-missing") }),
]);
export type FieldType = z.infer<typeof fieldTypeSchema>;
const rights = z.array(id).max(20);
export const fieldDefinitionSchema = z.strictObject({
  fieldId: id, namespace: id, tenantId: id, entityKind: canonicalKindSchema,
  definitionRevision: revision, label: z.string().min(1).max(160), meaning: z.string().min(1).max(4096),
  owner: z.enum(["provider", "local", "derived"]), localScope: z.enum(["tenant", "workspace"]).optional(),
  type: fieldTypeSchema, nullable: z.boolean(),
  applicability: z.strictObject({ airlines: z.array(id).max(100), stations: z.array(id).max(100), workspaceIds: z.array(id).max(100) }),
  permissions: z.strictObject({ read: rights, write: rights, search: rights, export: rights, ai: rights }),
  dependencies: z.array(id).max(20), lifecycle: z.enum(["active", "deprecated", "retired"]),
}).superRefine((field, ctx) => {
  if (!field.fieldId.startsWith(`${field.namespace}.`) || field.fieldId.length === field.namespace.length + 1) ctx.addIssue({ code: "custom", path: ["fieldId"], message: "Field identity must be qualified by its registered namespace." });
  if (field.namespace.startsWith("custom.") && field.namespace !== `custom.${field.tenantId}`) ctx.addIssue({ code: "custom", path: ["namespace"], message: "Customer namespace must identify its owning tenant." });
  if ((field.owner === "local") !== (field.localScope !== undefined)) ctx.addIssue({ code: "custom", path: ["localScope"], message: "Only local fields declare contribution scope; local fields must declare it." });
  if (field.owner !== "local" && field.permissions.write.length) ctx.addIssue({ code: "custom", path: ["permissions", "write"], message: "Source and derived fields cannot grant local writes." });
  if (field.type.kind === "text" && field.type.minLength > field.type.maxLength) ctx.addIssue({ code: "custom", path: ["type"], message: "Text bounds are reversed." });
  if (field.type.kind === "integer" && field.type.minimum > field.type.maximum) ctx.addIssue({ code: "custom", path: ["type"], message: "Integer bounds are reversed." });
  if ((field.type.kind === "decimal" || field.type.kind === "measurement") && field.type.scale > field.type.precision) ctx.addIssue({ code: "custom", path: ["type"], message: "Scale exceeds precision." });
  if (field.type.kind === "enum" && new Set(field.type.values).size !== field.type.values.length) ctx.addIssue({ code: "custom", path: ["type"], message: "Enum codes must be unique." });
});
export type FieldDefinition = z.infer<typeof fieldDefinitionSchema>;
export const typedValueSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("text"), value: z.string().max(4096) }),
  z.strictObject({ type: z.literal("boolean"), value: z.boolean() }),
  z.strictObject({ type: z.literal("integer"), value: z.number().int().safe() }),
  z.strictObject({ type: z.literal("decimal"), value: exactDecimal }),
  z.strictObject({ type: z.literal("measurement"), value: exactDecimal, unit: id }),
  z.strictObject({ type: z.literal("date"), value: calendarDateSchema }),
  z.strictObject({ type: z.literal("instant"), value: utcInstantSchema }),
  z.strictObject({ type: z.literal("enum"), value: id }),
  z.strictObject({ type: z.literal("reference"), value: entityReferenceSchema }),
]);
export type TypedValue = z.infer<typeof typedValueSchema>;
export const fieldValueSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("known"), value: typedValueSchema }),
  z.strictObject({ state: z.literal("null") }),
  z.strictObject({ state: z.literal("unset") }),
  z.strictObject({ state: z.literal("unavailable"), reason: z.enum(["not-provided", "unknown", "not-applicable", "target-unavailable", "unsupported"]) }),
  z.strictObject({ state: z.literal("quarantined"), code: id }),
]);
export type FieldValue = z.infer<typeof fieldValueSchema>;
/** Validates meaning only. Current authorization, applicability and target existence are server checks. */
export function validateFieldValue(definition: FieldDefinition, input: unknown): FieldValue {
  const field = fieldDefinitionSchema.parse(definition);
  const value = fieldValueSchema.parse(input);
  const invalid = (message: string): never => { throw new z.ZodError([{ code: "custom", path: ["value"], message }]); };
  if (value.state === "null" && !field.nullable) invalid("Field is not nullable.");
  if (value.state === "unset" && field.owner === "provider") invalid("Provider observations cannot be locally unset.");
  if (value.state !== "known") return value;
  const datum = value.value;
  if (datum.type !== field.type.kind) invalid("Value does not match declared field type.");
  if (datum.type === "text" && field.type.kind === "text" && (datum.value.length < field.type.minLength || datum.value.length > field.type.maxLength)) invalid("Text exceeds declared bounds.");
  if (datum.type === "integer" && field.type.kind === "integer" && (datum.value < field.type.minimum || datum.value > field.type.maximum)) invalid("Integer exceeds declared bounds.");
  if (datum.type === "enum" && field.type.kind === "enum" && !field.type.values.includes(datum.value)) invalid("Unregistered enum code.");
  if (datum.type === "reference" && field.type.kind === "reference" && (datum.value.tenantId !== field.tenantId || datum.value.namespace !== field.type.namespace || !field.type.targetKinds.includes(datum.value.kind))) invalid("Reference exceeds declared identity scope.");
  if ((datum.type === "decimal" || datum.type === "measurement") && (field.type.kind === "decimal" || field.type.kind === "measurement")) {
    const [whole, fraction = ""] = datum.value.replace(/^-/, "").split(".");
    const integerDigits = whole === "0" ? 0 : whole!.length;
    if (fraction.length > field.type.scale || integerDigits > field.type.precision - field.type.scale) invalid("Decimal exceeds declared precision or scale.");
    if (datum.type === "measurement" && field.type.kind === "measurement" && datum.unit !== field.type.unit) invalid("Measurement unit does not match.");
  }
  return value;
}
export const valueScopeSchema = z.strictObject({ tenantId: id, installationId: id, environment: id, workspaceId: id.optional(), runId: id.optional(), resetGeneration: revision.optional() }).superRefine((scope, ctx) => {
  if ((scope.runId === undefined) !== (scope.resetGeneration === undefined)) ctx.addIssue({ code: "custom", path: ["runId"], message: "Synthetic run and reset generation must occur together." });
});
export type ValueScope = z.infer<typeof valueScopeSchema>;

export const fieldMappingSchema = z.strictObject({ fieldId: id, sourceKind: canonicalKindSchema, connectionId: id.optional(), namespace: id.optional(), selector: z.array(z.string().regex(/^[A-Za-z0-9_-]{1,80}$/)).min(1).max(8), conversion: z.enum(["identity", "string", "boolean", "integer", "decimal", "enum"]), enumMap: z.record(id, id).optional(), onInvalid: z.literal("quarantine") }).superRefine((mapping, ctx) => {
  if (mapping.selector.some(part => ["__proto__", "constructor", "prototype"].includes(part))) ctx.addIssue({ code: "custom", path: ["selector"], message: "Mapping selectors cannot address prototype properties." });
  if ((mapping.conversion === "enum") !== (mapping.enumMap !== undefined)) ctx.addIssue({ code: "custom", path: ["enumMap"], message: "Only enum mappings declare a required code map." });
  if (mapping.enumMap && Object.keys(mapping.enumMap).length > 100) ctx.addIssue({ code: "custom", path: ["enumMap"], message: "Enum mapping exceeds 100 entries." });
});
export type FieldMapping = z.infer<typeof fieldMappingSchema>;
export const captureFormSchema = z.strictObject({ formId: id, entityKind: canonicalKindSchema, label: z.string().min(1).max(160), fieldIds: z.array(id).max(20), requiredFieldIds: z.array(id).max(20) }).superRefine((form, ctx) => {
  if (new Set(form.fieldIds).size !== form.fieldIds.length || new Set(form.requiredFieldIds).size !== form.requiredFieldIds.length || form.requiredFieldIds.some(fieldId => !form.fieldIds.includes(fieldId))) ctx.addIssue({ code: "custom", path: ["fieldIds"], message: "Form fields and requirements must be unique; requirements must belong to this form." });
});
export type CaptureForm = z.infer<typeof captureFormSchema>;
export const layoutSchema = z.strictObject({ layoutId: id, entityKind: canonicalKindSchema, label: z.string().min(1).max(160), fieldIds: z.array(id).max(20), placement: z.enum(["columns", "details"]) }).superRefine((layout, ctx) => {
  if (new Set(layout.fieldIds).size !== layout.fieldIds.length) ctx.addIssue({ code: "custom", path: ["fieldIds"], message: "Layout fields must be unique." });
});
export type Layout = z.infer<typeof layoutSchema>;
const unavailableCaptureFormSchema = z.strictObject({ formId: id, entityKind: canonicalKindSchema, label: z.string().min(1).max(160), code: z.literal("CAPTURE_UNAVAILABLE") });
function validatePresentationMetadata(metadata: { fields: FieldDefinition[]; forms: CaptureForm[]; layouts: Layout[]; unavailableForms?: z.infer<typeof unavailableCaptureFormSchema>[] }, ctx: z.RefinementCtx): void {
  const definitions = new Map(metadata.fields.map(field => [field.fieldId, field]));
  if (definitions.size !== metadata.fields.length) ctx.addIssue({ code: "custom", path: ["fields"], message: "Field metadata must have unique identities." });
  if (new Set(metadata.forms.map(form => form.formId)).size !== metadata.forms.length) ctx.addIssue({ code: "custom", path: ["forms"], message: "Form identities must be unique." });
  if (new Set(metadata.layouts.map(layout => layout.layoutId)).size !== metadata.layouts.length) ctx.addIssue({ code: "custom", path: ["layouts"], message: "Layout identities must be unique." });
  for (const entry of [...metadata.layouts, ...metadata.forms]) {
    if (entry.fieldIds.some(fieldId => definitions.get(fieldId)?.entityKind !== entry.entityKind)) ctx.addIssue({ code: "custom", path: ["layouts"], message: "Presentation must select registered fields of its entity kind." });
    if ("requiredFieldIds" in entry && entry.requiredFieldIds.some(fieldId => definitions.get(fieldId)?.owner !== "local")) ctx.addIssue({ code: "custom", path: ["forms"], message: "Capture requirements must select local form fields." });
  }
  const unavailable = new Set<string>();
  for (const form of metadata.unavailableForms ?? []) {
    if (unavailable.has(form.formId) || metadata.forms.some(available => available.formId === form.formId) || !metadata.fields.some(field => field.entityKind === form.entityKind)) ctx.addIssue({ code: "custom", path: ["unavailableForms"], message: "Unavailable forms need visible entity metadata and identities distinct from available forms." });
    unavailable.add(form.formId);
  }
}
export const packInstallationSchema = z.strictObject({ packId: id, version: revision, prerequisites: z.array(id).max(20) });
export type PackInstallation = z.infer<typeof packInstallationSchema>;
export const schemaBundleSchema = z.strictObject({ contractVersion: z.literal(1), bundleId: id, tenantId: id, revision, fields: z.array(fieldDefinitionSchema).max(200), forms: z.array(captureFormSchema).max(20), layouts: z.array(layoutSchema).max(20), packs: z.array(packInstallationSchema).max(20), mappings: z.array(fieldMappingSchema).max(200) }).superRefine((bundle, ctx) => {
  const fields = new Map(bundle.fields.map(field => [field.fieldId, field]));
  if (fields.size !== bundle.fields.length) ctx.addIssue({ code: "custom", path: ["fields"], message: "Field identities must be unique." });
  for (const field of bundle.fields) {
    if (field.tenantId !== bundle.tenantId) ctx.addIssue({ code: "custom", path: ["fields"], message: "Field belongs to another tenant." });
    for (const dependency of field.dependencies) if (!fields.has(dependency)) ctx.addIssue({ code: "custom", path: ["fields"], message: "Unregistered field dependency." });
  }
  const visiting = new Set<string>(), done = new Set<string>();
  const visit = (fieldId: string): boolean => {
    if (visiting.has(fieldId)) return false;
    if (done.has(fieldId)) return true;
    visiting.add(fieldId);
    for (const dependency of fields.get(fieldId)?.dependencies ?? []) if (!visit(dependency)) return false;
    visiting.delete(fieldId); done.add(fieldId); return true;
  };
  if (bundle.fields.some(field => !visit(field.fieldId))) ctx.addIssue({ code: "custom", path: ["fields"], message: "Cyclic field dependency." });
  validatePresentationMetadata(bundle, ctx);
  for (const mapping of bundle.mappings) if (fields.get(mapping.fieldId)?.owner !== "provider" || fields.get(mapping.fieldId)?.entityKind !== mapping.sourceKind) ctx.addIssue({ code: "custom", path: ["mappings"], message: "Mapping must target a provider-owned field of the declared source kind." });
  if (new Set(bundle.mappings.map(mapping => mapping.fieldId)).size !== bundle.mappings.length) ctx.addIssue({ code: "custom", path: ["mappings"], message: "Field mappings must be unambiguous." });
});
export type SchemaBundle = z.infer<typeof schemaBundleSchema>;
export const publishSchemaRequestSchema = z.strictObject({ expectedActiveRevision: revision, bundle: schemaBundleSchema });
export type PublishSchemaRequest = z.infer<typeof publishSchemaRequestSchema>;
export const localChangeSchema = z.discriminatedUnion("op", [
  z.strictObject({ fieldId: id, definitionRevision: revision, op: z.literal("set"), value: z.union([z.strictObject({ state: z.literal("known"), value: typedValueSchema }), z.strictObject({ state: z.literal("null") })]) }),
  z.strictObject({ fieldId: id, definitionRevision: revision, op: z.literal("unset") }),
]);
export type LocalChange = z.infer<typeof localChangeSchema>;
const editBase = { operationId: z.uuid(), entity: entityReferenceSchema, scope: valueScopeSchema, schemaRevision: revision, expectedContributionRevision: revision, changes: z.array(localChangeSchema).min(1).max(50), formId: id.optional() };
export const localEditRequestSchema = z.strictObject(editBase).superRefine((request, ctx) => {
  if (request.entity.tenantId !== request.scope.tenantId || request.entity.kind === "staffActor") ctx.addIssue({ code: "custom", path: ["entity"], message: "Local edit target must be an established entity in its tenant scope." });
  if (new Set(request.changes.map(change => change.fieldId)).size !== request.changes.length) ctx.addIssue({ code: "custom", path: ["changes"], message: "Each field can be changed once per atomic edit." });
});
export type LocalEditRequest = z.infer<typeof localEditRequestSchema>;
export const localEditReceiptSchema = z.strictObject({ operationId: z.uuid(), entity: entityReferenceSchema, scope: valueScopeSchema, schemaRevision: revision, contributionRevision: revision, status: z.literal("committed"), changes: z.array(localChangeSchema).min(1).max(50), createdAt: utcInstantSchema, capture: z.strictObject({ formId: id, status: z.literal("complete"), schemaRevision: revision }).optional(), agentExecution: agentExecutionAttributionSchema.optional() });
export type LocalEditReceipt = z.infer<typeof localEditReceiptSchema>;
const cursor = z.string().min(1).max(4096).refine(value => new TextEncoder().encode(value).length <= 4096, "Cursor exceeds 4096 bytes.");
export const customerReaderSchema = z.strictObject({ versions: z.array(z.number().int().min(1).max(10000)).min(1).max(10), features: z.array(id).max(20) });
export type CustomerReader = z.infer<typeof customerReaderSchema>;
export const customerQuerySchema = z.strictObject({ contractVersion: z.literal(1), kind: canonicalKindSchema, fields: z.strictObject({ required: z.array(id).max(20), optional: z.array(id).max(20) }), filters: z.array(z.strictObject({ fieldId: id, op: z.enum(["eq", "ne", "lt", "lte", "gt", "gte", "startsWith", "isNull", "isUnset"]), value: typedValueSchema.optional() })).max(5), sorts: z.array(z.strictObject({ fieldId: id, direction: z.enum(["asc", "desc"]) })).max(3), limit: z.number().int().min(1).max(100), cursor: cursor.optional(), reader: customerReaderSchema }).superRefine((query, ctx) => {
  const mask = [...query.fields.required, ...query.fields.optional];
  if (mask.length > 20 || new Set(mask).size !== mask.length) ctx.addIssue({ code: "custom", path: ["fields"], message: "Mask has duplicate fields or exceeds 20 fields." });
  for (const filter of query.filters) if ((filter.op === "isNull" || filter.op === "isUnset") === (filter.value !== undefined)) ctx.addIssue({ code: "custom", path: ["filters"], message: "Null/unset filters omit value; comparison filters require it." });
  if (new Set(query.sorts.map(sort => sort.fieldId)).size !== query.sorts.length) ctx.addIssue({ code: "custom", path: ["sorts"], message: "Sort fields must be unique." });
});
export type CustomerQuery = z.infer<typeof customerQuerySchema>;
export const customerProjectionSchema = z.strictObject({ contractVersion: z.literal(1), schemaRevision: revision, generation: revision, sourceGeneration: revision, viewId: id, cursor, fields: z.array(fieldDefinitionSchema).max(200), layouts: z.array(layoutSchema).max(20), forms: z.array(captureFormSchema).max(20), unavailableForms: z.array(unavailableCaptureFormSchema).max(20).optional(), coverage: z.strictObject({ state: z.enum(["complete", "partial", "unknown"]), observedAt: utcInstantSchema.optional() }), nextCursor: cursor.nullable(), records: z.array(z.strictObject({ record: canonicalRecordSchema, contributionRevision: revision, contributionRevisions: z.strictObject({ tenant: revision, workspace: revision }).optional(), fields: z.array(z.strictObject({ fieldId: id, definitionRevision: revision, value: fieldValueSchema, provenance: provenanceSchema.optional(), derivation: z.strictObject({ kind: z.literal("identity"), fieldId: id, definitionRevision: revision }).optional(), targetLabel: z.string().max(160).optional(), contribution: z.strictObject({ actorId: id.optional(), updatedAt: utcInstantSchema, revision }).optional() })).max(200), actions: z.array(z.strictObject({ action: z.enum(["setGate", "checkIn", "board"]), available: z.boolean(), code: id.optional() })).max(3).optional() })).max(100) }).superRefine((projection, ctx) => {
  const definitions = new Map(projection.fields.map(field => [field.fieldId, field]));
  if (definitions.size !== projection.fields.length) ctx.addIssue({ code: "custom", path: ["fields"], message: "Visible field metadata must have unique identities." });
  for (const row of projection.records) {
    const values = new Set<string>();
    for (const entry of row.fields) {
      const definition = definitions.get(entry.fieldId);
      if (!definition || definition.definitionRevision !== entry.definitionRevision || definition.entityKind !== row.record.kind || definition.tenantId !== row.record.tenantId || values.has(entry.fieldId)) {
        ctx.addIssue({ code: "custom", path: ["records"], message: "Visible values must match unique authorized metadata in this revision." });
        continue;
      }
      values.add(entry.fieldId);
      try { validateFieldValue(definition, entry.value); }
      catch { ctx.addIssue({ code: "custom", path: ["records"], message: "Projected value does not satisfy its definition." }); }
      if (entry.contribution && definition.owner !== "local" || entry.provenance && definition.owner !== "provider") ctx.addIssue({ code: "custom", path: ["records"], message: "Value attribution must match ownership." });
      if (entry.derivation) {
        const dependency = definitions.get(entry.derivation.fieldId);
        if (definition.owner !== "derived" || definition.dependencies.length !== 1 || definition.dependencies[0] !== entry.derivation.fieldId || dependency && dependency.definitionRevision !== entry.derivation.definitionRevision) ctx.addIssue({ code: "custom", path: ["records"], message: "Derived lineage must match its declared dependency and any projected dependency revision." });
      }
    }
  }
  validatePresentationMetadata(projection, ctx);
});
export type CustomerProjection = z.infer<typeof customerProjectionSchema>;
/** Authorized metadata discovery is separate from the bounded operational value mask. */
export const customerFieldCatalogSchema = z.strictObject({ contractVersion: z.literal(1), schemaRevision: revision, generation: revision, viewId: id, fields: z.array(fieldDefinitionSchema).max(200), layouts: z.array(layoutSchema).max(20), forms: z.array(captureFormSchema).max(20), unavailableForms: z.array(unavailableCaptureFormSchema).max(20) }).superRefine(validatePresentationMetadata);
export type CustomerFieldCatalog = z.infer<typeof customerFieldCatalogSchema>;
export const customerSchemaErrorSchema = z.strictObject({ code: z.enum(["SCHEMA_INVALID", "SCHEMA_CONFLICT", "SCHEMA_UNSUPPORTED", "SCHEMA_UPGRADE_REQUIRED", "SCHEMA_FORBIDDEN", "FIELD_UNAVAILABLE", "FIELD_INVALID", "EDIT_CONFLICT", "OPERATION_ID_REUSED", "CURSOR_INVALID", "CURSOR_EXPIRED", "VIEW_REPLACEMENT_REQUIRED", "LIMIT_EXCEEDED", "REFERENCE_UNAVAILABLE", "CAPTURE_INCOMPLETE", "FORBIDDEN", "SCHEMA_PERMISSION_REQUIRED", "PERMISSION_ID_RESERVED", "SCHEMA_SCOPE_EXCEEDS_AUTHORITY", "TENANT_MEMBERSHIP_REQUIRED", "SCHEMA_PERMISSION_UNKNOWN", "SCHEMA_PERMISSION_INVALID", "SCHEMA_TENANT_MISMATCH", "SCHEMA_DUPLICATE_FIELD", "SCHEMA_FIELD_ID_INVALID", "SCHEMA_DEPENDENCY_UNAVAILABLE", "DERIVATION_UNSUPPORTED", "SCHEMA_DEPENDENCY_CYCLE", "SCHEMA_MAPPING_INVALID", "SCHEMA_MAPPING_SCOPE_INVALID", "SCHEMA_MAPPING_UNSUPPORTED", "SCHEMA_MAPPING_REQUIRED", "SCHEMA_LAYOUT_INVALID", "SCHEMA_FORM_INVALID", "CAPTURE_SCOPE_MIXED", "SCHEMA_DRAFT_CONFLICT", "SCHEMA_PUBLICATION_CONFLICT", "SCHEMA_REVISION_INVALID", "FIELD_MEANING_IMMUTABLE", "FIELD_REVISION_INVALID", "SCHEMA_REVISION_EXISTS", "ENTITY_UNAVAILABLE", "VALUE_SCOPE_MISMATCH", "RECEIPT_UNAVAILABLE", "LOCAL_SCOPE_MISMATCH", "CAPTURE_UNAVAILABLE", "CAPTURE_FIELD_INVALID"]), message: z.string().max(4096), fieldId: id.optional(), operationId: id.optional(), retryable: z.boolean().optional() });
export type CustomerSchemaError = z.infer<typeof customerSchemaErrorSchema>;

/** Common HTTP envelope. Unknown bounded codes stay visible; clients must not infer safe retry. */
export const customerHttpErrorSchema = z.strictObject({ error: z.strictObject({ code: z.string().regex(/^[A-Z][A-Z0-9_]{0,159}$/), message: z.string().max(4096), context: z.json().optional() }) });
export type CustomerHttpError = z.infer<typeof customerHttpErrorSchema>;
export const publicationReceiptSchema = z.strictObject({ contractVersion: z.literal(1), schemaRevision: revision, generation: revision, schemaHash: z.string().regex(/^[a-f0-9]{64}$/) });
export type PublicationReceipt = z.infer<typeof publicationReceiptSchema>;
/** Parsed SSE name/id/data. This envelope is documentation, not an alternative JSON event route. */
export const customerSchemaEventSchema = z.discriminatedUnion("event", [
  z.strictObject({ event: z.enum(["snapshot", "replacement"]), id: cursor, data: customerProjectionSchema }),
  z.strictObject({ event: z.literal("context"), data: z.strictObject({ code: z.literal("VIEW_REPLACEMENT_REQUIRED") }) }),
]).superRefine((event, ctx) => {
  if (event.event !== "context" && event.id !== event.data.cursor) ctx.addIssue({ code: "custom", path: ["id"], message: "Event registration cursor must match its atomic projection revision." });
});
export type CustomerSchemaEvent = z.infer<typeof customerSchemaEventSchema>;

const itemBase = { itemId: id, passengerLegId: id, expectedRevision: revision };
export const partyRequestSchema = z.discriminatedUnion("action", [
  z.strictObject({ contractVersion: z.literal(1), operationId: z.uuid(), action: z.literal("checkIn"), items: z.array(z.strictObject({ ...itemBase, input: z.strictObject({}) })).min(1).max(100) }),
  z.strictObject({ contractVersion: z.literal(1), operationId: z.uuid(), action: z.literal("board"), items: z.array(z.strictObject({ ...itemBase, input: z.strictObject({ operatingLegId: id }) })).min(1).max(100) }),
]).superRefine((request, ctx) => {
  if (new Set(request.items.map(item => item.itemId)).size !== request.items.length || new Set(request.items.map(item => item.passengerLegId)).size !== request.items.length) ctx.addIssue({ code: "custom", path: ["items"], message: "Party item and passenger-leg identities must be unique." });
});
export type PartyRequest = z.infer<typeof partyRequestSchema>;
export const partyItemReceiptSchema = z.strictObject({
  itemId: id, passengerLegId: id, status: z.enum(["localaccepted", "dispatched", "externallyaccepted", "confirmed", "rejected", "unknown"]),
  code: id.optional(), providerReason: z.strictObject({ code: id, message: z.string().max(4096).optional() }).optional(),
  evidence: z.strictObject({ operationId: id, itemId: id, passengerLegId: id, operatingLegId: id.optional(), sourceRevision: id.optional(), observedAt: utcInstantSchema.optional(), status: z.enum(["accepted", "boarded", "not-accepted", "not-boarded"]) }).optional(),
  recoveryEligible: z.boolean(),
});
export type PartyItemReceipt = z.infer<typeof partyItemReceiptSchema>;
export const partyGroupSchema = z.strictObject({ groupId: id, itemIds: z.array(id).min(1).max(100), connectionId: id, accountNamespace: id, externalKey: id, interpretation: z.strictObject({ adapterId: id.optional(), schemaRevision: revision, mappingVersion: revision, policyVersion: revision, configurationFingerprint: id }), deduplicationExpiresAt: utcInstantSchema.optional() });
export type PartyGroup = z.infer<typeof partyGroupSchema>;
export const partyReceiptSchema = z.strictObject({
  operationId: z.uuid(), action: z.enum(["checkIn", "board"]), createdAt: utcInstantSchema, updatedAt: utcInstantSchema,
  progress: z.enum(["queued", "active", "finished"]), resolution: z.enum(["unresolved", "resolved"]), outcome: z.enum(["pending", "confirmed", "rejected", "mixed"]),
  items: z.array(partyItemReceiptSchema).min(1).max(100), groups: z.array(partyGroupSchema).max(20),
}).superRefine((receipt, ctx) => {
  const keys = new Set(receipt.items.map(item => item.itemId));
  if (keys.size !== receipt.items.length) ctx.addIssue({ code: "custom", path: ["items"], message: "Receipt item identities must be unique." });
  const unresolved = receipt.items.some(item => item.status !== "confirmed" && item.status !== "rejected");
  const allConfirmed = receipt.items.every(item => item.status === "confirmed");
  const allRejected = receipt.items.every(item => item.status === "rejected");
  const expectedOutcome = unresolved ? "pending" : allConfirmed ? "confirmed" : allRejected ? "rejected" : "mixed";
  if (receipt.outcome !== expectedOutcome || receipt.resolution !== (unresolved ? "unresolved" : "resolved") || (receipt.progress === "finished") === unresolved) ctx.addIssue({ code: "custom", path: ["outcome"], message: "Aggregate outcome must retain every unresolved item." });
  for (const item of receipt.items) if (item.evidence) {
    const evidence = item.evidence;
    const expectedStatus = receipt.action === "checkIn" ? item.status === "confirmed" ? "accepted" : "not-accepted" : item.status === "confirmed" ? "boarded" : "not-boarded";
    if (evidence.operationId !== receipt.operationId || evidence.itemId !== item.itemId || evidence.passengerLegId !== item.passengerLegId || (item.status === "confirmed" || item.status === "rejected") && evidence.status !== expectedStatus) ctx.addIssue({ code: "custom", path: ["items"], message: "Evidence must correlate with the original operation, item, target and action." });
  }
  const grouped = new Set<string>();
  for (const group of receipt.groups) for (const itemId of group.itemIds) {
    if (!keys.has(itemId) || grouped.has(itemId)) ctx.addIssue({ code: "custom", path: ["groups"], message: "Groups must reference original items exactly once." });
    grouped.add(itemId);
  }
  if (new Set(receipt.groups.map(group => group.groupId)).size !== receipt.groups.length) ctx.addIssue({ code: "custom", path: ["groups"], message: "Submission group identities must be unique." });
});
export type PartyReceipt = z.infer<typeof partyReceiptSchema>;

/** The existing metadata administration API. These codecs also feed generated wire documentation. */
export const permissionRegistrationSchema = z.strictObject({ id, label: z.string().min(1).max(120) });
export type PermissionRegistration = z.infer<typeof permissionRegistrationSchema>;
const administrationScopes = z.array(id).min(1).max(50);
export const schemaGrantRequestSchema = z.strictObject({ actorId: id, permissions: z.array(id).max(200), airlines: administrationScopes, stations: administrationScopes });
export type SchemaGrantRequest = z.infer<typeof schemaGrantRequestSchema>;
export const schemaGrantSchema = schemaGrantRequestSchema.extend({ version: revision, revoked: z.union([z.literal(0), z.literal(1)]) });
export type SchemaGrant = z.infer<typeof schemaGrantSchema>;
export const schemaGrantListSchema = z.strictObject({ grants: z.array(schemaGrantSchema) });
export type SchemaGrantList = z.infer<typeof schemaGrantListSchema>;
export const schemaGrantRevocationSchema = z.strictObject({ status: z.literal("revoked") });
export type SchemaGrantRevocation = z.infer<typeof schemaGrantRevocationSchema>;
export const customerSnapshotRequestSchema = z.strictObject({ fields: z.array(id).max(20).optional(), cursor: z.string().max(4096).refine(value => new TextEncoder().encode(value).length <= 4096, "Cursor exceeds 4096 bytes.").optional(), reader: customerReaderSchema.optional() });
export type CustomerSnapshotRequest = z.infer<typeof customerSnapshotRequestSchema>;
export const customerReadRequestSchema = z.union([customerQuerySchema, customerSnapshotRequestSchema]);
export type CustomerReadRequest = z.infer<typeof customerReadRequestSchema>;
export const customerPreviewRequestSchema = z.strictObject({ bundle: schemaBundleSchema.optional(), fields: z.array(id).max(20).optional() });
export type CustomerPreviewRequest = z.infer<typeof customerPreviewRequestSchema>;
export const customerInstallationSchema = z.strictObject({ id, environment: z.enum(["controlled", "sandbox", "production", "synthetic"]), namespace: id });
export type CustomerInstallation = z.infer<typeof customerInstallationSchema>;
export const customerSyntheticScopeSchema = z.strictObject({ runId: id, resetGeneration: revision });
export type CustomerSyntheticScope = z.infer<typeof customerSyntheticScopeSchema>;
export const customerSchemaContextSchema = z.strictObject({ contractVersion: z.literal(1), installation: customerInstallationSchema, installations: z.array(customerInstallationSchema).max(50).optional(), synthetic: customerSyntheticScopeSchema.optional(), canAdmin: z.boolean(), canOperate: z.boolean(), permissions: z.array(id).max(200), activeRevision: revision, permissionRevision: revision.optional(), sourceGeneration: revision.optional() });
export type CustomerSchemaContext = z.infer<typeof customerSchemaContextSchema>;
export const customerRegistrySchema = z.strictObject({ contractVersion: z.literal(1), permissions: z.array(permissionRegistrationSchema), activeRevision: revision, bundle: schemaBundleSchema.nullable(), installation: customerInstallationSchema });
export type CustomerRegistry = z.infer<typeof customerRegistrySchema>;
export const staffTargetSchema = z.strictObject({ id, tenantId: id, namespace: id, label: z.string().max(160).optional(), available: z.boolean() });
export type StaffTarget = z.infer<typeof staffTargetSchema>;
export const staffTargetListSchema = z.strictObject({ targets: z.array(staffTargetSchema).max(100) });
export type StaffTargetList = z.infer<typeof staffTargetListSchema>;
export const draftReceiptSchema = schemaBundleSchema;
export type DraftReceipt = z.infer<typeof draftReceiptSchema>;
export const partyApprovalRequestSchema = z.strictObject({ action: z.enum(["checkIn", "board"]) });
export type PartyApprovalRequest = z.infer<typeof partyApprovalRequestSchema>;
export const partyApprovalSchema = z.strictObject({ connectionId: id, capability: z.enum(["acceptance.checkIn", "boarding.board"]), scopes: z.array(scopeSchema).min(1).max(2500), configurationFingerprint: id });
export type PartyApproval = z.infer<typeof partyApprovalSchema>;
export const partyReceiptListSchema = z.strictObject({ operations: z.array(partyReceiptSchema).max(100), nextCursor: cursor.nullable() });
export type PartyReceiptList = z.infer<typeof partyReceiptListSchema>;
