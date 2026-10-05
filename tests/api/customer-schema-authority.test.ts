import test from "node:test";
import assert from "node:assert/strict";
import { Store } from "../../apps/service/src/store.ts";
import { CustomerSchemaRuntime, type SchemaContext } from "../../apps/service/src/customer-schema.ts";
import type { FieldDefinition, CustomerInstallation } from "../../packages/contracts/src/customer-schema.ts";

function setup() {
  const store = new Store(":memory:");
  store.db.exec("CREATE TABLE tenant_memberships(tenant_id TEXT,actor_id TEXT,revoked INTEGER)");
  store.run("INSERT INTO tenant_memberships VALUES('tenant','actor',0)");
  let sourceCalls = 0;
  const runtime = new CustomerSchemaRuntime(store, { sourceProjection: () => { sourceCalls++; return { generation: 0, records: [] }; } });
  const context = (installationId = "account", environment: CustomerInstallation["environment"] = "sandbox", extra: Partial<SchemaContext> = {}): SchemaContext => ({
    installation: { id: installationId, environment, namespace: "account" }, canAdmin: true, authorize: () => true,
    readContext: { tenantId: "tenant", workspaceId: "workspace", actorId: "actor", canAdmin: true, canOperate: false, airlines: ["LAB"], stations: ["JFK"], authorize: () => true }, ...extra,
  });
  const ctx = context();
  runtime.registerPermission(ctx, { id: "customer.read", label: "Read synthetic fields" });
  runtime.registerPermission(ctx, { id: "customer.write", label: "Edit synthetic fields" });
  const grant = (selected = ctx) => runtime.setGrant(selected, { actorId: "actor", permissions: ["schema.preview", "customer.read", "customer.write"], airlines: ["LAB"], stations: ["JFK"] });
  const field = (index: number, extra: Partial<FieldDefinition> = {}): FieldDefinition => ({ fieldId: `custom.tenant.field${index}`, namespace: "custom.tenant", tenantId: "tenant", entityKind: "flightLeg", definitionRevision: 1, label: `Synthetic field ${index}`, meaning: `Synthetic field ${index}`, owner: "local", localScope: "tenant", type: { kind: "text", minLength: 0, maxLength: 80 }, nullable: true, applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: ["customer.read"], write: ["customer.write"], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active", ...extra });
  const bundle = (fields: FieldDefinition[], extra = {}) => ({ contractVersion: 1, bundleId: "synthetic", tenantId: "tenant", revision: 1, fields, forms: [], layouts: [], packs: [], mappings: [], ...extra });
  return { runtime, store, ctx, context, grant, field, bundle, sourceCalls: () => sourceCalls, dispose: () => { runtime.close(); store.db.close(); } };
}

test("legacy broad schema grants remain retained but cannot authorize any selected environment", () => {
  const x = setup();
  try {
    x.store.run("INSERT INTO customer_schema_grants VALUES(?,?,?,?)", "tenant", "workspace", "actor", JSON.stringify({ actorId: "actor", permissions: ["schema.preview", "customer.read"], airlines: ["LAB"], stations: ["JFK"], version: 9, revoked: 0 }));
    const reopened = new CustomerSchemaRuntime(x.store, { sourceProjection: () => ({ generation: 0, records: [] }) });
    for (const ctx of [x.ctx, x.context("account", "production"), x.context("another-account", "sandbox")]) {
      assert.deepEqual(reopened.permissions(ctx), []);
      assert.throws(() => reopened.snapshot(ctx), { code: "SCHEMA_PERMISSION_REQUIRED" });
      assert.deepEqual(reopened.grants(ctx).grants, []);
    }
    assert.equal(x.store.get("SELECT COUNT(*) AS count FROM customer_schema_grants")!.count, 1);
    assert.equal(reopened.setGrant(x.ctx, { actorId: "actor", permissions: ["schema.preview", "customer.read"], airlines: ["LAB"], stations: ["JFK"] }).version, 1);
    assert.deepEqual(reopened.permissionScope(x.ctx, "schema.preview"), { airlines: ["LAB"], stations: ["JFK"] });
    reopened.close();
  } finally { x.dispose(); }
});

test("schema grants bind installation and environment while synthetic runs share their stable installation", () => {
  const x = setup();
  try {
    const production = x.context("account", "production"), otherAccount = x.context("another-account", "sandbox");
    x.grant();
    for (const ctx of [production, otherAccount]) assert.deepEqual(x.runtime.permissions(ctx), []);
    x.grant(production); x.grant(otherAccount);
    const before = x.runtime.snapshot(production).viewId;
    x.runtime.revokeGrant(x.ctx, "actor");
    assert.deepEqual(x.runtime.permissions(x.ctx), []);
    assert.ok(x.runtime.permissions(production).includes("schema.preview"));
    assert.ok(x.runtime.permissions(otherAccount).includes("schema.preview"));
    assert.equal(x.runtime.snapshot(production).viewId, before);
    assert.equal(x.runtime.grants(x.ctx).grants[0]!.revoked, 1);
    assert.equal(x.runtime.grants(production).grants[0]!.revoked, 0);
    const synthetic = x.context("tenant:synthetic:simulator", "synthetic", { synthetic: { runId: "first-run", resetGeneration: 0 } });
    x.grant(synthetic);
    assert.ok(x.runtime.permissions({ ...synthetic, synthetic: { runId: "second-run", resetGeneration: 1 } }).includes("schema.preview"));
  } finally { x.dispose(); }
});

test("retained definition advancement is installation-specific and does not prevent template reuse", () => {
  const x = setup();
  try {
    const field = x.field(1), revised = { ...field, definitionRevision: 2, label: "Revised label" };
    x.runtime.publish(x.ctx, { expectedActiveRevision: 0, bundle: x.bundle([field]) });
    x.runtime.publish(x.ctx, { expectedActiveRevision: 1, bundle: x.bundle([revised], { revision: 2 }) });
    x.runtime.publish(x.ctx, { expectedActiveRevision: 2, bundle: x.bundle([], { revision: 3 }) });
    assert.throws(() => x.runtime.publish(x.ctx, { expectedActiveRevision: 3, bundle: x.bundle([field], { revision: 4 }) }), { code: "FIELD_REVISION_INVALID" });
    const production = x.context("account", "production");
    assert.equal(x.runtime.publish(production, { expectedActiveRevision: 0, bundle: x.bundle([field]) }).schemaRevision, 1);
    assert.deepEqual(x.runtime.permissions(production), [], "Definitions reuse does not carry a grant.");
    assert.equal(x.runtime.activeRevision(x.ctx), 3);
    assert.equal(x.sourceCalls(), 0);
  } finally { x.dispose(); }
});

test("the authorized field catalog returns all two hundred definitions without reading provider values", () => {
  const x = setup();
  try {
    x.grant();
    const fields = Array.from({ length: 200 }, (_, index) => x.field(index, index === 199 ? { entityKind: "passengerLeg" } : {}));
    const layout = { layoutId: "later", entityKind: "passengerLeg", label: "Later kind", fieldIds: [fields[199]!.fieldId], placement: "details" };
    x.runtime.publish(x.ctx, { expectedActiveRevision: 0, bundle: x.bundle(fields, { layouts: [layout] }) });
    const catalog = x.runtime.fieldCatalog(x.ctx);
    assert.equal(catalog.fields.length, 200); assert.deepEqual(catalog.layouts, [layout]);
    assert.deepEqual(Object.keys(catalog).sort(), ["contractVersion", "fields", "forms", "generation", "layouts", "schemaRevision", "unavailableForms", "viewId"]);
    assert.equal(x.sourceCalls(), 0);
    const selected = x.runtime.snapshot(x.ctx, { fields: [fields[199]!.fieldId] });
    assert.deepEqual(selected.fields.map((field) => field.fieldId), [fields[199]!.fieldId]);
    x.runtime.revokeGrant(x.ctx, "actor");
    assert.throws(() => x.runtime.fieldCatalog(x.ctx), { code: "SCHEMA_PERMISSION_REQUIRED" });
  } finally { x.dispose(); }
});

test("global field applicability requires wildcard authority and common wildcard metadata visibility", () => {
  const x = setup();
  try {
    const unrestricted = { ...x.ctx, readContext: { ...x.ctx.readContext, airlines: ["*"], stations: ["*"] } };
    x.grant(unrestricted);
    const global = x.field(0, { applicability: { airlines: [], stations: [], workspaceIds: [] } });
    x.runtime.publish(unrestricted, { expectedActiveRevision: 0, bundle: x.bundle([global]) });
    assert.deepEqual(x.runtime.fieldCatalog(x.ctx).fields, [global]);
    for (const dimension of ["airlines", "stations"] as const) {
      const outside = { ...x.ctx, readContext: { ...x.ctx.readContext, [dimension]: [dimension === "airlines" ? "OTH" : "LAX"] } };
      assert.deepEqual(x.runtime.fieldCatalog(outside).fields, []);
    }
  } finally { x.dispose(); }
});

test("field catalog filters layouts and forms without exposing restricted or other-workspace metadata", () => {
  const x = setup();
  try {
    x.runtime.registerPermission(x.ctx, { id: "customer.private", label: "Read restricted input" });
    x.grant();
    const readable = x.field(0), hidden = x.field(1, { permissions: { ...readable.permissions, read: ["customer.private"] } }), outside = x.field(2, { applicability: { ...readable.applicability, workspaceIds: ["another-workspace"] } });
    const form = { formId: "discoverable", entityKind: "flightLeg", label: "Synthetic handoff", fieldIds: [readable.fieldId, hidden.fieldId], requiredFieldIds: [hidden.fieldId] };
    const hiddenForm = { formId: "hiddenOptional", entityKind: "flightLeg", label: "Private form label", fieldIds: [hidden.fieldId], requiredFieldIds: [] };
    const layout = { layoutId: "filtered", entityKind: "flightLeg", label: "Synthetic details", fieldIds: [readable.fieldId, hidden.fieldId, outside.fieldId], placement: "details" };
    x.runtime.publish(x.ctx, { expectedActiveRevision: 0, bundle: x.bundle([readable, hidden, outside], { forms: [form, hiddenForm], layouts: [layout] }) });
    const catalog = x.runtime.fieldCatalog(x.ctx);
    assert.deepEqual(catalog.fields, [readable]); assert.deepEqual(catalog.layouts, [{ ...layout, fieldIds: [readable.fieldId] }]);
    assert.deepEqual(catalog.forms, []);
    assert.deepEqual(catalog.unavailableForms, [{ formId: form.formId, entityKind: form.entityKind, label: form.label, code: "CAPTURE_UNAVAILABLE" }]);
    for (const secret of [hidden.fieldId, hidden.label, outside.fieldId, hiddenForm.formId, hiddenForm.label]) assert.equal(JSON.stringify(catalog).includes(secret), false);
    assert.equal(x.sourceCalls(), 0);
    x.runtime.setGrant(x.ctx, { actorId: "actor", permissions: ["schema.preview", "customer.read", "customer.write", "customer.private"], airlines: ["LAB"], stations: ["JFK"] });
    const restored = x.runtime.fieldCatalog(x.ctx);
    assert.deepEqual(restored.fields, [readable, hidden]); assert.deepEqual(restored.forms, [form, hiddenForm]); assert.deepEqual(restored.unavailableForms, []);
    assert.notEqual(restored.viewId, catalog.viewId); assert.equal(x.sourceCalls(), 0);
  } finally { x.dispose(); }
});
