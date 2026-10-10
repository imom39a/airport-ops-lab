import { customerProjectionSchema, customerSchemaContextSchema, customerRegistrySchema, customerFieldCatalogSchema } from "@airline/contracts";
export const catalogProjection = customerProjectionSchema.parse({
  contractVersion: 1, schemaRevision: 1, generation: 1, sourceGeneration: 1, viewId: "catalog-view", cursor: "catalog-cursor", nextCursor: null,
  fields: [{ fieldId: "custom.catalog-tenant.assistance", namespace: "custom.catalog-tenant", tenantId: "catalog-tenant", entityKind: "passenger", definitionRevision: 1, label: "Assistance note", meaning: "Synthetic local assistance information.", owner: "local", localScope: "workspace", type: { kind: "text", minLength: 0, maxLength: 160 }, nullable: true, applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: ["catalog-workspace"] }, permissions: { read: ["customer.fields.read"], write: ["customer.fields.write"], search: ["customer.fields.search"], export: ["customer.fields.export"], ai: [] }, dependencies: [], lifecycle: "active" }],
  layouts: [], forms: [{ formId: "catalog-assistance", entityKind: "passenger", label: "Assistance capture", fieldIds: ["custom.catalog-tenant.assistance"], requiredFieldIds: [] }], coverage: { state: "complete" },
  records: [{ record: { contractVersion: 1, id: "catalog-passenger", tenantId: "catalog-tenant", namespace: "synthetic:catalog", kind: "passenger", scope: { airline: "LAB", station: "JFK" }, revision: 1, relationships: {}, data: { givenName: "Avery", familyName: "Example" } }, contributionRevision: 1, contributionRevisions: { tenant: 0, workspace: 1 }, fields: [{ fieldId: "custom.catalog-tenant.assistance", definitionRevision: 1, value: { state: "known", value: { type: "text", value: "Meet at the synthetic assistance desk." } }, contribution: { actorId: "catalog-actor", updatedAt: "2026-10-10T15:00:00.000Z", revision: 1 } }] }],
});
const installation = { id: "catalog-installation", environment: "controlled", namespace: "synthetic:catalog" };
const permissions = ["schema.preview", "customer.fields.read", "customer.fields.write", "customer.fields.search", "customer.fields.export"];
export const fieldsContext = customerSchemaContextSchema.parse({ contractVersion: 1, installation, installations: [installation], canAdmin: true, canOperate: true, permissions, activeRevision: 1, permissionRevision: 1, sourceGeneration: 1 });
export const fieldsRegistry = customerRegistrySchema.parse({ contractVersion: 1, installation, permissions: permissions.map(id => ({ id, label: id })), activeRevision: 1, bundle: { contractVersion: 1, bundleId: "catalog-fields", tenantId: "catalog-tenant", revision: 1, fields: catalogProjection.fields, forms: catalogProjection.forms, layouts: [], packs: [], mappings: [] } });
export const fieldsCatalog = customerFieldCatalogSchema.parse({ contractVersion: 1, schemaRevision: 1, generation: 1, viewId: "catalog-view", fields: catalogProjection.fields, forms: fieldsRegistry.bundle!.forms, layouts: [], unavailableForms: [] });
export const fieldsReads: Record<string, unknown> = {
  "/platform/workspaces/catalog-workspace/customer-schema/context": fieldsContext,
  "/platform/workspaces/catalog-workspace/customer-schema/registry": fieldsRegistry,
  "/platform/workspaces/catalog-workspace/customer-schema/grants": { grants: [{ actorId: "catalog-actor", permissions, airlines: ["LAB"], stations: ["JFK"], version: 1, revoked: 0 }] },
  "/platform/workspaces/catalog-workspace/party-operations/context": { installation, sourceGeneration: 1, permissionRevision: 1, owners: [{ action: "checkIn", connectionId: "catalog-source" }, { action: "board", connectionId: "catalog-source" }] },
};
export const catalogPassengerLegProjection = customerProjectionSchema.parse({
  ...catalogProjection, fields: [], forms: [],
  records: [{ record: { contractVersion: 1, id: "catalog-leg-1", tenantId: "catalog-tenant", namespace: installation.namespace, kind: "passengerLeg", scope: { airline: "LAB", station: "JFK" }, revision: 1, relationships: { operatingLegId: { tenantId: "catalog-tenant", namespace: installation.namespace, kind: "flightLeg", id: "catalog-flight" } }, data: { passengerId: "catalog-passenger-1", operatingLegId: "catalog-flight" } }, contributionRevision: 0, fields: [], actions: [{ action: "checkIn", available: true }, { action: "board", available: false, code: "SYNTHETIC_REVIEW" }] }],
});
