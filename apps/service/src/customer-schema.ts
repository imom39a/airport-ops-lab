import { createHash, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Store } from "./store.ts";
import { canonical as stable, HttpError } from "./auth.ts";
import type { IntegrationContext, IntegrationRuntime } from "./integrations/runtime.ts";
import type { ConnectedRecord } from "../../../packages/contracts/src/integrations.ts";
import { originalLocalEditResultSchema } from "../../../packages/contracts/src/customer-local-original.ts";
import { agentExecutionAttributionSchema, type AgentExecutionAttribution } from "../../../packages/contracts/src/agents/native.js";
import {
  canonicalRecordSchema, toCanonicalRecord, schemaBundleSchema, publishSchemaRequestSchema,
  localEditRequestSchema, customerQuerySchema, validateFieldValue,
  customerProjectionSchema, localEditReceiptSchema,
  permissionRegistrationSchema, schemaGrantRequestSchema, schemaGrantListSchema,
  schemaGrantRevocationSchema, customerSnapshotRequestSchema, customerPreviewRequestSchema,
  customerRegistrySchema, customerFieldCatalogSchema,
  type CanonicalRecord, type SchemaBundle, type FieldDefinition, type FieldValue,
  type LocalEditReceipt, type LocalEditRequest, type EntityReference, type CustomerQuery, type FieldMapping, type CustomerProjection,
  type SchemaGrant, type StaffTarget as WireStaffTarget, type CustomerInstallation, type CustomerSyntheticScope,
} from "../../../packages/contracts/src/customer-schema.ts";

export interface SchemaContext {
  assertEffect?: () => void;
  readContext: IntegrationContext;
  installation: CustomerInstallation;
  synthetic?: CustomerSyntheticScope;
  canAdmin: boolean;
  authorize: () => boolean;
  revalidate?: () => Promise<void>;
}
export type StaffTarget = WireStaffTarget;
export interface ProviderAttribute {
  value: FieldValue;
  provenance?: CanonicalRecord["provenance"];
}
export interface CustomerSchemaHooks {
  now?: () => number;
  sourceProjection: (ctx: IntegrationContext) => ReturnType<IntegrationRuntime["snapshot"]> | { records: CanonicalRecord[]; generation: number; cursor?: unknown };
  retainedSourceProjection?: (ctx: IntegrationContext, entity: EntityReference) => ReturnType<IntegrationRuntime["snapshot"]> | undefined;
  staffTargets?: (ctx: SchemaContext, ids?: string[]) => StaffTarget[];
  providerAttribute?: (ctx: SchemaContext, record: CanonicalRecord, mapping: FieldMapping, definition: FieldDefinition) => ProviderAttribute;
  connectionInstallation?: (ctx: SchemaContext, connectionId: string) => Pick<CustomerInstallation, "namespace" | "environment"> | undefined;
  actions?: (ctx: SchemaContext, record: CanonicalRecord) => CustomerProjection["records"][number]["actions"];
}
const builtInPermissions = [
  { id: "schema.preview", label: "Preview authorized schema data" },
  { id: "staff.reference.read", label: "Read scoped staff reference labels" },
  { id: "source.actions.approve", label: "Approve authorized source passenger actions" },
];
function hash(value: unknown) { return createHash("sha256").update(stable(value)).digest("hex"); }
function fail(status: number, code: string, message: string): never { throw new HttpError(status, code, message); }
function covers(allowed: string[], requested: string[]) { return allowed.includes("*") || requested.every((scope) => allowed.includes(scope)); }
interface ActiveRelease { revision: number; generation: number; bundle: SchemaBundle }

/** Governed metadata and contributions. Source observations enter only through the authorized projection hook. */
export class CustomerSchemaRuntime {
  private readonly now: () => number;
  private readonly streams = new Set<() => void>();
  private closing = false;
  constructor(private readonly store: Store, private readonly hooks: CustomerSchemaHooks) {
    this.now = hooks.now ?? Date.now;
    // Retain legacy workspace grants for audit. Their rows cannot prove an
    // installation or environment, so only explicit installation grants authorize.
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS customer_permissions(tenant_id TEXT NOT NULL,id TEXT NOT NULL,label TEXT NOT NULL,PRIMARY KEY(tenant_id,id));
      CREATE TABLE IF NOT EXISTS customer_schema_grants(tenant_id TEXT NOT NULL,workspace_id TEXT NOT NULL,actor_id TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(tenant_id,workspace_id,actor_id));
      CREATE TABLE IF NOT EXISTS customer_schema_installation_grants(tenant_id TEXT NOT NULL,workspace_id TEXT NOT NULL,actor_id TEXT NOT NULL,installation_id TEXT NOT NULL,environment TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(tenant_id,workspace_id,actor_id,installation_id,environment));
      CREATE TABLE IF NOT EXISTS customer_schema_drafts(tenant_id TEXT NOT NULL,bundle_id TEXT NOT NULL,revision INTEGER NOT NULL,value TEXT NOT NULL,PRIMARY KEY(tenant_id,bundle_id));
      CREATE TABLE IF NOT EXISTS customer_schema_releases(tenant_id TEXT NOT NULL,installation_id TEXT NOT NULL,environment TEXT NOT NULL,revision INTEGER NOT NULL,value TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(tenant_id,installation_id,environment,revision));
      CREATE TABLE IF NOT EXISTS customer_schema_active(tenant_id TEXT NOT NULL,installation_id TEXT NOT NULL,environment TEXT NOT NULL,revision INTEGER NOT NULL,generation INTEGER NOT NULL,PRIMARY KEY(tenant_id,installation_id,environment));
      CREATE TABLE IF NOT EXISTS customer_contributions(tenant_id TEXT NOT NULL,scope_key TEXT NOT NULL,entity_id TEXT NOT NULL,revision INTEGER NOT NULL,value TEXT NOT NULL,PRIMARY KEY(tenant_id,scope_key,entity_id));
      CREATE TABLE IF NOT EXISTS customer_edit_receipts(tenant_id TEXT NOT NULL,actor_id TEXT NOT NULL,operation_id TEXT NOT NULL,installation_id TEXT NOT NULL,environment TEXT NOT NULL,envelope TEXT NOT NULL,receipt TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(tenant_id,actor_id,operation_id));
      CREATE TABLE IF NOT EXISTS customer_schema_audit(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,installation_id TEXT NOT NULL,actor_id TEXT NOT NULL,action TEXT NOT NULL,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS customer_query_pages(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,view_hash TEXT NOT NULL,query_hash TEXT NOT NULL,value TEXT NOT NULL,expires INTEGER NOT NULL);
    `);
  }
  private check(ctx: SchemaContext) {
    if (this.closing || !ctx.authorize() || !ctx.readContext.authorize()) fail(403, "FORBIDDEN", "Current workspace access is required.");
  }
  private admin(ctx: SchemaContext) { this.check(ctx); if (!ctx.canAdmin) fail(403, "FORBIDDEN", "Schema administration requires administrator access."); }
  private tenant(ctx: SchemaContext) { return ctx.readContext.tenantId; }
  private grant(ctx: SchemaContext): SchemaGrant | undefined {
    const row = this.store.get("SELECT value FROM customer_schema_installation_grants WHERE tenant_id=? AND workspace_id=? AND actor_id=? AND installation_id=? AND environment=?", this.tenant(ctx), ctx.readContext.workspaceId, ctx.readContext.actorId, ctx.installation.id, ctx.installation.environment);
    const grant = row ? JSON.parse(row.value) as SchemaGrant : undefined;
    return grant?.revoked ? undefined : grant;
  }
  private has(ctx: SchemaContext, permission: string, record?: CanonicalRecord) {
    const grant = this.grant(ctx);
    return !!grant && grant.permissions.includes(permission) && (!record || (covers(grant.airlines, [record.scope.airline]) && covers(grant.stations, [record.scope.station])));
  }
  requirePermission(ctx: SchemaContext, permission: string) {
    this.check(ctx);
    if (!this.has(ctx, permission)) fail(403, "SCHEMA_PERMISSION_REQUIRED", "An explicit current schema permission is required.");
  }
  private audit(ctx: SchemaContext, action: string, actorId = ctx.readContext.actorId) {
    this.store.run("INSERT INTO customer_schema_audit VALUES(?,?,?,?,?,?)", randomUUID(), this.tenant(ctx), ctx.installation.id, actorId, action, this.now());
    this.store.run("DELETE FROM customer_schema_audit WHERE tenant_id=? AND id NOT IN (SELECT id FROM customer_schema_audit WHERE tenant_id=? ORDER BY created DESC,id DESC LIMIT 1000)", this.tenant(ctx), this.tenant(ctx));
  }
  private registeredPermissions(ctx: SchemaContext) {
    return [...builtInPermissions, ...this.store.all<{ id: string; label: string }>("SELECT id,label FROM customer_permissions WHERE tenant_id=? ORDER BY id", this.tenant(ctx))];
  }
  permissions(ctx: SchemaContext): string[] { this.check(ctx); return this.grant(ctx)?.permissions ?? []; }
  /** Current installation consistency metadata. The grant still owns every permission check. */
  permissionRevision(ctx: SchemaContext): number { this.check(ctx); return this.grant(ctx)?.version ?? 0; }
  permissionScope(ctx: SchemaContext, permission: string) {
    this.requirePermission(ctx, permission);
    const grant = this.grant(ctx)!;
    return { airlines: grant.airlines, stations: grant.stations };
  }
  registry(ctx: SchemaContext) { this.admin(ctx); const active = this.active(ctx); return customerRegistrySchema.parse({ contractVersion: 1, permissions: this.registeredPermissions(ctx), activeRevision: active?.revision ?? 0, bundle: active?.bundle ?? null, installation: ctx.installation }); }
  registerPermission(ctx: SchemaContext, input: unknown) {
    this.admin(ctx);
    const permission = permissionRegistrationSchema.parse(input);
    if (!permission.id.startsWith("customer.") || builtInPermissions.some((entry) => entry.id === permission.id)) fail(422, "PERMISSION_ID_RESERVED", "Customer permission IDs must use the customer namespace.");
    this.store.transaction(() => {
      this.check(ctx);
      this.store.run("INSERT INTO customer_permissions VALUES(?,?,?) ON CONFLICT(tenant_id,id) DO UPDATE SET label=excluded.label", this.tenant(ctx), permission.id, permission.label);
      this.audit(ctx, "permission.registered");
    });
    return permission;
  }
  grants(ctx: SchemaContext) {
    this.admin(ctx);
    return schemaGrantListSchema.parse({ grants: this.store.all("SELECT value FROM customer_schema_installation_grants WHERE tenant_id=? AND workspace_id=? AND installation_id=? AND environment=? ORDER BY actor_id", this.tenant(ctx), ctx.readContext.workspaceId, ctx.installation.id, ctx.installation.environment).map((row) => JSON.parse(row.value) as SchemaGrant) });
  }
  setGrant(ctx: SchemaContext, input: unknown) {
    this.admin(ctx);
    const value = schemaGrantRequestSchema.parse(input);
    if (!covers(ctx.readContext.airlines, value.airlines) || !covers(ctx.readContext.stations, value.stations)) fail(403, "SCHEMA_SCOPE_EXCEEDS_AUTHORITY", "Delegate only the current administration scope.");
    if (!this.store.get("SELECT 1 FROM tenant_memberships WHERE tenant_id=? AND actor_id=? AND revoked=0", this.tenant(ctx), value.actorId)) fail(422, "TENANT_MEMBERSHIP_REQUIRED", "A current tenant membership is required.");
    const known = new Set(this.registeredPermissions(ctx).map((permission) => permission.id));
    if (value.permissions.some((permission) => !known.has(permission))) fail(422, "SCHEMA_PERMISSION_UNKNOWN", "Every granted permission must be registered.");
    const prior = this.store.get("SELECT value FROM customer_schema_installation_grants WHERE tenant_id=? AND workspace_id=? AND actor_id=? AND installation_id=? AND environment=?", this.tenant(ctx), ctx.readContext.workspaceId, value.actorId, ctx.installation.id, ctx.installation.environment);
    const grant: SchemaGrant = { ...value, permissions: [...new Set(value.permissions)], version: prior ? JSON.parse(prior.value).version + 1 : 1, revoked: 0 };
    this.store.transaction(() => {
      this.check(ctx);
      this.store.run("INSERT INTO customer_schema_installation_grants VALUES(?,?,?,?,?,?) ON CONFLICT(tenant_id,workspace_id,actor_id,installation_id,environment) DO UPDATE SET value=excluded.value", this.tenant(ctx), ctx.readContext.workspaceId, value.actorId, ctx.installation.id, ctx.installation.environment, JSON.stringify(grant));
      this.audit(ctx, "schema.granted");
    });
    return grant;
  }
  revokeGrant(ctx: SchemaContext, actorId: string) {
    this.admin(ctx);
    const row = this.store.get("SELECT value FROM customer_schema_installation_grants WHERE tenant_id=? AND workspace_id=? AND actor_id=? AND installation_id=? AND environment=?", this.tenant(ctx), ctx.readContext.workspaceId, actorId, ctx.installation.id, ctx.installation.environment);
    if (row) {
      const grant: SchemaGrant = JSON.parse(row.value);
      grant.revoked = 1; grant.version++;
      this.store.transaction(() => {
        this.check(ctx);
        this.store.run("UPDATE customer_schema_installation_grants SET value=? WHERE tenant_id=? AND workspace_id=? AND actor_id=? AND installation_id=? AND environment=?", JSON.stringify(grant), this.tenant(ctx), ctx.readContext.workspaceId, actorId, ctx.installation.id, ctx.installation.environment);
        this.audit(ctx, "schema.revoked");
      });
    }
    return schemaGrantRevocationSchema.parse({ status: "revoked" });
  }
  private active(ctx: SchemaContext): ActiveRelease | undefined {
    const row = this.store.get("SELECT a.revision,a.generation,r.value FROM customer_schema_active a JOIN customer_schema_releases r ON r.tenant_id=a.tenant_id AND r.installation_id=a.installation_id AND r.environment=a.environment AND r.revision=a.revision WHERE a.tenant_id=? AND a.installation_id=? AND a.environment=?", this.tenant(ctx), ctx.installation.id, ctx.installation.environment);
    return row ? { revision: row.revision, generation: row.generation, bundle: JSON.parse(row.value) as SchemaBundle } : undefined;
  }
  activeRevision(ctx: SchemaContext) { this.check(ctx); return this.active(ctx)?.revision ?? 0; }
  private source(ctx: SchemaContext) {
    this.check(ctx);
    const projection = this.hooks.sourceProjection(ctx.readContext);
    const records: CanonicalRecord[] = projection.records.map((input) => {
      if ("contractVersion" in input) return canonicalRecordSchema.parse(input);
      return toCanonicalRecord(input as ConnectedRecord, this.tenant(ctx));
    }).filter((record) => record.tenantId === this.tenant(ctx) && record.namespace === ctx.installation.namespace && covers(ctx.readContext.airlines, [record.scope.airline]) && covers(ctx.readContext.stations, [record.scope.station]) && this.has(ctx, "schema.preview", record));
    this.check(ctx);
    return { ...projection, records };
  }
  private applies(ctx: SchemaContext, field: FieldDefinition, record?: CanonicalRecord) {
    return field.tenantId === this.tenant(ctx) && field.lifecycle !== "retired"
      && (!field.applicability.workspaceIds.length || field.applicability.workspaceIds.includes(ctx.readContext.workspaceId))
      && (!record || (field.entityKind === record.kind
        && (!field.applicability.airlines.length || covers(field.applicability.airlines, [record.scope.airline]))
        && (!field.applicability.stations.length || covers(field.applicability.stations, [record.scope.station]))));
  }
  private fieldAllowed(ctx: SchemaContext, field: FieldDefinition, action: keyof FieldDefinition["permissions"], record?: CanonicalRecord, bundle = this.active(ctx)?.bundle, seen = new Set<string>()): boolean {
    if (seen.has(field.fieldId) || !this.applies(ctx, field, record)) return false;
    if (action === "write" && field.owner !== "local") return false;
    const required = field.permissions[action];
    if (!required.length || !required.every((permission) => this.has(ctx, permission, record))) return false;
    if (!record) {
      const grant = this.grant(ctx)!;
      // Applicability empties are unrestricted. Grant/read empties confer no scope.
      const common = (applicable: string[], granted: string[], current: string[]) => {
        const restricted = [applicable.length ? applicable : ["*"], granted, current].filter((scopes) => !scopes.includes("*"));
        return !restricted.length || restricted[0]!.some((scope) => restricted.every((scopes) => scopes.includes(scope)));
      };
      if (!common(field.applicability.airlines, grant.airlines, ctx.readContext.airlines) || !common(field.applicability.stations, grant.stations, ctx.readContext.stations)) return false;
    }
    if (action !== "read" && !this.fieldAllowed(ctx, field, "read", record, bundle, seen)) return false;
    if (field.owner === "derived") {
      const next = new Set(seen).add(field.fieldId);
      return field.dependencies.length > 0 && field.dependencies.every((id) => {
        const dependency = bundle?.fields.find((candidate) => candidate.fieldId === id);
        return !!dependency && this.fieldAllowed(ctx, dependency, action, record, bundle, next);
      });
    }
    return true;
  }
  private scopeKey(ctx: SchemaContext, localScope: "tenant" | "workspace") {
    return stable({ tenantId: this.tenant(ctx), installationId: ctx.installation.id, environment: ctx.installation.environment,
      ...(localScope === "workspace" ? { workspaceId: ctx.readContext.workspaceId } : {}),
      ...(ctx.synthetic ? { runId: ctx.synthetic.runId, resetGeneration: ctx.synthetic.resetGeneration } : {}) });
  }
  private contribution(ctx: SchemaContext, record: CanonicalRecord, localScope: "tenant" | "workspace") {
    const entity = stable({ namespace: record.namespace, kind: record.kind, id: record.id });
    const row = this.store.get("SELECT revision,value FROM customer_contributions WHERE tenant_id=? AND scope_key=? AND entity_id=?", this.tenant(ctx), this.scopeKey(ctx, localScope), entity);
    return { entity, revision: row?.revision ?? 0, values: row ? JSON.parse(row.value) as Record<string, { definitionRevision: number; value: FieldValue; actorId: string; updatedAt: string }> : {} };
  }
  private targetValue(ctx: SchemaContext, value: FieldValue, records: CanonicalRecord[], strict = false): { value: FieldValue; targetLabel?: string } {
    if (value.state !== "known" || value.value.type !== "reference") return { value };
    const reference = value.value.value;
    let available = false;
    let targetLabel: string | undefined;
    if (reference.kind === "staffActor") {
      if (this.has(ctx, "staff.reference.read")) {
        const target = this.hooks.staffTargets?.(ctx, [reference.id]).find((target) => target.id === reference.id && target.tenantId === reference.tenantId && target.namespace === reference.namespace);
        available = !!target?.available; targetLabel = target?.label;
      }
    } else available = records.some((record) => record.id === reference.id && record.kind === reference.kind && record.namespace === reference.namespace && record.tenantId === reference.tenantId);
    if (!available && strict) fail(422, "REFERENCE_UNAVAILABLE", "The reference target is not currently available in the authorized scope.");
    return available ? { value, ...(targetLabel === undefined ? {} : { targetLabel }) } : { value: { state: "unavailable", reason: "target-unavailable" } };
  }
  private validateBundle(ctx: SchemaContext, input: unknown): SchemaBundle {
    const bundle = schemaBundleSchema.parse(input);
    if (bundle.packs.length) fail(422, "SCHEMA_UNSUPPORTED", "This release has no installed optional standard packs.");
    if (bundle.tenantId !== this.tenant(ctx)) fail(403, "SCHEMA_TENANT_MISMATCH", "The schema belongs to another tenant.");
    const known = new Set(this.registeredPermissions(ctx).map((permission) => permission.id));
    const fields = new Map(bundle.fields.map((field) => [field.fieldId, field]));
    const retained = this.store.all<{ value: string }>("SELECT value FROM customer_schema_releases WHERE tenant_id=?", this.tenant(ctx)).flatMap((row) => (JSON.parse(row.value) as SchemaBundle).fields);
    if (fields.size !== bundle.fields.length) fail(422, "SCHEMA_DUPLICATE_FIELD", "Field identities must be unique.");
    for (const field of bundle.fields) {
      const meaning = (item: FieldDefinition) => ({ type: item.type, meaning: item.meaning, nullable: item.nullable, owner: item.owner, localScope: item.localScope, entityKind: item.entityKind, namespace: item.namespace, dependencies: item.dependencies });
      if (retained.some((old) => old.fieldId === field.fieldId && stable(meaning(old)) !== stable(meaning(field)))) fail(422, "FIELD_MEANING_IMMUTABLE", "A retained field identity cannot change its meaning, type, nullability or ownership. Use a new reviewed identity.");
      if (retained.some((old) => old.fieldId === field.fieldId && old.definitionRevision === field.definitionRevision && stable(old) !== stable(field))) fail(409, "FIELD_REVISION_INVALID", "A retained field definition revision is immutable across installations.");
      if (field.tenantId !== this.tenant(ctx) || field.namespace !== `custom.${this.tenant(ctx)}` || !field.fieldId.startsWith(`${field.namespace}.`)) fail(422, "SCHEMA_FIELD_ID_INVALID", "Customer fields must retain tenant-qualified customer identities.");
      if (Object.values(field.permissions).flat().some((permission) => !known.has(permission))) fail(422, "SCHEMA_PERMISSION_UNKNOWN", "Every field permission must be registered before publication.");
      if (Object.values(field.permissions).flat().some((permission) => !permission.startsWith("customer."))) fail(422, "SCHEMA_PERMISSION_INVALID", "Field access must use registered customer rights. Built-in preview, reference and approval rights retain their separate purposes.");
      if (!field.permissions.read.length || (field.owner === "local" && !field.permissions.write.length)) fail(422, "SCHEMA_PERMISSION_REQUIRED", "Fields require explicit read and local-edit permissions.");
      if (!covers(ctx.readContext.airlines, field.applicability.airlines.length ? field.applicability.airlines : ["*"]) || !covers(ctx.readContext.stations, field.applicability.stations.length ? field.applicability.stations : ["*"])) fail(403, "SCHEMA_SCOPE_EXCEEDS_AUTHORITY", "Field applicability must stay inside administration scope.");
      if (field.dependencies.some((dependency) => !fields.has(dependency))) fail(422, "SCHEMA_DEPENDENCY_UNAVAILABLE", "Every field dependency must be declared.");
      if (field.owner === "derived" && field.dependencies.length !== 1) fail(422, "DERIVATION_UNSUPPORTED", "This release supports one approved identity dependency for a derived field.");
      if (field.owner === "derived") {
        const dependency = fields.get(field.dependencies[0]!)!;
        if (dependency.entityKind !== field.entityKind || stable(dependency.type) !== stable(field.type)) fail(422, "DERIVATION_UNSUPPORTED", "An identity derivation must preserve its source entity and declared type.");
      }
    }
    const visiting = new Set<string>(), visited = new Set<string>();
    const visit = (id: string) => {
      if (visiting.has(id)) fail(422, "SCHEMA_DEPENDENCY_CYCLE", "Field dependencies cannot form a cycle.");
      if (visited.has(id)) return;
      visiting.add(id);
      for (const dependency of fields.get(id)!.dependencies) visit(dependency);
      visiting.delete(id); visited.add(id);
    };
    for (const id of fields.keys()) visit(id);
    const mapped = new Set<string>();
    for (const mapping of bundle.mappings) {
      const field = fields.get(mapping.fieldId);
      if (!field || field.owner !== "provider" || field.entityKind !== mapping.sourceKind || mapped.has(mapping.fieldId)) fail(422, "SCHEMA_MAPPING_INVALID", "Each provider mapping requires one matching provider-owned field.");
      if (mapping.namespace && mapping.namespace !== ctx.installation.namespace) fail(422, "SCHEMA_MAPPING_SCOPE_INVALID", "Mappings must bind the selected installation namespace.");
      if (mapping.connectionId) {
        let installation: Pick<CustomerInstallation, "namespace" | "environment"> | undefined;
        try { installation = this.hooks.connectionInstallation?.(ctx, mapping.connectionId); }
        catch (error) { if (!(error instanceof HttpError)) throw error; }
        if (!installation || installation.namespace !== ctx.installation.namespace || installation.environment !== ctx.installation.environment) fail(422, "SCHEMA_MAPPING_SCOPE_INVALID", "An explicit mapping connection must belong to the authorized selected installation.");
      }
      if (mapping.selector.some((part) => ["__proto__", "prototype", "constructor"].includes(part))) fail(422, "SCHEMA_MAPPING_INVALID", "Use bounded declared source selectors.");
      if (mapping.selector.length !== 1) fail(422, "SCHEMA_MAPPING_UNSUPPORTED", "The current approved attribute source supports one declared attribute selector.");
      const types: Record<string, string[]> = { identity: [field.type.kind], string: ["text"], boolean: ["boolean"], integer: ["integer"], decimal: ["decimal", "measurement"], enum: ["enum"] };
      if (!types[mapping.conversion]!.includes(field.type.kind) || field.type.kind === "reference") fail(422, "SCHEMA_MAPPING_UNSUPPORTED", "Choose a conversion supported by the declared field type and source interface.");
      mapped.add(mapping.fieldId);
    }
    for (const field of bundle.fields) if (field.owner === "provider" && !mapped.has(field.fieldId)) fail(422, "SCHEMA_MAPPING_REQUIRED", "Provider-owned fields require a declared mapping.");
    for (const item of [...bundle.forms, ...bundle.layouts]) if (item.fieldIds.some((id) => !fields.has(id) || fields.get(id)!.entityKind !== item.entityKind)) fail(422, "SCHEMA_LAYOUT_INVALID", "Forms and layouts must reference fields on their declared entity.");
    for (const form of bundle.forms) if (form.requiredFieldIds.some((id) => !form.fieldIds.includes(id))) fail(422, "SCHEMA_FORM_INVALID", "Capture requirements must belong to their named form.");
    for (const form of bundle.forms) {
      const localScopes = new Set(form.fieldIds.map((id) => fields.get(id)!).filter((field) => field.owner === "local").map((field) => field.localScope));
      if (localScopes.size > 1) fail(422, "CAPTURE_SCOPE_MIXED", "A capture form must use one declared local contribution scope.");
    }
    return bundle;
  }
  saveDraft(ctx: SchemaContext, input: unknown) {
    this.admin(ctx);
    const bundle = this.validateBundle(ctx, input);
    const prior = this.store.get("SELECT revision,value FROM customer_schema_drafts WHERE tenant_id=? AND bundle_id=?", this.tenant(ctx), bundle.bundleId);
    if (prior && bundle.revision <= prior.revision && stable(bundle) !== stable(JSON.parse(prior.value))) fail(409, "SCHEMA_DRAFT_CONFLICT", "Advance the draft revision before replacing a different draft.");
    this.store.transaction(() => {
      this.check(ctx);
      this.store.run("INSERT INTO customer_schema_drafts VALUES(?,?,?,?) ON CONFLICT(tenant_id,bundle_id) DO UPDATE SET revision=excluded.revision,value=excluded.value", this.tenant(ctx), bundle.bundleId, bundle.revision, JSON.stringify(bundle));
      this.audit(ctx, "schema.draft.saved");
    });
    return bundle;
  }
  publish(ctx: SchemaContext, input: unknown) {
    this.admin(ctx);
    const request = publishSchemaRequestSchema.parse(input);
    const bundle = this.validateBundle(ctx, request.bundle);
    return this.store.transaction(() => {
      this.check(ctx);
      const prior = this.active(ctx);
      if ((prior?.revision ?? 0) !== request.expectedActiveRevision) fail(409, "SCHEMA_PUBLICATION_CONFLICT", "The active schema changed. Review the current revision.");
      if (bundle.revision <= (prior?.revision ?? 0)) fail(409, "SCHEMA_REVISION_INVALID", "Publish a new immutable schema revision.");
      const retained = new Map<string, FieldDefinition>();
      for (const row of this.store.all<{ value: string }>("SELECT value FROM customer_schema_releases WHERE tenant_id=? AND installation_id=? AND environment=? AND revision<=?", this.tenant(ctx), ctx.installation.id, ctx.installation.environment, prior?.revision ?? 0)) {
        for (const old of (JSON.parse(row.value) as SchemaBundle).fields) if (!retained.has(old.fieldId) || retained.get(old.fieldId)!.definitionRevision < old.definitionRevision) retained.set(old.fieldId, old);
      }
      for (const field of bundle.fields) {
        const old = retained.get(field.fieldId);
        if (!old) continue;
        if (field.definitionRevision < old.definitionRevision || stable(old) !== stable(field) && field.definitionRevision <= old.definitionRevision) fail(409, "FIELD_REVISION_INVALID", "Retain the latest unchanged definition or advance a changed field revision.");
      }
      if (this.store.get("SELECT 1 FROM customer_schema_releases WHERE tenant_id=? AND installation_id=? AND environment=? AND revision=?", this.tenant(ctx), ctx.installation.id, ctx.installation.environment, bundle.revision)) fail(409, "SCHEMA_REVISION_EXISTS", "This immutable release revision already exists.");
      this.store.run("INSERT INTO customer_schema_releases VALUES(?,?,?,?,?,?)", this.tenant(ctx), ctx.installation.id, ctx.installation.environment, bundle.revision, JSON.stringify(bundle), this.now());
      this.store.run("INSERT INTO customer_schema_active VALUES(?,?,?,?,?) ON CONFLICT(tenant_id,installation_id,environment) DO UPDATE SET revision=excluded.revision,generation=excluded.generation", this.tenant(ctx), ctx.installation.id, ctx.installation.environment, bundle.revision, (prior?.generation ?? 0) + 1);
      this.audit(ctx, "schema.published");
      return { contractVersion: 1, schemaRevision: bundle.revision, generation: (prior?.generation ?? 0) + 1, schemaHash: hash(bundle) };
    });
  }
  private projectedValue(ctx: SchemaContext, bundle: SchemaBundle, field: FieldDefinition, record: CanonicalRecord, records: CanonicalRecord[]): CustomerProjection["records"][number]["fields"][number] {
    let value: FieldValue;
    let provenance: CanonicalRecord["provenance"];
    let contribution: { actorId?: string; updatedAt: string; revision: number } | undefined;
    let derivation: CustomerProjection["records"][number]["fields"][number]["derivation"];
    if (field.owner === "local") {
      const current = this.contribution(ctx, record, field.localScope!);
      const entry = current.values[field.fieldId];
      if (!entry) value = { state: "unset" };
      else {
        // Published field identities preserve meaning/type. Labels and tighter
        // access do not erase a contribution; changed value constraints still validate.
        try { value = validateFieldValue(field, entry.value); }
        catch { value = { state: "quarantined", code: "DEFINITION_CHANGED" }; }
      }
      if (entry) {
        const authorVisible = entry.actorId === ctx.readContext.actorId || (this.has(ctx, "staff.reference.read", record) && !!this.hooks.staffTargets?.(ctx, [entry.actorId]).some((target) => target.id === entry.actorId && target.tenantId === this.tenant(ctx) && target.namespace === "tenant-staff" && target.available));
        contribution = { ...(authorVisible ? { actorId: entry.actorId } : {}), updatedAt: entry.updatedAt, revision: current.revision };
      }
    } else if (field.owner === "provider") {
      const mapping = bundle.mappings.find((candidate) => candidate.fieldId === field.fieldId);
      if (!mapping || (mapping.namespace && mapping.namespace !== record.namespace) || (mapping.connectionId && mapping.connectionId !== record.provenance?.connectionId)) value = { state: "unavailable", reason: "unsupported" };
      else {
        try {
          const observed = this.hooks.providerAttribute?.(ctx, record, mapping, field);
          provenance = observed?.provenance;
          value = observed ? validateFieldValue(field, observed.value) : { state: "unavailable", reason: "not-provided" };
        } catch { value = { state: "quarantined", code: "MAPPING_INVALID" }; }
      }
    } else {
      const dependency = bundle.fields.find((candidate) => candidate.fieldId === field.dependencies[0]);
      if (!dependency || !this.fieldAllowed(ctx, dependency, "read", record, bundle)) value = { state: "unavailable", reason: "unsupported" };
      else {
        const input = this.projectedValue(ctx, bundle, dependency, record, records);
        derivation = { kind: "identity", fieldId: dependency.fieldId, definitionRevision: dependency.definitionRevision };
        try { value = validateFieldValue(field, input.value); }
        catch { value = { state: "quarantined", code: "DERIVATION_INVALID" }; }
      }
    }
    const target = this.targetValue(ctx, value, records);
    return { fieldId: field.fieldId, definitionRevision: field.definitionRevision, ...target, ...(provenance ? { provenance } : {}), ...(contribution ? { contribution } : {}), ...(derivation ? { derivation } : {}) };
  }
  private viewId(ctx: SchemaContext, action: "read" | "search" | "export" | "ai" = "read") {
    return hash({ actorId: ctx.readContext.actorId, tenant: this.tenant(ctx), installation: ctx.installation, synthetic: ctx.synthetic, workspace: ctx.readContext.workspaceId, visibilityVersion: ctx.readContext.visibilityVersion, airlines: ctx.readContext.airlines, stations: ctx.readContext.stations, capabilities: ctx.readContext.capabilities, grant: this.grant(ctx), action });
  }
  private fieldMetadata(ctx: SchemaContext, bundle: SchemaBundle | undefined, fields: FieldDefinition[], action: "read" | "search" | "export" | "ai") {
    const visible = new Set(fields.map((field) => field.fieldId));
    const layouts = (bundle?.layouts ?? []).map((layout) => ({ ...layout, fieldIds: layout.fieldIds.filter((id) => visible.has(id)) })).filter((layout) => layout.fieldIds.length);
    // Hide an unusable capture form as a whole. Its hidden required inputs cannot be bypassed or disclosed.
    const forms = (bundle?.forms ?? []).filter((form) => form.fieldIds.some((id) => visible.has(id)) && form.requiredFieldIds.every((id) => visible.has(id))).map((form) => ({ ...form, fieldIds: form.fieldIds.filter((id) => visible.has(id)) }));
    const unavailableForms = (bundle?.forms ?? []).filter((form) => form.fieldIds.some((id) => visible.has(id)) && form.requiredFieldIds.some((id) => {
      const field = bundle?.fields.find((candidate) => candidate.fieldId === id);
      return !!field && !this.fieldAllowed(ctx, field, action, undefined, bundle);
    })).map(({ formId, entityKind, label }) => ({ formId, entityKind, label, code: "CAPTURE_UNAVAILABLE" as const }));
    return { layouts, forms, unavailableForms };
  }
  fieldCatalog(ctx: SchemaContext) {
    this.requirePermission(ctx, "schema.preview");
    const active = this.active(ctx);
    const fields = (active?.bundle.fields ?? []).filter((field) => this.fieldAllowed(ctx, field, "read", undefined, active?.bundle));
    const metadata = this.fieldMetadata(ctx, active?.bundle, fields, "read");
    this.check(ctx);
    return customerFieldCatalogSchema.parse({ contractVersion: 1, schemaRevision: active?.revision ?? 0, generation: active?.generation ?? 0, viewId: this.viewId(ctx), fields, ...metadata });
  }
  private projection(ctx: SchemaContext, bundle: SchemaBundle | undefined, mask?: string[], action: "read" | "search" | "export" | "ai" = "read"): CustomerProjection {
    const source = this.source(ctx);
    const active = this.active(ctx);
    const fields = (bundle?.fields ?? []).filter((field) => (!mask || mask.includes(field.fieldId)) && this.fieldAllowed(ctx, field, action, undefined, bundle)).slice(0, 20);
    const records = source.records.map((record) => ({ record,
      contributionRevision: Math.max(this.contribution(ctx, record, "tenant").revision, this.contribution(ctx, record, "workspace").revision),
      contributionRevisions: { tenant: this.contribution(ctx, record, "tenant").revision, workspace: this.contribution(ctx, record, "workspace").revision },
      fields: fields.filter((field) => this.fieldAllowed(ctx, field, action, record, bundle)).map((field) => this.projectedValue(ctx, bundle!, field, record, source.records)),
      ...(this.hooks.actions ? { actions: this.hooks.actions(ctx, record) } : {}),
    }));
    const { layouts, forms, unavailableForms } = this.fieldMetadata(ctx, bundle, fields, action);
    const viewId = this.viewId(ctx, action);
    const fingerprint = hash({ sourceGeneration: source.generation, sourceCursor: source.cursor, schemaRevision: bundle?.revision ?? 0, generation: active?.generation ?? 0, records, fields, layouts, forms, unavailableForms });
    return { contractVersion: 1, schemaRevision: bundle?.revision ?? 0, generation: active?.generation ?? 0, sourceGeneration: source.generation, viewId, cursor: `${viewId}:${fingerprint}`, fields, layouts, forms, unavailableForms, records, coverage: { state: ctx.synthetic ? "complete" : "unknown" }, nextCursor: null };
  }
  preview(ctx: SchemaContext, input: unknown = {}) {
    this.requirePermission(ctx, "schema.preview");
    const request = customerPreviewRequestSchema.parse(input);
    if (request.bundle) this.admin(ctx);
    const bundle = request.bundle ? this.validateBundle(ctx, request.bundle) : this.active(ctx)?.bundle;
    const projection = this.projection(ctx, bundle, request.fields);
    return customerProjectionSchema.parse({ ...projection, records: projection.records.slice(0, 100) });
  }
  snapshot(ctx: SchemaContext, input: unknown = {}) {
    this.requirePermission(ctx, "schema.preview");
    const request = customerSnapshotRequestSchema.parse(input);
    this.checkReader(request.reader);
    const projection = this.projection(ctx, this.active(ctx)?.bundle, request.fields);
    return this.page(ctx, projection, { type: "snapshot", ...request, cursor: undefined }, request.cursor, 100);
  }
  private page(ctx: SchemaContext, projection: CustomerProjection, query: unknown, cursor: string | undefined, limit: number): CustomerProjection {
    const queryHash = hash(query);
    let id: string, offset: number, saved: CustomerProjection;
    if (cursor) {
      if (!/^[a-f0-9-]{36}:\d+$/.test(cursor)) fail(400, "CURSOR_INVALID", "Use the complete opaque query cursor.");
      const [pageId, index] = cursor.split(":");
      const row = this.store.get("SELECT * FROM customer_query_pages WHERE id=? AND tenant_id=?", pageId, this.tenant(ctx));
      if (!row || row.expires <= this.now()) fail(410, "CURSOR_EXPIRED", "The bounded page snapshot expired. Start a fresh query.");
      if (row.view_hash !== projection.cursor || row.query_hash !== queryHash) fail(409, "VIEW_REPLACEMENT_REQUIRED", "The authorized view changed. Start a fresh query.");
      id = pageId!; offset = Number(index); saved = JSON.parse(row.value) as CustomerProjection;
      if (!Number.isSafeInteger(offset) || offset < 0 || offset >= saved.records.length || offset % limit !== 0) fail(400, "CURSOR_INVALID", "The query cursor position is invalid.");
    } else {
      id = randomUUID(); offset = 0; saved = projection;
      this.store.run("DELETE FROM customer_query_pages WHERE expires<=?", this.now());
      this.store.run("INSERT INTO customer_query_pages VALUES(?,?,?,?,?,?)", id, this.tenant(ctx), projection.cursor, queryHash, JSON.stringify(saved), this.now() + 60000);
      this.store.run("DELETE FROM customer_query_pages WHERE tenant_id=? AND id NOT IN (SELECT id FROM customer_query_pages WHERE tenant_id=? ORDER BY expires DESC,id DESC LIMIT 100)", this.tenant(ctx), this.tenant(ctx));
    }
    this.check(ctx);
    const next = offset + limit;
    return customerProjectionSchema.parse({ ...saved, records: saved.records.slice(offset, next), nextCursor: next < saved.records.length ? `${id}:${next}` : null });
  }
  private checkReader(reader?: { versions: number[]; features: string[] }) {
    if (!reader) return;
    const supported = new Set(["typed-fields-v1", "local-capture-v1", "references-v1"]);
    if (!reader.versions.includes(1) || reader.features.some((feature) => !supported.has(feature))) fail(422, "SCHEMA_UPGRADE_REQUIRED", "The declared client contract or mandatory renderer features are unsupported.");
  }
  private queryProjection(ctx: SchemaContext, input: unknown, action: "read" | "export" | "ai") {
    this.requirePermission(ctx, "schema.preview");
    const query = customerQuerySchema.parse(input);
    this.checkReader(query.reader);
    const bundle = this.active(ctx)?.bundle;
    const visibleFields = (bundle?.fields ?? []).filter((field) => field.entityKind === query.kind && this.fieldAllowed(ctx, field, action));
    const lookup = new Map(visibleFields.map((field) => [field.fieldId, field]));
    for (const field of query.fields.required) if (!lookup.has(field)) fail(422, "FIELD_UNAVAILABLE", "A required field is unavailable in the authorized view.");
    for (const filter of query.filters) {
      const field = lookup.get(filter.fieldId);
      if (!field || !this.fieldAllowed(ctx, field, "search")) fail(403, "FIELD_UNAVAILABLE", "A query field is unavailable in the authorized view.");
      if (filter.value) validateFieldValue(field, { state: "known", value: filter.value });
      if (filter.op === "startsWith" && field.type.kind !== "text") fail(422, "SCHEMA_UNSUPPORTED", "Prefix filtering is supported only for text.");
      if (["lt", "lte", "gt", "gte"].includes(filter.op) && ["reference", "boolean", "enum"].includes(field.type.kind)) fail(422, "SCHEMA_UNSUPPORTED", "The field does not support ordered comparison.");
    }
    for (const sort of query.sorts) if (!lookup.has(sort.fieldId) || !this.fieldAllowed(ctx, lookup.get(sort.fieldId)!, "search")) fail(403, "FIELD_UNAVAILABLE", "A sort field is unavailable in the authorized view.");
    const selected = [...query.fields.required, ...query.fields.optional.filter((id) => lookup.has(id))];
    const needed = [...new Set([...selected, ...query.filters.map((filter) => filter.fieldId), ...query.sorts.map((sort) => sort.fieldId)])];
    if (needed.length > 20) fail(422, "LIMIT_EXCEEDED", "The complete query requires more than twenty fields.");
    const projection = this.projection(ctx, bundle, needed, action);
    const value = (row: CustomerProjection["records"][number], id: string) => row.fields.find((field) => field.fieldId === id)?.value;
    projection.records = projection.records.filter((row) => row.record.kind === query.kind && query.filters.every((filter) => {
      const field = value(row, filter.fieldId);
      if (filter.op === "isNull") return field?.state === "null";
      if (filter.op === "isUnset") return field?.state === "unset";
      if (field?.state !== "known") return false;
      const relation = this.compareValues(field.value.value, filter.value!.value, lookup.get(filter.fieldId)!.type.kind);
      switch (filter.op) {
        case "eq": return relation === 0;
        case "ne": return relation !== 0;
        case "lt": return relation < 0;
        case "lte": return relation <= 0;
        case "gt": return relation > 0;
        case "gte": return relation >= 0;
        case "startsWith": return String(field.value.value).startsWith(String(filter.value!.value));
      }
    }));
    projection.records.sort((a, b) => {
      for (const sort of query.sorts) {
        const left = value(a, sort.fieldId), right = value(b, sort.fieldId);
        const rank = (field: FieldValue | undefined) => field?.state === "known" ? 0 : field?.state === "null" ? 1 : field?.state === "unset" ? 2 : 3;
        let comparison = rank(left) - rank(right);
        if (left?.state === "known" && right?.state === "known") comparison = this.compareValues(left.value.value, right.value.value, lookup.get(sort.fieldId)!.type.kind);
        if (comparison) return sort.direction === "asc" ? comparison : -comparison;
      }
      return a.record.id < b.record.id ? -1 : a.record.id > b.record.id ? 1 : 0;
    });
    projection.fields = projection.fields.filter((field) => selected.includes(field.fieldId));
    projection.layouts = projection.layouts.map((layout) => ({ ...layout, fieldIds: layout.fieldIds.filter((id) => selected.includes(id)) })).filter((layout) => layout.fieldIds.length);
    projection.forms = projection.forms.filter((form) => form.requiredFieldIds.every((id) => selected.includes(id))).map((form) => ({ ...form, fieldIds: form.fieldIds.filter((id) => selected.includes(id)) }));
    projection.unavailableForms = projection.unavailableForms?.filter((unavailable) => bundle?.forms.find((form) => form.formId === unavailable.formId)?.fieldIds.some((id) => selected.includes(id)));
    projection.records = projection.records.map((row) => ({ ...row, fields: row.fields.filter((field) => selected.includes(field.fieldId)) }));
    return { query, projection };
  }
  private compareValues(a: unknown, b: unknown, kind: FieldDefinition["type"]["kind"]): number {
    if (kind === "decimal" || kind === "measurement") {
      const [aw, af = ""] = String(a).split("."), [bw, bf = ""] = String(b).split(".");
      const scale = Math.max(af.length, bf.length);
      const convert = (whole: string, fraction: string) => BigInt(`${whole.startsWith("-") ? "-" : ""}${whole.replace(/^-/, "")}${fraction.padEnd(scale, "0")}`);
      const x = convert(aw!, af), y = convert(bw!, bf);
      return x < y ? -1 : x > y ? 1 : 0;
    }
    if (kind === "integer") return Number(a) < Number(b) ? -1 : Number(a) > Number(b) ? 1 : 0;
    const x = typeof a === "object" ? stable(a) : String(a), y = typeof b === "object" ? stable(b) : String(b);
    return x < y ? -1 : x > y ? 1 : 0;
  }
  query(ctx: SchemaContext, input: unknown) { const { query, projection } = this.queryProjection(ctx, input, "read"); return this.page(ctx, projection, { ...query, cursor: undefined }, query.cursor, query.limit); }
  private maskedProjection(ctx: SchemaContext, input: unknown, action: "export" | "ai") {
    this.requirePermission(ctx, "schema.preview");
    const request = customerSnapshotRequestSchema.parse(input);
    this.checkReader(request.reader);
    const projection = this.projection(ctx, this.active(ctx)?.bundle, request.fields, action);
    return this.page(ctx, projection, { type: action, ...request, cursor: undefined }, request.cursor, 100);
  }
  export(ctx: SchemaContext, input: unknown = {}) {
    if (!input || typeof input !== "object" || !("contractVersion" in input)) return this.maskedProjection(ctx, input, "export");
    const { query, projection } = this.queryProjection(ctx, input, "export"); return this.page(ctx, projection, { ...query, cursor: undefined }, query.cursor, query.limit);
  }
  tool(ctx: SchemaContext, input: unknown = {}) {
    if (!input || typeof input !== "object" || !("contractVersion" in input)) return this.maskedProjection(ctx, input, "ai");
    const { query, projection } = this.queryProjection(ctx, input, "ai"); return this.page(ctx, projection, { ...query, cursor: undefined }, query.cursor, query.limit);
  }
  /** Exact AI field projection. It creates no broad snapshot or paging cache. */
  delegatedField(ctx: SchemaContext, entity: EntityReference, fieldId: string) {
    this.requirePermission(ctx, "schema.preview");
    const active = this.active(ctx), field = active?.bundle.fields.find(candidate => candidate.fieldId === fieldId);
    if (!active || !field) return undefined;
    const { record, records } = this.editTarget(ctx, entity);
    if (!this.fieldAllowed(ctx, field, "read", record) || !this.fieldAllowed(ctx, field, "ai", record)) return undefined;
    const value = this.projectedValue(ctx, active.bundle, field, record, records);
    this.check(ctx);
    return { schemaRevision: active.revision, permissionRevision: this.permissionRevision(ctx), definition: field,
      contributionRevision: this.contribution(ctx, record, field.localScope ?? "tenant").revision,
      writable: this.fieldAllowed(ctx, field, "write", record), value };
  }
  delegatedStaffChoices(ctx: SchemaContext, ids?: string[]) {
    this.requirePermission(ctx, "staff.reference.read");
    if (ids && (ids.length > 100 || new Set(ids).size !== ids.length)) fail(422, "LIMIT_EXCEEDED", "Resolve bounded distinct staff targets.");
    const targets = (this.hooks.staffTargets?.(ctx, ids) ?? []).filter(target => target.available).slice(0, 100);
    this.check(ctx);
    return targets;
  }
  private editTarget(ctx: SchemaContext, entity: EntityReference, retained = false) {
    const records = this.source(ctx).records;
    if (retained && !records.some(record => record.id === entity.id && record.kind === entity.kind)) {
      this.check(ctx);
      const projection = this.hooks.retainedSourceProjection?.(ctx.readContext, entity);
      const historical = (projection?.records ?? []).map(input => toCanonicalRecord(input, this.tenant(ctx))).filter(record => record.tenantId === this.tenant(ctx) && record.namespace === ctx.installation.namespace && covers(ctx.readContext.airlines, [record.scope.airline]) && covers(ctx.readContext.stations, [record.scope.station]) && this.has(ctx, "schema.preview", record));
      records.push(...historical);
      this.check(ctx);
    }
    const record = records.find((record) => record.id === entity.id && record.kind === entity.kind && record.tenantId === entity.tenantId && record.namespace === entity.namespace);
    if (!record) fail(404, "ENTITY_UNAVAILABLE", "The entity is unavailable in the current authorized installation.");
    return { record, records };
  }
  private checkScope(ctx: SchemaContext, scope: { tenantId: string; installationId: string; environment: string; workspaceId?: string; runId?: string; resetGeneration?: number }) {
    if (scope.tenantId !== this.tenant(ctx) || scope.installationId !== ctx.installation.id || scope.environment !== ctx.installation.environment || (scope.workspaceId !== undefined && scope.workspaceId !== ctx.readContext.workspaceId) || scope.runId !== ctx.synthetic?.runId || scope.resetGeneration !== ctx.synthetic?.resetGeneration) fail(403, "VALUE_SCOPE_MISMATCH", "The contribution scope does not match the authorized installation and execution.");
  }
  private retainedFieldPolicy(ctx: SchemaContext, fieldId: string, publishedRevision: number) {
    const release = this.store.get("SELECT value FROM customer_schema_releases r WHERE tenant_id=? AND installation_id=? AND environment=? AND revision<=? AND EXISTS (SELECT 1 FROM json_each(r.value,'$.fields') f WHERE json_extract(f.value,'$.fieldId')=?) ORDER BY revision DESC LIMIT 1", this.tenant(ctx), ctx.installation.id, ctx.installation.environment, publishedRevision, fieldId);
    if (!release) return undefined;
    const bundle = JSON.parse(release.value) as SchemaBundle;
    return { bundle, field: bundle.fields.find((field) => field.fieldId === fieldId)! };
  }
  private receiptVisible(ctx: SchemaContext, receipt: LocalEditReceipt) {
    this.checkScope(ctx, receipt.scope);
    const { record, records } = this.editTarget(ctx, receipt.entity, true);
    const active = this.active(ctx);
    const release = this.store.get("SELECT value FROM customer_schema_releases WHERE tenant_id=? AND installation_id=? AND environment=? AND revision=?", this.tenant(ctx), ctx.installation.id, ctx.installation.environment, receipt.schemaRevision);
    const original = release ? JSON.parse(release.value) as SchemaBundle : undefined;
    for (const change of receipt.changes) {
      const retained = original?.fields.find((field) => field.fieldId === change.fieldId && field.definitionRevision === change.definitionRevision);
      const current = active?.bundle.fields.find((field) => field.fieldId === change.fieldId);
      const policy = current ? { field: current, bundle: active!.bundle } : this.retainedFieldPolicy(ctx, change.fieldId, active?.revision ?? 0);
      // Retirement hides current projections and edits, but does not erase the
      // committed receipt. Removal retains the latest published access policy;
      // the original release only interprets the committed changes.
      if (!retained || !policy || !this.fieldAllowed(ctx, { ...policy.field, lifecycle: "active" }, "read", record, policy.bundle)) fail(404, "RECEIPT_UNAVAILABLE", "The original receipt is unavailable in the current authorized view.");
      try { validateFieldValue(retained, change.op === "unset" ? { state: "unset" } : change.value); }
      catch { fail(404, "RECEIPT_UNAVAILABLE", "The original receipt is unavailable in the current authorized view."); }
      if (change.op === "set" && change.value.state === "known" && change.value.value.type === "reference") this.targetValue(ctx, change.value, records, true);
    }
  }
  receipt(ctx: SchemaContext, operationId: string): LocalEditReceipt {
    this.requirePermission(ctx, "schema.preview");
    const row = this.store.get("SELECT receipt FROM customer_edit_receipts WHERE tenant_id=? AND actor_id=? AND operation_id=? AND installation_id=? AND environment=?", this.tenant(ctx), ctx.readContext.actorId, operationId, ctx.installation.id, ctx.installation.environment);
    if (!row) fail(404, "RECEIPT_UNAVAILABLE", "The original receipt is unavailable in this installation.");
    const receipt = localEditReceiptSchema.parse(JSON.parse(row.receipt));
    this.receiptVisible(ctx, receipt);
    return receipt;
  }
  original(ctx: SchemaContext, operationId: string) {
    const receipt = this.receipt(ctx, operationId);
    const saved = this.store.get("SELECT envelope FROM customer_edit_receipts WHERE tenant_id=? AND actor_id=? AND operation_id=? AND installation_id=? AND environment=?", this.tenant(ctx), ctx.readContext.actorId, operationId, ctx.installation.id, ctx.installation.environment);
    if (!saved) fail(404, "RECEIPT_UNAVAILABLE", "The exact original edit is unavailable in this installation.");
    const result = originalLocalEditResultSchema.parse({ actorId: ctx.readContext.actorId, request: JSON.parse(saved.envelope), receipt });
    this.check(ctx);
    return result;
  }
  receiptViewId(ctx: SchemaContext, operationId: string) {
    this.receipt(ctx, operationId);
    this.check(ctx);
    return this.viewId(ctx);
  }
  edit(ctx: SchemaContext, input: unknown, admit?: (request: LocalEditRequest) => void): LocalEditReceipt {
    return this.editAs(ctx, input, admit);
  }
  /** Current policy is the named delegator's. The effect and receipt belong to the agent. */
  editDelegated(ctx: SchemaContext, input: unknown, attribution: AgentExecutionAttribution, admit: (request: LocalEditRequest) => void): LocalEditReceipt {
    const execution = agentExecutionAttributionSchema.parse(attribution);
    if (execution.delegatorActorId !== ctx.readContext.actorId || execution.agentActorId === ctx.readContext.actorId)
      fail(403, "AGENT_AUTHORITY_DENIED", "The field edit requires distinct agent and policy principals.");
    return this.editAs(ctx, input, admit, execution);
  }
  private editAs(ctx: SchemaContext, input: unknown, admit?: (request: LocalEditRequest) => void, execution?: AgentExecutionAttribution): LocalEditReceipt {
    this.requirePermission(ctx, "schema.preview");
    const request = localEditRequestSchema.parse(input);
    this.checkScope(ctx, request.scope);
    const actorId = execution?.agentActorId ?? ctx.readContext.actorId;
    const existing = this.store.get("SELECT envelope,receipt FROM customer_edit_receipts WHERE tenant_id=? AND actor_id=? AND operation_id=?", this.tenant(ctx), actorId, request.operationId);
    if (existing) {
      if (stable(JSON.parse(existing.envelope)) !== stable(request)) fail(409, "OPERATION_ID_REUSED", "This operation identity already belongs to a different edit.");
      const receipt = localEditReceiptSchema.parse(JSON.parse(existing.receipt));
      if (stable(receipt.agentExecution ?? null) !== stable(execution ?? null)) fail(409, "OPERATION_ID_REUSED", "This operation belongs to different agent execution authority.");
      this.receiptVisible(ctx, receipt);
      if (execution) {
        const { record } = this.editTarget(ctx, request.entity, true), active = this.active(ctx);
        for (const change of request.changes) {
          const field = active?.bundle.fields.find(candidate => candidate.fieldId === change.fieldId);
          if (!field || !this.fieldAllowed(ctx, field, "ai", record)) fail(403, "FIELD_UNAVAILABLE", "The original field is unavailable to AI work.");
        }
      }
      return receipt;
    }
    return this.store.transaction(() => {
      this.check(ctx);
      const active = this.active(ctx);
      if (!active || active.revision !== request.schemaRevision) fail(409, "SCHEMA_CONFLICT", "Refresh the active schema before editing.");
      const { record, records } = this.editTarget(ctx, request.entity);
      const localScope = request.scope.workspaceId === undefined ? "tenant" : "workspace";
      const current = this.contribution(ctx, record, localScope);
      if (current.revision !== request.expectedContributionRevision) fail(409, "EDIT_CONFLICT", "Another desk changed these contributions. Review the current revision.");
      const values = { ...current.values };
      for (const change of request.changes) {
        const field = active.bundle.fields.find((field) => field.fieldId === change.fieldId);
        if (!field || !this.fieldAllowed(ctx, field, "write", record)) fail(403, "FIELD_UNAVAILABLE", "The field is not locally editable in the current authorized scope.");
        if (execution && (!this.fieldAllowed(ctx, field, "read", record) || !this.fieldAllowed(ctx, field, "ai", record)))
          fail(403, "FIELD_UNAVAILABLE", "The delegated edit requires current read and AI field permission.");
        if (field.localScope !== localScope) fail(422, "LOCAL_SCOPE_MISMATCH", "Every edit must use its declared local contribution scope.");
        if (field.definitionRevision !== change.definitionRevision) fail(409, "FIELD_REVISION_INVALID", "Refresh the changed field definition.");
        const value = validateFieldValue(field, change.op === "unset" ? { state: "unset" } : change.value);
        this.targetValue(ctx, value, records, true);
        values[field.fieldId] = { definitionRevision: field.definitionRevision, value, actorId, updatedAt: new Date(this.now()).toISOString() };
      }
      if (request.formId) {
        const form = active.bundle.forms.find((form) => form.formId === request.formId && form.entityKind === record.kind);
        if (!form) fail(422, "CAPTURE_UNAVAILABLE", "The named capture form is unavailable.");
        if (request.changes.some((change) => !form.fieldIds.includes(change.fieldId))) fail(422, "CAPTURE_FIELD_INVALID", "A form save can change only its configured fields.");
        for (const id of form.requiredFieldIds) {
          const field = active.bundle.fields.find((field) => field.fieldId === id)!;
          if (!this.fieldAllowed(ctx, field, "read", record)) fail(403, "CAPTURE_UNAVAILABLE", "The capture form has unavailable required inputs.");
          const candidate = field.owner === "local" && field.localScope === localScope ? values[id]?.value : this.projectedValue(ctx, active.bundle, field, record, records).value;
          if (!candidate || candidate.state !== "known") fail(422, "CAPTURE_INCOMPLETE", "Complete the authorized required capture inputs before saving this form.");
          this.targetValue(ctx, candidate, records, true);
        }
      }
      this.check(ctx);
      const receipt = localEditReceiptSchema.parse({ operationId: request.operationId, entity: request.entity, scope: request.scope, schemaRevision: active.revision, contributionRevision: current.revision + 1, status: "committed", changes: request.changes, createdAt: new Date(this.now()).toISOString(), ...(request.formId ? { capture: { formId: request.formId, status: "complete", schemaRevision: active.revision } } : {}), ...(execution ? { agentExecution: execution } : {}) });
      admit?.(request);
      ctx.assertEffect?.();
      this.store.run("INSERT INTO customer_contributions VALUES(?,?,?,?,?) ON CONFLICT(tenant_id,scope_key,entity_id) DO UPDATE SET revision=excluded.revision,value=excluded.value", this.tenant(ctx), this.scopeKey(ctx, localScope), current.entity, current.revision + 1, JSON.stringify(values));
      this.store.run("INSERT INTO customer_edit_receipts VALUES(?,?,?,?,?,?,?,?)", this.tenant(ctx), actorId, request.operationId, ctx.installation.id, ctx.installation.environment, JSON.stringify(request), JSON.stringify(receipt), this.now());
      this.audit(ctx, "contribution.edited", actorId);
      return receipt;
    });
  }
  /** Exact saved original only. Callers supply the agent identity from their retained action. */
  delegatedOriginal(ctx: SchemaContext, agentActorId: string, operationId: string) {
    this.requirePermission(ctx, "schema.preview");
    const row = this.store.get("SELECT envelope,receipt FROM customer_edit_receipts WHERE tenant_id=? AND actor_id=? AND operation_id=? AND installation_id=? AND environment=?",
      this.tenant(ctx), agentActorId, operationId, ctx.installation.id, ctx.installation.environment);
    if (!row) return undefined;
    const result = originalLocalEditResultSchema.parse({ actorId: agentActorId, request: JSON.parse(row.envelope), receipt: JSON.parse(row.receipt) });
    if (result.receipt.agentExecution?.agentActorId !== agentActorId || result.receipt.agentExecution?.delegatorActorId !== ctx.readContext.actorId)
      fail(403, "AGENT_AUTHORITY_DENIED", "This original belongs to another delegated principal.");
    this.receiptVisible(ctx, result.receipt);
    const { record } = this.editTarget(ctx, result.request.entity, true), active = this.active(ctx);
    for (const change of result.request.changes) {
      const field = active?.bundle.fields.find(candidate => candidate.fieldId === change.fieldId);
      if (!field || !this.fieldAllowed(ctx, field, "ai", record)) fail(403, "FIELD_UNAVAILABLE", "The original field is unavailable to AI work.");
    }
    this.check(ctx);
    return result;
  }
  async stream(req: IncomingMessage, res: ServerResponse, ctx: SchemaContext, input: unknown = {}) {
    this.requirePermission(ctx, "schema.preview");
    const request = customerSnapshotRequestSchema.parse(input);
    this.checkReader(request.reader);
    const initialGrant = hash(this.grant(ctx));
    const requested = req.headers["last-event-id"]?.toString() ?? request.cursor;
    const initial = this.projection(ctx, this.active(ctx)?.bundle, request.fields);
    if (requested && !/^[a-f0-9]{64}:[a-f0-9]{64}$/.test(requested)) fail(400, "CURSOR_INVALID", "Use the complete schema view cursor.");
    await ctx.revalidate?.();
    this.requirePermission(ctx, "schema.preview");
    if (hash(this.grant(ctx)) !== initialGrant) fail(409, "VIEW_REPLACEMENT_REQUIRED", "The current field grant changed before stream delivery.");
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    let last = "", beat = this.now();
    let timer: ReturnType<typeof setInterval> | undefined;
    let ended = false;
    const end = () => { if (ended) return; ended = true; if (timer) clearInterval(timer); this.streams.delete(end); res.end(); };
    let sending = false, queued = false;
    const contextChanged = () => { if (!ended && !res.writableEnded) res.write(`event: context\ndata: ${JSON.stringify({ code: "VIEW_REPLACEMENT_REQUIRED" })}\n\n`); end(); };
    // A false write admits the frame and asks us to wait, rather than terminating it.
    // At most one bounded page waits for drain; an abandoned consumer owns no timer/listener.
    const write = async (frame: string) => {
      if (ended || res.destroyed || res.writableEnded) return false;
      if (res.write(frame)) return true;
      const drained = await new Promise<boolean>(resolve => {
        const finish = (ready: boolean) => {
          clearTimeout(deadline); res.off("drain", onDrain); res.off("close", onClose); res.off("error", onClose); resolve(ready);
        };
        const onDrain = () => finish(true), onClose = () => finish(false);
        const deadline = setTimeout(() => finish(false), 30_000); deadline.unref();
        res.once("drain", onDrain); res.once("close", onClose); res.once("error", onClose);
      });
      if (!drained || ended) { end(); return false; }
      await ctx.revalidate?.();
      if (ended) return false;
      this.requirePermission(ctx, "schema.preview");
      if (hash(this.grant(ctx)) !== initialGrant) { contextChanged(); return false; }
      return true;
    };
    const send = async (ready?: CustomerProjection) => {
      if (ended) return;
      if (sending) { queued = true; return; }
      sending = true;
      try {
        do {
          queued = false;
          await ctx.revalidate?.();
          if (ended) return;
          this.requirePermission(ctx, "schema.preview");
          if (hash(this.grant(ctx)) !== initialGrant) { contextChanged(); return; }
          const projection = ready ?? this.projection(ctx, this.active(ctx)?.bundle, request.fields);
          ready = undefined;
          const page = projection.cursor !== last ? this.page(ctx, projection, { type: "snapshot", fields: request.fields }, undefined, 100) : undefined;
          await ctx.revalidate?.();
          if (ended) return;
          this.requirePermission(ctx, "schema.preview");
          if (hash(this.grant(ctx)) !== initialGrant) { contextChanged(); return; }
          if (page) {
            const event = last || requested && requested !== projection.cursor ? "replacement" : "snapshot";
            if (!await write(`id: ${projection.cursor}\nevent: ${event}\ndata: ${JSON.stringify(page)}\n\n`)) return;
            last = projection.cursor;
          } else if (this.now() - beat >= 15000) { if (!await write(": heartbeat\n\n")) return; beat = this.now(); }
        } while (queued && !ended);
      } catch { contextChanged(); }
      finally { sending = false; }
    };
    this.streams.add(end);
    res.on("close", end);
    await send(initial);
    if (!ended) { timer = setInterval(() => { void send(); }, 250); timer.unref(); }
  }
  close() { this.closing = true; for (const end of [...this.streams]) end(); }
}
