import {
  customerProjectionSchema, customerRegistrySchema, customerSchemaContextSchema, draftReceiptSchema, permissionRegistrationSchema,
  publicationReceiptSchema, schemaBundleSchema, schemaGrantListSchema, schemaGrantRevocationSchema, schemaGrantSchema,
  type CanonicalKind, type CustomerInstallation, type CustomerRegistry, type FieldDefinition, type FieldType, type SchemaBundle, type SchemaGrantRequest,
} from "@airline/contracts";
import type { ContextLease } from "./context";
import type { OperationalTransport } from "./transport";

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
  const path = (route: string, namespace = "") => `${root}/${route}${namespace ? `?${new URLSearchParams({ namespace })}` : ""}` as const;
  const get = <T,>(lease: ContextLease, route: string, namespace: string, decode: (value: unknown) => T) => transport.request({ method: "GET", path: path(route, namespace), context: lease, decode });
  const post = <T,>(lease: ContextLease, route: string, namespace: string, body: unknown, decode: (value: unknown) => T) => transport.request({ method: "POST", path: path(route, namespace), context: lease, body, naming: null, decode });
  return {
    context: (lease: ContextLease, namespace = "") => get(lease, "context", namespace, customerSchemaContextSchema.parse),
    registry: (lease: ContextLease, namespace = "") => get(lease, "registry", namespace, customerRegistrySchema.parse),
    grants: (lease: ContextLease, namespace = "") => get(lease, "grants", namespace, schemaGrantListSchema.parse),
    registerPermission: (lease: ContextLease, namespace: string, id: string, label: string) => post(lease, "registry", namespace, { id, label }, permissionRegistrationSchema.parse),
    saveDraft: (lease: ContextLease, namespace: string, bundle: SchemaBundle) => post(lease, "drafts", namespace, bundle, draftReceiptSchema.parse),
    preview: (lease: ContextLease, namespace: string, bundle: SchemaBundle) => post(lease, "preview", namespace, { bundle }, customerProjectionSchema.parse),
    publish: (lease: ContextLease, namespace: string, expectedActiveRevision: number, bundle: SchemaBundle) => post(lease, "publish", namespace, { expectedActiveRevision, bundle }, publicationReceiptSchema.parse),
    grant: (lease: ContextLease, namespace: string, input: SchemaGrantRequest) => post(lease, "grants", namespace, input, schemaGrantSchema.parse),
    revokeGrant: (lease: ContextLease, namespace: string, actorId: string) => transport.request({ method: "DELETE", path: path(`grants/${encodeURIComponent(actorId)}`, namespace), context: lease, naming: null, decode: schemaGrantRevocationSchema.parse }),
  };
}
