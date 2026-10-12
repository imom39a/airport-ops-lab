import {
  customerFieldCatalogSchema, customerProjectionSchema, customerRegistrySchema, customerSchemaContextSchema, draftReceiptSchema, localEditReceiptSchema, localOriginalContextSchema, originalLocalEditResultSchema, operationClientAttributionSchema, permissionRegistrationSchema, staffTargetListSchema,
  publicationReceiptSchema, schemaBundleSchema, schemaGrantListSchema, schemaGrantRevocationSchema, schemaGrantSchema,
  type CanonicalKind, type CustomerInstallation, type CustomerReadRequest, type CustomerRegistry, type CustomerSnapshotRequest, type FieldDefinition, type FieldType, type LocalEditRequest, type SchemaBundle, type SchemaGrantRequest,
} from "@airline/contracts";
import type { ContextLease } from "./context";
import type { OperationalTransport } from "./transport";
import type { NamingCapture } from "./protocol";

export interface CustomerReadScope { namespace: string; runId?: string }

export const customerFieldRights = ["read", "write", "search", "export", "ai"] as const;
export const customerFieldPermission = (right: typeof customerFieldRights[number]) => `customer.fields.${right}`;
export interface CustomerFieldDraft {
  kind: CanonicalKind; key: string; label: string; meaning: string; type: FieldType["kind"]; owner: "local" | "provider";
  localScope: "tenant" | "workspace"; sourceAttribute: string; requiredCapture: boolean; placement: "columns" | "details"; enumCodes: string; unit: string;
}
export const initialCustomerFieldDraft = (): CustomerFieldDraft => ({ kind: "passengerLeg", key: "assistance-owner", label: "Assistance owner", meaning: "Staff member coordinating local passenger assistance.", type: "reference", owner: "local", localScope: "tenant", sourceAttribute: "handlingContract", requiredCapture: false, placement: "columns", enumCodes: "standard, priority", unit: "kg" });

/** Bounded publication preparation; customer definitions never become operational commands. */
export function prepareCustomerFieldBundle(draft: CustomerFieldDraft, options: {
  tenantId: string; workspaceId: string; airlines: string[]; stations: string[]; installation: CustomerInstallation; registry: CustomerRegistry; bundleId: string;
}): SchemaBundle {
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(draft.key)) throw Error("Use a stable field key beginning with a letter, with at most forty letters, numbers or hyphens.");
  const namespace = `custom.${options.tenantId}`, fieldId = `${namespace}.${draft.kind}.${draft.key}`, previous = options.registry.bundle;
  if (previous?.fields.some(field => field.fieldId === fieldId)) throw Error("That field already exists. Use a new identity for a different meaning.");
  const types: Record<FieldType["kind"], FieldType> = {
    text: { kind: "text", minLength: 0, maxLength: 256 }, boolean: { kind: "boolean" }, integer: { kind: "integer", minimum: -1000000, maximum: 1000000 },
    decimal: { kind: "decimal", precision: 18, scale: 6 }, measurement: { kind: "measurement", precision: 18, scale: 6, unit: draft.unit, conversion: "none", rounding: "reject" },
    date: { kind: "date" }, instant: { kind: "instant", precision: "millisecond" }, enum: { kind: "enum", values: draft.enumCodes.split(",").map(code => code.trim()).filter(Boolean) },
    reference: { kind: "reference", targetKinds: ["staffActor"], namespace: "tenant-staff", cardinality: "one", lifecycle: "unavailable-on-missing" },
  };
  const field: FieldDefinition = {
    fieldId, namespace, tenantId: options.tenantId, entityKind: draft.kind, definitionRevision: 1, label: draft.label, meaning: draft.meaning,
    owner: draft.owner, ...(draft.owner === "local" ? { localScope: draft.localScope } : {}), type: types[draft.type], nullable: true,
    applicability: { airlines: options.airlines, stations: options.stations, workspaceIds: draft.owner === "local" && draft.localScope === "workspace" ? [options.workspaceId] : [] },
    permissions: { read: [customerFieldPermission("read")], write: draft.owner === "local" ? [customerFieldPermission("write")] : [], search: [customerFieldPermission("search")], export: [customerFieldPermission("export")], ai: [customerFieldPermission("ai")] }, dependencies: [], lifecycle: "active",
  };
  return schemaBundleSchema.parse({ contractVersion: 1, tenantId: options.tenantId, bundleId: previous?.bundleId ?? options.bundleId, revision: options.registry.activeRevision + 1,
    fields: [...(previous?.fields ?? []), field],
    forms: [...(previous?.forms ?? []), ...(draft.requiredCapture && draft.owner === "local" ? [{ formId: `capture.${draft.kind}.${draft.key}`, entityKind: draft.kind, label: `${draft.label} capture`, fieldIds: [fieldId], requiredFieldIds: [fieldId] }] : [])],
    layouts: [...(previous?.layouts ?? []), { layoutId: `layout.${draft.kind}.${draft.key}`, entityKind: draft.kind, label: draft.label, fieldIds: [fieldId], placement: draft.placement }], packs: previous?.packs ?? [],
    mappings: [...(previous?.mappings ?? []), ...(draft.owner === "provider" ? [{ fieldId, sourceKind: draft.kind, namespace: options.installation.namespace, selector: [draft.sourceAttribute], conversion: "identity", onInvalid: "quarantine" }] : [])],
  });
}

/** Realm transport owns credentials. These non-command configuration writes never auto-resend. */
export function createCustomerSchemaClient(transport: OperationalTransport, workspaceId: string) {
  const root = `/platform/workspaces/${encodeURIComponent(workspaceId)}/customer-schema` as const;
  const path = (route: string, namespace = "", runId?: string) => `${root}/${route}${namespace || runId ? `?${new URLSearchParams({ ...(namespace ? { namespace } : {}), ...(runId ? { runId } : {}) })}` : ""}` as const;
  const get = <T,>(lease: ContextLease, route: string, namespace: string, decode: (value: unknown) => T, runId?: string) => transport.request({ method: "GET", path: path(route, namespace, runId), context: lease, decode });
  const post = <T,>(lease: ContextLease, route: string, namespace: string, body: unknown, decode: (value: unknown) => T) => transport.request({ method: "POST", path: path(route, namespace), context: lease, body, naming: null, decode });
  const scoped = (route: string, scope: CustomerReadScope, input?: CustomerSnapshotRequest) => {
    if (!scope.namespace) throw Error("Select an operational source installation first.");
    const query = new URLSearchParams({ namespace: scope.namespace, ...(scope.runId ? { runId: scope.runId } : {}) });
    if (input?.fields !== undefined) query.set("fields", input.fields.join(","));
    if (input?.cursor) query.set("cursor", input.cursor);
    if (input?.reader) query.set("reader", JSON.stringify(input.reader));
    return `${root}/${route}?${query}` as const;
  };
  const read = <T,>(lease: ContextLease, route: string, scope: CustomerReadScope, decode: (value: unknown) => T) => transport.request({ method: "GET", path: scoped(route, scope), context: lease, decode });
  const query = (lease: ContextLease, route: "query" | "export" | "tool", scope: CustomerReadScope, body: CustomerReadRequest) => transport.request({ method: "POST", path: scoped(route, scope), context: lease, body, naming: null, decode: customerProjectionSchema.parse });
  const originalPath = (scope: CustomerReadScope, operationId: string, suffix = "") => {
    if (!scope.namespace) throw Error("The original installation namespace is required.");
    const params = new URLSearchParams({ namespace: scope.namespace, ...(scope.runId ? { runId: scope.runId } : {}) });
    return `/originals/customer-fields/workspaces/${encodeURIComponent(workspaceId)}/operations/${encodeURIComponent(operationId)}${suffix}?${params}` as const;
  };
  return {
    context: (lease: ContextLease, namespace = "", runId?: string) => get(lease, "context", namespace, customerSchemaContextSchema.parse, runId),
    registry: (lease: ContextLease, namespace = "") => get(lease, "registry", namespace, customerRegistrySchema.parse),
    grants: (lease: ContextLease, namespace = "") => get(lease, "grants", namespace, schemaGrantListSchema.parse),
    registerPermission: (lease: ContextLease, namespace: string, id: string, label: string) => post(lease, "registry", namespace, { id, label }, permissionRegistrationSchema.parse),
    saveDraft: (lease: ContextLease, namespace: string, bundle: SchemaBundle) => post(lease, "drafts", namespace, bundle, draftReceiptSchema.parse),
    preview: (lease: ContextLease, namespace: string, bundle: SchemaBundle) => post(lease, "preview", namespace, { bundle }, customerProjectionSchema.parse),
    publish: (lease: ContextLease, namespace: string, expectedActiveRevision: number, bundle: SchemaBundle) => post(lease, "publish", namespace, { expectedActiveRevision, bundle }, publicationReceiptSchema.parse),
    grant: (lease: ContextLease, namespace: string, input: SchemaGrantRequest) => post(lease, "grants", namespace, input, schemaGrantSchema.parse),
    revokeGrant: (lease: ContextLease, namespace: string, actorId: string) => transport.request({ method: "DELETE", path: path(`grants/${encodeURIComponent(actorId)}`, namespace), context: lease, naming: null, decode: schemaGrantRevocationSchema.parse }),
    selectedContext: (lease: ContextLease, scope: CustomerReadScope) => read(lease, "context", scope, customerSchemaContextSchema.parse),
    catalog: (lease: ContextLease, scope: CustomerReadScope) => read(lease, "field-catalog", scope, customerFieldCatalogSchema.parse),
    staffTargets: (lease: ContextLease, scope: CustomerReadScope) => read(lease, "staff-targets", scope, staffTargetListSchema.parse),
    snapshot: (lease: ContextLease, scope: CustomerReadScope, input?: CustomerSnapshotRequest) => transport.request({ method: "GET", path: scoped("snapshot", scope, input), context: lease, decode: customerProjectionSchema.parse }),
    query: (lease: ContextLease, scope: CustomerReadScope, input: CustomerReadRequest) => query(lease, "query", scope, input),
    export: (lease: ContextLease, scope: CustomerReadScope, input: CustomerReadRequest) => query(lease, "export", scope, input),
    tool: (lease: ContextLease, scope: CustomerReadScope, input: CustomerReadRequest) => query(lease, "tool", scope, input),
    edit: (lease: ContextLease, scope: CustomerReadScope, input: LocalEditRequest, naming: NamingCapture | null) => transport.request({ method: "POST", path: scoped("edits", scope), context: lease, body: input, naming, decode: localEditReceiptSchema.parse }),
    receipt: (lease: ContextLease, scope: CustomerReadScope, operationId: string) => read(lease, `receipts/${encodeURIComponent(operationId)}`, scope, localEditReceiptSchema.parse),
    attribution: (lease: ContextLease, scope: CustomerReadScope, operationId: string) => read(lease, `receipts/${encodeURIComponent(operationId)}/client-attribution`, scope, operationClientAttributionSchema.parse),
    original: (lease: ContextLease, scope: CustomerReadScope, operationId: string) => transport.request({ method: "GET", path: originalPath(scope, operationId), context: lease, decode: originalLocalEditResultSchema.parse }),
    originalContext: (lease: ContextLease, scope: CustomerReadScope, operationId: string) => transport.request({ method: "GET", path: originalPath(scope, operationId, "/context"), context: lease, decode: localOriginalContextSchema.parse }),
    eventsUrl: (scope: CustomerReadScope, input?: CustomerSnapshotRequest) => transport.url(scoped("events", scope, input)),
  };
}
