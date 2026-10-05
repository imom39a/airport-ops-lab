import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sourceLab, sourceProfile } from "../support/source-lab.js";
import {
  customerProjectionSchema, permissionRegistrationSchema, schemaGrantSchema,
  schemaGrantListSchema, schemaGrantRevocationSchema, customerSchemaContextSchema,
  customerRegistrySchema, customerFieldCatalogSchema, schemaBundleSchema, CUSTOMER_SCHEMA_LIMITS, staffTargetListSchema, draftReceiptSchema, publicationReceiptSchema,
  partyApprovalRequestSchema, partyApprovalSchema,
} from "../../packages/contracts/src/customer-schema.ts";

const rights = ["customer.field.read", "customer.field.write", "customer.field.search", "customer.field.export", "customer.field.ai"];
async function configured(profile: Parameters<typeof sourceLab>[0] = {}, options: Parameters<typeof sourceLab>[1] = {}) {
  const x = await sourceLab(profile, options);
  const { snapshot, connection } = await x.create();
  const root = `${x.root}/customer-schema`;
  for (const id of rights) assert.equal((await x.c.request(`${root}/registry`, { id, label: id })).status, 201);
  const grant = async (actorId: string, permissions = ["schema.preview", "staff.reference.read", ...rights]) => {
    const response = await x.c.request(`${root}/grants`, { actorId, permissions, airlines: ["LAB"], stations: ["JFK"] });
    assert.equal(response.status, 201, JSON.stringify(response.body));
  };
  await grant(x.actorId);
  const context = (await x.c.request(`${root}/context`)).body;
  const namespace = `custom.${x.tenant.id}`;
  const field = (name: string, options: Record<string, unknown> = {}) => ({
    fieldId: `${namespace}.${name}`, namespace, tenantId: x.tenant.id, entityKind: "flightLeg", definitionRevision: 1,
    label: name, meaning: `Synthetic ${name}`, owner: "local", localScope: "tenant", type: { kind: "text", minLength: 0, maxLength: 80 }, nullable: true,
    applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] },
    permissions: { read: [rights[0]], write: [rights[1]], search: [rights[2]], export: [rights[3]], ai: [rights[4]] }, dependencies: [], lifecycle: "active", ...options,
  });
  const bundle = (fields: unknown[], extra: Record<string, unknown> = {}) => ({ contractVersion: 1, bundleId: "synthetic-fields", tenantId: x.tenant.id, revision: 1, fields, forms: [], layouts: [], packs: [], mappings: [], ...extra });
  const publish = async (value: unknown, expectedActiveRevision = 0) => x.c.request(`${root}/publish`, { expectedActiveRevision, bundle: value });
  const entity = { tenantId: x.tenant.id, namespace: snapshot.records[0].provenance.namespace, kind: "flightLeg", id: snapshot.records[0].id };
  const scope = { tenantId: x.tenant.id, installationId: context.installation.id, environment: context.installation.environment };
  const edit = (fieldId: string, value: string, revision = 0) => ({ operationId: randomUUID(), entity, scope, schemaRevision: 1, expectedContributionRevision: revision, changes: [{ fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "text", value } } }] });
  return { ...x, root, connection, grant, field, bundle, publish, entity, scope, edit };
}

test("schema administration starts without passenger preview authority", async () => {
  const x = await sourceLab();
  try {
    await x.create();
    const root = `${x.root}/customer-schema`;
    const registry = await x.c.request(`${root}/registry`);
    assert.equal(registry.status, 200);
    assert.ok(registry.body.permissions.some((permission: { id: string }) => permission.id === "schema.preview"));
    const preview = await x.c.request(`${root}/preview`, {});
    assert.equal(preview.status, 403);
    assert.equal(preview.body.error.code, "SCHEMA_PERMISSION_REQUIRED");
  } finally { await x.dispose(); }
});

test("immutable publication uses CAS and explicit local edits recover one original across desks", async () => {
  const x = await configured();
  try {
    const memo = x.field("memo");
    const published = await x.publish(x.bundle([memo]));
    assert.equal(published.status, 201, JSON.stringify(published.body));
    assert.equal(published.body.schemaRevision, 1);
    assert.equal((await x.publish(x.bundle([memo], { revision: 2 }), 0)).status, 409);
    const request = x.edit(memo.fieldId, "first saved contribution");
    const first = await x.c.request(`${x.root}/edits`, request);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.contributionRevision, 1);
    assert.deepEqual((await x.c.request(`${x.root}/edits`, request)).body, first.body);
    assert.deepEqual((await x.c.request(`${x.root}/receipts/${request.operationId}`)).body, first.body);
    assert.equal((await x.c.request(`${x.root}/edits`, { ...request, changes: [{ ...request.changes[0], value: { state: "known", value: { type: "text", value: "different retry" } } }] })).status, 409);
    const second = await x.h.client();
    const invitation = await x.c.request(`${x.root.replace(/\/customer-schema$/, "")}/invitations`, { role: "airport-agent", airlines: ["LAB"], stations: ["JFK"] });
    assert.equal((await second.request("/platform/invitations/redeem", { token: invitation.body.token })).status, 200);
    const secondActor = (await second.request("/session")).body.actorId;
    await x.grant(secondActor);
    assert.equal((await second.request(`${x.root}/edits`, x.edit(memo.fieldId, "stale replacement"))).status, 409);
    const next = await second.request(`${x.root}/edits`, x.edit(memo.fieldId, "second desk contribution", 1));
    assert.equal(next.status, 201, JSON.stringify(next.body));
    const projection = customerProjectionSchema.parse((await x.c.request(`${x.root}/snapshot`)).body);
    assert.equal(projection.records[0].fields[0].value.state, "known");
    assert.equal(projection.records[0].contributionRevisions?.tenant, 2);
    assert.equal((await x.control()).effects.length, 0);
  } finally { await x.dispose(); }
});

test("partial patches do not complete a required capture form or alter operational facts", async () => {
  const x = await configured();
  try {
    const memo = x.field("memo"), owner = x.field("assistanceOwner", { type: { kind: "reference", targetKinds: ["staffActor"], namespace: "tenant-staff", cardinality: "one", lifecycle: "unavailable-on-missing" } });
    assert.equal((await x.publish(x.bundle([memo, owner], { forms: [{ formId: "handoff", entityKind: "flightLeg", label: "Local handoff", fieldIds: [memo.fieldId, owner.fieldId], requiredFieldIds: [owner.fieldId] }] }))).status, 201);
    const partial = x.edit(memo.fieldId, "saved without claiming form completion");
    const partialReceipt = await x.c.request(`${x.root}/edits`, partial);
    assert.equal(partialReceipt.status, 201); assert.equal(partialReceipt.body.capture, undefined);
    const incomplete = await x.c.request(`${x.root}/edits`, { ...x.edit(memo.fieldId, "form attempt", 1), formId: "handoff" });
    assert.equal(incomplete.status, 422); assert.equal(incomplete.body.error.code, "CAPTURE_INCOMPLETE");
    const projection = (await x.c.request(`${x.root}/snapshot`)).body;
    assert.equal(projection.records[0].contributionRevisions.tenant, 1);
    const complete = await x.c.request(`${x.root}/edits`, { ...x.edit(memo.fieldId, "unused", 1), formId: "handoff", changes: [{ fieldId: owner.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "reference", value: { tenantId: x.tenant.id, namespace: "tenant-staff", kind: "staffActor", id: x.actorId } } } }] });
    assert.equal(complete.status, 201, JSON.stringify(complete.body));
    assert.deepEqual(complete.body.capture, { formId: "handoff", status: "complete", schemaRevision: 1 });
    const saved = customerProjectionSchema.parse((await x.c.request(`${x.root}/snapshot`)).body);
    assert.equal(saved.records[0].fields.find((field) => field.fieldId === owner.fieldId)?.targetLabel, x.actorId);
    assert.equal((await x.control()).effects.length, 0);
  } finally { await x.dispose(); }
});

test("field read restrictions also fence filters, exports and original receipt recovery", async () => {
  const x = await configured();
  try {
    const memo = x.field("privateMemo");
    assert.equal((await x.publish(x.bundle([memo]))).status, 201);
    const saved = x.edit(memo.fieldId, "synthetic private field payload");
    assert.equal((await x.c.request(`${x.root}/edits`, saved)).status, 201);
    await x.grant(x.actorId, ["schema.preview", ...rights.filter((right) => right !== rights[0])]);
    const snapshot = await x.c.request(`${x.root}/snapshot`), exported = await x.c.request(`${x.root}/export`);
    assert.equal(snapshot.status, 200); assert.equal(exported.status, 200);
    for (const response of [snapshot, exported]) { assert.deepEqual(response.body.fields, []); assert.equal(JSON.stringify(response.body).includes(memo.fieldId), false); assert.equal(JSON.stringify(response.body).includes("synthetic private field payload"), false); }
    const query = { contractVersion: 1, kind: "flightLeg", fields: { required: [], optional: [] }, filters: [{ fieldId: memo.fieldId, op: "eq", value: { type: "text", value: "synthetic private field payload" } }], sorts: [], limit: 20, reader: { versions: [1], features: [] } };
    assert.equal((await x.c.request(`${x.root}/query`, query)).status, 403);
    assert.equal((await x.c.request(`${x.root}/receipts/${saved.operationId}`)).status, 404);
    assert.equal((await x.c.request(`${x.root}/edits`, x.edit(memo.fieldId, "forbidden", 1))).status, 403);
  } finally { await x.dispose(); }
});

test("query pages retain one authorized snapshot and stale grants require replacement", async () => {
  const x = await configured();
  try {
    const seed = (await x.control()).records[0];
    for (const number of ["103", "104"]) await x.control({ record: { ...seed, externalId: `synthetic-flight-${number}`, data: { ...seed.data, flightNumber: number, operatingFlightNumber: number } } });
    assert.equal((await x.c.request(`${x.root.replace(/\/customer-schema$/, "")}/connections/${x.connection.id}/sync`, {})).status, 200);
    const query = { contractVersion: 1, kind: "flightLeg", fields: { required: [], optional: [] }, filters: [], sorts: [], limit: 1, reader: { versions: [1], features: [] } };
    const first = await x.c.request(`${x.root}/query`, query);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.records.length, 1); assert.ok(first.body.nextCursor);
    const second = await x.c.request(`${x.root}/query`, { ...query, cursor: first.body.nextCursor });
    assert.equal(second.status, 200); assert.equal(second.body.cursor, first.body.cursor);
    assert.notEqual(second.body.records[0].record.id, first.body.records[0].record.id);
    await x.grant(x.actorId);
    const stale = await x.c.request(`${x.root}/query`, { ...query, cursor: second.body.nextCursor });
    assert.equal(stale.status, 409); assert.equal(stale.body.error.code, "VIEW_REPLACEMENT_REQUIRED");
  } finally { await x.dispose(); }
});

test("schema SSE replaces published projections and closes on a current schema grant change", async () => {
  const x = await configured();
  const controller = new AbortController();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(`${x.h.base}/api/v1${x.root}/events`, { headers: { Cookie: x.c.cookie }, signal: controller.signal });
    assert.equal(response.status, 200);
    reader = response.body!.getReader();
    let buffer = "";
    const frame = async () => {
      while (!buffer.includes("\n\n")) {
        const result = await reader!.read();
        if (result.done) return null;
        buffer += new TextDecoder().decode(result.value);
      }
      const end = buffer.indexOf("\n\n"), value = buffer.slice(0, end); buffer = buffer.slice(end + 2); return value;
    };
    const initial = await frame(); assert.match(initial!, /event: snapshot/);
    const memo = x.field("streamedMemo"); assert.equal((await x.publish(x.bundle([memo]))).status, 201);
    const replacement = await frame(); assert.match(replacement!, /event: replacement/); assert.ok(replacement!.includes(memo.fieldId));
    await x.grant(x.actorId, []);
    const revoked = await frame(); assert.match(revoked!, /event: context/); assert.equal(await frame(), null);
  } finally { clearTimeout(timeout); controller.abort(); await reader?.cancel().catch(() => {}); await x.dispose(); }
});

test("data preview authority cannot invent unpublished provider mappings", async () => {
  const x = await configured();
  try {
    const observer = await x.h.client();
    const invitation = await x.c.request(`${x.root.replace(/\/customer-schema$/, "")}/invitations`, { role: "observer", airlines: ["LAB"], stations: ["JFK"] });
    assert.equal((await observer.request("/platform/invitations/redeem", { token: invitation.body.token })).status, 200);
    const actor = (await observer.request("/session")).body.actorId;
    await x.grant(actor, ["schema.preview", ...rights]);
    const field = x.field("inventedProviderField", { owner: "provider", localScope: undefined, permissions: { read: [rights[0]], write: [], search: [rights[2]], export: [rights[3]], ai: [rights[4]] } });
    const bundle = x.bundle([field], { mappings: [{ fieldId: field.fieldId, sourceKind: "flightLeg", namespace: x.entity.namespace, selector: ["inventedField"], conversion: "string", onInvalid: "quarantine" }] });
    assert.equal((await observer.request(`${x.root}/preview`, { bundle })).status, 403);
  } finally { await x.dispose(); }
});

test("a presentation-only definition revision preserves an existing contribution", async () => {
  const x = await configured();
  try {
    const memo = x.field("memo"); assert.equal((await x.publish(x.bundle([memo]))).status, 201);
    assert.equal((await x.c.request(`${x.root}/edits`, x.edit(memo.fieldId, "original value"))).status, 201);
    assert.equal((await x.publish(x.bundle([{ ...memo, definitionRevision: 2, label: "Revised display label" }], { revision: 2 }), 1)).status, 201);
    const projection = (await x.c.request(`${x.root}/snapshot`)).body;
    assert.deepEqual(projection.records[0].fields[0].value, { state: "known", value: { type: "text", value: "original value" } });
    assert.equal(projection.records[0].fields[0].definitionRevision, 2);
    assert.equal(projection.records[0].contributionRevisions.tenant, 1);
  } finally { await x.dispose(); }
});

test("read-only fields remain selectable but cannot be used as a filter without search rights", async () => {
  const x = await configured();
  try {
    const memo = x.field("memo"); assert.equal((await x.publish(x.bundle([memo]))).status, 201);
    assert.equal((await x.c.request(`${x.root}/edits`, x.edit(memo.fieldId, "visible read-only value"))).status, 201);
    await x.grant(x.actorId, ["schema.preview", rights[0]]);
    const query = { contractVersion: 1, kind: "flightLeg", fields: { required: [memo.fieldId], optional: [] }, filters: [], sorts: [], limit: 20, reader: { versions: [1], features: [] } };
    const read = await x.c.request(`${x.root}/query`, query); assert.equal(read.status, 200, JSON.stringify(read.body));
    assert.equal(read.body.records[0].fields[0].value.value.value, "visible read-only value");
    assert.equal((await x.c.request(`${x.root}/query`, { ...query, filters: [{ fieldId: memo.fieldId, op: "eq", value: { type: "text", value: "visible read-only value" } }] })).status, 403);
    assert.deepEqual((await x.c.request(`${x.root}/export`)).body.fields, []);
  } finally { await x.dispose(); }
});

test("derived fields cannot reveal a dependency after its read permission is withdrawn", async () => {
  const x = await configured();
  try {
    const dependencyRight = "customer.dependency.read";
    assert.equal((await x.c.request(`${x.root}/registry`, { id: dependencyRight, label: "Read synthetic dependency" })).status, 201);
    await x.grant(x.actorId, ["schema.preview", ...rights, dependencyRight]);
    const base = x.field("base", { permissions: { read: [dependencyRight], write: [rights[1]], search: [rights[2]], export: [rights[3]], ai: [rights[4]] } });
    const derived = x.field("derived", { owner: "derived", localScope: undefined, permissions: { read: [rights[0]], write: [], search: [rights[2]], export: [rights[3]], ai: [rights[4]] }, dependencies: [base.fieldId] });
    assert.equal((await x.publish(x.bundle([base, derived]))).status, 201);
    assert.equal((await x.c.request(`${x.root}/edits`, x.edit(base.fieldId, "private dependency"))).status, 201);
    assert.equal((await x.c.request(`${x.root}/snapshot`)).body.records[0].fields.find((field: any) => field.fieldId === derived.fieldId).value.value.value, "private dependency");
    await x.grant(x.actorId, ["schema.preview", ...rights]);
    const channels = [await x.c.request(`${x.root}/snapshot`), await x.c.request(`${x.root}/export`), await x.c.request(`${x.root}/tool`, {})];
    for (const response of channels) { assert.equal(response.status, 200, JSON.stringify(response.body)); assert.deepEqual(response.body.fields, []); assert.equal(JSON.stringify(response.body).includes("private dependency"), false); assert.equal(JSON.stringify(response.body).includes(derived.fieldId), false); }
  } finally { await x.dispose(); }
});

test("exact decimal comparison keeps adjacent values beyond binary integer precision distinct", async () => {
  const x = await configured();
  try {
    const seed = (await x.control()).records[0];
    await x.control({ record: { ...seed, externalId: "synthetic-other-flight", data: { ...seed.data, flightNumber: "103", operatingFlightNumber: "103" } } });
    assert.equal((await x.c.request(`${x.root.replace(/\/customer-schema$/, "")}/connections/${x.connection.id}/sync`, {})).status, 200);
    const exact = x.field("exactAmount", { type: { kind: "decimal", precision: 30, scale: 3 } });
    assert.equal((await x.publish(x.bundle([exact]))).status, 201);
    const rows = (await x.c.request(`${x.root}/snapshot`)).body.records;
    for (const [index, row] of rows.entries()) {
      const request = x.edit(exact.fieldId, "unused");
      const value = index ? "9007199254740993" : "9007199254740992";
      assert.equal((await x.c.request(`${x.root}/edits`, { ...request, entity: { ...x.entity, id: row.record.id }, changes: [{ fieldId: exact.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "decimal", value } } }] })).status, 201);
    }
    const query = { contractVersion: 1, kind: "flightLeg", fields: { required: [exact.fieldId], optional: [] }, filters: [{ fieldId: exact.fieldId, op: "gt", value: { type: "decimal", value: "9007199254740992" } }], sorts: [{ fieldId: exact.fieldId, direction: "asc" }], limit: 20, reader: { versions: [1], features: [] } };
    const filtered = await x.c.request(`${x.root}/query`, query); assert.equal(filtered.status, 200, JSON.stringify(filtered.body));
    assert.equal(filtered.body.records.length, 1); assert.equal(filtered.body.records[0].fields[0].value.value.value, "9007199254740993");
  } finally { await x.dispose(); }
});

test("removed field identities cannot be reused with changed meaning and nullable contracts stay immutable", async () => {
  const x = await configured();
  try {
    const memo = x.field("immutableMemo"); assert.equal((await x.publish(x.bundle([memo]))).status, 201);
    const narrowed = await x.publish(x.bundle([{ ...memo, definitionRevision: 2, nullable: false }], { revision: 2 }), 1);
    assert.equal(narrowed.status, 422, "Nullable semantics require a new identity in v1.");
    assert.equal((await x.publish(x.bundle([], { revision: 2 }), 1)).status, 201);
    const reused = await x.publish(x.bundle([{ ...memo, definitionRevision: 3, meaning: "A different operational meaning" }], { revision: 3 }), 2);
    assert.equal(reused.status, 422, "Removing a field cannot release its immutable identity.");
  } finally { await x.dispose(); }
});

test("passenger-leg provider attributes retain missing and invalid states beside a separate local assistance owner", async () => {
  const x = await configured({ capabilities: ["flight.read", "passenger.read"] });
  try {
    const seed = (await x.control()).records[0];
    const passenger = { externalId: "synthetic-passenger-leg", kind: "passengerLeg", airline: "LAB", station: "JFK", revision: 1, observedAt: seed.observedAt, data: { passengerId: "synthetic-person", operatingLegId: seed.externalId } };
    await x.control({ record: passenger });
    const sync = () => x.c.request(`${x.root.replace(/\/customer-schema$/, "")}/connections/${x.connection.id}/sync`, {});
    assert.equal((await sync()).status, 200);
    const handling = x.field("handlingContract", { entityKind: "passengerLeg", owner: "provider", localScope: undefined, type: { kind: "enum", values: ["H1"] }, permissions: { read: [rights[0]], write: [], search: [rights[2]], export: [rights[3]], ai: [rights[4]] } });
    const owner = x.field("assistanceOwner", { entityKind: "passengerLeg", type: { kind: "reference", targetKinds: ["staffActor"], namespace: "tenant-staff", cardinality: "one", lifecycle: "unavailable-on-missing" } });
    const published = await x.publish(x.bundle([handling, owner], { mappings: [{ fieldId: handling.fieldId, sourceKind: "passengerLeg", namespace: x.entity.namespace, selector: ["providerHandlingCode"], conversion: "enum", enumMap: { "contract-1": "H1" }, onInvalid: "quarantine" }] }));
    assert.equal(published.status, 201, JSON.stringify(published.body));
    const row = async () => (await x.c.request(`${x.root}/snapshot`)).body.records.find((row: any) => row.record.kind === "passengerLeg");
    const missing = await row();
    assert.deepEqual(missing.fields.find((field: any) => field.fieldId === handling.fieldId).value, { state: "unavailable", reason: "not-provided" });
    await x.control({ record: { ...passenger, revision: 2, attributes: { providerHandlingCode: "contract-1" } } }); assert.equal((await sync()).status, 200);
    const known = await row(); assert.deepEqual(known.fields.find((field: any) => field.fieldId === handling.fieldId).value, { state: "known", value: { type: "enum", value: "H1" } });
    const contribution = { ...x.edit(owner.fieldId, "unused"), entity: { ...x.entity, kind: "passengerLeg", id: known.record.id }, changes: [{ fieldId: owner.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "reference", value: { tenantId: x.tenant.id, namespace: "tenant-staff", kind: "staffActor", id: x.actorId } } } }] };
    assert.equal((await x.c.request(`${x.root}/edits`, contribution)).status, 201);
    const sourceEdit = { ...contribution, operationId: randomUUID(), expectedContributionRevision: 1, changes: [{ fieldId: handling.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "enum", value: "H1" } } }] };
    assert.equal((await x.c.request(`${x.root}/edits`, sourceEdit)).status, 403);
    await x.control({ record: { ...passenger, revision: 3, attributes: { providerHandlingCode: "unregistered-provider-code" } } }); assert.equal((await sync()).status, 200);
    const invalid = await row(); assert.equal(invalid.fields.find((field: any) => field.fieldId === handling.fieldId).value.state, "quarantined");
    assert.equal(invalid.fields.find((field: any) => field.fieldId === owner.fieldId).value.state, "known");
    assert.equal((await x.control()).effects.length, 0);
  } finally { await x.dispose(); }
});

test("definitions promote within a tenant while production retains independent grants and values", async () => {
  const x = await configured({ namespace: "sandbox-account", environment: "sandbox", capabilities: ["flight.read"] }, { profiles: (base) => [sourceProfile(base, { id: "production", namespace: "production-account", environment: "production", capabilities: ["flight.read"] })] });
  try {
    const memo = x.field("promotedMemo"), bundle = x.bundle([memo]);
    assert.equal((await x.publish(bundle)).status, 201);
    const sandboxEdit = x.edit(memo.fieldId, "sandbox-only synthetic contribution");
    assert.equal((await x.c.request(`${x.root}/edits`, sandboxEdit)).status, 201);
    const workspace = (await x.c.request(`/platform/tenants/${x.tenant.id}/workspaces`, { name: "Production desk", mode: "connected", airlines: ["LAB"], stations: ["JFK"] })).body;
    const workspaceRoot = `/platform/workspaces/${workspace.id}`, root = `${workspaceRoot}/customer-schema`;
    assert.equal((await x.c.request(`${workspaceRoot}/grants`, { actorId: x.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"] })).status, 201);
    const connection = (await x.c.request(`${workspaceRoot}/connections`, { profileId: "production" })).body;
    assert.equal((await x.c.request(`${workspaceRoot}/connections/${connection.id}/sync`, {})).status, 200);
    assert.equal((await x.c.request(`${workspaceRoot}/connections/${connection.id}/activate`, {})).status, 200);
    const context = (await x.c.request(`${root}/context`)).body;
    assert.equal(context.installation.environment, "production"); assert.notEqual(context.installation.id, x.scope.installationId);
    assert.deepEqual(context.permissions, [], "A promoted template cannot move an environment's workspace schema grants.");
    assert.equal((await x.c.request(`${root}/snapshot`)).status, 403);
    assert.equal((await x.c.request(`${root}/publish`, { expectedActiveRevision: 0, bundle })).status, 201);
    assert.equal((await x.c.request(`${root}/grants`, { actorId: x.actorId, permissions: ["schema.preview", ...rights], airlines: ["LAB"], stations: ["JFK"] })).status, 201);
    const production = (await x.c.request(`${root}/snapshot`)).body;
    assert.equal(production.fields[0].fieldId, memo.fieldId);
    assert.deepEqual(production.records[0].fields[0].value, { state: "unset" });
    assert.equal(JSON.stringify(production).includes("sandbox-only synthetic contribution"), false);
    assert.equal((await x.c.request(`${root}/receipts/${sandboxEdit.operationId}`)).status, 404);
    assert.equal((await x.c.request(`${root}/edits`, { ...sandboxEdit, operationId: randomUUID() })).status, 403);
    assert.equal((await x.control()).effects.length, 0, "Production is an approved synthetic environment label, not live write acceptance.");
  } finally { await x.dispose(); }
});

test("local attribution does not expose another staff label without scoped reference permission", async () => {
  const x = await configured();
  try {
    const memo = x.field("sharedMemo"); assert.equal((await x.publish(x.bundle([memo]))).status, 201);
    assert.equal((await x.c.request(`${x.root}/edits`, x.edit(memo.fieldId, "shared contribution"))).status, 201);
    const observer = await x.h.client();
    const invitation = await x.c.request(`${x.root.replace(/\/customer-schema$/, "")}/invitations`, { role: "observer", airlines: ["LAB"], stations: ["JFK"] });
    assert.equal((await observer.request("/platform/invitations/redeem", { token: invitation.body.token })).status, 200);
    const actor = (await observer.request("/session")).body.actorId;
    await x.grant(actor, ["schema.preview", rights[0]]);
    const withoutLabel = (await observer.request(`${x.root}/snapshot`)).body.records[0].fields[0];
    assert.equal(withoutLabel.value.value.value, "shared contribution");
    assert.equal(withoutLabel.contribution.actorId, undefined);
    assert.equal(withoutLabel.contribution.revision, 1);
    assert.match(withoutLabel.contribution.updatedAt, /Z$/);
    await x.grant(actor, ["schema.preview", "staff.reference.read", rights[0]]);
    const authorized = (await observer.request(`${x.root}/snapshot`)).body.records[0].fields[0];
    assert.equal(authorized.contribution.actorId, x.actorId);
  } finally { await x.dispose(); }
});

test("public schema administration responses conform to their shared wire codecs", async () => {
  const x = await configured();
  try {
    const registration = await x.c.request(`${x.root}/registry`, { id: "customer.codec.read", label: "Synthetic codec read" });
    assert.equal(registration.status, 201); assert.deepEqual(permissionRegistrationSchema.parse(registration.body), registration.body);
    const granted = await x.c.request(`${x.root}/grants`, { actorId: x.actorId, permissions: ["schema.preview", "staff.reference.read", ...rights], airlines: ["LAB"], stations: ["JFK"] });
    assert.equal(granted.status, 201); assert.deepEqual(schemaGrantSchema.parse(granted.body), granted.body);
    const listed = await x.c.request(`${x.root}/grants`); assert.equal(listed.status, 200); schemaGrantListSchema.parse(listed.body);
    const context = await x.c.request(`${x.root}/context`); assert.equal(context.status, 200); customerSchemaContextSchema.parse(context.body);
    const staff = await x.c.request(`${x.root}/staff-targets`); assert.equal(staff.status, 200); staffTargetListSchema.parse(staff.body);
    const memo = x.field("codecMemo"), bundle = x.bundle([memo]);
    const draft = await x.c.request(`${x.root}/drafts`, bundle); assert.equal(draft.status, 201); assert.deepEqual(draftReceiptSchema.parse(draft.body), bundle);
    const publication = await x.publish(bundle); assert.equal(publication.status, 201); publicationReceiptSchema.parse(publication.body);
    const registry = await x.c.request(`${x.root}/registry`); assert.equal(registry.status, 200); customerRegistrySchema.parse(registry.body);
    assert.deepEqual(registry.body.bundle, bundle);
    const preview = await x.c.request(`${x.root}/preview`, { fields: [memo.fieldId] }); assert.equal(preview.status, 200); customerProjectionSchema.parse(preview.body);
    const revoked = await x.c.request(`${x.root}/grants/${x.actorId}`, undefined, { method: "DELETE" });
    assert.equal(revoked.status, 200); schemaGrantRevocationSchema.parse(revoked.body);
    const after = schemaGrantListSchema.parse((await x.c.request(`${x.root}/grants`)).body);
    assert.equal(after.grants.find((grant) => grant.actorId === x.actorId)?.revoked, 1);
  } finally { await x.dispose(); }
});

test("the controlled party approval endpoint returns its declared scoped approval codec", async () => {
  const x = await configured({ capabilities: ["flight.read", "passenger.read", "acceptance.checkIn", "operation.lookup"] });
  try {
    await x.grant(x.actorId, ["source.actions.approve"]);
    const request = partyApprovalRequestSchema.parse({ action: "checkIn" });
    const response = await x.c.request(`${x.root.replace(/\/customer-schema$/, "")}/connections/${x.connection.id}/party-approval`, request);
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const approved = partyApprovalSchema.parse(response.body);
    assert.equal(approved.connectionId, x.connection.id); assert.equal(approved.capability, "acceptance.checkIn");
    assert.deepEqual(approved.scopes, [{ airline: "LAB", station: "JFK" }]);
    assert.equal((await x.c.request(`${x.root}/snapshot`)).status, 403, "Action approval grants no schema data preview.");
    assert.equal((await x.control()).partyEffects.length, 0);
  } finally { await x.dispose(); }
});

test("staff reference lookup applies authorized scope before the hundred-target bound", async () => {
  const x = await configured();
  try {
    const actors = [x.actorId];
    for (let index = 0; index < 101; index++) {
      const client = await x.h.client();
      const actorId = (await client.request("/session")).body.actorId;
      actors.push(actorId);
      assert.equal((await x.c.request(`/platform/tenants/${x.tenant.id}/memberships`, { actorId, role: "member" })).status, 201);
    }
    const target = [...actors].sort().at(-1)!;
    assert.equal(actors.filter((id) => id < target).length, 101, "The approved target must lie beyond the first hundred unfiltered tenant members.");
    const workspaceRoot = x.root.replace(/\/customer-schema$/, "");
    assert.equal((await x.c.request(`${workspaceRoot}/grants`, { actorId: target, role: "observer", airlines: ["LAB"], stations: ["JFK"] })).status, 201);
    const owner = x.field("boundedStaffOwner", { type: { kind: "reference", targetKinds: ["staffActor"], namespace: "tenant-staff", cardinality: "one", lifecycle: "unavailable-on-missing" } });
    assert.equal((await x.publish(x.bundle([owner]))).status, 201);
    const listed = await x.c.request(`${x.root}/staff-targets`);
    assert.equal(listed.status, 200);
    const request = { ...x.edit(owner.fieldId, "unused"), changes: [{ fieldId: owner.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "reference", value: { tenantId: x.tenant.id, namespace: "tenant-staff", kind: "staffActor", id: target } } } }] };
    const saved = await x.c.request(`${x.root}/edits`, request);
    assert.deepEqual({ targetListed: listed.body.targets.some((entry: any) => entry.id === target), localEditStatus: saved.status }, { targetListed: true, localEditStatus: 201 }, JSON.stringify(saved.body));
    const parsedTargets = staffTargetListSchema.parse(listed.body);
    assert.ok(parsedTargets.targets.length <= 100);
    assert.ok(parsedTargets.targets.every((entry) => entry.id === target || entry.id === x.actorId));
    const projection = customerProjectionSchema.parse((await x.c.request(`${x.root}/snapshot`)).body);
    assert.equal(projection.records[0]!.fields[0]!.targetLabel, target);
  } finally { await x.dispose(); }
});

test("an initial draft evaluates derived dependency visibility against that draft", async () => {
  const x = await configured();
  try {
    const base = x.field("draftBase");
    const derived = x.field("draftIdentity", { owner: "derived", localScope: undefined, dependencies: [base.fieldId], permissions: { ...base.permissions, write: [] } });
    const preview = await x.c.request(`${x.root}/preview`, { bundle: x.bundle([base, derived]) });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.deepEqual(preview.body.fields.map((field: any) => field.fieldId), [base.fieldId, derived.fieldId]);
    assert.deepEqual(preview.body.records[0].fields.find((entry: any) => entry.fieldId === derived.fieldId).value, { state: "unset" });
    assert.equal((await x.c.request(`${x.root}/registry`)).body.activeRevision, 0);
  } finally { await x.dispose(); }
});

test("provider and local identity derivations have distinct lineage on every authorized projection", async () => {
  const x = await configured();
  const controller = new AbortController();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const dependencyRight = "customer.identity.input";
    assert.equal((await x.c.request(`${x.root}/registry`, { id: dependencyRight, label: "Read identity inputs" })).status, 201);
    await x.grant(x.actorId, ["schema.preview", ...rights, dependencyRight]);
    const inputPermissions = { read: [dependencyRight], write: [rights[1]], search: [rights[2]], export: [rights[3]], ai: [rights[4]] };
    const local = x.field("localIdentityInput", { permissions: inputPermissions });
    const provider = x.field("providerIdentityInput", { owner: "provider", localScope: undefined, permissions: { ...inputPermissions, write: [] } });
    const derived = [local, provider].map((input) => x.field(`${input.label}Copy`, { owner: "derived", localScope: undefined, dependencies: [input.fieldId], permissions: { ...input.permissions, read: [rights[0]], write: [] } }));
    const seed = (await x.control()).records[0];
    await x.control({ record: { ...seed, revision: seed.revision + 1, attributes: { identityText: "synthetic provider identity" } } });
    assert.equal((await x.c.request(`${x.root.replace(/\/customer-schema$/, "")}/connections/${x.connection.id}/sync`, {})).status, 200);
    assert.equal((await x.publish(x.bundle([local, provider, ...derived], { mappings: [{ fieldId: provider.fieldId, sourceKind: "flightLeg", namespace: x.entity.namespace, selector: ["identityText"], conversion: "string", onInvalid: "quarantine" }] }))).status, 201);
    assert.equal((await x.c.request(`${x.root}/edits`, x.edit(local.fieldId, "synthetic local identity"))).status, 201);
    const query = { contractVersion: 1, kind: "flightLeg", fields: { required: [], optional: derived.map((field) => field.fieldId) }, filters: [], sorts: [], limit: 20, reader: { versions: [1], features: [] } };
    const responses = [await x.c.request(`${x.root}/snapshot`), await x.c.request(`${x.root}/query`, query), await x.c.request(`${x.root}/export`), await x.c.request(`${x.root}/tool`, {})];
    const verify = (body: any) => {
      customerProjectionSchema.parse(body);
      for (const [index, definition] of derived.entries()) {
        const entry = body.records[0].fields.find((field: any) => field.fieldId === definition.fieldId);
        assert.deepEqual(entry.value, { state: "known", value: { type: "text", value: index ? "synthetic provider identity" : "synthetic local identity" } });
        assert.deepEqual(entry.derivation, { kind: "identity", fieldId: index ? provider.fieldId : local.fieldId, definitionRevision: 1 });
        assert.equal(entry.provenance, undefined); assert.equal(entry.contribution, undefined);
      }
    };
    for (const response of responses) { assert.equal(response.status, 200, JSON.stringify(response.body)); verify(response.body); }
    const stream = await fetch(`${x.h.base}/api/v1${x.root}/events`, { headers: { Cookie: x.c.cookie }, signal: controller.signal });
    assert.equal(stream.status, 200); reader = stream.body!.getReader(); let buffer = "";
    const frame = async () => {
      while (!buffer.includes("\n\n")) { const chunk = await reader!.read(); if (chunk.done) return null; buffer += new TextDecoder().decode(chunk.value); }
      const end = buffer.indexOf("\n\n"), result = buffer.slice(0, end); buffer = buffer.slice(end + 2); return result;
    };
    const initial = await frame(); assert.match(initial!, /event: snapshot/); verify(JSON.parse(initial!.split("data: ")[1]!));
    await x.grant(x.actorId, ["schema.preview", ...rights]);
    assert.match((await frame())!, /event: context/); assert.equal(await frame(), null);
    for (const response of [await x.c.request(`${x.root}/snapshot`), await x.c.request(`${x.root}/query`, query), await x.c.request(`${x.root}/export`), await x.c.request(`${x.root}/tool`, {})]) {
      assert.equal(response.status, 200, JSON.stringify(response.body)); assert.deepEqual(response.body.fields, []);
      assert.equal(JSON.stringify(response.body).includes("synthetic provider identity"), false); assert.equal(JSON.stringify(response.body).includes("synthetic local identity"), false);
    }
    const replacement = await fetch(`${x.h.base}/api/v1${x.root}/events`, { headers: { Cookie: x.c.cookie }, signal: controller.signal });
    reader = replacement.body!.getReader(); buffer = "";
    const replacementFrame = await frame(); assert.match(replacementFrame!, /event: snapshot/); assert.deepEqual(JSON.parse(replacementFrame!.split("data: ")[1]!).fields, []);
    assert.equal((await x.control()).effects.length, 0);
  } finally { clearTimeout(timeout); controller.abort(); await reader?.cancel().catch(() => {}); await x.dispose(); }
});

for (const transition of ["retirement", "removal"] as const) test(`original lost-reply edit recovery survives field ${transition} while current read grants still fence it`, async () => {
  const x = await configured();
  try {
    const memo = x.field("historicalMemo");
    assert.equal((await x.publish(x.bundle([memo], { forms: [{ formId: "historicalCapture", entityKind: "flightLeg", label: "Synthetic capture", fieldIds: [memo.fieldId], requiredFieldIds: [memo.fieldId] }] }))).status, 201);
    const request = { ...x.edit(memo.fieldId, "original historical contribution"), formId: "historicalCapture" };
    const original = await x.c.request(`${x.root}/edits`, request); assert.equal(original.status, 201);
    assert.equal((await x.publish(x.bundle(transition === "retirement" ? [{ ...memo, definitionRevision: 2, lifecycle: "retired" }] : [], { revision: 2 }), 1)).status, 201);
    const snapshot = await x.c.request(`${x.root}/snapshot`); assert.equal(snapshot.status, 200); assert.deepEqual(snapshot.body.fields, []);
    const retry = await x.c.request(`${x.root}/edits`, request), recovered = await x.c.request(`${x.root}/receipts/${request.operationId}`);
    assert.equal(retry.status, 201, JSON.stringify(retry.body)); assert.equal(recovered.status, 200, JSON.stringify(recovered.body));
    assert.deepEqual(retry.body, original.body); assert.deepEqual(recovered.body, original.body);
    assert.deepEqual(recovered.body.capture, { formId: "historicalCapture", status: "complete", schemaRevision: 1 });
    assert.equal((await x.c.request(`${x.root}/edits`, { ...request, operationId: randomUUID(), schemaRevision: 2, expectedContributionRevision: 1 })).status, 403);
    await x.grant(x.actorId, ["schema.preview", ...rights.filter((right) => right !== rights[0])]);
    assert.equal((await x.c.request(`${x.root}/edits`, request)).status, 404); assert.equal((await x.c.request(`${x.root}/receipts/${request.operationId}`)).status, 404);
    await x.grant(x.actorId);
    assert.deepEqual((await x.c.request(`${x.root}/receipts/${request.operationId}`)).body, original.body);
    assert.equal((await x.c.request(`${x.root}/snapshot`)).body.records[0].contributionRevisions.tenant, 1);
    assert.equal((await x.control()).effects.length, 0);
  } finally { await x.dispose(); }
});

test("retired receipt recovery uses current field rights and applicability rather than its old policy", async () => {
  const x = await configured();
  try {
    const recoveryRight = "customer.historical.read";
    assert.equal((await x.c.request(`${x.root}/registry`, { id: recoveryRight, label: "Read retained contributions" })).status, 201);
    const memo = x.field("retainedPolicy"); assert.equal((await x.publish(x.bundle([memo]))).status, 201);
    const request = x.edit(memo.fieldId, "retained original under current policy");
    const original = await x.c.request(`${x.root}/edits`, request); assert.equal(original.status, 201);
    const retired = { ...memo, definitionRevision: 2, lifecycle: "retired", permissions: { ...memo.permissions, read: [recoveryRight] } };
    assert.equal((await x.publish(x.bundle([retired], { revision: 2 }), 1)).status, 201);
    assert.equal((await x.c.request(`${x.root}/receipts/${request.operationId}`)).status, 404);
    assert.equal((await x.c.request(`${x.root}/edits`, request)).status, 404);
    await x.grant(x.actorId, ["schema.preview", ...rights, recoveryRight]);
    assert.deepEqual((await x.c.request(`${x.root}/receipts/${request.operationId}`)).body, original.body);
    assert.equal((await x.publish(x.bundle([{ ...retired, definitionRevision: 3, applicability: { ...memo.applicability, workspaceIds: ["different-workspace"] } }], { revision: 3 }), 2)).status, 201);
    assert.equal((await x.c.request(`${x.root}/receipts/${request.operationId}`)).status, 404);
    assert.equal((await x.c.request(`${x.root}/edits`, request)).status, 404);
  } finally { await x.dispose(); }
});

test("removed reference receipt recovery still requires current target visibility", async () => {
  const x = await configured();
  try {
    const owner = x.field("historicalStaffOwner", { type: { kind: "reference", targetKinds: ["staffActor"], namespace: "tenant-staff", cardinality: "one", lifecycle: "unavailable-on-missing" } });
    assert.equal((await x.publish(x.bundle([owner]))).status, 201);
    const request = { ...x.edit(owner.fieldId, "unused"), changes: [{ fieldId: owner.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "reference", value: { tenantId: x.tenant.id, namespace: "tenant-staff", kind: "staffActor", id: x.actorId } } } }] };
    const original = await x.c.request(`${x.root}/edits`, request); assert.equal(original.status, 201);
    assert.equal((await x.publish(x.bundle([], { revision: 2 }), 1)).status, 201);
    assert.deepEqual((await x.c.request(`${x.root}/receipts/${request.operationId}`)).body, original.body);
    await x.grant(x.actorId, ["schema.preview", ...rights]);
    for (const response of [await x.c.request(`${x.root}/receipts/${request.operationId}`), await x.c.request(`${x.root}/edits`, request)]) {
      assert.equal(response.status, 422); assert.equal(response.body.error.code, "REFERENCE_UNAVAILABLE"); assert.equal(JSON.stringify(response.body).includes(x.actorId), false);
    }
    await x.grant(x.actorId); assert.deepEqual((await x.c.request(`${x.root}/receipts/${request.operationId}`)).body, original.body);
  } finally { await x.dispose(); }
});

test("an unavailable capture form discloses no restricted input metadata through snapshot or query", async () => {
  const x = await configured();
  try {
    const privateRight = "customer.capture.private";
    assert.equal((await x.c.request(`${x.root}/registry`, { id: privateRight, label: "Read restricted capture input" })).status, 201);
    await x.grant(x.actorId, ["schema.preview", ...rights, privateRight]);
    const memo = x.field("discoverableCaptureMemo"), secret = x.field("restrictedCaptureInput", { label: "Restricted synthetic field label", permissions: { ...x.field("unused").permissions, read: [privateRight] } });
    const form = { formId: "restrictedHandoff", entityKind: "flightLeg", label: "Synthetic handoff form", fieldIds: [memo.fieldId, secret.fieldId], requiredFieldIds: [secret.fieldId] };
    assert.equal((await x.publish(x.bundle([memo, secret], { forms: [form] }))).status, 201);
    const query = { contractVersion: 1, kind: "flightLeg", fields: { required: [memo.fieldId], optional: [] }, filters: [], sorts: [], limit: 20, reader: { versions: [1], features: [] } };
    // Merely omitting a field from the request does not claim a permission failure.
    assert.deepEqual((await x.c.request(`${x.root}/query`, query)).body.unavailableForms, []);
    await x.grant(x.actorId, ["schema.preview", ...rights]);
    for (const response of [await x.c.request(`${x.root}/snapshot`), await x.c.request(`${x.root}/query`, query)]) {
      assert.equal(response.status, 200, JSON.stringify(response.body)); customerProjectionSchema.parse(response.body);
      assert.deepEqual(response.body.forms, []);
      assert.deepEqual(response.body.unavailableForms, [{ formId: form.formId, entityKind: form.entityKind, label: form.label, code: "CAPTURE_UNAVAILABLE" }]);
      assert.equal(JSON.stringify(response.body).includes(secret.fieldId), false); assert.equal(JSON.stringify(response.body).includes(secret.label), false);
    }
    const hiddenQuery = await x.c.request(`${x.root}/query`, { ...query, fields: { required: [secret.fieldId], optional: [] } });
    assert.equal(hiddenQuery.status, 422); assert.equal(hiddenQuery.body.error.code, "FIELD_UNAVAILABLE");
    const unavailableCapture = await x.c.request(`${x.root}/edits`, { ...x.edit(memo.fieldId, "capture attempt"), formId: form.formId });
    assert.equal(unavailableCapture.status, 403); assert.equal(unavailableCapture.body.error.code, "CAPTURE_UNAVAILABLE");
    assert.equal((await x.c.request(`${x.root}/edits`, x.edit(memo.fieldId, "independent partial contribution"))).status, 201);
    const noMetadata = await x.c.request(`${x.root}/query`, { ...query, fields: { required: [], optional: [] } });
    assert.equal(noMetadata.status, 200); assert.deepEqual(noMetadata.body.unavailableForms, []);
    await x.grant(x.actorId, ["schema.preview", ...rights, privateRight]);
    const restored = await x.c.request(`${x.root}/snapshot`); assert.equal(restored.status, 200); assert.deepEqual(restored.body.forms, [form]); assert.deepEqual(restored.body.unavailableForms, []);
    assert.equal((await x.control()).effects.length, 0);
  } finally { await x.dispose(); }
});

for (const restriction of ["read permission", "workspace applicability"] as const) test(`removing a field cannot resurrect receipt access superseded by narrower ${restriction}`, async () => {
  const x = await configured();
  try {
    const latestRight = "customer.receipt.restricted";
    assert.equal((await x.c.request(`${x.root}/registry`, { id: latestRight, label: "Read restricted historical contributions" })).status, 201);
    const memo = x.field("supersededReceiptPolicy"); assert.equal((await x.publish(x.bundle([memo]))).status, 201);
    const request = x.edit(memo.fieldId, "synthetic original must remain private after removal");
    const original = await x.c.request(`${x.root}/edits`, request); assert.equal(original.status, 201);
    const narrowed = { ...memo, definitionRevision: 2, lifecycle: "retired", ...(restriction === "read permission" ? { permissions: { ...memo.permissions, read: [latestRight] } } : { applicability: { ...memo.applicability, workspaceIds: ["different-workspace"] } }) };
    assert.equal((await x.publish(x.bundle([narrowed], { revision: 2 }), 1)).status, 201);
    const recover = async () => [await x.c.request(`${x.root}/receipts/${request.operationId}`), await x.c.request(`${x.root}/edits`, request)];
    const deny = (responses: Awaited<ReturnType<typeof recover>>) => {
      assert.deepEqual(responses.map((response) => response.status), [404, 404]);
      for (const response of responses) { assert.equal(response.body.error.code, "RECEIPT_UNAVAILABLE"); assert.equal(JSON.stringify(response.body).includes("synthetic original must remain private after removal"), false); }
    };
    deny(await recover());
    assert.equal((await x.publish(x.bundle([], { revision: 3 }), 2)).status, 201);
    deny(await recover());
    const hidden = await x.c.request(`${x.root}/snapshot`); assert.equal(hidden.status, 200); assert.deepEqual(hidden.body.fields, []); assert.equal(JSON.stringify(hidden.body).includes("synthetic original must remain private after removal"), false);
    if (restriction === "read permission") {
      // The latest retained policy, not the obsolete original read right, permits recovery.
      await x.grant(x.actorId, ["schema.preview", latestRight]);
      const allowed = await recover(); assert.deepEqual(allowed.map((response) => response.status), [200, 201]);
      for (const response of allowed) assert.deepEqual(response.body, original.body);
      await x.grant(x.actorId); deny(await recover());
    } else {
      await x.grant(x.actorId, ["schema.preview", ...rights, latestRight]); deny(await recover());
    }
    assert.equal((await x.control()).effects.length, 0);
  } finally { await x.dispose(); }
});

for (const dimension of ["airlines", "stations"] as const) test(`bounded schema administrators cannot publish empty ${dimension} applicability as global authority`, async () => {
  const x = await configured();
  try {
    const memo = x.field(`global${dimension}`, { applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [], [dimension]: [] } });
    for (const response of [await x.c.request(`${x.root}/drafts`, x.bundle([memo])), await x.c.request(`${x.root}/preview`, { bundle: x.bundle([memo]) }), await x.publish(x.bundle([memo]))]) {
      assert.equal(response.status, 403, JSON.stringify(response.body)); assert.equal(response.body.error.code, "SCHEMA_SCOPE_EXCEEDS_AUTHORITY");
    }
    const bounded = x.field("boundedTenantShared");
    assert.equal((await x.publish(x.bundle([bounded]))).status, 201);
    assert.deepEqual((await x.c.request(`${x.root}/snapshot`)).body.fields[0].applicability.workspaceIds, []);
  } finally { await x.dispose(); }
});

test("metadata requires a common read, grant and field applicability scope on every authorized surface", async () => {
  const x = await configured({ airlines: ["LAB", "OTH"] }, { scope: { airlines: ["LAB", "OTH"] } });
  const controller = new AbortController();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const memo = x.field("commonScopeOnly", { applicability: { airlines: ["LAB", "OTH"], stations: ["JFK"], workspaceIds: [] } });
    assert.equal((await x.publish(x.bundle([memo], { layouts: [{ layoutId: "scopeLayout", entityKind: "flightLeg", label: "Synthetic layout", fieldIds: [memo.fieldId], placement: "details" }], forms: [{ formId: "scopeForm", entityKind: "flightLeg", label: "Synthetic capture", fieldIds: [memo.fieldId], requiredFieldIds: [memo.fieldId] }] }))).status, 201);
    await x.grant(x.actorId);
    assert.equal((await x.c.request(`${x.root.replace(/\/customer-schema$/, "")}/grants`, { actorId: x.actorId, role: "facilitator", airlines: ["OTH"], stations: ["JFK"] })).status, 201);
    const empty = (body: any) => { customerProjectionSchema.parse(body); assert.deepEqual(body.fields, []); assert.deepEqual(body.layouts, []); assert.deepEqual(body.forms, []); assert.deepEqual(body.unavailableForms, []); assert.equal(JSON.stringify(body).includes(memo.fieldId), false); };
    for (const response of [await x.c.request(`${x.root}/snapshot`), await x.c.request(`${x.root}/snapshot?fields=${encodeURIComponent(memo.fieldId)}`), await x.c.request(`${x.root}/preview`, {}), await x.c.request(`${x.root}/export`), await x.c.request(`${x.root}/tool`, {})]) { assert.equal(response.status, 200, JSON.stringify(response.body)); empty(response.body); }
    const catalog = await x.c.request(`${x.root}/field-catalog`); assert.equal(catalog.status, 200); customerFieldCatalogSchema.parse(catalog.body);
    assert.deepEqual(catalog.body.fields, []); assert.deepEqual(catalog.body.forms, []); assert.deepEqual(catalog.body.layouts, []); assert.deepEqual(catalog.body.unavailableForms, []);
    assert.equal(JSON.stringify(catalog.body).includes(memo.fieldId), false);
    const query = { contractVersion: 1, kind: "flightLeg", fields: { required: [memo.fieldId], optional: [] }, filters: [], sorts: [], limit: 20, reader: { versions: [1], features: [] } };
    assert.equal((await x.c.request(`${x.root}/query`, query)).status, 422);
    const stream = await fetch(`${x.h.base}/api/v1${x.root}/events`, { headers: { Cookie: x.c.cookie }, signal: controller.signal });
    assert.equal(stream.status, 200); reader = stream.body!.getReader(); const chunk = await reader.read(); const frame = new TextDecoder().decode(chunk.value);
    assert.match(frame, /event: snapshot/); empty(JSON.parse(frame.split("data: ")[1]!.split("\n")[0]!));
    assert.equal((await x.c.request(`${x.root}/grants/${x.actorId}`, undefined, { method: "DELETE" })).status, 200);
    const revoked = new TextDecoder().decode((await reader.read()).value); assert.match(revoked, /event: context/);
    assert.equal((await x.c.request(`${x.root}/snapshot`)).status, 403);
  } finally { clearTimeout(timeout); controller.abort(); await reader?.cancel().catch(() => {}); await x.dispose(); }
});

test("same-workspace sandbox and production installations keep independent schema grants and revocation", async () => {
  const x = await configured({ namespace: "sandbox-account", environment: "sandbox", capabilities: ["flight.read"] }, { scope: { airlines: ["LAB", "OTH"] }, profiles: (base) => [sourceProfile(base, { id: "production", namespace: "production-account", environment: "production", capabilities: ["flight.read"], airlines: ["OTH"] })] });
  try {
    const seed = (await x.control()).records[0];
    await x.control({ record: { ...seed, externalId: "synthetic-production-flight", airline: "OTH", data: { ...seed.data, operatingCarrier: "OTH" } } });
    await x.create("production");
    const selected = (route: string, namespace: string) => `${x.root}/${route}?namespace=${namespace}`;
    const sandbox = (await x.c.request(selected("context", "sandbox-account"))).body, production = (await x.c.request(selected("context", "production-account"))).body;
    assert.notEqual(sandbox.installation.id, production.installation.id); assert.deepEqual(production.permissions, []);
    assert.equal((await x.c.request(selected("snapshot", "production-account"))).status, 403);
    assert.deepEqual((await x.c.request(selected("grants", "production-account"))).body.grants, []);
    const input = { actorId: x.actorId, permissions: ["schema.preview", ...rights], airlines: ["OTH"], stations: ["JFK"] };
    assert.equal((await x.c.request(selected("grants", "production-account"), input)).status, 201);
    assert.equal((await x.c.request(selected("snapshot", "production-account"))).status, 200);
    const before = (await x.c.request(selected("snapshot", "production-account"))).body.viewId;
    assert.equal((await x.c.request(selected(`grants/${x.actorId}`, "sandbox-account"), undefined, { method: "DELETE" })).status, 200);
    assert.equal((await x.c.request(selected("snapshot", "sandbox-account"))).status, 403);
    const after = await x.c.request(selected("snapshot", "production-account")); assert.equal(after.status, 200); assert.equal(after.body.viewId, before);
    assert.equal((await x.c.request(selected("grants", "sandbox-account"))).body.grants[0].revoked, 1);
    assert.equal((await x.c.request(selected("grants", "production-account"))).body.grants[0].revoked, 0);
    assert.equal((await x.control()).effects.length, 0);
  } finally { await x.dispose(); }
});

test("the field catalog discovers the two hundredth definition and exact masks project its later entity kind", async () => {
  const x = await configured({ capabilities: ["flight.read", "passenger.read"] });
  try {
    const seed = (await x.control()).records[0];
    await x.control({ record: { externalId: "synthetic-catalog-passenger", kind: "passengerLeg", airline: "LAB", station: "JFK", revision: 1, observedAt: seed.observedAt, data: { passengerId: "synthetic-catalog-person", operatingLegId: seed.externalId } } });
    assert.equal((await x.c.request(`${x.root.replace(/\/customer-schema$/, "")}/connections/${x.connection.id}/sync`, {})).status, 200);
    const fields = Array.from({ length: 200 }, (_, index) => x.field(`catalog${index}`, index === 199 ? { entityKind: "passengerLeg" } : {}));
    const later = fields[199]!;
    assert.equal((await x.publish(x.bundle(fields, { layouts: [{ layoutId: "passengerDetails", entityKind: "passengerLeg", label: "Synthetic passenger details", fieldIds: [later.fieldId], placement: "details" }] }))).status, 201);
    const catalog = await x.c.request(`${x.root}/field-catalog`); assert.equal(catalog.status, 200, JSON.stringify(catalog.body));
    customerFieldCatalogSchema.parse(catalog.body);
    assert.equal(catalog.body.fields.length, 200); assert.equal(catalog.body.records, undefined); assert.equal(catalog.body.fields[199].entityKind, "passengerLeg");
    const masked = await x.c.request(`${x.root}/snapshot?fields=${encodeURIComponent(later.fieldId)}`); assert.equal(masked.status, 200); customerProjectionSchema.parse(masked.body);
    assert.deepEqual(masked.body.fields.map((field: any) => field.fieldId), [later.fieldId]);
    assert.deepEqual(masked.body.records.find((row: any) => row.record.kind === "passengerLeg").fields, [{ fieldId: later.fieldId, definitionRevision: 1, value: { state: "unset" } }]);
    await x.grant(x.actorId, ["schema.preview", ...rights.filter((right) => right !== rights[0])]);
    const denied = await x.c.request(`${x.root}/field-catalog`); assert.equal(denied.status, 200); assert.deepEqual(denied.body.fields, []); assert.deepEqual(denied.body.layouts, []);
    assert.equal(JSON.stringify(denied.body).includes(later.fieldId), false); assert.equal((await x.control()).effects.length, 0);
  } finally { await x.dispose(); }
});

for (const duplicate of ["formId", "layoutId"] as const) test(`duplicate ${duplicate} publication rejects without changing the active release`, async () => {
  const x = await configured();
  try {
    const memo = x.field("uniqueMetadata"); assert.equal((await x.publish(x.bundle([memo]))).status, 201);
    const forms = [{ formId: "duplicate", entityKind: "flightLeg", label: "Synthetic capture", fieldIds: [memo.fieldId], requiredFieldIds: [] }];
    const layouts = [{ layoutId: "duplicate", entityKind: "flightLeg", label: "Synthetic details", fieldIds: [memo.fieldId], placement: "details" }];
    const response = await x.publish(x.bundle([memo], { revision: 2, forms: duplicate === "formId" ? [...forms, ...forms] : [], layouts: duplicate === "layoutId" ? [...layouts, ...layouts] : [] }), 1);
    assert.equal(response.status, 400, JSON.stringify(response.body));
    assert.equal((await x.c.request(`${x.root}/registry`)).body.activeRevision, 1);
    assert.equal((await x.c.request(`${x.root}/snapshot`)).body.schemaRevision, 1);
  } finally { await x.dispose(); }
});

test("removed fields cannot roll back retained access revisions through a stale template", async () => {
  const x = await configured();
  try {
    const first = x.field("retainedRollback"), privateRead = "customer.private.read";
    assert.equal((await x.c.request(`${x.root}/registry`, { id: privateRead, label: "Private capture read" })).status, 201);
    assert.equal((await x.publish(x.bundle([first]))).status, 201);
    const edit = x.edit(first.fieldId, "original capture");
    assert.equal((await x.c.request(`${x.root}/edits`, edit)).status, 201);
    const revised = { ...first, definitionRevision: 2, label: "Revised capture", permissions: { ...first.permissions, read: [privateRead] } };
    assert.equal((await x.publish(x.bundle([revised], { revision: 2 }), 1)).status, 201);
    assert.equal((await x.publish(x.bundle([], { revision: 3 }), 2)).status, 201);
    const receipt = `${x.root}/receipts/${edit.operationId}`;
    assert.equal((await x.c.request(receipt)).status, 404);
    const rollback = await x.publish(x.bundle([first], { revision: 4 }), 3);
    assert.equal(rollback.status, 409, JSON.stringify(rollback.body));
    assert.equal(rollback.body.error.code, "FIELD_REVISION_INVALID");
    assert.equal((await x.c.request(`${x.root}/registry`)).body.activeRevision, 3);
    assert.equal((await x.c.request(receipt)).status, 404);
    assert.equal((await x.publish(x.bundle([revised], { revision: 4 }), 3)).status, 201, "An unchanged latest definition can be reinstated.");
    assert.equal((await x.c.request(receipt)).status, 404);
    assert.equal((await x.publish(x.bundle([{ ...first, definitionRevision: 3 }], { revision: 5 }), 4)).status, 201, "An intentional access change advances the definition revision.");
    assert.equal((await x.c.request(receipt)).status, 200);
  } finally { await x.dispose(); }
});

test("explicit mapping connections must belong to the verified selected installation", async () => {
  const x = await configured({}, { scope: { airlines: ["LAB", "OTH"] }, profiles: base => [sourceProfile(base, { id: "other", namespace: "other-account", environment: "sandbox", airlines: ["OTH"], capabilities: ["flight.read"] })] });
  try {
    const seed = (await x.control()).records[0];
    await x.control({ record: { ...seed, revision: 2, attributes: { handlingContract: "synthetic-handler" } } });
    assert.equal((await x.c.request(`${x.root.replace(/\/customer-schema$/, "")}/connections/${x.connection.id}/sync`, {})).status, 200);
    const field = x.field("verifiedHandler", { owner: "provider", localScope: undefined, permissions: { read: [rights[0]], write: [], search: [], export: [], ai: [] } });
    const mapping = { fieldId: field.fieldId, sourceKind: "flightLeg", connectionId: x.connection.id, namespace: x.entity.namespace, selector: ["handlingContract"], conversion: "string", onInvalid: "quarantine" };
    const endpoint = (route: string) => `${x.root}/${route}?namespace=${encodeURIComponent(x.entity.namespace)}`;
    const bundle = x.bundle([field], { mappings: [mapping] });
    assert.equal((await x.c.request(endpoint("publish"), { expectedActiveRevision: 0, bundle })).status, 201);
    const known = (await x.c.request(endpoint("snapshot"))).body.records[0].fields[0];
    assert.deepEqual(known.value, { state: "known", value: { type: "text", value: "synthetic-handler" } });
    assert.equal(known.provenance.connectionId, x.connection.id);
    const other = await x.create("other");
    for (const connectionId of ["does-not-exist", other.connection.id]) {
      const invalid = { ...bundle, revision: 2, mappings: [{ ...mapping, connectionId }] };
      for (const [route, input] of [["drafts", invalid], ["preview", { bundle: invalid }], ["publish", { expectedActiveRevision: 1, bundle: invalid }]] as const) {
        const response = await x.c.request(endpoint(route), input);
        assert.equal(response.status, 422, `${route}: ${JSON.stringify(response.body)}`);
        assert.equal(response.body.error.code, "SCHEMA_MAPPING_SCOPE_INVALID");
      }
      assert.equal((await x.c.request(endpoint("registry"))).body.activeRevision, 1);
      assert.deepEqual((await x.c.request(endpoint("snapshot"))).body.records[0].fields[0], known);
    }
  } finally { await x.dispose(); }
});

test("schema route admission counts UTF-8 bytes and rejects oversized bundles before changing activation", async () => {
  const x = await configured();
  try {
    assert.equal((await x.publish(x.bundle([x.field("admitted")]))).status, 201);
    const fields = Array.from({ length: 200 }, (_, index) => x.field(`oversized${index}`, { meaning: "界".repeat(4096) }));
    const bundle = schemaBundleSchema.parse(x.bundle(fields, { revision: 2 }));
    assert.ok(JSON.stringify(bundle).length < CUSTOMER_SCHEMA_LIMITS.bundleBytes);
    assert.ok(Buffer.byteLength(JSON.stringify(bundle)) > CUSTOMER_SCHEMA_LIMITS.bundleBytes);
    for (const response of [await x.c.request(`${x.root}/drafts`, bundle), await x.c.request(`${x.root}/preview`, { bundle }), await x.publish(bundle, 1)]) {
      assert.equal(response.status, 413, JSON.stringify(response.body)); assert.equal(response.body.error.code, "BODY_TOO_LARGE");
    }
    const registry = await x.c.request(`${x.root}/registry`); assert.equal(registry.body.activeRevision, 1); assert.deepEqual(registry.body.bundle.fields.map((field: any) => field.label), ["admitted"]);
    assert.equal((await x.c.request(`${x.root}/snapshot`)).body.schemaRevision, 1);
  } finally { await x.dispose(); }
});
